---
title: "Điều khiển động cơ an toàn trên ESP32: máy trạng thái, công tắc hành trình và mạng chập chờn"
date: "2026-12-22"
description: "Đảo chiều có thời gian nghỉ, dừng đúng hành trình, phát hiện kẹt và tách phần điều khiển khỏi wifi bằng FreeRTOS."
tags: ["Embedded", "ESP32", "FreeRTOS", "C++", "Motor Control"]
---

> Bài viết trình bày một thiết kế tham khảo. Kịch bản, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một hội trường muốn đóng mở rèm sân khấu bằng điện thoại. Động cơ kéo rèm chạy hai chiều, mỗi đầu có một công tắc hành trình.

Code chạy được chỉ cần vài dòng. Nhưng động cơ là vật thật, và lỗi phần mềm ở đây có thể làm cháy mạch hoặc đứt dây kéo:

- Đang mở mà đổi ngay sang đóng, dòng điện tăng vọt.
- Rèm bị kẹt, công tắc không bao giờ chạm, động cơ cứ chạy.
- Wifi mất đúng lúc rèm đang chạy, chương trình bận kết nối lại và **không nhìn công tắc nữa**.

Lỗi thứ ba đáng sợ nhất, vì mọi thứ hoàn hảo khi thử ở nơi có wifi tốt.

## 2. Phần cứng quyết định trạng thái an toàn

Trước khi viết code, cần trả lời: khi chip chưa chạy, động cơ làm gì?

- **Chân bật mạch công suất phải có điện trở kéo xuống.** Lúc khởi động, chân của ESP32 chưa có mức xác định.
- **Công tắc hành trình nên dùng loại thường đóng.** Bình thường mạch kín, khi chạm hoặc **khi đứt dây** thì mạch hở. Cả hai trường hợp đều khiến động cơ dừng.
- **Cần cầu chì hoặc giới hạn dòng.** Phần mềm không bao giờ được là lớp bảo vệ duy nhất.

Với loại thường mở, dây đứt trông giống hệt "chưa tới cuối hành trình", và rèm sẽ chạy mãi.

## 3. Đọc công tắc cơ khí

Tiếp điểm cơ khí rung vài mili-giây khi chạm. Cách chống rung thông thường là chờ tín hiệu ổn định rồi mới tin.

Với công tắc an toàn, tôi xử lý hai chiều khác nhau:

```cpp
class LimitSwitch {
 public:
  bool update(uint32_t now, bool raw) {
    if (raw) {
      active_ = true; // dừng ngay từ lần chạm đầu tiên
      lastSeen_ = now;
    } else if (now - lastSeen_ >= 30) {
      active_ = false; // chỉ nhả khi đã yên 30 ms
    }
    return active_;
  }

 private:
  bool active_ = false;
  uint32_t lastSeen_ = 0;
};
```

Dừng nhầm vì nhiễu chỉ gây phiền. Dừng muộn có thể gây hỏng. Vì vậy chiều dừng phản ứng ngay, còn chiều nhả mới chờ.

## 4. Máy trạng thái

Điểm mấu chốt là tách **điều người dùng muốn** khỏi **điều động cơ đang làm**. Mọi lệnh chỉ thay đổi mong muốn, và chỉ một hàm duy nhất được quyết định đầu ra:

```cpp
enum class Drive { Stop, Open, Close };
enum class Fault { None, Timeout, BothLimits };

class CurtainController {
 public:
  void request(Drive target) { target_ = target; }

  void clearFault() {
    fault_ = Fault::None;
    target_ = Drive::Stop; // không tự chạy tiếp
  }

  Drive update(uint32_t now, bool openLimit, bool closedLimit) {
    if (openLimit && closedLimit) fault_ = Fault::BothLimits;
    if (output_ != Drive::Stop && now - startedAt_ >= kMaxTravelMs) fault_ = Fault::Timeout;

    if (fault_ != Fault::None) target_ = Drive::Stop;
    if (target_ == Drive::Open && openLimit) target_ = Drive::Stop;
    if (target_ == Drive::Close && closedLimit) target_ = Drive::Stop;

    if (target_ != output_) {
      if (output_ != Drive::Stop) { // luôn dừng trước khi đổi chiều
        output_ = Drive::Stop;
        stoppedAt_ = now;
      } else if (now - stoppedAt_ >= kDeadTimeMs) {
        output_ = target_;
        startedAt_ = now;
      }
    }
    return output_;
  }

  Fault fault() const { return fault_; }

 private:
  static constexpr uint32_t kDeadTimeMs = 400;
  static constexpr uint32_t kMaxTravelMs = 25000;

  Drive target_ = Drive::Stop;
  Drive output_ = Drive::Stop;
  Fault fault_ = Fault::None;
  uint32_t startedAt_ = 0;
  uint32_t stoppedAt_ = 0;
};
```

Các quy tắc an toàn nằm gọn một chỗ:

- **Luôn dừng rồi nghỉ 400 ms trước khi đổi chiều.** Người dùng bấm mở, đóng, mở liên tục cũng không bỏ qua được bước này.
- **Kiểm tra mức của công tắc, không phải lúc nó thay đổi.** Nếu rèm đã nằm ở cuối hành trình trước khi bật nguồn, sẽ không có sự thay đổi nào để bắt.
- **Chạy quá 25 giây là lỗi.** Thời gian này lấy từ hành trình thật đo được, cộng thêm một khoảng dự phòng.
- **Hai công tắc cùng báo là lỗi.** Điều đó không thể xảy ra về mặt cơ khí, nên chắc chắn dây có vấn đề.
- **Có lỗi thì phải có người xác nhận.** Thiết bị không tự chạy lại.

