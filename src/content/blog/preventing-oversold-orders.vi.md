---
title: "Đặt hàng mà không bán quá số lượng: tính giá ở server và trừ kho an toàn"
date: "2026-12-23"
description: "Không tin giá do trình duyệt gửi, trừ kho bằng một lệnh có điều kiện, và hoàn kho khi đơn hàng không trọn vẹn."
tags: ["Node.js", "MongoDB", "E-commerce", "Concurrency", "Backend"]
---

> Bài viết trình bày một thiết kế tham khảo. Kịch bản, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của khách hàng nào.

## 1. Bài toán

Một cửa hàng bán giày có số lượng mỗi mẫu rất ít. Mỗi sản phẩm có nhiều biến thể theo màu và cỡ, mỗi biến thể một lượng kho riêng.

Bản đầu chạy tốt khi thử một mình. Khi có khách thật thì lộ ra ba vấn đề:

- Một đôi cuối cùng được bán cho **hai người** vào gần cùng lúc.
- Có đơn hàng tổng tiền **thấp hơn** giá thật.
- Đơn gồm hai sản phẩm, một còn hàng một hết, nhưng cái còn hàng vẫn bị trừ kho dù đơn không thành.

## 2. Không bao giờ tin giá từ trình duyệt

Trình duyệt gửi lên giỏ hàng, nhưng ai cũng sửa được nội dung đó trước khi gửi. Nếu server cộng tiền theo giá trong yêu cầu, khách có thể trả 1 đồng cho một đôi giày.

Server phải tự tra giá từ database theo mã sản phẩm:

```javascript
// Giá luôn lấy từ máy chủ, không bao giờ tin giá do trình duyệt gửi lên.
function computeOrderTotal(lines, catalog) {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error('empty_order');
  }
  let total = 0;
  const priced = [];
  for (const line of lines) {
    const product = catalog.get(line.productId);
    if (!product) throw new Error('unknown_product');
    const variant = product.variants.find(
      (v) => v.color === line.color && v.size === line.size,
    );
    if (!variant) throw new Error('unknown_variant');
    const qty = Number(line.quantity);
    if (!Number.isInteger(qty) || qty <= 0) throw new Error('bad_quantity');

    const unitPrice = product.price; // số nguyên, đơn vị đồng
    total += unitPrice * qty;
    priced.push({ productId: line.productId, color: line.color,
      size: line.size, quantity: qty, unitPrice });
  }
  return { total, lines: priced };
}
```

Trình duyệt chỉ được gửi **mã sản phẩm, biến thể và số lượng**. Giá, thành tiền và tổng tiền đều tính lại ở server. Mã nào không có trong danh mục thì từ chối.

## 3. Trừ kho bằng một lệnh có điều kiện

Lỗi bán quá số lượng thường đến từ cách làm hai bước:

1. Đọc kho: còn 1.
2. Thấy đủ, trừ đi 1.

Hai người cùng đọc thấy "còn 1" rồi cùng trừ, thế là kho xuống -1. Cách sửa là gộp **điều kiện và việc trừ vào một lệnh duy nhất**, để database tự bảo đảm:

```javascript
// Trừ kho bằng một lệnh có điều kiện: database tự bảo đảm không âm kho.
async function reserveVariant(products, productId, color, size, qty) {
  const res = await products.updateOne(
    { _id: productId,
      variants: { $elemMatch: { color, size, stock: { $gte: qty } } } },
    { $inc: { 'variants.$.stock': -qty } },
  );
  return res.modifiedCount === 1;
}

async function releaseVariant(products, productId, color, size, qty) {
  await products.updateOne(
    { _id: productId, variants: { $elemMatch: { color, size } } },
    { $inc: { 'variants.$.stock': qty } },
  );
}

async function placeOrder(products, lines, catalog) {
  const { total, lines: priced } = computeOrderTotal(lines, catalog);
  const reserved = [];
  for (const line of priced) {
    const ok = await reserveVariant(
      products, line.productId, line.color, line.size, line.quantity);
    if (!ok) {
      for (const r of reserved) {
        await releaseVariant(products, r.productId, r.color, r.size, r.quantity);
      }
      return { ok: false, soldOut: line };
    }
    reserved.push(line);
  }
  return { ok: true, total, lines: priced };
}
```

Điểm mấu chốt là `$gte: qty` nằm ngay trong điều kiện tìm. Database chỉ trừ khi còn đủ hàng, và chỉ một trong hai yêu cầu đồng thời nhận được `modifiedCount === 1`. Người kia nhận `false` và được báo hết hàng, thay vì tạo ra kho âm.

## 4. Đơn nhiều sản phẩm: được tất cả hoặc không gì cả

Khi một đơn có nhiều dòng, có thể dòng đầu còn hàng, dòng sau đã hết. Nếu cứ trừ dần, đơn thất bại sẽ để lại vài sản phẩm bị giữ kho oan.

Hàm `placeOrder` ở trên giải quyết bằng cách **nhớ những gì đã trừ, và hoàn lại nếu một dòng thất bại**. Đây chưa phải transaction thực thụ, nhưng đủ tốt khi mỗi dòng là một thao tác nguyên tử. Nếu cần chặt chẽ hơn, MongoDB có transaction nhiều văn bản.

## 5. Còn giỏ hàng và thời điểm trừ kho

Một câu hỏi thiết kế quan trọng: **trừ kho lúc nào?**

| Thời điểm | Ưu | Nhược |
|---|---|---|
| Khi bấm đặt hàng | Đơn giản | Hàng bị giữ dù khách chưa trả tiền |
| Khi thanh toán xong | Không giữ oan | Hai người cùng trả tiền cho món cuối, một người phải hoàn tiền |
| Giữ chỗ có thời hạn | Cân bằng | Phức tạp hơn, cần dọn chỗ hết hạn |

Không có lựa chọn nào đúng tuyệt đối. Với hàng khan hiếm, giữ chỗ có thời hạn thường hợp lý, nhưng phải có cơ chế trả chỗ lại khi khách bỏ giỏ.

## 6. Những kịch bản cần kiểm thử

| Kịch bản | Kết quả mong đợi |
|---|---|
| Trình duyệt gửi giá giả | Server dùng giá của mình |
| Mã sản phẩm hoặc biến thể lạ | Từ chối đơn |
| Số lượng 0 hoặc số lẻ | Từ chối đơn |
| Hai người mua món cuối | Đúng một người thành công, kho về 0 |
| Đơn hai dòng, một dòng hết hàng | Cả đơn hỏng, dòng kia được hoàn kho |

Các hàm trên nhận danh mục và kho từ ngoài vào, nên kiểm thử được trên máy thường mà không cần database thật.

## 7. Ưu và nhược điểm

**Ưu điểm:** không bán quá số lượng kể cả khi nhiều người mua cùng lúc, giá luôn đúng, và dễ kiểm thử.

**Nhược điểm:** việc hoàn kho theo cách thủ công chỉ an toàn khi mỗi dòng là một thao tác nguyên tử; với quy tắc phức tạp hơn thì cần transaction thật. Việc giữ chỗ trong giỏ là một bài toán riêng.

## Tóm lại

1. Trình duyệt gửi mã và số lượng, server tự tính giá.
2. Trừ kho bằng một lệnh có điều kiện, để database chặn kho âm.
3. Đơn nhiều dòng thì hoàn lại phần đã trừ khi có dòng thất bại.
4. Cân nhắc kỹ thời điểm trừ kho.
5. Kiểm thử các trường hợp mua đồng thời.
