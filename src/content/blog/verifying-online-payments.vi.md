---
title: "Xác nhận thanh toán online: hỏi lại cổng thanh toán, đừng tin trình duyệt"
date: "2026-12-23"
description: "Xác minh ở phía server, so số tiền, và ghi nhận thanh toán đúng một lần dù bị gọi lại nhiều lần."
tags: ["Node.js", "Payments", "PayPal", "Idempotency", "Backend"]
---

> Bài viết trình bày một thiết kế tham khảo. Code và luồng xử lý là ví dụ giả định, không mô tả hệ thống của khách hàng nào.

## 1. Bài toán

Một cửa hàng nhỏ cho khách trả tiền qua một cổng thanh toán bên thứ ba. Luồng quen thuộc: tạo đơn, chuyển khách sang trang của cổng, khách trả tiền rồi được chuyển về trang "thành công".

Chỗ nguy hiểm nằm ở trang "thành công" đó. Nếu server tin ngay vào việc trình duyệt quay về, thì:

- Khách có thể tự mở thẳng đường link "thành công" mà **chưa trả đồng nào**.
- Trình duyệt tải lại trang, hoặc cổng gọi về hai lần, khiến đơn **được ghi nhận hai lần**.
- Số tiền thật trả cho cổng **khác** với số tiền của đơn hàng.

## 2. Việc chuyển hướng không phải là bằng chứng trả tiền

Khi khách được chuyển về trang thành công, đó mới chỉ là trình duyệt đi tới một địa chỉ. Ai cũng gõ được địa chỉ đó. Nó **không** chứng minh tiền đã vào.

Bằng chứng duy nhất đáng tin là **hỏi lại cổng thanh toán**: "giao dịch này đã hoàn tất chưa, số tiền bao nhiêu?". Chỉ khi cổng xác nhận, server mới ghi nhận đơn đã trả.

## 3. Xác nhận ở server, so số tiền, ghi một lần

```javascript
// Xác nhận thanh toán: hỏi lại cổng thanh toán, so số tiền, và chỉ ghi nhận một lần.
async function capturePayment(payments, gateway, transactionId) {
  const payment = await payments.findOne({ transactionId });
  if (!payment) return { ok: false, reason: 'unknown_transaction' };
  if (payment.status === 'Paid') return { ok: true, already: true };

  const result = await gateway.capture(transactionId);
  if (result.status !== 'COMPLETED') {
    return { ok: false, reason: 'not_completed' };
  }
  if (Number(result.amount) !== Number(payment.amount)) {
    return { ok: false, reason: 'amount_mismatch' };
  }

  const upd = await payments.updateOne(
    { transactionId, status: 'Unpaid' },
    { $set: { status: 'Paid', paidAt: result.capturedAt } },
  );
  // Lệnh trên đổi đúng một bản ghi. Nếu là 0, một lần gọi khác đã ghi nhận trước.
  if (upd.modifiedCount !== 1) return { ok: true, already: true };
  return { ok: true, already: false };
}
```

Hàm này làm bốn việc, theo đúng thứ tự:

1. **Nếu đơn đã trả rồi thì trả về thành công ngay.** Đây là tính "gọi lại bao nhiêu lần cũng cho một kết quả", giúp chịu được tải lại trang và gọi lặp.
2. **Hỏi lại cổng thanh toán** bằng mã giao dịch, thay vì tin trình duyệt.
3. **So số tiền** cổng báo với số tiền của đơn. Lệch là từ chối.
4. **Đánh dấu đã trả bằng một lệnh có điều kiện.** `status: 'Unpaid'` nằm trong điều kiện, nên nếu hai lần gọi chạy song song, chỉ một lần đổi được trạng thái.

## 4. Vì sao phải so số tiền

Số tiền của đơn nằm trong database của mình, còn số tiền thật trả nằm ở cổng. Hai con số này phải khớp.

Nếu bỏ qua bước so, khách có thể tạo đơn 2 triệu nhưng chỉ trả 2 nghìn ở một luồng khác, rồi dùng giao dịch 2 nghìn đó để xác nhận đơn 2 triệu. So số tiền chặn đúng trường hợp này.

## 5. Trừ kho ở đâu trong luồng này

Với đơn trả trước, kho nên được **trừ khi thanh toán được xác nhận**, không phải lúc chuyển hướng. Việc trừ kho dùng lại đúng cách ở bài trước: một lệnh có điều kiện, và chạy trong cùng bước ghi nhận đã trả, để không có chuyện trả tiền rồi mà kho không giảm.

Nếu đúng lúc đó hàng vừa hết, đơn đã trả tiền thì không thể từ chối. Khi ấy phải xử lý ngoài luồng: giữ đơn ở trạng thái chờ, báo khách, và hoàn tiền nếu không gom đủ hàng.

## 6. Webhook: nguồn tin đáng tin hơn

Nhiều cổng thanh toán còn gọi thẳng về server một địa chỉ riêng, gọi là webhook, mỗi khi trạng thái thay đổi. Đây là nguồn đáng tin hơn trang chuyển hướng, vì nó đi từ cổng tới server, không qua trình duyệt khách.

Khi dùng webhook, cần **kiểm tra chữ ký** để chắc nó thật sự đến từ cổng, đúng như idempotency và so số tiền ở trên. Trang chuyển hướng chỉ nên dùng để hiển thị, còn việc ghi nhận tiền thì dựa vào webhook hoặc một lần hỏi lại cổng.

## 7. Những kịch bản cần kiểm thử

| Kịch bản | Kết quả mong đợi |
|---|---|
| Gọi xác nhận hai lần | Chỉ ghi nhận một lần |
| Số tiền ở cổng khác số tiền đơn | Từ chối, giữ nguyên "chưa trả" |
| Giao dịch chưa hoàn tất | Từ chối |
| Mã giao dịch không tồn tại | Từ chối |
| Hai lần gọi song song | Chỉ một lần đổi được trạng thái |

## 8. Ưu và nhược điểm

**Ưu điểm:** không ghi nhận tiền giả, không ghi trùng, và chịu được tải lại trang hay gọi lặp.

**Nhược điểm:** phụ thuộc vào việc hỏi lại được cổng; nếu cổng lỗi thì phải thử lại sau. Việc đối soát cuối ngày giữa đơn và sao kê của cổng vẫn cần thiết.

## Tóm lại

1. Việc chuyển hướng về trang thành công không chứng minh đã trả tiền.
2. Hỏi lại cổng thanh toán mới là bằng chứng.
3. So số tiền của cổng với số tiền của đơn.
4. Ghi nhận đã trả bằng một lệnh có điều kiện, để không ghi trùng.
5. Ưu tiên webhook có kiểm tra chữ ký, và luôn đối soát lại.
