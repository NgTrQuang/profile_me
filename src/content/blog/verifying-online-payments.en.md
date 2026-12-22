---
title: "Confirming online payments: ask the gateway, don't trust the browser"
date: "2026-12-23"
description: "Verify on the server, check the amount, and record a payment exactly once even when called repeatedly."
tags: ["Node.js", "Payments", "PayPal", "Idempotency", "Backend"]
---

> This post presents a reference design. The code and flow are hypothetical examples and do not describe any client's system.

## 1. The problem

A small shop lets customers pay through a third-party gateway. The familiar flow: create an order, send the customer to the gateway's page, the customer pays and is sent back to a "success" page.

The danger is in that "success" page. If the server trusts the browser's return right away, then:

- A customer can open the "success" link directly **without paying anything**.
- The browser reloads, or the gateway calls back twice, and the order is **recorded twice**.
- The amount actually paid to the gateway **differs** from the order's amount.

## 2. A redirect is not proof of payment

When the customer is returned to the success page, that is only a browser going to an address. Anyone can type that address. It does **not** prove the money arrived.

The only trustworthy proof is to **ask the gateway**: "is this transaction complete, and for how much?". Only when the gateway confirms does the server record the order as paid.

## 3. Verify on the server, check the amount, record once

```javascript
// Confirm a payment: ask the gateway, compare the amount, record it once.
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
  // This changes exactly one record. If it is 0, another call recorded it first.
  if (upd.modifiedCount !== 1) return { ok: true, already: true };
  return { ok: true, already: false };
}
```

This function does four things, in order:

1. **If the order is already paid, return success at once.** This is the "same result no matter how many times you call it" property, which survives page reloads and duplicate calls.
2. **Ask the gateway** by transaction ID, instead of trusting the browser.
3. **Compare the amount** the gateway reports with the order's amount. A mismatch is rejected.
4. **Mark it paid with a conditional update.** `status: 'Unpaid'` is in the filter, so if two calls run at once, only one can change the status.

## 4. Why compare the amount

The order's amount lives in our own database, while the amount actually paid lives at the gateway. These two numbers must match.

Skip the check and a customer could create a 2,000,000 order but pay 2,000 in another flow, then use that 2,000 transaction to confirm the 2,000,000 order. Comparing the amount blocks exactly this.

## 5. Where stock is decremented in this flow

For prepaid orders, stock should be **decremented when payment is confirmed**, not at the redirect. The decrement reuses the right approach from the previous post: one conditional update, run in the same step that records payment, so there is never a paid order whose stock did not drop.

If the item just sold out at that moment, a paid order cannot be refused. Then it has to be handled outside the flow: keep the order pending, tell the customer, and refund if the stock cannot be gathered.

## 6. Webhooks: a more trustworthy source

Many gateways also call a dedicated address on your server, a webhook, whenever the status changes. This is more trustworthy than the redirect, because it travels from the gateway to the server, not through the customer's browser.

When using a webhook, **check the signature** so you are sure it really came from the gateway, just like the idempotency and amount check above. The redirect page should only be used for display, while recording the money relies on the webhook or a single query back to the gateway.

## 7. Scenarios to test

| Scenario | Expected result |
|---|---|
| Confirm is called twice | Recorded only once |
| The gateway amount differs from the order | Rejected, stays "unpaid" |
| The transaction is not complete | Rejected |
| The transaction ID does not exist | Rejected |
| Two calls run at once | Only one can change the status |

## 8. Pros and cons

**Pros:** no fake payment is recorded, no duplicate is recorded, and it survives reloads and repeated calls.

**Cons:** it depends on being able to query the gateway; if the gateway fails, you must retry later. End-of-day reconciliation between orders and the gateway's statement is still needed.

## Summary

1. A redirect to the success page does not prove payment.
2. Asking the gateway is the proof.
3. Compare the gateway's amount with the order's amount.
4. Record payment with a conditional update so nothing is double-counted.
5. Prefer signed webhooks, and always reconcile afterwards.
