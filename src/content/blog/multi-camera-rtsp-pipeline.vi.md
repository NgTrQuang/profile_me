---
title: "Xử lý nhiều camera RTSP: luôn dùng khung hình mới nhất"
date: "2026-12-22"
description: "Tách đọc và xử lý, chủ động bỏ khung hình cũ, tự kết nối lại và chia đều năng lực suy luận cho nhiều camera."
tags: ["Python", "OpenCV", "RTSP", "Concurrency", "Computer Vision"]
---

> Bài viết trình bày một thiết kế tham khảo. Kịch bản, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một kho hàng có 12 camera nhìn xuống băng chuyền. Phần mềm cần phát hiện thùng hàng bị rách và báo cho nhân viên ngay.

Chạy thử một camera thì mượt. Nối đủ 12 camera thì:

- Hình trên màn hình trễ dần, sau một giờ đã chậm vài phút.
- RAM tăng đều cho đến khi chương trình bị tắt.
- Một camera mất điện, có lại điện nhưng hình không trở lại.
- Camera số 1 được xử lý liên tục, camera số 12 gần như bị bỏ quên.

Cả bốn đều bắt nguồn từ một câu hỏi: **khi hình đến nhanh hơn khả năng xử lý, phần dư đi đâu?**

## 2. Tính ngân sách trước khi viết code

**Dữ liệu hình thô.** Một khung hình 1920 × 1080 có 3 byte mỗi điểm ảnh nặng khoảng 6,2 MB. Mười hai camera ở 25 khung hình/giây tạo ra khoảng **1,9 GB mỗi giây**, và mỗi lần sao chép lại tốn thêm chừng đó băng thông bộ nhớ.

**Năng lực suy luận.** Giả sử model mất 80 ms cho một khung hình. Một bộ xử lý làm được 12,5 khung hình/giây, chia cho 12 camera là khoảng **một lần mỗi giây cho mỗi camera**.

Vậy phần lớn trong 300 khung hình đến mỗi giây chắc chắn phải bỏ. Vấn đề chỉ là bỏ có chủ đích, hay để hàng đợi phình ra rồi sập.

## 3. Dùng luồng phụ cho đúng việc

Nhiều camera phát sẵn hai luồng: luồng chính nét cao và luồng phụ độ phân giải thấp. Với luồng phụ 640 × 360, dữ liệu thô của cả 12 camera còn khoảng 207 MB mỗi giây, **giảm 9 lần**.

| Việc | Nên dùng |
|---|---|
| Hiển thị lưới nhiều camera | Luồng phụ |
| Phát hiện vật thể lớn, ở gần | Luồng phụ, sau khi đã đo thử |
| Vật nhỏ, ở xa, hoặc cần chi tiết | Luồng chính |
| Phóng to một camera | Luồng chính, chỉ khi đang xem |

Luồng phụ không phải lúc nào cũng đủ. Vật thể quá ít điểm ảnh thì model tốt đến đâu cũng khó nhận ra.

## 4. Hộp chứa một khung hình

Với video trực tiếp, khung hình cũ gần như không còn giá trị. Một hàng đợi đang chứa 100 khung hình ở 25 khung hình/giây nghĩa là ta đang xem chuyện của **4 giây trước**.

Thay vì hàng đợi, mỗi camera chỉ có một chỗ chứa. Khung hình mới đè lên khung hình cũ:

```python
import threading


class LatestFrame:
    def __init__(self):
        self._cond = threading.Condition()
        self._item = None
        self.dropped = 0

    def put(self, frame, captured_at):
        with self._cond:
            if self._item is not None:
                self.dropped += 1
            self._item = (frame, captured_at)
            self._cond.notify()

    def take(self, timeout=1.0):
        with self._cond:
            self._cond.wait_for(lambda: self._item is not None, timeout)
            item, self._item = self._item, None
            return item
```

Hai chi tiết đáng chú ý:

- `take` lấy ra và xóa luôn, nên một khung hình không bị xử lý hai lần.
- `dropped` đếm số khung hình đã bỏ. Bỏ là bình thường, nhưng phải đo được.

Cần cẩn thận với **hàng đợi ẩn**. Nhiều thư viện giao diện chuyển tín hiệu giữa các luồng qua hàng đợi sự kiện của riêng chúng. Nếu gửi mọi khung hình qua đó, bộ nhớ vẫn có thể tăng dù phía sau chỉ giữ một khung hình. Cách an toàn hơn là để giao diện tự lấy khung hình mới nhất theo nhịp của nó, ví dụ 10 lần mỗi giây.

## 5. Tự kết nối lại

Camera mất mạng là chuyện hằng ngày. Vòng lặp đọc phải coi đó là một trạng thái bình thường:

```python
import random
import time


def backoff_seconds(failures, rand=random.random):
    base = min(30.0, 2.0 ** min(failures - 1, 5))
    return base * (0.5 + rand() / 2)


def capture_loop(open_capture, slot, stop, on_state,
                 clock=time.monotonic, rand=random.random):
    failures = 0
    while not stop.is_set():
        capture = None
        online = False
        try:
            capture = open_capture()
            while not stop.is_set():
                ok, frame = capture.read()
                if not ok:
                    raise ConnectionError("camera returned no frame")
                if not online:
                    online, failures = True, 0
                    on_state("online", None)
                slot.put(frame, clock())
        except Exception as error:
            on_state("offline", str(error))
        finally:
            if capture is not None:
                capture.release()
        failures += 1
        stop.wait(backoff_seconds(failures, rand))
```

