---
title: "@Transactional không phải phép màu: đặt hàng trọn vẹn và gửi email đúng lúc"
date: "2026-12-23"
description: "Gom trừ kho và tạo đơn vào một transaction, gửi email sau khi lưu xong, và ba cái bẫy hay gặp của Spring."
tags: ["Java", "Spring Boot", "JPA", "Transactions", "Backend"]
---

> Bài viết trình bày một thiết kế tham khảo. Kịch bản, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một vườn ươm bán cây cảnh online. Khi khách đặt hàng, hệ thống phải trừ kho từng loại cây, lưu đơn, rồi gửi email xác nhận.

Mỗi lệnh `save` của Spring Data tự có transaction riêng. Nếu hàm đặt hàng không có transaction bao ngoài, lỗi ở loại cây thứ hai sẽ để lại một kết quả dở dang: loại thứ nhất đã bị trừ kho, còn đơn thì không có.

## 2. Trừ kho có điều kiện

```java
interface PlantRepository extends JpaRepository<Plant, Long> {
    @Modifying
    @Query("update Plant p set p.stock = p.stock - :qty "
         + "where p.id = :id and p.stock >= :qty")
    int takeStock(@Param("id") Long id, @Param("qty") int qty);
}
```

Đọc số lượng ra, trừ trong Java rồi lưu lại sẽ sai khi hai người cùng mua. Ở đây điều kiện `stock >= qty` nằm trong chính câu lệnh. Trả về `0` nghĩa là không đủ hàng.

## 3. Một transaction cho cả đơn

```java
record OrderPlaced(Long orderId) {}

class OutOfStockException extends RuntimeException {}

@Service
class OrderService {
    private final PlantRepository plants;
    private final PurchaseOrderRepository orders;
    private final ApplicationEventPublisher events;

    OrderService(PlantRepository plants, PurchaseOrderRepository orders,
                 ApplicationEventPublisher events) {
        this.plants = plants;
        this.orders = orders;
        this.events = events;
    }

    @Transactional
    public Long place(Map<Long, Integer> quantities) {
        long total = 0;
        // Đi theo thứ tự mã để hai đơn không khóa chéo nhau.
        for (var line : new TreeMap<>(quantities).entrySet()) {
            int qty = line.getValue();
            if (qty <= 0) throw new IllegalArgumentException("quantity");

            Plant plant = plants.findById(line.getKey()).orElseThrow();
            if (plants.takeStock(plant.id, qty) == 0) throw new OutOfStockException();
            total += plant.price * qty;
        }
        Long orderId = orders.save(new PurchaseOrder(total)).id;
        events.publishEvent(new OrderPlaced(orderId));
        return orderId;
    }
}
```

- Hết hàng ở bất kỳ dòng nào thì ném exception, và **mọi thay đổi trước đó được hoàn lại**. Không cần tự viết code cộng kho trả lại.
- Giá lấy từ database, không lấy từ request.
- Các dòng được xử lý theo thứ tự mã, để giảm khả năng hai đơn khóa chéo nhau.

## 4. Gửi email sau khi đã lưu

Database hoàn lại được, email thì không. Nếu gửi email ngay giữa transaction, khách có thể nhận thư xác nhận cho một đơn cuối cùng không tồn tại.

```java
interface MailGateway {
    void sendConfirmation(Long orderId);
}

@Component
class OrderMailer {
    private final MailGateway mail;

    OrderMailer(MailGateway mail) {
        this.mail = mail;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void onOrderPlaced(OrderPlaced event) {
        try {
            mail.sendConfirmation(event.orderId());
        } catch (RuntimeException e) {
            // Đơn đã lưu xong. Ghi lại để gửi sau, không báo đơn thất bại.
            System.err.println("mail failed for order " + event.orderId());
        }
    }
}
```

Hàm này chỉ chạy khi transaction đã lưu thành công. Email lỗi thì đơn vẫn còn, và khách không bị báo sai rằng đặt hàng thất bại.

Hai giới hạn cần biết:

- Mặc định hàm này vẫn chạy trên cùng luồng, nên khách vẫn phải chờ email gửi xong.
- Ứng dụng tắt đúng lúc giữa lưu đơn và gửi thì email bị mất. Cần chắc hơn thì lưu "việc cần gửi" vào database cùng transaction, rồi để một tiến trình khác gửi.

## 5. Ba cái bẫy của `@Transactional`

| Bẫy | Điều xảy ra | Cách xử lý |
|---|---|---|
| Ném checked exception | Mặc định **vẫn lưu**, không hoàn lại | Dùng `RuntimeException` hoặc `rollbackFor` |
| Gọi hàm trong cùng một class | Annotation không có tác dụng | Đặt ở hàm được gọi từ bên ngoài, hoặc tách class |
| Bắt lỗi rồi bỏ qua | Spring không biết có lỗi | Để lỗi đi ra khỏi hàm |

Hai bẫy đầu đều do Spring dùng một lớp bọc bên ngoài đối tượng để mở và đóng transaction. Lớp bọc chỉ thấy những gì đi qua nó.

## 6. Những kịch bản cần kiểm thử

| Kịch bản | Kết quả mong đợi |
|---|---|
| Loại thứ hai hết hàng | Kho loại thứ nhất giữ nguyên, không có đơn, không có email |
| 8 người mua cây cuối cùng | Đúng một đơn, kho bằng 0 |
| Dịch vụ email bị lỗi | Đơn vẫn được lưu |
| Ném checked exception | Thấy rõ khác biệt khi có `rollbackFor` |

Nên chạy các test này với đúng loại database dùng thật, vì cách khóa dữ liệu của mỗi loại có thể khác nhau.

## 7. Ưu và nhược điểm

**Ưu điểm:** không có đơn dở dang, không bán quá số lượng, ít code tự hoàn tác, email không làm hỏng đơn.

**Nhược điểm:** transaction giữ khóa trên dòng dữ liệu nên phải ngắn, không gọi dịch vụ bên ngoài ở giữa. Cơ chế làm việc ngầm nên phải hiểu mới tìm được lỗi.

## Tóm lại

1. Những thay đổi phải đi cùng nhau thì nằm trong một transaction.
2. Đặt điều kiện tồn kho ngay trong câu lệnh cập nhật.
3. Việc không hoàn tác được, như email, để sau khi đã lưu.
4. Nhớ checked exception và gọi hàm nội bộ.
5. Viết test cho trường hợp thất bại giữa chừng.
