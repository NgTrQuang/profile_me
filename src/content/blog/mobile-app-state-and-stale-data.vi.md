---
title: "Ứng dụng Flutter hiển thị đúng dữ liệu: phản hồi đến trễ, mất mạng và tự làm mới"
date: "2026-12-22"
description: "Mô hình hóa trạng thái màn hình, chống phản hồi cũ ghi đè phản hồi mới, tự làm mới tiết kiệm pin và giữ phiên đăng nhập khi mất mạng."
tags: ["Flutter", "Dart", "Mobile", "State Management", "UX"]
---

> Bài viết trình bày một thiết kế tham khảo. Ứng dụng, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một chuỗi cà phê có app cho quản lý xem doanh thu. Người dùng chọn cửa hàng, app tải số liệu và tự làm mới mỗi phút.

Trên wifi văn phòng, app chạy hoàn hảo. Ngoài thực tế:

- Chọn cửa hàng A rồi đổi ngay sang B, màn hình ghi tên B nhưng hiện số của A.
- Mất mạng, màn hình trắng, dù vừa có dữ liệu một phút trước.
- App ở trong túi vẫn gọi API suốt đêm.
- Mở app lúc không có sóng, người dùng bị đẩy ra màn hình đăng nhập.

Không lỗi nào làm app văng, nên cũng không có báo cáo nào được gửi về.

## 2. Đặt tên cho mọi trạng thái

Cách thường gặp là dùng vài biến rời: `isLoading`, `data`, `error`. Ba biến tạo ra nhiều tổ hợp vô nghĩa, như vừa đang tải vừa có lỗi.

Dart 3 có `sealed class`, cho phép liệt kê đúng những trạng thái tồn tại:

```dart
sealed class ViewState<T> {
  const ViewState();
}

class Loading<T> extends ViewState<T> {
  const Loading();
}

class Failed<T> extends ViewState<T> {
  const Failed();
}

class Ready<T> extends ViewState<T> {
  const Ready(this.data, this.updatedAt, {this.isStale = false});

  final T data;
  final DateTime updatedAt;
  final bool isStale;
}
```

Khi dùng `switch`, trình biên dịch bắt buộc xử lý đủ các trường hợp. Quên màn hình báo lỗi sẽ thành lỗi biên dịch, không phải lỗi do khách hàng phát hiện.

`Ready` với danh sách rỗng cũng cần giao diện riêng. "Hôm nay chưa có đơn nào" khác hẳn "Không tải được dữ liệu".

## 3. Phản hồi cũ không được ghi đè phản hồi mới

Request A gửi trước nhưng có thể về sau B. Nếu cứ có dữ liệu là hiển thị, kết quả cuối cùng phụ thuộc vào tốc độ mạng.

Tôi gắn số thứ tự cho mỗi lần tải, và chỉ nhận kết quả của lần mới nhất:

```dart
class SalesController extends ChangeNotifier {
  SalesController(this._fetchSales);

  final Future<List<int>> Function(String storeId) _fetchSales;
  ViewState<List<int>> state = const Loading();
  String? _storeId;
  int _latest = 0;

  Future<void> selectStore(String storeId) {
    _storeId = storeId;
    state = const Loading(); // không giữ số liệu của cửa hàng cũ
    notifyListeners();
    return refresh();
  }

  Future<void> refresh() async {
    final storeId = _storeId;
    if (storeId == null) return;
    final request = ++_latest;

    ViewState<List<int>> next;
    try {
      next = Ready(await _fetchSales(storeId), DateTime.now());
    } catch (_) {
      next = switch (state) {
        Ready(:final data, :final updatedAt) => Ready(data, updatedAt, isStale: true),
        _ => const Failed(),
      };
    }

    if (request != _latest) return; // đã có lần tải mới hơn
    state = next;
    notifyListeners();
  }

  @override
  void dispose() {
    _latest++; // bỏ qua mọi phản hồi còn đang chờ
    super.dispose();
  }
}
```

Một cơ chế nhỏ giải quyết ba việc: đổi cửa hàng nhanh, kéo để làm mới nhiều lần, và rời màn hình khi request chưa xong.

Có thể hủy hẳn request cũ, ví dụ bằng `CancelToken` của Dio, để tiết kiệm băng thông. Nhưng vẫn nên giữ số thứ tự, vì phản hồi có thể đã về ngay trước lúc hủy.

## 4. Dữ liệu cũ tốt hơn màn hình trắng

Trong đoạn code trên, nếu làm mới thất bại mà đang có dữ liệu, app **giữ lại và đánh dấu là cũ**. Giao diện hiện "Cập nhật lúc 9:42, đang mất kết nối".

Không bao giờ nên giấu lỗi. Một khối `catch` rỗng khiến người dùng nhìn số liệu hôm qua mà tưởng là hôm nay. Với app quản lý, điều đó tệ hơn một thông báo lỗi.

## 5. Tự làm mới đúng cách

`Timer.periodic` có hai vấn đề: nó gọi tiếp dù lần trước chưa xong, và vẫn chạy khi không ai nhìn. Tôi chỉ đặt hẹn lần kế tiếp sau khi lần này hoàn thành:

