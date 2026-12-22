---
title: "Thống kê chuỗi thời gian: biểu đồ đẹp vẫn có thể sai"
date: "2026-12-22"
description: "Phân biệt số đo tức thời và chỉ số lũy kế, chia nhóm theo thời gian thực, xử lý dữ liệu thiếu, múi giờ và tổng hợp trước để truy vấn nhanh."
tags: ["MongoDB", "Node.js", "Time Series", "Data", "System Design"]
---

> Bài viết trình bày một thiết kế tham khảo. Kịch bản, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một chuỗi khách sạn có 200 router. Mỗi phút, mỗi router gửi hai con số: **nhiệt độ** hiện tại và **tổng số byte** đã truyền từ khi khởi động.

Người quản lý muốn xem biểu đồ theo giờ, theo ngày và theo năm. Vẽ một đường cong không khó. Khó ở chỗ biểu đồ sai trông cũng mượt mà như biểu đồ đúng, và không có lỗi nào hiện ra để báo cho ta biết.

## 2. Hai loại số liệu

| | Số đo tức thời (gauge) | Chỉ số lũy kế (counter) |
|---|---|---|
| Ví dụ | Nhiệt độ | Tổng số byte |
| Thay đổi | Lên xuống tự do | Chỉ tăng, trừ khi bị đặt lại |
| Câu hỏi hợp lý | Trung bình, thấp nhất, cao nhất | Tăng thêm bao nhiêu |
| Phép tính vô nghĩa | Cộng dồn | Trung bình của chỉ số |

Nhầm hai loại này là lỗi gốc của nhiều biểu đồ sai. "Tổng số byte trung bình trong ngày" tính ra được, nhưng không trả lời câu hỏi nào cả.

## 3. Chia nhóm theo thời gian, không theo số bản ghi

Có một cách làm tắt: thiết bị gửi mỗi phút, vậy cứ 60 bản ghi là một giờ.

Cách này đúng cho tới khi mất dữ liệu. Nếu router mất mạng 30 phút, 60 bản ghi sẽ trải dài 90 phút, và mọi điểm phía sau bị lệch. Đổi chu kỳ gửi cũng làm biểu đồ sai mà không có lỗi nào.

Nhóm phải dựa trên **thời điểm đo**:

```js
const temperatureByHour = ({ deviceId, from, to, timezone }) => [
  { $match: { deviceId, measuredAt: { $gte: from, $lt: to } } },
  {
    $group: {
      _id: { $dateTrunc: { date: '$measuredAt', unit: 'hour', timezone } },
      avg: { $avg: '$temperature' },
      min: { $min: '$temperature' },
      max: { $max: '$temperature' },
      samples: { $sum: 1 },
    },
  },
  { $sort: { _id: 1 } },
];
```

Index `{ deviceId: 1, measuredAt: 1 }` giúp bước `$match` chỉ đọc đúng phần cần thiết.

Tôi trả về cả `min` và `max`. Một đợt nóng 5 phút gần như biến mất trong trung bình theo giờ, nhưng đó lại là điều người vận hành cần thấy.

## 4. Tính lượng tăng của chỉ số lũy kế

Cách tự nhiên là lấy chỉ số cuối ngày trừ chỉ số đầu ngày. Thử với dữ liệu sau:

| | Số đầu tiên | Số cuối cùng | Cuối trừ đầu |
|---|---|---|---|
| Ngày 1 | 100 | 190 | 90 |
| Ngày 2 | 200 | 290 | 90 |

Tổng hai ngày là 180, nhưng chỉ số đã tăng từ 100 lên 290, tức **190**. Mười đơn vị nằm giữa số cuối của ngày 1 và số đầu của ngày 2 đã biến mất.

Cách đúng là cộng chênh lệch giữa **từng cặp số liền nhau**, kể cả cặp nằm vắt qua nửa đêm:

