---
title: "One shared field and someone else's order: payment state in Spring"
date: "2026-12-23"
description: "Why a controller field must not hold the order being paid, and how to match a payment result to the right order."
tags: ["Java", "Spring Boot", "Payments", "Concurrency", "Backend"]
---

> This post presents a reference design. The scenario, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

A theatre sells tickets online. A customer picks a seat, is sent to the payment gateway's page, pays, and comes back.

Leaving and coming back are **two different requests**, a few minutes apart. When the result arrives, how do we know which order it belongs to?

## 2. The version that works when tested alone

The easiest idea is to remember the current order in a field:

```java
// WRONG: Spring creates one of these for all customers.
@Component
class CheckoutState {
    private Long currentBookingId;

    void start(Long bookingId) {
        currentBookingId = bookingId;
    }

    Long confirm() {
        return currentBookingId; // whose order?
    }
}
```

Tested by one person, it is always right. With two customers it breaks:

| Step | What happens | Value in the field |
|---|---|---|
| 1 | An starts paying for order 1 | 1 |
| 2 | Binh starts paying for order 2 | 2 |
| 3 | An's result arrives | 2 |

An paid, but **Binh's order** is marked as paid.

The reason: by default, Spring creates **one object** for each controller or service, and every request shares it. This bug does not need two clicks in the same millisecond. Two payments overlapping within a few minutes are enough.

Adding `synchronized` does not help. The problem is not simultaneous writes but **one slot for many customers**. Restarting the application also loses the value.

## 3. Save the payment attempt before sending the customer away

Each attempt needs its own database row with a unique reference:

```java
@Entity
@Table(name = "payments")
class Payment {
    @Id
    String reference;      // unique reference sent to the gateway
    Long bookingId;
    long amount;           // integer, in dong
    String status = "PENDING";

    protected Payment() {}

    Payment(String reference, Long bookingId, long amount) {
        this.reference = reference;
        this.bookingId = bookingId;
        this.amount = amount;
    }
}
```

The reference is sent to the gateway and the gateway sends it back. The result then carries its own answer to "which order am I for?".

Avoid very short random numbers as references. With 8 digits, only about twelve thousand attempts already give roughly a 50% chance that two of them collide. Use a UUID or a value with a unique constraint, within the length the gateway allows.

## 4. Check the signature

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
            throw new IllegalStateException(e); // never return an empty string on error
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

- The order and format of the data must follow **the gateway's documentation exactly**. The format here is only an example.
- On an error the function throws instead of returning an empty string, because an empty string could end up being compared as if it were a signature.

## 5. Confirm: signature, order, amount, then write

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

A valid signature only proves that the gateway sent the data. It does **not** replace checking that the order exists, that the amount matches and that the order has not been confirmed yet. Three variables set to `true` with a "do this later" comment are a debt that is easily forgotten.

The `status = 'PENDING'` condition is inside the update itself, so when the gateway calls several times, only one call can change the status.

## 6. The return page and the server notification

A customer may pay and then close the browser. So give each part a clear role:

- **Return page:** shows the result to the customer.
- **Notification from the gateway's server:** where the payment is recorded.
- **Scheduled job:** finds attempts that have been pending too long and asks the gateway.

## 7. Scenarios to test

| Scenario | Expected result |
|---|---|
| Two customers' payments overlap | Each result reaches the right order |
| The same result sent 8 times in parallel | Confirmed exactly once |
| Wrong amount | Rejected, the order stays pending |
| Wrong or missing signature | Rejected |
| Unknown reference | Rejected |

The first scenario is the one most often missed, because we usually test alone.

## 8. Pros and cons

**Pros:** orders are never mixed up, state survives a restart, several application instances can run, and there is a trail for reconciliation.

**Cons:** one more table, abandoned attempts to clean up, and a gateway query is still needed when a notification is lost.

## Summary

1. Spring controllers and services are shared by all requests by default.
2. Do not keep one customer's data in a field.
3. Save the attempt with a unique reference before sending the customer away.
4. With a valid signature, still check the order, amount and status.
5. Always test with two overlapping customers.
