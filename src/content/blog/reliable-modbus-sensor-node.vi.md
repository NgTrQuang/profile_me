---
title: "Đọc cảm biến Modbus bằng ESP32: từ thanh ghi thô đến số liệu đáng tin"
date: "2026-12-22"
description: "Giải mã float từ thanh ghi, phân biệt lỗi với giá trị thật, lấy mẫu không chặn và giữ dữ liệu khi mất mạng."
tags: ["Embedded", "ESP32", "Modbus", "C++", "IoT"]
---

> Bài viết trình bày một thiết kế tham khảo. Kịch bản, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một kho lạnh có cảm biến nhiệt độ, độ ẩm nối qua RS485. Một board ESP32 đọc cảm biến mỗi phút và gửi về server.

Đọc được con số đầu tiên thường chỉ mất một buổi. Phần còn lại mới khó:

- Nhiệt độ hiện `-1`. Đó là số thật hay mã báo lỗi?
- Mất wifi hai giờ, biểu đồ thủng hai giờ.
- Rút dây cảm biến, cả thiết bị đứng hình.
- Chạy ổn 49 ngày rồi có hành vi lạ.

## 2. RS485 và Modbus trong một phút

RS485 là **lớp điện**: truyền chênh lệch điện áp trên hai dây nên chống nhiễu tốt và đi được xa. Đường dây thường là bán song công, mỗi lúc chỉ một bên nói.

Modbus RTU là **ngôn ngữ** chạy trên đó: thiết bị chủ hỏi, thiết bị có đúng địa chỉ trả lời, cuối mỗi khung là mã CRC.

Khi không đọc được gì, tôi kiểm tra theo thứ tự này:

1. Hai dây A và B có bị đảo không? Có nối đất chung không?
2. Tốc độ, parity, stop bit có khớp không?
3. Địa chỉ thiết bị có đúng không?
4. Đúng loại thanh ghi chưa? *Input* và *holding* là hai vùng khác nhau.
5. Tài liệu đánh số thanh ghi từ 0 hay từ 1?
6. Chân điều khiển hướng có về chế độ nhận kịp lúc không?

## 3. Giải mã số thực

Mỗi thanh ghi Modbus dài 16 bit, còn số thực dài 32 bit nên chiếm hai thanh ghi. Chuẩn Modbus không quy định thanh ghi nào đứng trước, và mỗi hãng làm một kiểu.

```cpp
float decodeFloat(uint16_t first, uint16_t second, bool lowWordFirst) {
  const uint16_t high = lowWordFirst ? second : first;
  const uint16_t low = lowWordFirst ? first : second;
  const uint32_t bits = (uint32_t(high) << 16) | low;

  float value;
  static_assert(sizeof(value) == sizeof(bits), "float must be 32 bits");
  memcpy(&value, &bits, sizeof(value));
  return value;
}
```

Dùng `memcpy` thay vì ép kiểu con trỏ, vì ép kiểu con trỏ vi phạm quy tắc aliasing của C++ và trình biên dịch có thể tối ưu sai.

Cách nhận ra sai thứ tự rất đơn giản: so với màn hình của cảm biến. Nếu màn hình ghi 4,5 mà ta đọc ra một số cực nhỏ hoặc cực lớn, hãy đổi `lowWordFirst`.

## 4. Lỗi không phải là một con số

Trả về `-1` khi đọc lỗi là thói quen nguy hiểm. Trong kho lạnh, -1 °C là nhiệt độ hoàn toàn bình thường.

```cpp
struct Reading {
  bool ok;
  float temperature;
  float humidity;
};

template <typename ReadBlock>
Reading readSensor(ReadBlock readBlock) {
  uint16_t regs[4];

  for (int attempt = 0; attempt < 3; ++attempt) {
    if (!readBlock(0x0000, 4, regs)) continue; // hết giờ hoặc sai CRC

    const float temperature = decodeFloat(regs[0], regs[1], false);
    const float humidity = decodeFloat(regs[2], regs[3], false);
    const bool plausible = temperature > -60 && temperature < 60 &&
                           humidity >= 0 && humidity <= 100; // NaN cũng bị loại
    if (plausible) return {true, temperature, humidity};
  }
  return {false, 0, 0};
}
```

Ba điểm đáng chú ý:

- **`ok` tách riêng khỏi giá trị**, nên không ai nhầm lỗi với số liệu.
- **Đọc cả khối bốn thanh ghi một lần.** Ít lượt hỏi hơn, và nhiệt độ với độ ẩm thuộc cùng một thời điểm.
- **Kiểm tra khoảng hợp lý.** CRC chỉ chứng minh dữ liệu truyền đúng, không chứng minh cảm biến còn tốt.

Ở 9600 baud, mỗi byte mất khoảng 1 ms. Khối bốn thanh ghi cần 8 byte hỏi và 13 byte trả lời, tức khoảng 22 ms chưa kể thời gian cảm biến xử lý.

Nhưng khi cảm biến **không trả lời**, mỗi lần đọc phải chờ hết thời gian timeout. Với timeout 2 giây và 3 lần thử, thiết bị đứng yên 6 giây. Hãy tính trường hợp xấu nhất, đừng chỉ tính trường hợp đẹp.

## 5. Lấy mẫu đúng nhịp

