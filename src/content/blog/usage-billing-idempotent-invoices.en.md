---
title: "Usage-based billing: invoices you can explain, never create twice and never charge twice"
date: "2026-12-22"
description: "Tiered pricing, period boundaries, price snapshots, preventing duplicate invoices and recording payments safely with MongoDB."
tags: ["Node.js", "MongoDB", "Billing", "Transactions", "System Design"]
---

> This post presents a reference design. The service, prices, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

A messaging service charges by the number of messages sent per month, with a lower price at each tier. Prices are in Vietnamese dong (VND):

| Tier | Unit price |
|---|---|
| First 1,000 messages | 300 |
| Messages 1,001 to 5,000 | 250 |
| From message 5,001 | 200 |

The multiplication is easy. The hard part is answering these questions:

- Prices just changed. Does last month's invoice change too?
- What if the invoicing job runs twice?
- What if the payment provider sends the same notification three times?
- When a customer asks "why do I owe this much?", how do we explain it?

## 2. Tiered pricing

I describe each tier by its **cumulative upper limit** instead of a from-to pair:

```js
const tiers = [
  { upTo: 1000, unitPrice: 300 },
  { upTo: 5000, unitPrice: 250 },
  { upTo: null, unitPrice: 200 }, // no limit
];
```

From-to pairs raise awkward questions: does the next tier start at 1,000 or 1,001? Is there a gap? An overlap? With cumulative limits, a tier always starts where the previous one ended.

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

For 6,000 messages:

| Tier | Quantity | Unit price | Amount |
|---|---|---|---|
| 1 | 1,000 | 300 | 300,000 |
| 2 | 4,000 | 250 | 1,000,000 |
| 3 | 1,000 | 200 | 200,000 |
| **Total** | **6,000** | | **1,500,000** |

This function does not read the database, check the clock or have side effects. That makes it easy to test, especially at the boundaries: 0, 1, 1,000, 1,001, 5,000 and 5,001.

Validate the price list **when it is saved**: limits must increase, and only the last tier may be `null`. Invoicing time is too late to find out that a price list is wrong.

## 3. Money is an integer

`0.1 + 0.2` in JavaScript does not equal `0.3`. I store money as an integer in the smallest unit: dong for VND, cents for USD.

Taxes and fractional quantities still produce decimals, so you need a rounding rule: round each line, or round the total? Either can be valid, depending on the rules that apply to you. What matters is to pick one, write it down and use it consistently.

## 4. Closing a period

I use a **half-open** interval, `[start, end)`:

```js
const usageInPeriod = { occurredAt: { $gte: periodStart, $lt: periodEnd } };
```

The end of one period is exactly the start of the next. No event is counted twice or falls into a `23:59:59.999` style gap.

"Start of the month" must follow the time zone in the contract, then be converted to UTC for the query. In Vietnam, midnight on the 1st is 17:00 UTC on the previous day.

Data can arrive late. I wait a short while before closing. Anything that arrives after that becomes an **adjustment in the next period**; the issued invoice is not edited.

## 5. An invoice is a snapshot

If an invoice only stores a price list ID, changing prices today rewrites history. An invoice must be able to explain itself:

```js
const invoice = {
  customerId, periodStart, periodEnd,
  quantity,
  priceSnapshot: { planId, version, tiers }, // prices when the period closed
  lines, subtotal, tax, total,
  balance: total,                            // amount still owed
  status: 'issued',
  active: true,
};
```

The data is duplicated, but this is the right kind of duplication. The invoice records what happened, while the price list records what applies now.

## 6. No duplicate invoices

Checking "does an invoice exist?" and then creating one is not enough. Two processes can check at the same moment, both see nothing, and both create one. Only the database can reliably prevent that:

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

Running the job again returns the existing invoice. After an incident, you can safely rerun everything.

The partial index allows cancelling and reissuing: a cancelled invoice has `active: false`, so it is kept for reference without blocking its replacement.

## 7. Recording a payment exactly once

Payment providers usually resend a notification until they get a successful response. Receiving the same transaction several times is therefore normal.

After verifying the signature and the amount, two things must **succeed or fail together**: storing the transaction and reducing the balance.

```js
async function applyPayment({ invoiceId, providerTxnId, amount }) {
  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      // providerTxnId has a unique index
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

- The **unique index** on the transaction ID prevents recording it twice.
- The **transaction** ensures no payment is stored without the balance going down.
- The **atomic update** stops two simultaneous payments from overwriting each other, which easily happens if you read the balance, subtract in code and save it back.

When a customer overpays or pays a cancelled invoice, real money has moved. The system must not ignore it silently; it has to go on a list for reconciliation.

MongoDB transactions require a replica set. Without one, the design needs another approach, such as deriving the balance from the list of payments.

## 8. Reconciliation

However careful the design, it is worth having a daily job that checks what must always be true:

- The sum of the lines plus tax equals the invoice total.
- The total minus payments equals the balance.
- Every provider transaction has exactly one internal record.
- Every customer with usage in the period has an invoice.

The last check finds the hardest kind of bug to notice: an invoice that was **never created**. Customers report wrong invoices, but rarely report missing ones.

## 9. Pros and cons

**Pros:** invoices can be explained, jobs can be rerun safely, and balances stay correct under concurrent requests.

**Cons:** duplicated data, a replica set requirement, and an adjustment process that takes longer than simply editing the invoice.

If the accounting needs are complex, consider a relational database with a double-entry ledger, or an existing billing service.

## Summary

1. Keep the pure pricing function apart from data access.
2. Store a price snapshot in the invoice.
3. Let the database guarantee uniqueness.
4. Store the payment and reduce the balance in one transaction.
5. Don't edit issued invoices; create adjustments.
6. Reconcile regularly.