```js
// readings đã sắp theo thời gian, gồm cả bản ghi ngay trước khoảng cần tính
function increasePerBucket(readings, bucketOf, maxGapMs) {
  const buckets = new Map();

  for (let i = 1; i < readings.length; i++) {
    const prev = readings[i - 1];
    const curr = readings[i];
    const wasReset = curr.totalBytes < prev.totalBytes;

    const key = bucketOf(curr.measuredAt);
    const bucket = buckets.get(key) ?? { bytes: 0, resets: 0, gaps: 0 };

    bucket.bytes += wasReset ? curr.totalBytes : curr.totalBytes - prev.totalBytes;
    if (wasReset) bucket.resets += 1;
    if (curr.measuredAt - prev.measuredAt > maxGapMs) bucket.gaps += 1;

    buckets.set(key, bucket);
  }
  return buckets;
}
```

**Khi chỉ số bị đặt lại.** Router khởi động lại thì bộ đếm về 0, và hiệu số sẽ âm. Hàm trên coi giá trị mới là lượng tăng kể từ lúc khởi động. Đây là một ước lượng thấp, vì phần truyền ngay trước khi khởi động lại đã mất.

Đổi số âm thành 0 rồi bỏ qua là cách nguy hiểm: biểu đồ vẫn đẹp, còn sự cố bị giấu đi. Vì vậy hàm trả về số lần đặt lại. Nếu con số này dùng để tính tiền, hãy dừng lại cho người kiểm tra, đừng ước lượng.

**Khi có khoảng trống dài.** Lượng tăng trong lúc mất mạng được dồn vào nhóm của bản ghi đầu tiên sau đó. Tổng vẫn đúng, nhưng sẽ có một cột cao bất thường. `gaps` cho giao diện biết để ghi chú.

## 5. Thiếu dữ liệu không phải là số 0

Nhiệt độ 0 độ và "không có số đo" là hai chuyện khác nhau. Truy vấn nhóm chỉ trả về những giờ có dữ liệu, nên cần bổ sung các giờ còn thiếu:

```js
function fillBuckets(rows, bucketStarts) {
  const byStart = new Map(rows.map((row) => [row._id.getTime(), row]));
  return bucketStarts.map(
    (start) =>
      byStart.get(start.getTime()) ?? { _id: start, avg: null, min: null, max: null, samples: 0 }
  );
}
```

Biểu đồ nên **ngắt đường** ở giá trị `null`, không nối thẳng qua. Đường nối là dữ liệu do ta tự nghĩ ra.

Trường `samples` cho biết độ tin cậy. Một giờ có 6 trên 60 số đo không nên trông giống một giờ đủ dữ liệu.

## 6. Một ngày bắt đầu lúc nào?

Database lưu thời gian theo UTC, còn người dùng sống theo giờ địa phương. Tại Việt Nam, ngày mới bắt đầu lúc 17 giờ UTC của ngày hôm trước. Nếu nhóm theo ngày UTC, toàn bộ hoạt động từ 0 đến 7 giờ sáng sẽ bị tính vào hôm trước.

Ba nguyên tắc tôi áp dụng:

- Lưu bằng UTC.
- Nhóm theo múi giờ của **địa điểm được đo**, dùng tên như `Asia/Ho_Chi_Minh` thay vì một số giờ cố định.
- Dùng khoảng nửa mở `[from, to)`.

Có nơi đổi giờ theo mùa, nên một ngày có thể dài 23 hoặc 25 giờ. Vì vậy không nên tạo mốc ngày bằng cách cộng 24 giờ.

## 7. Trung bình của trung bình

Giờ thứ nhất có 60 số đo, trung bình 30 độ. Giờ thứ hai chỉ có 6 số đo, trung bình 41 độ.

- Trung bình của hai trung bình: 35,5 độ.
- Trung bình thật: (60 × 30 + 6 × 41) ÷ 66 = **31 độ**.

Muốn gộp nhóm nhỏ thành nhóm lớn, hãy lưu **tổng và số lượng**, không lưu trung bình. `min` và `max` gộp được trực tiếp. Phân vị như p95 thì không: không thể tính p95 của ngày từ 24 giá trị p95 theo giờ.

## 8. Tổng hợp trước

