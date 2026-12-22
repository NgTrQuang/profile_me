---
title: "Designing IoT ingestion without lost or duplicate readings, using Redis Streams and MongoDB"
date: "2026-12-22"
description: "How to separate intake from storage, acknowledge data only once it is safe, handle retries, and stay stable when the database is in trouble."
tags: ["Node.js", "Redis", "MongoDB", "IoT", "System Design"]
---

> This post presents a reference design for a common IoT problem. The scenario, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

Suppose we have 2,000 environmental sensors, each sending temperature and humidity once a minute. On average, the server receives about 33 readings per second.

That is not a lot. The hard part is what happens when things go wrong:

- The database is slow or down.
- The network recovers and thousands of devices resend at once.
- The server stored a reading, but the response got lost, so the device sends it again.
- A worker stops halfway through a write.

That leads to four requirements:

1. A slow database must not keep devices waiting.
2. The server says "accepted" only when the data has actually reached the buffer.
3. Sending a reading several times still produces one record.
4. Under overload, the system refuses clearly and never drops data silently.

## 2. Why not write straight to the database?

The simplest approach is to receive the request, write to MongoDB and return the result. For a small system, that is perfectly reasonable.

The catch is that devices wait on the database. When it slows down, requests time out and devices retry. Traffic goes up exactly when the database is at its weakest.

A buffer in between breaks that loop.

## 3. Architecture

```text
[Sensor]
    │  HTTPS, resends until acknowledged
    ▼
[Intake API] ──────── authenticate, validate
    │  XADD
    ▼
[Redis Stream] ────── bounded buffer
    │  XREADGROUP
    ▼
[Worker] ──────────── batch write, then XACK
    │         └─────▶ [Dead-letter stream] data that cannot be stored
    ▼
[MongoDB] ─────────── unique index prevents duplicates
```

The API only authenticates, validates and appends to a Redis Stream. The worker writes to MongoDB at its own pace.

I chose Streams over a Redis List because Streams have acknowledgement built in. An entry delivered to a worker stays in a pending list until the worker calls `XACK`. If that worker stops, another one can claim the entry.

## 4. The API: acknowledge only what was accepted

```js
app.post('/readings', authenticateDevice, async (req, res) => {
  const reading = parseReading(req.body);
  if (!reading) return res.status(400).json({ error: 'invalid_reading' });

  try {
    if (await redis.xlen(STREAM) >= STREAM_CAPACITY) {
      return res.set('Retry-After', '30').status(503).json({ error: 'busy' });
    }

    // deviceId comes from the authenticated identity, not from the body
    const payload = JSON.stringify({ ...reading, deviceId: req.device.id });
    await redis.xadd(STREAM, '*', 'payload', payload);

    return res.status(202).json({ status: 'accepted' });
  } catch {
    return res.set('Retry-After', '30').status(503).json({ error: 'unavailable' });
  }
});
```

The status code is a promise to the device:

| Response | Meaning | What the device should do |
|---|---|---|
| `202` | The data is in the buffer | Delete its local copy |
| `400` | The data is malformed | Log it, do not resend |
| `503`, timeout | It may not have been accepted | Keep it and resend later |

If the server reports success after dropping the data, the device has no way of knowing it should resend. A clear refusal is always better than a false acknowledgement.

The API's Redis connection needs a short timeout and must not queue commands while disconnected. Otherwise requests can still hang, `try/catch` or not.

Checking `XLEN` and then calling `XADD` is not atomic, so the stream can slightly exceed its limit when many requests arrive together. That is acceptable for a safety threshold, as long as there is memory to spare.

## 5. Preventing duplicates with a reading ID

A timeout does not mean failure. The server may have accepted the reading and only the response was lost. The device has to resend, so duplicates are normal.

The device creates a `readingId` for each reading and **keeps the same ID when it resends**. MongoDB guarantees one record per device and ID:

```js
await readings.createIndex({ deviceId: 1, readingId: 1 }, { unique: true });
```

The worker writes using an upsert with `$setOnInsert`. If the record already exists, nothing changes:

```js
const toUpsert = ({ deviceId, readingId, measuredAt, ...values }) => ({
  updateOne: {
    filter: { deviceId, readingId },
    update: {
      $setOnInsert: { ...values, measuredAt: new Date(measuredAt), storedAt: new Date() },
    },
    upsert: true,
  },
});
```

I store both `measuredAt` and `storedAt`. When a device goes offline and catches up later, the two can be hours apart, and charts must use the time of measurement.

One caveat: MongoDB time-series collections do not support unique indexes. If you use one, you need another way to prevent duplicates.

## 6. The worker: write first, acknowledge second

Not every error deserves the same treatment:

- **Infrastructure errors**, such as a lost database connection: the data is fine, so wait and retry.
- **Data errors**, such as a schema violation: no number of retries will help, so set the record aside.

If you simply count attempts and then discard, a long database outage will throw away good data.