Hàm `update` không gọi `millis()` hay `digitalRead()`. Nhờ vậy, 25 giây kẹt rèm được kiểm thử trong một phần nghìn giây trên máy tính.

## 5. Mạng không được làm chậm động cơ

Nếu để mọi thứ trong `loop()`, một lần kết nối lại wifi có thể chặn chương trình nhiều giây. Trong thời gian đó, công tắc hành trình không ai đọc.

ESP32 có sẵn FreeRTOS, nên tôi cho động cơ một task riêng, ưu tiên cao hơn phần mạng của ứng dụng:

```cpp
QueueHandle_t commands; // tạo bằng xQueueCreate(4, sizeof(Drive))

void motorTask(void*) {
  CurtainController curtain;
  LimitSwitch openLimit, closedLimit;
  TickType_t wake = xTaskGetTickCount();
  esp_task_wdt_add(nullptr); // treo thì khởi động lại

  for (;;) {
    Drive next;
    while (xQueueReceive(commands, &next, 0) == pdTRUE) curtain.request(next);

    const uint32_t now = millis();
    const bool open = openLimit.update(now, digitalRead(OPEN_LIMIT_PIN) == HIGH);
    const bool closed = closedLimit.update(now, digitalRead(CLOSED_LIMIT_PIN) == HIGH);
    applyDrive(curtain.update(now, open, closed));

    esp_task_wdt_reset();
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(10));
  }
}
```

Phần mạng chỉ được **gửi lệnh vào hàng đợi**. Nó không chạm vào chân điều khiển, và cũng không dùng chung biến với task động cơ. MQTT chậm, trang web treo hay wifi mất đều không ảnh hưởng tới việc dừng rèm.

Watchdog là lớp cuối cùng: nếu task này treo quá thời gian cho phép, chip khởi động lại. Khi đó điện trở kéo xuống ở mục 2 giữ động cơ đứng yên.

**Có nên dùng ngắt cho công tắc?** Với rèm chạy chậm, đọc mỗi 10 ms là đủ: ở tốc độ 20 cm/giây, rèm đi thêm 2 mm. Ngắt cần khi tốc độ cao, và phần xử lý trong ngắt phải rất ngắn.

## 6. Một điểm vào cho mọi nguồn lệnh

Rèm có thể nhận lệnh từ nút bấm trên tường, trang web nội bộ và MQTT. Cả ba nên gọi cùng một hàm gửi lệnh.

Đừng để phần MQTT gọi lại hàm xử lý của trang web cho tiện. Hàm đó còn gửi phản hồi HTTP, trong khi lúc này không có trình duyệt nào đang chờ. Lỗi kiểu này khó tìm vì phần động cơ vẫn chạy đúng.

Trên trang web, lệnh điều khiển phải dùng `POST` và cần đăng nhập. Với `GET`, chỉ cần trình duyệt tải trước đường dẫn là rèm có thể chạy.

## 7. Báo đúng trạng thái

"Đã nhận lệnh mở" khác với "đã mở xong". Thiết bị nên báo lần lượt: đã nhận, đang chạy, đã tới nơi, hoặc lỗi kèm nguyên nhân.

Trạng thái "đã tới nơi" phải dựa vào công tắc, không dựa vào thời gian đã trôi qua.

## 8. Những kịch bản cần kiểm thử

| Kịch bản | Kết quả mong đợi |
|---|---|
| Đang mở, bấm đóng | Dừng, nghỉ, rồi mới đóng |
| Mở, đóng, mở thật nhanh | Không bao giờ đổi chiều ngay |
| Đã ở cuối hành trình, bấm mở | Động cơ không chạy |
| Rèm kẹt | Dừng và báo lỗi đúng thời hạn |
| Đứt dây công tắc | Không chạy được về phía đó |
| Rút wifi khi rèm đang chạy | Vẫn dừng đúng chỗ |

Bốn dòng đầu chạy trên máy tính. Hai dòng cuối phải thử trên thiết bị thật, tốt nhất là lúc động cơ chưa nối vào rèm.

## 9. Ưu và nhược điểm

**Ưu điểm:** luật an toàn ở một nơi, kiểm thử nhanh, mạng hỏng không gây hỏng máy.

**Nhược điểm:** nhiều task cần hiểu về đồng bộ và bộ nhớ stack. Với thiết bị không có mạng, một vòng `loop()` không chặn là đủ.

Thiết bị có thể gây thương tích cho người cần nút dừng khẩn cấp cắt điện trực tiếp và phải theo tiêu chuẩn an toàn tương ứng. ESP32 không thay được các lớp bảo vệ đó.

## Tóm lại

1. Mất điện, đứt dây hay treo chip đều phải dẫn tới dừng.
2. Tách mong muốn khỏi đầu ra thực tế.
3. Đọc mức của công tắc, không chỉ bắt sự thay đổi.
4. Luôn có giới hạn thời gian chạy.
5. Phần mạng chỉ gửi yêu cầu, không điều khiển động cơ.
