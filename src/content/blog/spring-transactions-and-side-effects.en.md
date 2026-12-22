---
title: "@Transactional is not magic: complete orders and emails at the right time"
date: "2026-12-23"
description: "Put stock and order changes in one transaction, send email after the commit, and avoid three common Spring traps."
tags: ["Java", "Spring Boot", "JPA", "Transactions", "Backend"]
---

> This post presents a reference design. The scenario, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

A plant nursery sells online. When a customer orders, the system must take stock for each plant, save the order, then send a confirmation email.

Each Spring Data `save` has its own transaction. If the ordering method has no surrounding transaction, a failure on the second plant leaves a half-finished result: stock for the first is gone, but there is no order.

## 2. Take stock with a condition

```java
interface PlantRepository extends JpaRepository<Plant, Long> {
    @Modifying
    @Query("update Plant p set p.stock = p.stock - :qty "
         + "where p.id = :id and p.stock >= :qty")
    int takeStock(@Param("id") Long id, @Param("qty") int qty);
}
```

Reading the quantity, subtracting in Java and saving it back goes wrong when two people buy at once. Here the `stock >= qty` condition is inside the statement itself. A result of `0` means there is not enough stock.

## 3. One transaction for the whole order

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
        // Go in ID order so two orders do not lock each other.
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

- If any line is out of stock, an exception is thrown and **every earlier change is undone**. No hand-written code is needed to put stock back.
- The price comes from the database, not from the request.
- Lines are processed in ID order, which makes it less likely that two orders lock each other.

## 4. Send the email after saving

A database can undo; an email cannot. If the email is sent in the middle of the transaction, a customer may receive a confirmation for an order that ends up not existing.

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
            // The order is saved. Log it to send later; do not report a failed order.
            System.err.println("mail failed for order " + event.orderId());
        }
    }
}
```

This method runs only after the transaction has been committed. If the email fails, the order remains and the customer is not wrongly told that ordering failed.

Two limits to know:

- By default it still runs on the same thread, so the customer waits for the email to be sent.
- If the application stops between the commit and the send, the email is lost. For a stronger guarantee, save the "email to send" in the database in the same transaction and let another process send it.

## 5. Three `@Transactional` traps

| Trap | What happens | What to do |
|---|---|---|
| Throwing a checked exception | By default it **still commits** | Use a `RuntimeException` or `rollbackFor` |
| Calling a method in the same class | The annotation has no effect | Put it on the method called from outside, or split the class |
| Catching an error and ignoring it | Spring does not know anything failed | Let the error leave the method |

The first two come from how Spring wraps the object to open and close transactions. The wrapper only sees what passes through it.

## 6. Scenarios to test

| Scenario | Expected result |
|---|---|
| The second plant is out of stock | First plant's stock unchanged, no order, no email |
| 8 people buy the last plant | Exactly one order, stock is 0 |
| The email service fails | The order is still saved |
| A checked exception is thrown | A visible difference with `rollbackFor` |

Run these tests against the same type of database as production, because each type may lock data differently.

## 7. Pros and cons

**Pros:** no half-finished orders, no overselling, less hand-written undo code, and email cannot break an order.

**Cons:** a transaction holds locks on rows, so it must be short and must not call outside services in the middle. The mechanism is hidden, so you need to understand it to debug it.

## Summary

1. Changes that belong together go in one transaction.
2. Put the stock condition inside the update statement.
3. Things that cannot be undone, such as email, come after the commit.
4. Remember checked exceptions and internal method calls.
5. Write tests for failures halfway through.