200 router gửi mỗi phút tạo ra 288.000 bản ghi mỗi ngày, khoảng 105 triệu mỗi năm. Tổng hợp theo giờ chỉ còn khoảng 1,75 triệu, ít hơn 60 lần.

```js
const rollupHours = ({ from, to }) => [
  { $match: { measuredAt: { $gte: from, $lt: to } } },
  {
    $group: {
      _id: {
        deviceId: '$deviceId',
        hour: { $dateTrunc: { date: '$measuredAt', unit: 'hour' } },
      },
      sum: { $sum: '$temperature' },
      count: { $sum: 1 },
      min: { $min: '$temperature' },
      max: { $max: '$temperature' },
    },
  },
  { $merge: { into: 'temperature_hourly', whenMatched: 'replace', whenNotMatched: 'insert' } },
];
```

`_id` gồm thiết bị và giờ, nên chạy lại sẽ **thay thế** kết quả cũ thay vì cộng thêm. `from` và `to` phải trùng đầu giờ, nếu không một giờ đầy đủ sẽ bị ghi đè bằng một phần dữ liệu.

Dữ liệu đến muộn được xử lý bằng cách tính lại vài giờ gần nhất ở mỗi lần chạy. Bước lọc theo thời gian trên mọi thiết bị cần thêm index trên `measuredAt`.

Nhóm theo giờ UTC có thể gộp thành ngày của Việt Nam vì lệch đúng 7 giờ. Với nơi lệch 5 giờ 30 phút như Ấn Độ, nhóm cơ sở phải là 30 phút hoặc nhỏ hơn.

## 9. Trả về bao nhiêu điểm?

Màn hình điện thoại rộng vài trăm điểm ảnh. Gửi 43.200 số đo cho biểu đồ 30 ngày chỉ làm chậm ứng dụng.

| Khoảng xem | Độ phân giải | Số điểm |
|---|---|---|
| 6 giờ | 1 phút | 360 |
| 7 ngày | 1 giờ | 168 |
| 1 năm | 1 ngày | 365 |

Server nên tự chọn độ phân giải theo khoảng xem và luôn có giới hạn trên. Phản hồi nên ghi rõ độ phân giải và múi giờ đã dùng, để web và mobile hiển thị giống nhau.

## 10. Những kịch bản cần kiểm thử

| Kịch bản | Kết quả mong đợi |
|---|---|
| Mất 30 phút dữ liệu | Các nhóm sau không bị lệch |
| Số đo vắt qua nửa đêm | Tổng các ngày bằng tổng cả kỳ |
| Bộ đếm bị đặt lại | Không có số âm, có đánh dấu |
| Một giờ không có dữ liệu | Trả về `null`, không phải 0 |
| Số đo lúc 0 giờ 30 tại Việt Nam | Thuộc ngày mới |
| Chạy tổng hợp hai lần | Kết quả không đổi |

Kiểm tra hữu ích nhất là một **điều luôn phải đúng**: khi không có lần đặt lại nào, tổng lượng tăng của các nhóm phải bằng chỉ số cuối trừ chỉ số đầu của cả khoảng.

## 11. Ưu và nhược điểm

**Ưu điểm:** số liệu giải thích được, truy vấn dài hạn nhanh, dữ liệu thiếu được thể hiện trung thực.

**Nhược điểm:** thêm tác vụ tổng hợp phải giám sát, thêm dữ liệu dẫn xuất, và số liệu gần nhất có thể còn thay đổi.

Với vài thiết bị và dữ liệu vài tuần, tính trực tiếp là đủ. Khi quy mô lớn hơn, nên cân nhắc time-series collection của MongoDB, TimescaleDB với continuous aggregate, hoặc Prometheus cho số liệu vận hành.

## Tóm lại

1. Xác định số liệu là tức thời hay lũy kế trước khi tính.
2. Chia nhóm theo thời điểm đo.
3. Cộng chênh lệch từng cặp liền nhau, và báo khi bị đặt lại.
4. Thiếu dữ liệu thì nói là thiếu.
5. Lưu tổng và số lượng, đừng lưu trung bình.
6. Tổng hợp trước, và cho phép chạy lại an toàn.
