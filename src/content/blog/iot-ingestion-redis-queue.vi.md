---
title: "Thiết kế đường nhận dữ liệu IoT không mất, không trùng với Redis Streams và MongoDB"
date: "2026-12-22"
description: "Cách tách việc nhận khỏi việc lưu trữ, chỉ xác nhận khi dữ liệu đã an toàn, xử lý gửi lại và giữ hệ thống ổn định khi database gặp sự cố."
tags: ["Node.js", "Redis", "MongoDB", "IoT", "System Design"]
---

> Bài viết trình bày một thiết kế tham khảo cho bài toán phổ biến trong IoT. Kịch bản, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Giả sử ta có 2.000 cảm biến môi trường. Mỗi cảm biến gửi nhiệt độ và độ ẩm mỗi phút một lần. Tính trung bình, server nhận khoảng 33 số đo mỗi giây.

Con số này không lớn. Cái khó nằm ở những lúc bất thường:

- Database chậm hoặc ngừng hoạt động.
- Mạng vừa khôi phục, hàng nghìn thiết bị gửi lại cùng lúc.
- Server đã lưu số đo nhưng phản hồi bị mất trên đường về, nên thiết bị gửi lại.
- Worker dừng đột ngột khi đang ghi dở.

Từ đó, tôi đặt ra bốn yêu cầu:

1. Database chậm không được làm thiết bị phải chờ.
2. Chỉ báo "đã nhận" khi dữ liệu thật sự đã vào bộ đệm.
3. Gửi lại nhiều lần vẫn chỉ có một bản ghi.
4. Khi quá tải, hệ thống từ chối rõ ràng, không âm thầm bỏ dữ liệu.

## 2. Vì sao không ghi thẳng vào database?

Cách đơn giản nhất là nhận request, ghi vào MongoDB rồi trả kết quả. Với hệ thống nhỏ, cách này hoàn toàn hợp lý.

Vấn đề là thiết bị phải chờ database. Khi database chậm, request bị timeout và thiết bị gửi lại. Lượng request tăng lên đúng lúc database đang yếu nhất.

Một bộ đệm ở giữa sẽ cắt vòng lặp này.

## 3. Kiến trúc

```text
[Cảm biến]
    │  HTTPS, gửi lại nếu chưa được xác nhận
    ▼
[API nhận dữ liệu] ── xác thực, kiểm tra dữ liệu
    │  XADD
    ▼
[Redis Stream] ────── bộ đệm có giới hạn
    │  XREADGROUP
    ▼
[Worker] ──────────── ghi theo lô, xong mới XACK
    │         └─────▶ [Dead-letter stream] dữ liệu không ghi được
    ▼
[MongoDB] ─────────── unique index chống trùng
```

API chỉ xác thực, kiểm tra và đưa dữ liệu vào Redis Stream. Worker ghi xuống MongoDB theo tốc độ của riêng nó.

Tôi chọn Streams thay vì Redis List vì Streams có sẵn cơ chế xác nhận. Một bản ghi đã giao cho worker vẫn nằm trong danh sách chờ cho tới khi worker gọi `XACK`. Nếu worker dừng, worker khác có thể nhận lại bản ghi đó.

## 4. API: chỉ xác nhận khi đã nhận

```js
app.post('/readings', authenticateDevice, async (req, res) => {
  const reading = parseReading(req.body);
  if (!reading) return res.status(400).json({ error: 'invalid_reading' });

  try {
    if (await redis.xlen(STREAM) >= STREAM_CAPACITY) {
      return res.set('Retry-After', '30').status(503).json({ error: 'busy' });
    }

    // deviceId lấy từ danh tính đã xác thực, không lấy từ body
    const payload = JSON.stringify({ ...reading, deviceId: req.device.id });
    await redis.xadd(STREAM, '*', 'payload', payload);

    return res.status(202).json({ status: 'accepted' });
  } catch {
    return res.set('Retry-After', '30').status(503).json({ error: 'unavailable' });
  }
});
```

Mã trạng thái ở đây là một cam kết với thiết bị:

| Phản hồi | Ý nghĩa | Thiết bị nên làm gì |
|---|---|---|
| `202` | Dữ liệu đã vào bộ đệm | Xóa bản lưu tạm |
| `400` | Dữ liệu sai định dạng | Không gửi lại, ghi log |
| `503`, timeout | Chưa chắc đã nhận | Giữ lại, gửi lại sau |

Nếu server trả thành công trong khi đã bỏ dữ liệu, thiết bị không có cách nào biết để gửi lại. Vì vậy, từ chối rõ ràng luôn tốt hơn một lời xác nhận sai.

