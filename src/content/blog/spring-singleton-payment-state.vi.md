---
title: "Một biến dùng chung và đơn hàng của người khác: trạng thái thanh toán trong Spring"
date: "2026-12-23"
description: "Vì sao không giữ đơn đang thanh toán trong field của controller, và cách nối kết quả thanh toán về đúng đơn."
tags: ["Java", "Spring Boot", "Payments", "Concurrency", "Backend"]
---

> Bài viết trình bày một thiết kế tham khảo. Kịch bản, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một nhà hát bán vé online. Khách chọn ghế, được chuyển sang trang của cổng thanh toán, trả tiền rồi quay lại.

Từ lúc khách rời đi đến lúc quay lại là **hai request khác nhau**, cách nhau vài phút. Câu hỏi là: khi kết quả trả về, làm sao biết nó thuộc đơn nào?

## 2. Cách làm chạy đúng khi thử một mình

Cách dễ nghĩ ra nhất là nhớ đơn hiện tại vào một field:

```java
// SAI: Spring chỉ tạo một đối tượng này cho tất cả khách.
@Component
class CheckoutState {
    private Long currentBookingId;

    void start(Long bookingId) {
        currentBookingId = bookingId;
    }

    Long confirm() {
        return currentBookingId; // đơn của ai?
    }
}
```

Thử một mình thì luôn đúng. Có hai khách thì hỏng:

| Thứ tự | Việc xảy ra | Giá trị trong field |
|---|---|---|
| 1 | An bắt đầu trả đơn 1 | 1 |
| 2 | Bình bắt đầu trả đơn 2 | 2 |
| 3 | Kết quả của An trả về | 2 |

An trả tiền, nhưng **đơn của Bình** được đánh dấu đã trả.

Lý do: mặc định, Spring chỉ tạo **một đối tượng** cho mỗi controller hay service, và mọi request dùng chung nó. Lỗi này không cần hai người bấm cùng một mili giây. Chỉ cần hai lượt thanh toán chồng nhau trong vài phút.

Thêm `synchronized` cũng không cứu được. Vấn đề không phải là ghi cùng lúc, mà là **một chỗ chứa cho nhiều khách**. Khởi động lại ứng dụng cũng làm mất giá trị đó.

## 3. Lưu lượt thanh toán trước khi chuyển khách đi

Mỗi lượt thanh toán cần một dòng riêng trong database, với mã tham chiếu duy nhất:

```java
@Entity
@Table(name = "payments")
class Payment {
    @Id
    String reference;      // mã duy nhất gửi sang cổng thanh toán
    Long bookingId;
    long amount;           // số nguyên, đơn vị đồng
    String status = "PENDING";

    protected Payment() {}

    Payment(String reference, Long bookingId, long amount) {
        this.reference = reference;
        this.bookingId = bookingId;
        this.amount = amount;
    }
}
```

Mã này được gửi sang cổng và cổng gửi trả lại. Nhờ vậy, kết quả tự mang theo câu trả lời "tôi thuộc đơn nào".

Không nên dùng số ngẫu nhiên quá ngắn làm mã. Với 8 chữ số, chỉ khoảng mười hai nghìn lượt là đã có chừng 50% khả năng hai mã trùng nhau. Dùng UUID hoặc mã có ràng buộc duy nhất, trong giới hạn độ dài mà cổng cho phép.

## 4. Kiểm tra chữ ký

```java
final class CallbackSignature {
    static String sign(Map<String, String> fields, String secret) {
        try {
            StringBuilder data = new StringBuilder();
            new TreeMap<>(fields).forEach((k, v) ->
                data.append(k).append('=').append(v).append('\n'));
            Mac mac = Mac.getInstance("HmacSHA512");
            mac.init(new SecretKeySpec(
                secret.getBytes(StandardCharsets.UTF_8), "HmacSHA512"));
            return HexFormat.of().formatHex(
                mac.doFinal(data.toString().getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.GeneralSecurityException e) {
            throw new IllegalStateException(e); // không trả chuỗi rỗng khi lỗi
        }
    }

    static boolean matches(Map<String, String> fields, String signature, String secret) {
        if (signature == null) return false;
        return MessageDigest.isEqual(
            sign(fields, secret).getBytes(StandardCharsets.UTF_8),
            signature.getBytes(StandardCharsets.UTF_8));
    }
}
```