- **Chờ tăng dần:** 1, 2, 4, 8 rồi tối đa 30 giây, để không dồn dập vào một camera đang khởi động.
- **Thêm ngẫu nhiên:** khi cả tủ mạng mất điện, 12 camera sẽ không kết nối lại đúng cùng một lúc.
- **Dùng `stop.wait` thay cho `sleep`:** bấm tắt là dừng ngay, không phải đợi hết 30 giây.
- **Luôn `release` trong `finally`:** nếu không, mỗi lần rớt mạng sẽ rò rỉ một kết nối.

Hàm mở camera cần có thời gian chờ. Không có nó, `read()` có thể đứng rất lâu mà không báo lỗi:

```python
import cv2


def open_rtsp(url):
    capture = cv2.VideoCapture(url, cv2.CAP_FFMPEG, [
        cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 5000,
        cv2.CAP_PROP_READ_TIMEOUT_MSEC, 5000,
    ])
    if not capture.isOpened():
        capture.release()
        raise ConnectionError("cannot open camera")
    return capture
```

Đừng ghi địa chỉ RTSP vào log, vì nó thường chứa cả tài khoản và mật khẩu của camera.

## 6. Chia lượt công bằng

Khi 12 camera cùng tranh một model, dùng một khóa chung thì không ai bảo đảm thứ tự. Một bộ chia lượt đơn giản sẽ rõ ràng hơn:

```python
class FairScheduler:
    def __init__(self, slots, min_interval=0.5, max_age=1.0):
        self.slots = slots
        self.ids = list(slots)
        self.min_interval = min_interval
        self.max_age = max_age
        self.start = 0
        self.last_run = {}

    def pick(self, now):
        for step in range(len(self.ids)):
            index = (self.start + step) % len(self.ids)
            camera_id = self.ids[index]
            last = self.last_run.get(camera_id, float("-inf"))
            if now - last < self.min_interval:
                continue
            item = self.slots[camera_id].take(timeout=0)
            if item is None:
                continue
            frame, captured_at = item
            if now - captured_at > self.max_age:
                continue
            self.start = (index + 1) % len(self.ids)
            self.last_run[camera_id] = now
            return camera_id, frame, captured_at
        return None
```

Bộ chia lượt nhớ camera vừa phục vụ và lần sau bắt đầu từ camera kế tiếp. Nó cũng bỏ khung hình quá cũ, vì cảnh báo về một thùng hàng đã đi qua từ lâu không giúp được ai.

Thời gian ở đây lấy từ đồng hồ đơn điệu (`time.monotonic`), không bị ảnh hưởng khi máy chỉnh giờ. Riêng thời điểm lưu vào database thì dùng giờ UTC.

## 7. TCP hay UDP?

| | TCP | UDP |
|---|---|---|
| Mất gói | Gửi lại, hình nguyên vẹn | Hình có thể vỡ |
| Độ trễ khi mạng xấu | Tăng dần | Thấp hơn |
| Đi qua tường lửa | Dễ hơn | Khó hơn |

Để phân tích hình ảnh, tôi thường bắt đầu với TCP, vì một khung hình vỡ có thể tạo ra kết quả sai.

Các tùy chọn giảm bộ đệm của FFmpeg giúp bớt trễ, nhưng giảm quá tay có thể khiến luồng không mở được. Hãy đổi từng tùy chọn và đo trên đúng loại camera sẽ dùng.

## 8. Cần theo dõi những gì?

Với mỗi camera:

- Tuổi của khung hình lúc bắt đầu xử lý.
- Số lần được xử lý mỗi giây.
- Số khung hình đã bỏ.
- Số lần kết nối lại và lần cuối có hình.

**Tuổi khung hình** là chỉ số quan trọng nhất. Nếu nó tăng dần, ở đâu đó đang có một hàng đợi mà ta chưa biết.

## 9. Ưu và nhược điểm

**Ưu điểm:** bộ nhớ có giới hạn, độ trễ ổn định, một camera hỏng không kéo theo camera khác.

**Nhược điểm:** có thể bỏ lỡ sự việc chỉ diễn ra trong một khoảnh khắc. Nếu yêu cầu là không được bỏ sót, phải ghi hình lại rồi xử lý sau, hoặc tăng phần cứng. Không thiết kế nào vừa xử lý mọi khung hình, vừa tức thời, trên một máy không đủ sức.

## Tóm lại

1. Tính ngân sách trước: dữ liệu vào và năng lực xử lý.
2. Với hình trực tiếp, mới nhất quan trọng hơn đầy đủ.
3. Bỏ khung hình có chủ đích và đếm số lần bỏ.
4. Coi mất kết nối là chuyện bình thường.
5. Chia lượt công bằng giữa các camera.
6. Đo tuổi của khung hình, không chỉ đo số khung hình mỗi giây.