Kết nối Redis của API cần có timeout ngắn và không xếp lệnh chờ khi mất kết nối. Nếu không, request vẫn bị treo dù code đã có `try/catch`.

Bước kiểm tra `XLEN` rồi mới `XADD` không phải một thao tác nguyên tử, nên stream có thể vượt giới hạn một chút khi nhiều request đến cùng lúc. Với một ngưỡng an toàn thì điều này chấp nhận được, miễn là bộ nhớ còn khoảng dư.

## 5. Chống trùng bằng mã số đo

Timeout không có nghĩa là thất bại. Có thể server đã nhận nhưng phản hồi bị mất, nên thiết bị buộc phải gửi lại và dữ liệu trùng là chuyện bình thường.

Thiết bị tạo `readingId` cho mỗi số đo và **giữ nguyên mã đó khi gửi lại**. MongoDB đảm bảo mỗi cặp thiết bị và mã chỉ có một bản ghi:

```js
await readings.createIndex({ deviceId: 1, readingId: 1 }, { unique: true });
```

Worker ghi bằng upsert với `$setOnInsert`. Nếu bản ghi đã có, lệnh này không thay đổi gì:

```js
const toUpsert = ({ deviceId, readingId, measuredAt, ...values }) => ({
  updateOne: {
    filter: { deviceId, readingId },
    update: {
      $setOnInsert: { ...values, measuredAt: new Date(measuredAt), storedAt: new Date() },
    },
    upsert: true,
  },
});
```

Tôi lưu cả `measuredAt` và `storedAt`. Khi thiết bị mất mạng rồi gửi bù, hai mốc này có thể lệch nhau nhiều giờ, và biểu đồ phải dựa trên thời điểm đo.

Một lưu ý: time-series collection của MongoDB không hỗ trợ unique index. Nếu dùng loại collection đó, cần chống trùng bằng cách khác.

## 6. Worker: ghi xong mới xác nhận

Không phải lỗi nào cũng nên xử lý giống nhau:

- **Lỗi hạ tầng**, như mất kết nối database: dữ liệu không có lỗi, cần chờ và thử lại.
- **Lỗi dữ liệu**, như vi phạm schema: thử lại bao nhiêu lần cũng vô ích, cần tách riêng.

Nếu chỉ đếm số lần thử rồi loại bỏ, một sự cố database kéo dài sẽ làm mất cả dữ liệu tốt.

```js
const DUPLICATE_KEY = 11000;
const VALIDATION_FAILED = 121;

// Trả về vị trí các bản ghi hỏng. Lỗi tạm thời được ném ra để thử lại.
async function storeBatch(batch) {
  try {
    await readings.bulkWrite(batch.map(toUpsert), { ordered: false });
    return [];
  } catch (err) {
    const errors = [].concat(err.writeErrors ?? []);
    const known = errors.every((e) => [DUPLICATE_KEY, VALIDATION_FAILED].includes(e.code));
    if (errors.length === 0 || !known) throw err;

    return errors.filter((e) => e.code === VALIDATION_FAILED).map((e) => e.index);
  }
}
```

`ordered: false` giúp một bản ghi lỗi không chặn phần còn lại của lô. Lỗi trùng khóa được coi là thành công vì dữ liệu đã có trong database.

```js
async function handle(entries) {
  const ids = entries.map(([id]) => id);
  const batch = entries.map(([, fields]) => JSON.parse(fields[1]));

  // Thử lại với thời gian chờ tăng dần, có giới hạn và độ lệch ngẫu nhiên
  const rejected = await retryWithBackoff(() => storeBatch(batch));

  const tx = redis.multi();
  for (const i of rejected) {
    tx.xadd(DEAD_LETTER, '*', 'payload', JSON.stringify(batch[i]));
  }
  tx.xack(STREAM, GROUP, ...ids);
  tx.xdel(STREAM, ...ids);
  await tx.exec();
}
```

Thứ tự là điểm quan trọng nhất: **ghi vào MongoDB trước, `XACK` sau**. Nếu worker dừng giữa hai bước, lô đó sẽ được xử lý lại, và unique index loại bỏ phần trùng.

`XACK` không xóa dữ liệu khỏi stream, nên cần thêm `XDEL`. Cách này phù hợp khi stream chỉ có một consumer group. Nếu có nhiều nhóm cùng đọc, phải chờ tất cả xử lý xong mới được xóa.

Vòng lặp chính ưu tiên nhận lại các bản ghi bị bỏ dở, sau đó mới đọc bản ghi mới:

```js
while (running) {
  const [, abandoned] = await redis.xautoclaim(
    STREAM, GROUP, CONSUMER, CLAIM_IDLE_MS, '0-0', 'COUNT', BATCH_SIZE
  );
  if (abandoned.length) {
    await handle(abandoned);
    continue;
  }

  const result = await redis.xreadgroup(
    'GROUP', GROUP, CONSUMER, 'COUNT', BATCH_SIZE, 'BLOCK', 5000, 'STREAMS', STREAM, '>'
  );
  if (result) await handle(result[0][1]);
}
```

Lệnh `XREADGROUP` với `BLOCK` giữ kết nối trong lúc chờ, vì vậy worker cần kết nối Redis riêng.

## 7. Bộ đệm cần lớn bao nhiêu?

Kích thước bộ đệm nên xuất phát từ câu hỏi: *ta muốn chịu được database ngừng trong bao lâu?*

| Đại lượng | Cách tính với số liệu giả định |
|---|---|
| Tốc độ vào | 2.000 ÷ 60 ≈ **33 số đo/giây** |
| Database ngừng 2 giờ | 2.000 × 120 = **240.000 số đo** |
| Bộ nhớ, giả sử 500 byte mỗi số đo | 240.000 × 500 ≈ **120 MB** |
| Thời gian xử lý hết, nếu worker ghi 500 số đo/giây | 240.000 ÷ (500 − 33) ≈ **8,6 phút** |

Dòng cuối thường bị bỏ quên. Worker chỉ vừa kịp tốc độ vào thì sẽ không bao giờ xử lý hết phần tồn đọng. Các con số như 500 byte hay 500 số đo mỗi giây phải được đo trên hệ thống thật.

## 8. "Không mất" trong phạm vi nào?

Không thiết kế nào đảm bảo tuyệt đối, nên cần nói rõ giới hạn:

- **Redis có thể mất dữ liệu vừa nhận.** Với AOF ở chế độ `everysec`, một sự cố có thể làm mất khoảng một giây dữ liệu đã xác nhận. Chế độ `always` an toàn hơn nhưng chậm hơn.
- **Redis không được tự xóa dữ liệu.** Chính sách bộ nhớ nên là `noeviction`, để lệnh ghi báo lỗi khi hết bộ nhớ.
- **Thiết bị có bộ nhớ hữu hạn.** Mất kết nối quá lâu thì số đo cũ vẫn bị ghi đè.

Vì vậy, đây là mô hình **at-least-once kết hợp ghi idempotent**: dữ liệu có thể được xử lý nhiều lần, nhưng kết quả chỉ được lưu một lần.

## 9. Theo dõi và kiểm thử

Các chỉ số tôi ưu tiên:

- **Tuổi của bản ghi cũ nhất trong stream.** Nó cho biết dữ liệu đang trễ bao lâu, dễ hiểu hơn độ dài hàng đợi.
- **Độ dài stream so với giới hạn**, để cảnh báo trước khi phải từ chối.
- **Số phản hồi `503`** và **số bản ghi trong dead-letter stream**.

Luồng bình thường hiếm khi là nơi phát sinh lỗi. Những kịch bản đáng kiểm thử hơn:

| Kịch bản | Kết quả mong đợi |
|---|---|
| Dừng worker sau khi ghi, trước khi `XACK` | Lô được xử lý lại, không trùng |
| Tắt MongoDB vài phút | API vẫn nhận, dữ liệu được ghi bù |
| Gửi cùng một số đo 10 lần | Chỉ có một bản ghi |
| Làm đầy stream | API trả `503`, không trả `202` |
| Gửi một bản ghi vi phạm schema trong lô | Chỉ bản ghi đó vào dead-letter |

## 10. Khi nào không cần thiết kế này?

- **Ít thiết bị, chấp nhận chờ database:** ghi thẳng với unique index là đủ.
- **Nhiều hệ thống cùng đọc hoặc cần phát lại lịch sử dài ngày:** nên cân nhắc Kafka.
- **Cần định tuyến phức tạp giữa nhiều dịch vụ:** RabbitMQ có thể phù hợp hơn.

Redis Streams nằm ở khoảng giữa: có xác nhận và nhận lại dữ liệu, trong khi vận hành vẫn khá đơn giản.

## Tóm lại

1. Tách việc nhận khỏi việc lưu trữ.
2. Chỉ xác nhận khi dữ liệu đã an toàn ở bước tiếp theo.
3. Coi gửi lại là bình thường, và làm cho thao tác ghi idempotent.
4. Phân biệt lỗi hạ tầng với lỗi dữ liệu.
5. Khi quá tải, từ chối rõ ràng và đo được mức độ.

Công nghệ có thể thay đổi, nhưng năm nguyên tắc này vẫn áp dụng được với hầu hết hệ thống nhận dữ liệu.
