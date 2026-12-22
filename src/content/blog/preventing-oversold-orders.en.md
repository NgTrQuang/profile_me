---
title: "Taking orders without overselling: price on the server and decrement stock safely"
date: "2026-12-23"
description: "Never trust the browser's price, decrement stock with one conditional update, and restore it when an order is incomplete."
tags: ["Node.js", "MongoDB", "E-commerce", "Concurrency", "Backend"]
---

> This post presents a reference design. The scenario, numbers and code are hypothetical examples and do not describe any client's system.

## 1. The problem

A shop sells shoes in very small quantities. Each product has several variants by colour and size, and each variant has its own stock.

The first version works fine when tested alone. With real customers, three problems appear:

- The last pair is sold to **two people** at nearly the same time.
- An order arrives with a total **lower** than the real price.
- An order has two products, one in stock and one sold out, yet the one in stock is still decremented even though the order fails.

## 2. Never trust the price from the browser

The browser sends up the cart, but anyone can change that content before sending. If the server adds up the prices in the request, a customer can pay 1 đồng for a pair of shoes.

The server must look up the price from the database by product ID:

```javascript
// Prices always come from the server, never from the browser.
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

    const unitPrice = product.price; // integer, in dong
    total += unitPrice * qty;
    priced.push({ productId: line.productId, color: line.color,
      size: line.size, quantity: qty, unitPrice });
  }
  return { total, lines: priced };
}
```

The browser may send only the **product ID, variant and quantity**. Price, line totals and the grand total are all recomputed on the server. Any ID missing from the catalog is rejected.

## 3. Decrement stock with one conditional update

Overselling usually comes from a two-step approach:

1. Read the stock: 1 left.
2. It looks enough, so subtract 1.

Two people both read "1 left" and both subtract, so the stock goes to -1. The fix is to put **the condition and the subtraction in a single command** and let the database guarantee it:

```javascript
// One conditional update: the database keeps stock from going negative.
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

The key is that `$gte: qty` sits inside the filter. The database only subtracts while enough stock remains, and only one of two concurrent requests gets `modifiedCount === 1`. The other gets `false` and is told the item is sold out, instead of creating negative stock.

## 4. Multi-item orders: all or nothing

When an order has several lines, the first line may be in stock while a later one is sold out. If we keep subtracting, a failed order leaves a few products wrongly held.

The `placeOrder` function above handles this by **remembering what it reserved and restoring it if a line fails**. This is not a real transaction, but it is good enough when each line is one atomic operation. For stricter needs, MongoDB has multi-document transactions.

## 5. The cart and the timing of the decrement

One important design question: **when do we decrement stock?**

| Moment | Pro | Con |
|---|---|---|
| When the order is placed | Simple | Stock is held before the customer pays |
| After payment succeeds | No wrong holds | Two people pay for the last item and one must be refunded |
| Timed reservation | Balanced | More complex, expired holds must be cleaned up |

No option is perfect. For scarce goods a timed reservation is often sensible, but it needs a way to release the hold when the customer abandons the cart.

## 6. Scenarios to test

| Scenario | Expected result |
|---|---|
| The browser sends a fake price | The server uses its own price |
| An unknown product or variant | The order is rejected |
| A quantity of 0 or a fraction | The order is rejected |
| Two people buy the last item | Exactly one succeeds, stock reaches 0 |
| A two-line order with one line sold out | The whole order fails and the other line is restored |

The functions above receive the catalog and stock from outside, so they can be tested on an ordinary machine without a real database.

## 7. Pros and cons

**Pros:** no overselling even under concurrent buyers, the price is always correct, and it is easy to test.

**Cons:** the manual stock restore is only safe when each line is one atomic operation; more complex rules need a real transaction. Holding stock in the cart is a separate problem.

## Summary

1. The browser sends IDs and quantities; the server computes the price.
2. Decrement stock with one conditional update so the database blocks negative stock.
3. For multi-line orders, restore what was reserved when a line fails.
4. Think carefully about when to decrement stock.
5. Test the concurrent-purchase cases.
