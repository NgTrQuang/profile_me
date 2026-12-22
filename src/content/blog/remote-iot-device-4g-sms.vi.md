---
title: "Thiết bị IoT ở nơi sóng yếu: MQTT, tin nhắn SMS và cập nhật cấu hình từ xa"
date: "2026-12-22"
description: "Xử lý lệnh ngoài callback, nói chuyện với module SIM bằng lệnh AT, chống lệnh trùng và đổi cấu hình mà không làm mất liên lạc với thiết bị."
tags: ["Embedded", "ESP32", "MQTT", "4G", "IoT"]
---

> Bài viết trình bày một thiết kế tham khảo. Kịch bản, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Các trạm quan trắc thời tiết nằm rải rác trên núi. Một trạm chính có wifi và MQTT. Các trạm phụ chỉ có sóng di động yếu, nên trạm chính liên lạc với chúng qua **SMS**, ví dụ để bật bộ sấy chống đóng băng.

```text
Server ──MQTT──▶ [Trạm chính] ──SMS──▶ [Trạm phụ] ──▶ bộ sấy
   ◀──HTTPS───      ESP32      ◀──SMS──    ESP32
```

Mỗi lần thiết bị mất liên lạc là một chuyến leo núi. Vì vậy câu hỏi quan trọng nhất không phải "có chạy không", mà là "khi hỏng, nó có tự quay lại được không".

## 2. Vì sao lại là SMS?

| | SMS | Dữ liệu 4G |
|---|---|---|
| Sóng yếu | Thường vẫn gửi được | Kết nối hay rớt |
| Chi phí | Tính theo tin | Tính theo dung lượng |
| Tốc độ | Vài giây, có khi vài phút | Nhanh |
| Đảm bảo thứ tự | Không | Có, trong một kết nối TCP |

SMS hợp với vài lệnh mỗi ngày. Nó không hợp để gửi số liệu mỗi phút.

## 3. Callback chỉ nhận, không làm

Hàm nhận tin MQTT được gọi **từ bên trong** thư viện MQTT. Nếu tại đó ta gửi SMS mất 5 giây, thư viện không gửi được tín hiệu giữ kết nối và server tưởng thiết bị đã chết.

Tệ hơn, nếu callback ngắt kết nối và xóa đối tượng MQTT để giải phóng RAM, thì khi callback kết thúc, thư viện tiếp tục chạy trên vùng nhớ đã bị xóa. Kết quả là những lần khởi động lại ngẫu nhiên rất khó truy ra.

Quy tắc của tôi: callback chỉ kiểm tra, sao chép và xếp hàng.

```cpp
QueueHandle_t inbox; // xQueueCreate(4, sizeof(Command))

void onMqttMessage(char*, uint8_t* payload, unsigned int length) {
  char text[80];
  if (length >= sizeof(text)) return;
  memcpy(text, payload, length);
  text[length] = '\0';

  Command command;
  if (!parseCommand(text, command)) return;
  if (xQueueSend(inbox, &command, 0) != pdTRUE) ++rejectedCommands; // đầy thì đếm, không chờ
}
```

Dùng hàng đợi có nhiều chỗ thay vì một biến duy nhất, vì hai lệnh đến sát nhau sẽ ghi đè lên nhau.

## 4. Lệnh có mã, và chỉ chạy một lần

Mỗi lệnh có dạng `a81f heater on`, với phần đầu là mã lệnh:

```cpp
struct Command {
  char id[16];
  char name[16];
  char value[32];
};

bool parseCommand(const char* text, Command& out) {
  char extra;
  return sscanf(text, "%15s %15s %31s %c", out.id, out.name, out.value, &extra) == 3;
}

class RecentIds {
 public:
  bool addIfNew(const char* id) {
    for (const auto& seen : ids_) {
      if (strcmp(seen, id) == 0) return false;
    }
    strncpy(ids_[next_], id, sizeof(ids_[0]) - 1);
    next_ = (next_ + 1) % kSize;
    return true;
  }

 private:
  static constexpr size_t kSize = 8;
  char ids_[kSize][16] = {};
  size_t next_ = 0;
};
```