```js
const DUPLICATE_KEY = 11000;
const VALIDATION_FAILED = 121;

// Returns the positions of bad records. Temporary errors are thrown so they can be retried.
async function storeBatch(batch) {
  try {
    await readings.bulkWrite(batch.map(toUpsert), { ordered: false });
    return [];
  } catch (err) {
    const errors = [].concat(err.writeErrors ?? []);
    const known = errors.every((e) => [DUPLICATE_KEY, VALIDATION_FAILED].includes(e.code));
    if (errors.length === 0 || !known) throw err;

    return errors.filter((e) => e.code === VALIDATION_FAILED).map((e) => e.index);
  }
}
```

With `ordered: false`, one bad record does not block the rest of the batch. A duplicate-key error counts as success because the data is already in the database.

```js
async function handle(entries) {
  const ids = entries.map(([id]) => id);
  const batch = entries.map(([, fields]) => JSON.parse(fields[1]));

  // Retries with a growing, capped delay plus random jitter
  const rejected = await retryWithBackoff(() => storeBatch(batch));

  const tx = redis.multi();
  for (const i of rejected) {
    tx.xadd(DEAD_LETTER, '*', 'payload', JSON.stringify(batch[i]));
  }
  tx.xack(STREAM, GROUP, ...ids);
  tx.xdel(STREAM, ...ids);
  await tx.exec();
}
```

The order matters most: **write to MongoDB first, `XACK` second**. If the worker stops between the two, the batch is processed again and the unique index removes the duplicates.

`XACK` does not delete entries from the stream, hence the `XDEL`. This works when the stream has a single consumer group. With several groups, entries can only be deleted once all of them are done.

The main loop picks up abandoned entries first, then reads new ones:

```js
while (running) {
  const [, abandoned] = await redis.xautoclaim(
    STREAM, GROUP, CONSUMER, CLAIM_IDLE_MS, '0-0', 'COUNT', BATCH_SIZE
  );
  if (abandoned.length) {
    await handle(abandoned);
    continue;
  }

  const result = await redis.xreadgroup(
    'GROUP', GROUP, CONSUMER, 'COUNT', BATCH_SIZE, 'BLOCK', 5000, 'STREAMS', STREAM, '>'
  );
  if (result) await handle(result[0][1]);
}
```

`XREADGROUP` with `BLOCK` holds its connection while waiting, so the worker needs a Redis connection of its own.

## 7. How big should the buffer be?

Start from the question: *how long a database outage do we want to survive?*

| Quantity | Calculation with the assumed numbers |
|---|---|
| Incoming rate | 2,000 ÷ 60 ≈ **33 readings/second** |
| 2-hour database outage | 2,000 × 120 = **240,000 readings** |
| Memory, assuming 500 bytes per reading | 240,000 × 500 ≈ **120 MB** |
| Time to catch up, if workers write 500 readings/second | 240,000 ÷ (500 − 33) ≈ **8.6 minutes** |

The last row is often forgotten. A worker that can only just match the incoming rate will never clear a backlog. Figures such as 500 bytes or 500 readings per second must be measured on the real system.

## 8. What does "no lost data" cover?

No design gives an absolute guarantee, so the limits should be explicit:

- **Redis can lose data it has just accepted.** With AOF set to `everysec`, a crash can lose about one second of acknowledged data. `always` is safer but slower.
- **Redis must not evict data on its own.** The memory policy should be `noeviction`, so writes fail when memory runs out.
- **Devices have finite storage.** If a device is offline for too long, old readings will still be overwritten.

This is therefore **at-least-once delivery with idempotent writes**: data may be processed more than once, but the result is stored once.

## 9. Monitoring and testing

The metrics I would put first:

- **Age of the oldest entry in the stream.** It shows how far behind the data is, and is easier to interpret than queue length.
- **Stream length relative to its limit**, to raise an alert before the API has to refuse data.
- **Number of `503` responses** and **number of dead-letter entries**.

Bugs rarely hide in the normal flow. These scenarios are more worth testing:

| Scenario | Expected result |
|---|---|
| Stop the worker after the write, before `XACK` | The batch is reprocessed with no duplicates |
| Turn MongoDB off for a few minutes | The API keeps accepting, data is written later |
| Send the same reading 10 times | One record |
| Fill the stream | The API returns `503`, not `202` |
| Include one record that violates the schema | Only that record goes to dead-letter |

## 10. When you don't need this

- **Few devices, and waiting on the database is fine:** direct writes with a unique index are enough.
- **Many consumers, or replaying days of history:** consider Kafka.
- **Complex routing between services:** RabbitMQ may be a better fit.

Redis Streams sits in between: it offers acknowledgement and recovery while staying fairly simple to operate.

## Summary

1. Separate intake from storage.
2. Acknowledge only when the data is safe at the next step.
3. Treat resends as normal and make writes idempotent.
4. Tell infrastructure errors apart from data errors.
5. Under overload, refuse clearly and measure how often it happens.

The technology may change, but these five principles apply to almost any ingestion system.