- Thứ tự và định dạng dữ liệu phải **đúng y tài liệu của cổng thanh toán**. Định dạng ở đây chỉ là ví dụ.
- Khi có lỗi, hàm ném exception chứ không trả về chuỗi rỗng, vì chuỗi rỗng có thể bị đem đi so sánh như một chữ ký.

## 5. Xác nhận: chữ ký, đơn, số tiền, rồi mới ghi

```java
interface PaymentRepository extends JpaRepository<Payment, String> {
    @Modifying
    @Query("update Payment p set p.status = 'PAID' "
         + "where p.reference = :reference and p.status = 'PENDING'")
    int markPaid(@Param("reference") String reference);
}
```

```java
@Service
class PaymentService {
    enum Result { CONFIRMED, ALREADY_CONFIRMED, UNKNOWN, WRONG_AMOUNT, NOT_PAID, BAD_SIGNATURE }

    private final PaymentRepository payments;

    PaymentService(PaymentRepository payments) {
        this.payments = payments;
    }

    @Transactional
    public String start(Long bookingId, long amount) {
        String reference = UUID.randomUUID().toString();
        payments.save(new Payment(reference, bookingId, amount));
        return reference;
    }

    @Transactional
    public Result confirm(Map<String, String> fields, String signature, String secret) {
        if (!CallbackSignature.matches(fields, signature, secret)) return Result.BAD_SIGNATURE;

        Payment payment = payments.findById(fields.getOrDefault("reference", "")).orElse(null);
        if (payment == null) return Result.UNKNOWN;
        if (!String.valueOf(payment.amount).equals(fields.get("amount"))) return Result.WRONG_AMOUNT;
        if (!"SUCCESS".equals(fields.get("result"))) return Result.NOT_PAID;

        return payments.markPaid(payment.reference) == 1
            ? Result.CONFIRMED : Result.ALREADY_CONFIRMED;
    }
}
```

Chữ ký đúng chỉ chứng minh dữ liệu do cổng gửi. Nó **không** thay cho việc kiểm tra đơn có tồn tại, số tiền có khớp và đơn đã được xác nhận chưa. Để ba biến `true` với ghi chú "làm sau" là một kiểu nợ rất dễ bị quên.

Điều kiện `status = 'PENDING'` nằm ngay trong câu lệnh cập nhật, nên khi cổng gọi lại nhiều lần, chỉ một lần đổi được trạng thái.

## 6. Trang quay về và thông báo từ server

Khách có thể trả tiền xong rồi đóng trình duyệt. Vì vậy nên phân vai rõ:

- **Trang quay về:** hiển thị kết quả cho khách.
- **Thông báo từ server của cổng:** nơi ghi nhận thanh toán.
- **Việc chạy định kỳ:** tìm các lượt chờ quá lâu và hỏi lại cổng.

## 7. Những kịch bản cần kiểm thử

| Kịch bản | Kết quả mong đợi |
|---|---|
| Hai khách thanh toán chồng nhau | Mỗi kết quả về đúng đơn |
| Cùng một kết quả gửi 8 lần song song | Đúng một lần được xác nhận |
| Sai số tiền | Từ chối, đơn vẫn chờ |
| Sai hoặc thiếu chữ ký | Từ chối |
| Mã không tồn tại | Từ chối |

Kịch bản đầu tiên là cái hay bị bỏ sót nhất, vì khi tự thử ta thường chỉ có một mình.

## 8. Ưu và nhược điểm

**Ưu điểm:** không lẫn đơn, không mất trạng thái khi khởi động lại, chạy được nhiều bản ứng dụng, có dấu vết để đối soát.

**Nhược điểm:** thêm một bảng, phải dọn các lượt bỏ dở, và vẫn cần bước hỏi lại cổng khi thông báo bị thất lạc.

## Tóm lại

1. Controller và service trong Spring mặc định dùng chung cho mọi request.
2. Không giữ dữ liệu của một khách trong field.
3. Lưu lượt thanh toán với mã duy nhất trước khi chuyển khách đi.
4. Chữ ký đúng vẫn phải kiểm tra đơn, số tiền và trạng thái.
5. Luôn thử với hai khách chồng nhau.