```dart
class Poller {
  Poller(this._task, this._interval);

  final Future<void> Function() _task;
  final Duration _interval;
  Timer? _timer;
  int _run = 0;
  bool _active = false;

  void start() {
    if (_active) return;
    _active = true;
    _loop(++_run);
  }

  void stop() {
    _active = false;
    _run++;
    _timer?.cancel();
  }

  Future<void> _loop(int run) async {
    try {
      await _task();
    } catch (_) {
      // tác vụ tự chịu trách nhiệm báo lỗi, vòng lặp phải sống tiếp
    }
    if (run == _run) _timer = Timer(_interval, () => _loop(run));
  }
}
```

Biến `_run` đảm bảo dừng rồi chạy lại ngay sẽ không tạo ra hai vòng lặp song song.

App gọi `stop()` khi xuống nền và `start()` khi quay lại, dựa trên `AppLifecycleState`. Vì `start()` tải ngay, người dùng luôn thấy số mới khi mở app.

Tần suất nên theo tốc độ thay đổi của dữ liệu. Nếu server chỉ có số mới sau vài phút, hỏi mỗi 5 giây chỉ tốn pin.

## 6. Đăng nhập khi mất mạng

Khi mở app, có token đã lưu nhưng không gọi được server. Đây là hai tình huống khác nhau:

| Kết quả | Ý nghĩa | Hành động |
|---|---|---|
| Server trả `401` | Token không còn hợp lệ | Xóa token, về màn hình đăng nhập |
| Timeout, mất mạng, `5xx` | Chưa biết | Giữ token, hiện dữ liệu cũ hoặc nút thử lại |

Bộ điều hướng cũng cần xử lý trạng thái thứ hai. Nếu chỉ biết "đã đăng nhập" và "chưa đăng nhập", app sẽ kẹt ở màn hình chờ hoặc đẩy người dùng ra ngoài oan.

Token nên lưu bằng `flutter_secure_storage`, dựa trên Keychain và Keystore. `SharedPreferences` phù hợp cho cài đặt giao diện, không phù hợp cho bí mật. Bộ ghi log HTTP cũng cần che header `Authorization` và mật khẩu, kể cả ở bản debug.

## 7. Danh sách dài

Phân trang theo số trang có một lỗi kín đáo: khi có đơn mới chèn lên đầu, trang 2 sẽ lặp lại một phần của trang 1.

Với danh sách thay đổi liên tục, tôi dùng **con trỏ**: "cho tôi 20 mục trước mục này". Kết quả không bị lệch và database không phải đếm bỏ qua hàng nghìn dòng.

Nếu chưa đổi được API, hãy loại mục trùng theo mã ở phía app. Cũng cần chỉ tăng số trang **sau khi tải thành công**, nếu không một lần lỗi mạng sẽ làm mất cả một trang.

## 8. Hợp đồng giữa app và server

Web có thể cập nhật ngay, còn app thì không: người dùng có thể dùng phiên bản cũ hàng tháng. Vì vậy:

- Server chỉ **thêm** trường, không đổi tên hay xóa ngay.
- App bỏ qua trường lạ và có giá trị mặc định cho trường thiếu.
- Một định dạng phản hồi thống nhất. App không nên phải đoán dữ liệu nằm ở `data`, `items` hay ngay ở gốc.
- Có cách yêu cầu nâng cấp khi phiên bản quá cũ.

## 9. Những kịch bản cần kiểm thử

| Kịch bản | Kết quả mong đợi |
|---|---|
| Chọn A rồi B, A trả về sau | Hiện số liệu của B |
| Đang có dữ liệu, làm mới thất bại | Giữ dữ liệu, đánh dấu là cũ |
| Đổi cửa hàng, tải thất bại | Báo lỗi, không hiện số của cửa hàng cũ |
| Rời màn hình khi đang tải | Không có lỗi |
| Tải chậm hơn chu kỳ làm mới | Không có hai request song song |
| Mở app khi không có mạng | Vẫn còn đăng nhập |

Các lớp trên không phụ thuộc giao diện, nên kiểm thử được bằng unit test với hàm tải giả, không cần máy ảo.

## 10. Ưu và nhược điểm

**Ưu điểm:** trạng thái rõ ràng, không hiện nhầm dữ liệu, tiết kiệm pin, dễ kiểm thử.

**Nhược điểm:** nhiều code hơn `setState`. Với một màn hình tĩnh, `FutureBuilder` là đủ.

Khi có nhiều màn hình, nên cân nhắc Riverpod hoặc Bloc, vì chúng có sẵn phần lớn các cơ chế này. Hiểu vấn đề trước sẽ giúp dùng thư viện đúng cách hơn.

## Tóm lại

1. Liệt kê mọi trạng thái, kể cả rỗng và cũ.
2. Chỉ nhận phản hồi của yêu cầu mới nhất.
3. Giữ dữ liệu cũ nhưng nói rõ là cũ.
4. Dừng làm mới khi không ai nhìn.
5. Mất mạng không phải là hết phiên đăng nhập.
