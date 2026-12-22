---
title: "Điều khiển thiết bị từ xa qua MQTT: gửi lệnh thành công chưa phải là thiết bị đã làm"
date: "2026-12-22"
description: "Tách trạng thái mong muốn khỏi trạng thái thực tế, theo dõi vòng đời của lệnh, chống thực hiện hai lần và biết thiết bị nào đang mất kết nối."
tags: ["MQTT", "IoT", "Node.js", "MongoDB", "System Design"]
---

> Bài viết trình bày một thiết kế tham khảo. Kịch bản, tên topic, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một nhà kính có 500 van tưới điều khiển từ xa. Người vận hành bấm "Mở van" trên điện thoại, và giao diện báo "Đã mở".

Nhưng van đã mở thật chưa? Có ít nhất bốn khả năng:

- Lệnh chưa rời khỏi server.
- Lệnh đã tới broker, nhưng thiết bị đang mất mạng.
- Thiết bị đã nhận, nhưng van bị kẹt.
- Van đã mở, nhưng phản hồi bị mất trên đường về.

Nếu server ghi "đã mở" ngay sau khi gửi, cả bốn trường hợp trông giống hệt nhau. Với phần mềm điều khiển vật thể thật, đây là sai lệch nguy hiểm.

## 2. Vì sao chọn MQTT cho chiều điều khiển?

Thiết bị thường nằm sau router hoặc mạng di động, nên server không thể chủ động mở kết nối tới chúng. Với MQTT, thiết bị kết nối ra ngoài tới broker và giữ kết nối đó. Server chỉ cần publish, broker sẽ chuyển lệnh xuống.

| Cách làm | Phù hợp khi |
|---|---|
| Thiết bị hỏi server định kỳ qua HTTP | Lệnh không gấp, thiết bị ngủ phần lớn thời gian |
| MQTT | Cần phản hồi nhanh, nhiều thiết bị, mạng không ổn định |
| WebSocket | Đã có sẵn hạ tầng, chấp nhận tự xây phần định tuyến và xác nhận |

Một hệ thống không bắt buộc dùng một giao thức cho cả hai chiều. Gửi số đo qua HTTP và nhận lệnh qua MQTT là một kết hợp hợp lý, vì hai chiều có nhu cầu khác nhau.

## 3. Tách mong muốn khỏi thực tế

Ý tưởng quan trọng nhất là lưu hai trạng thái riêng:

- **Mong muốn (desired):** người dùng yêu cầu điều gì.
- **Thực tế (reported):** thiết bị báo nó đang ở trạng thái nào.

```text
[Người dùng] ──▶ [API] ── lưu lệnh ──▶ [MongoDB]
                   │                      ▲
                   │ publish              │ cập nhật trạng thái thực tế
                   ▼                      │
               [Broker] ◀── xác nhận ── [Thiết bị]
                   └────────── lệnh ─────▶
```

Chỉ thiết bị mới được thay đổi trạng thái thực tế. Mỗi lệnh có vòng đời riêng:

```text
pending ──▶ sent ──▶ acked
   │          ├────▶ failed
   └──────────┴────▶ expired
```

Giao diện nhờ đó nói đúng sự thật: "Đang gửi", "Đã mở", "Thiết bị báo lỗi" hoặc "Thiết bị không phản hồi".

## 4. Gửi lệnh

```js
async function requestState({ deviceId, desired, userId }) {
  const now = Date.now();
  const command = {
    _id: randomUUID(),
    deviceId,
    desired,
    requestedBy: userId,
    status: 'pending',
    createdAt: new Date(now),
    expiresAt: new Date(now + COMMAND_TTL_MS),
  };

  await commands.insertOne(command); // lưu trước, gửi sau
  await publishCommand(command).catch(() => {}); // lỗi thì tác vụ nền sẽ gửi lại
  return command._id;
}

async function publishCommand({ _id, deviceId, desired, expiresAt }) {
  const secondsLeft = Math.floor((expiresAt - Date.now()) / 1000);
  if (secondsLeft <= 0) return;

  await mqtt.publishAsync(
    `greenhouse/${deviceId}/commands`,
    JSON.stringify({ commandId: _id, desired }),
    { qos: 1, retain: false, properties: { messageExpiryInterval: secondsLeft } }
  );
  await commands.updateOne({ _id, status: 'pending' }, { $set: { status: 'sent' } });
}
```

Bốn chi tiết đáng chú ý:

**Lưu trước khi gửi.** Nếu server dừng giữa chừng, lệnh vẫn còn ở trạng thái `pending` để tác vụ nền gửi lại.

**Lệnh có hạn dùng.** Lệnh mở van từ ba giờ trước không nên chạy khi thiết bị vừa có mạng lại. `messageExpiryInterval` của MQTT 5 cho phép broker tự bỏ message quá hạn.

**Không retain lệnh.** Broker gửi lại retained message mỗi lần thiết bị đăng ký topic, nên một lệnh cũ có thể chạy lại sau khi khởi động.

**Cập nhật có điều kiện.** Xác nhận có thể về trước khi server kịp ghi `sent`. Điều kiện `status: 'pending'` ngăn việc ghi đè `acked` bằng `sent`.

## 5. QoS 1 không có nghĩa là đã thực hiện

| QoS | Đảm bảo giữa client và broker |
|---|---|
| 0 | Gửi tối đa một lần, có thể mất |
| 1 | Gửi ít nhất một lần, có thể trùng |
| 2 | Đúng một lần, tốn thêm lượt trao đổi |