Giới hạn độ dài trong `sscanf` ngăn một tin nhắn dài ghi tràn bộ nhớ. Lệnh sai định dạng bị từ chối, không đoán ý.

`RecentIds` bỏ qua lệnh đến hai lần. Lệnh nên mô tả **trạng thái mong muốn**, như "bật", thay vì "đảo trạng thái". Bật hai lần vẫn là bật.

Danh sách này nằm trong RAM. Với lệnh không được phép lặp lại sau khi mất điện, cần lưu mã cuối cùng xuống flash.

## 5. Nói chuyện với module SIM

Module SIM nhận lệnh AT qua cổng nối tiếp. Cách làm phổ biến là gửi lệnh rồi `delay(5000)`. Cách này vừa chậm khi mạng tốt, vừa sai khi mạng xấu, vì không ai biết lệnh có thành công không.

```cpp
enum class AtState { Idle, Waiting, Ok, Error, Timeout };

class AtRequest {
 public:
  void begin(uint32_t now, uint32_t timeoutMs) {
    state_ = AtState::Waiting;
    startedAt_ = now;
    timeout_ = timeoutMs;
  }

  // Trả về false nếu dòng này không thuộc về lệnh đang chờ.
  bool onLine(const char* line) {
    if (state_ != AtState::Waiting) return false;
    if (strcmp(line, "OK") == 0) state_ = AtState::Ok;
    else if (strcmp(line, "ERROR") == 0 || strncmp(line, "+CMS ERROR", 10) == 0) state_ = AtState::Error;
    else return false;
    return true;
  }

  AtState poll(uint32_t now) {
    if (state_ == AtState::Waiting && now - startedAt_ >= timeout_) state_ = AtState::Timeout;
    return state_;
  }

 private:
  AtState state_ = AtState::Idle;
  uint32_t startedAt_ = 0;
  uint32_t timeout_ = 0;
};
```

Thời gian chờ phụ thuộc từng lệnh. Lệnh kiểm tra module trả lời trong chưa đầy một giây, còn gửi SMS có thể mất hàng chục giây.

Module còn gửi những dòng **không ai hỏi**, như `+CMT` khi có tin nhắn đến. Chúng có thể xuất hiện ngay giữa lúc ta đang chờ kết quả của lệnh khác. Khi `onLine` trả về `false`, dòng đó phải được chuyển cho bộ xử lý tin đến, không được vứt đi.

Gửi SMS có thêm một bước: chờ dấu nhắc `>` rồi mới gửi nội dung. Dấu này không có ký tự xuống dòng, nên bộ đọc theo dòng cần xử lý riêng.

## 6. "Đã gửi" chưa phải là "đã làm"

Có bốn mốc khác nhau:

1. Mạng di động đã nhận tin.
2. Trạm phụ đã nhận lệnh.
3. Trạm phụ đã đóng rơ-le.
4. Bộ sấy **thật sự nóng lên**.

Chỉ mốc thứ tư là điều người dùng quan tâm. Trạm phụ nên đọc lại cảm biến dòng điện hoặc nhiệt độ, rồi trả lời kèm mã lệnh: `a81f ok` hoặc `a81f failed no_current`.

Cảm biến phản hồi phải phân biệt được **cả hai** trạng thái. Nếu chỉ báo "đang bật", ta không thể chứng minh nó đã tắt.

## 7. Đổi cấu hình mà không mất thiết bị

Đổi wifi từ xa rất tiện, cho đến khi gõ sai một ký tự và thiết bị biến mất.

**Ghi file an toàn.** Đừng xóa file cũ rồi mới ghi file mới, vì mất điện ở giữa sẽ mất cả hai:

```cpp
bool saveConfig(const String& json) {
  File file = LittleFS.open("/config.tmp", "w");
  if (!file) return false;
  const bool written = file.print(json) == json.length();
  file.close();

  if (!written) {
    LittleFS.remove("/config.tmp");
    return false;
  }
  return LittleFS.rename("/config.tmp", "/config.json"); // file cũ còn nguyên tới bước này
}
```