`delay(60000)` làm thiết bị không thể làm việc khác. Tôi hỏi "đã đến lúc chưa" trong mỗi vòng lặp:

```cpp
class Every {
 public:
  explicit Every(uint32_t intervalMs) : interval_(intervalMs) {}

  bool due(uint32_t now) {
    if (uint32_t(now - last_) < interval_) return false; // đúng cả khi millis() tràn
    last_ = now;
    return true;
  }

 private:
  uint32_t interval_;
  uint32_t last_ = 0;
};
```

`millis()` là số 32 bit và quay về 0 sau khoảng **49,7 ngày**. Phép trừ số không dấu `now - last_` vẫn cho kết quả đúng khi điều đó xảy ra. Cách viết `now >= last_ + interval_` thì không.

Lỗi loại này không bao giờ xuất hiện khi thử trong phòng lab, nên phải viết test với giá trị gần tràn số.

## 6. Mất mạng nhưng không mất dữ liệu

Mẫu đo được đưa vào bộ đệm trước, rồi mới gửi đi:

```cpp
template <typename T, size_t Capacity>
class RingBuffer {
 public:
  void push(const T& item) {
    if (count_ == Capacity) { // đầy: bỏ mẫu cũ nhất và ghi nhận
      head_ = (head_ + 1) % Capacity;
      --count_;
      ++dropped_;
    }
    items_[(head_ + count_) % Capacity] = item;
    ++count_;
  }

  bool empty() const { return count_ == 0; }
  const T& front() const { return items_[head_]; }
  void pop() {
    if (count_ == 0) return;
    head_ = (head_ + 1) % Capacity;
    --count_;
  }
  size_t size() const { return count_; }
  uint32_t dropped() const { return dropped_; }

 private:
  T items_[Capacity];
  size_t head_ = 0;
  size_t count_ = 0;
  uint32_t dropped_ = 0;
};
```

```cpp
struct Sample {
  uint32_t sequence;
  uint32_t measuredAt; // giây Unix, lấy từ NTP
  float temperature;
  float humidity;
};

template <typename Buffer, typename Send>
void uploadOne(Buffer& buffer, Send send) {
  if (buffer.empty()) return;
  if (send(buffer.front())) buffer.pop(); // chỉ xóa khi server đã nhận
}
```

Mỗi mẫu mang theo **thời điểm đo** và **số thứ tự**. Server không được dùng giờ nhận làm giờ đo, vì sau khi mạng trở lại, 120 mẫu sẽ về gần như cùng lúc.

Nếu server đã lưu nhưng câu trả lời bị mất, thiết bị sẽ gửi lại. Vì vậy server cần unique index trên mã thiết bị và số thứ tự. Để cặp này không bị lặp sau khi khởi động lại, hãy thêm một mã phiên khởi động, hoặc lưu số thứ tự vào flash theo từng khối.

Bộ đệm trong RAM mất khi mất điện. Cần giữ lâu hơn thì ghi xuống flash, nhưng **theo lô**, vì mỗi vùng flash chỉ chịu được số lần xóa có hạn.

## 7. Ưu tiên chỉ số cộng dồn

Nếu cảm biến có sẵn bộ đếm cộng dồn, như tổng số lần mở cửa, hãy gửi bộ đếm đó thay vì gửi số lần tăng thêm.

Mất vài mẫu cộng dồn, tổng vẫn đúng. Mất một mẫu tăng thêm, tổng sai vĩnh viễn.

Cũng cần chú ý kiểu dữ liệu. Số thực 32 bit chỉ có khoảng 7 chữ số có nghĩa, nên bộ đếm lớn sẽ mất phần lẻ. Còn đưa số thực qua một biến kiểu `int` ở giữa đường thì mất phần lẻ ngay lập tức, không có cảnh báo nào lúc chạy.

## 8. Những kịch bản cần kiểm thử

| Kịch bản | Kết quả mong đợi |
|---|---|
| Rút dây cảm biến | Báo lỗi rõ ràng, thiết bị vẫn hoạt động |
| Lần đọc đầu lỗi, lần hai tốt | Có số liệu đúng |
| Cảm biến trả NaN hoặc 900 °C | Bị loại |
| `millis()` tràn số | Nhịp lấy mẫu không đổi |
| Mất mạng rồi có lại | Gửi đủ, đúng giờ đo |
| Bộ đệm đầy | Bỏ mẫu cũ nhất và đếm số mẫu đã bỏ |

Các đoạn code trên nhận thời gian và hàm đọc từ bên ngoài, nên chạy test được ngay trên máy tính, không cần board.

## 9. Ưu và nhược điểm

**Ưu điểm:** không nhầm lỗi với số liệu, chịu được mất mạng, dễ kiểm thử.

**Nhược điểm:** tốn RAM cho bộ đệm, và cần đồng hồ đúng. Thiết bị chưa đồng bộ được giờ phải đánh dấu mẫu đo là "chưa rõ thời điểm".

## Tóm lại

1. Kiểm tra dây, tốc độ, địa chỉ trước khi nghi ngờ code.
2. Xác nhận thứ tự thanh ghi bằng màn hình cảm biến.
3. Lỗi và giá trị phải tách riêng.
4. Tính thời gian cho trường hợp thiết bị không trả lời.
5. Lưu trước, gửi sau, xóa khi đã được xác nhận.
6. Ưu tiên chỉ số cộng dồn.