Khi publish với QoS 1, `PUBACK` chỉ cho biết **broker** đã nhận. Nó không nói gì về thiết bị, càng không nói gì về cái van. Vì vậy vẫn cần xác nhận ở tầng ứng dụng.

Tôi chọn QoS 1 và làm cho lệnh idempotent. QoS 2 cũng không giải quyết trường hợp thiết bị khởi động lại ngay sau khi mở van.

Cách đơn giản nhất để idempotent là mô tả **trạng thái đích**, không mô tả hành động:

- `{"valve": "open"}` nhận hai lần, van vẫn mở.
- `"toggle"` nhận hai lần, van quay về trạng thái ban đầu.

## 6. Nhận xác nhận

```js
async function handleAck(deviceId, ack) {
  const { commandId, ok, state, stateVersion, reason } = ack;

  await commands.updateOne(
    { _id: commandId, deviceId, status: { $in: ['pending', 'sent'] } },
    { $set: { status: ok ? 'acked' : 'failed', reason: reason ?? null, finishedAt: new Date() } }
  );

  // Chỉ nhận trạng thái mới hơn trạng thái đang lưu
  await devices.updateOne(
    { _id: deviceId, stateVersion: { $lt: stateVersion } },
    { $set: { reported: state, stateVersion, reportedAt: new Date() } }
  );
}
```

`stateVersion` là số tăng dần do thiết bị lưu trong bộ nhớ bền. Nó giúp server bỏ qua message cũ đến muộn.

Hai lệnh cập nhật được tách riêng có chủ đích. Một xác nhận đến trễ không làm sống lại lệnh đã hết hạn, nhưng trạng thái thực tế của van vẫn phải được ghi nhận.

Lệnh không được xác nhận sẽ do một tác vụ định kỳ đóng lại:

```js
const expireCommands = () =>
  commands.updateMany(
    { status: { $in: ['pending', 'sent'] }, expiresAt: { $lte: new Date() } },
    { $set: { status: 'expired', finishedAt: new Date() } }
  );
```

`expired` nghĩa là **không biết kết quả**, không phải "chưa thực hiện". Giao diện nên hiển thị đúng như vậy.

## 7. Thiết bị có đang online không?

MQTT có sẵn **Last Will**: thiết bị đăng ký trước một message, và broker sẽ phát message đó khi kết nối mất bất thường.

- Khi kết nối: publish `online` với `retain: true`.
- Last Will: `offline` với `retain: true`.

Broker không phát hiện mất mạng ngay lập tức. Nó chờ khoảng 1,5 lần keep-alive. Với keep-alive 60 giây, giao diện có thể báo "online" sai trong khoảng 90 giây.

Vì vậy tôi lưu thêm `lastSeenAt` và luôn hiển thị nó. "Liên lạc lần cuối 2 phút trước" hữu ích hơn một chấm xanh không rõ độ tin cậy.

## 8. An toàn khi mất liên lạc

Giả sử van được mở để tưới 10 phút, rồi mạng mất ở phút thứ 5. Nếu việc đóng van phụ thuộc vào một lệnh khác từ server, nước sẽ chảy mãi.

Nguyên tắc: **điều kiện dừng phải nằm trên thiết bị.** Lệnh nên là "mở, tối đa 10 phút", và thiết bị tự đếm giờ. Server là nơi điều phối, không phải lớp an toàn cuối cùng.

Phần truy cập cũng cần rõ ràng từ đầu:

- Mỗi thiết bị có danh tính riêng và có thể thu hồi.
- Kết nối dùng TLS.
- Broker chỉ cho thiết bị đọc và ghi trên topic của chính nó.
- API kiểm tra người dùng có quyền với thiết bị trước khi tạo lệnh.

## 9. Những kịch bản cần kiểm thử

| Kịch bản | Kết quả mong đợi |
|---|---|
| Thiết bị mất mạng, lệnh hết hạn, có mạng lại | Lệnh không chạy |
| Gửi cùng một lệnh hai lần | Trạng thái cuối không đổi |
| Xác nhận về trước khi server ghi `sent` | Lệnh vẫn là `acked` |
| Trạng thái cũ đến sau trạng thái mới | Trạng thái cũ bị bỏ qua |
| Server dừng sau khi lưu, trước khi gửi | Tác vụ nền gửi lại |
| Mất mạng khi van đang mở | Thiết bị tự đóng đúng giờ |

## 10. Ưu và nhược điểm

**Ưu điểm:** giao diện phản ánh đúng sự thật, có lịch sử lệnh để tra cứu, chịu được mạng chập chờn.

**Nhược điểm:** nhiều trạng thái hơn, firmware phức tạp hơn và phải vận hành thêm broker.

Với một thiết bị không quan trọng trong mạng nội bộ, gọi HTTP trực tiếp có thể là đủ. Khi lệnh tác động đến nước, điện hoặc máy móc, phần phức tạp thêm này xứng đáng.

## Tóm lại

1. Đã gửi, đã nhận và đã thực hiện là ba việc khác nhau.
2. Chỉ thiết bị mới được báo trạng thái thực tế.
3. Lệnh cần có mã, có hạn dùng và có thể nhận lại an toàn.
4. Khi không biết kết quả, hãy nói là không biết.
5. Cơ chế dừng an toàn phải nằm trên thiết bị.