**Dùng thử trước khi giữ.** Cấu hình mới phải tự chứng minh rằng nó kết nối được tới server:

```cpp
enum class Verdict { Wait, Keep, RollBack };

class ConfigTrial {
 public:
  explicit ConfigTrial(uint32_t now) : startedAt_(now) {}

  Verdict update(uint32_t now, bool serverReachable) const {
    if (serverReachable) return Verdict::Keep;
    return now - startedAt_ >= kTrialMs ? Verdict::RollBack : Verdict::Wait;
  }

 private:
  static constexpr uint32_t kTrialMs = 120000;
  uint32_t startedAt_;
};
```

Trong hai phút dùng thử, cấu hình cũ vẫn còn. Không liên lạc được thì quay lại. Cờ "đang dùng thử" phải nằm trong flash, để mất điện giữa chừng cũng dẫn tới quay lại cấu hình cũ.

Nên có thêm một lối vào tại chỗ, như phát wifi riêng khi giữ nút bấm 5 giây. Wifi này cần mật khẩu riêng cho từng thiết bị và tự tắt sau vài phút.

## 8. Bộ nhớ và bảo mật

**Phân mảnh bộ nhớ.** Mỗi lần nối chuỗi `String` có thể xin một vùng nhớ mới. Sau nhiều ngày, tổng bộ nhớ trống còn nhiều nhưng không còn vùng liền nào đủ lớn. Hãy theo dõi `ESP.getMaxAllocHeap()` chứ không chỉ `ESP.getFreeHeap()`, và dùng mảng cố định cho code chạy liên tục.

**TLS cần nhiều RAM.** Bắt tay TLS cần hàng chục KB vùng nhớ liền, và đó là lý do nhiều dự án bỏ TLS. Thứ tự nên thử là: chỉ mở một kết nối TLS tại một thời điểm, dùng chung một kết nối, giảm kích thước bộ đệm, rồi chọn chip nhiều RAM hơn.

**TLS phải kiểm tra chứng chỉ.** Bỏ qua bước đó thì dữ liệu vẫn được mã hóa, nhưng không biết đang nói chuyện với ai.

**Số điện thoại gửi không phải là chữ ký.** Số người gửi SMS có thể bị giả mạo. Lệnh quan trọng cần mã xác thực, ví dụ HMAC kèm bộ đếm.

**Không in mật khẩu ra cổng nối tiếp**, và mỗi thiết bị nên có tài khoản riêng để thu hồi được từng cái.

## 9. Những kịch bản cần kiểm thử

| Kịch bản | Kết quả mong đợi |
|---|---|
| Hai lệnh đến liên tiếp | Cả hai được xử lý |
| Cùng một lệnh đến hai lần | Chỉ chạy một lần |
| Tin nhắn đến khi đang chờ lệnh AT | Không bị mất |
| Module SIM không trả lời | Hết giờ, thiết bị vẫn hoạt động |
| Mất điện khi đang lưu cấu hình | Khởi động bằng cấu hình cũ hoặc mới, không bao giờ rỗng |
| Cấu hình wifi sai | Tự quay lại sau hai phút |

## 10. Ưu và nhược điểm

**Ưu điểm:** điều khiển được ở nơi sóng yếu, tự hồi phục, ít phải đến tận nơi.

**Nhược điểm:** SMS chậm, tốn phí, không bảo đảm. Nhiều bước trung gian nên khó tìm lỗi nếu lệnh không có mã theo dõi.

Nếu cần gửi số liệu thường xuyên từ nơi xa, hãy xem LoRaWAN hoặc NB-IoT trước.

## Tóm lại

1. Callback chỉ xếp hàng, không làm việc nặng.
2. Mỗi lệnh có mã và chạy lại vẫn an toàn.
3. Chờ kết quả thật thay vì `delay`.
4. Chỉ báo thành công khi có phản hồi từ cảm biến.
5. Cấu hình mới phải tự chứng minh trước khi thay cấu hình cũ.
