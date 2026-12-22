---
title: "Tính tiền theo mức sử dụng: hóa đơn giải thích được, không tạo trùng, không thu hai lần"
date: "2026-12-22"
description: "Tính giá bậc thang, chốt kỳ, lưu bản chụp bảng giá, chống tạo hóa đơn trùng và ghi nhận thanh toán an toàn với MongoDB."
tags: ["Node.js", "MongoDB", "Billing", "Transactions", "System Design"]
---

> Bài viết trình bày một thiết kế tham khảo. Dịch vụ, bảng giá, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một dịch vụ gửi tin nhắn tính tiền theo số tin trong tháng, giá giảm dần theo bậc:

| Bậc | Đơn giá |
|---|---|
| 1.000 tin đầu tiên | 300 đ |
| Từ tin 1.001 đến 5.000 | 250 đ |
| Từ tin 5.001 trở đi | 200 đ |

Phép nhân ở đây rất dễ. Phần khó là trả lời được những câu hỏi sau:

- Bảng giá vừa đổi, hóa đơn tháng trước có đổi theo không?
- Tác vụ tạo hóa đơn chạy hai lần thì sao?
- Cổng thanh toán gửi cùng một thông báo ba lần thì sao?
- Khách hỏi "vì sao tôi phải trả số này?", ta giải thích thế nào?

## 2. Tính giá bậc thang

Tôi mô tả mỗi bậc bằng **ngưỡng trên lũy kế**, không dùng cặp từ - đến:

```js
const tiers = [
  { upTo: 1000, unitPrice: 300 },
  { upTo: 5000, unitPrice: 250 },
  { upTo: null, unitPrice: 200 }, // không giới hạn
];
```

Cặp từ - đến tạo ra những câu hỏi khó chịu: bậc sau bắt đầu ở 1.000 hay 1.001? Có khoảng hở không? Có chồng nhau không? Với ngưỡng lũy kế, điểm bắt đầu của bậc sau luôn là điểm kết thúc của bậc trước.

```js
function priceUsage(quantity, tiers) {
  const lines = [];
  let previousCap = 0;

  for (const { upTo, unitPrice } of tiers) {
    const cap = upTo ?? Infinity;
    const inTier = Math.min(quantity, cap) - previousCap;
    if (inTier <= 0) break;

    lines.push({ quantity: inTier, unitPrice, amount: inTier * unitPrice });
    previousCap = cap;
  }

  return { lines, subtotal: lines.reduce((sum, line) => sum + line.amount, 0) };
}
```

Với 6.000 tin:

| Bậc | Số lượng | Đơn giá | Thành tiền |
|---|---|---|---|
| 1 | 1.000 | 300 đ | 300.000 đ |
| 2 | 4.000 | 250 đ | 1.000.000 đ |
| 3 | 1.000 | 200 đ | 200.000 đ |
| **Tổng** | **6.000** | | **1.500.000 đ** |

Hàm này không đọc database, không gọi đồng hồ, không có tác dụng phụ. Nhờ vậy rất dễ kiểm thử, nhất là ở các biên: 0, 1, 1.000, 1.001, 5.000 và 5.001.

Bảng giá cần được kiểm tra **khi lưu**: ngưỡng phải tăng dần, và chỉ bậc cuối được để `null`. Đừng đợi tới lúc tạo hóa đơn mới phát hiện bảng giá sai.

## 3. Tiền là số nguyên

`0.1 + 0.2` trong JavaScript không bằng `0.3`. Tôi lưu tiền bằng số nguyên theo đơn vị nhỏ nhất: đồng với VND, cent với USD.

Thuế và số lượng lẻ vẫn tạo ra phần thập phân, nên phải chốt quy tắc làm tròn: làm tròn từng dòng hay làm tròn tổng? Cả hai đều có thể hợp lệ tùy quy định áp dụng. Điều quan trọng là chọn một cách, ghi lại và dùng nhất quán.

## 4. Chốt kỳ

Tôi dùng khoảng **nửa mở** `[bắt đầu, kết thúc)`:

```js
const usageInPeriod = { occurredAt: { $gte: periodStart, $lt: periodEnd } };
```

Điểm kết thúc của kỳ này chính là điểm bắt đầu của kỳ sau. Không có sự kiện nào bị tính hai lần hoặc rơi vào khoảng hở kiểu `23:59:59.999`.

"Đầu tháng" phải theo múi giờ của hợp đồng rồi mới đổi sang UTC để truy vấn. Tại Việt Nam, 0 giờ ngày 1 là 17 giờ UTC của ngày hôm trước.

Dữ liệu có thể đến muộn. Tôi chờ một khoảng ngắn trước khi chốt. Phần đến sau thời điểm đó trở thành **khoản điều chỉnh ở kỳ sau**, không sửa hóa đơn đã phát hành.

## 5. Hóa đơn là bản chụp

Nếu hóa đơn chỉ lưu mã bảng giá, thay đổi giá hôm nay sẽ làm thay đổi cả lịch sử. Hóa đơn phải tự giải thích được:

```js
const invoice = {
  customerId, periodStart, periodEnd,
  quantity,
  priceSnapshot: { planId, version, tiers }, // giá tại thời điểm chốt
  lines, subtotal, tax, total,
  balance: total,                            // số tiền còn phải trả
  status: 'issued',
  active: true,
};
```

Dữ liệu bị lặp lại, nhưng đây là sự lặp lại đúng. Hóa đơn ghi điều đã xảy ra, còn bảng giá ghi điều đang áp dụng.

## 6. Không tạo hóa đơn trùng

Kiểm tra "đã có hóa đơn chưa?" rồi mới tạo là chưa đủ. Hai tiến trình có thể cùng kiểm tra, cùng thấy chưa có và cùng tạo. Chỉ database mới chặn được chắc chắn:

```js
await invoices.createIndex(
  { customerId: 1, periodStart: 1 },
  { unique: true, partialFilterExpression: { active: true } }
);

async function issueInvoice(invoice) {
  try {
    await invoices.insertOne(invoice);
    return invoice;
  } catch (err) {
    if (err.code !== 11000) throw err;
    const { customerId, periodStart } = invoice;
    return invoices.findOne({ customerId, periodStart, active: true });
  }
}
```

Chạy lại tác vụ sẽ nhận về hóa đơn đã có. Nhờ vậy khi có sự cố, ta có thể yên tâm chạy lại toàn bộ.

Partial index cho phép hủy và lập lại: hóa đơn hủy có `active: false`, vẫn được giữ để tra cứu nhưng không chặn hóa đơn thay thế.

## 7. Ghi nhận thanh toán đúng một lần

Cổng thanh toán thường gửi lại thông báo cho tới khi nhận được phản hồi thành công. Vì vậy, cùng một giao dịch đến nhiều lần là chuyện bình thường.

Sau khi xác minh chữ ký và số tiền, có hai việc phải **cùng thành công hoặc cùng thất bại**: lưu giao dịch và giảm số tiền còn nợ.

```js
async function applyPayment({ invoiceId, providerTxnId, amount }) {
  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      // providerTxnId có unique index
      await payments.insertOne({ invoiceId, providerTxnId, amount }, { session });

      const result = await invoices.updateOne(
        { _id: invoiceId, active: true, balance: { $gte: amount } },
        [
          { $set: { balance: { $subtract: ['$balance', amount] } } },
          { $set: { status: { $cond: [{ $eq: ['$balance', 0] }, 'paid', 'partially_paid'] } } },
        ],
        { session }
      );
      if (result.matchedCount === 0) throw new PaymentNeedsReview(providerTxnId);
    });
    return 'applied';
  } catch (err) {
    if (err.code === 11000) return 'already_applied';
    throw err;
  } finally {
    await session.endSession();
  }
}
```

- **Unique index** trên mã giao dịch chặn việc ghi hai lần.
- **Transaction** đảm bảo không có giao dịch được lưu mà nợ chưa giảm.
- **Cập nhật nguyên tử** tránh việc hai khoản thanh toán đồng thời ghi đè lên nhau, điều dễ xảy ra khi đọc số dư, trừ trong code rồi lưu lại.

Khi khách trả thừa hoặc trả cho hóa đơn đã hủy, tiền đã thật sự được chuyển. Hệ thống không được im lặng bỏ qua, mà phải lưu vào danh sách cần đối soát.

Transaction của MongoDB yêu cầu replica set. Nếu không có, thiết kế cần đi theo hướng khác, chẳng hạn tính số dư từ danh sách giao dịch.

## 8. Đối soát

Dù thiết kế cẩn thận, vẫn nên có một tác vụ hằng ngày kiểm tra các điều luôn phải đúng:

- Tổng các dòng cộng thuế bằng tổng hóa đơn.
- Tổng hóa đơn trừ các khoản đã trả bằng số còn nợ.
- Mỗi giao dịch của cổng thanh toán có đúng một bản ghi nội bộ.
- Mỗi khách hàng có sử dụng trong kỳ đều có hóa đơn.

Mục cuối phát hiện loại lỗi khó thấy nhất: hóa đơn **không được tạo**. Hóa đơn sai thì khách sẽ báo, còn hóa đơn thiếu thì hiếm ai báo.

## 9. Ưu và nhược điểm

**Ưu điểm:** hóa đơn giải thích được, tác vụ chạy lại an toàn, số dư không lệch khi có nhiều yêu cầu cùng lúc.

**Nhược điểm:** dữ liệu lặp lại, cần replica set và quy trình điều chỉnh dài hơn việc sửa thẳng hóa đơn.

Nếu nghiệp vụ kế toán phức tạp, nên cân nhắc cơ sở dữ liệu quan hệ và sổ cái bút toán kép, hoặc một dịch vụ tính phí có sẵn.

## Tóm lại

1. Tách hàm tính tiền thuần túy khỏi phần đọc ghi dữ liệu.
2. Lưu bản chụp giá trong hóa đơn.
3. Để database đảm bảo tính duy nhất.
4. Lưu giao dịch và trừ nợ trong cùng một transaction.
5. Không sửa hóa đơn đã phát hành, hãy tạo khoản điều chỉnh.
6. Đối soát thường xuyên.
