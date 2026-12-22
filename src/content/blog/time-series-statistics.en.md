---
title: "Time-series statistics: a good-looking chart can still be wrong"
date: "2026-12-22"
description: "Tell gauges from counters, group by real time, handle missing data and time zones, and pre-aggregate for fast queries."
tags: ["MongoDB", "Node.js", "Time Series", "Data", "System Design"]
---

> This post presents a reference design. The scenario, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

A hotel chain has 200 routers. Every minute, each one sends two numbers: its current **temperature** and the **total bytes** transferred since it started.

Managers want charts by hour, day and year. Drawing a curve is not hard. The hard part is that a wrong chart looks just as smooth as a correct one, and no error appears to tell us.

## 2. Two kinds of measurements

| | Gauge | Counter |
|---|---|---|
| Example | Temperature | Total bytes |
| Behaviour | Moves up and down freely | Only increases, unless reset |
| Sensible question | Average, minimum, maximum | How much did it increase? |
| Meaningless operation | Summing | Averaging the counter |

Confusing the two is the root of many wrong charts. You can calculate "the average total bytes for the day", but it does not answer any question.

## 3. Group by time, not by number of records

There is a tempting shortcut: devices report every minute, so every 60 records make an hour.

That works until data goes missing. If a router is offline for 30 minutes, 60 records span 90 minutes, and every later point is shifted. Changing the reporting interval also breaks the chart, without any error.

Groups must be based on **when the measurement was taken**:

```js
const temperatureByHour = ({ deviceId, from, to, timezone }) => [
  { $match: { deviceId, measuredAt: { $gte: from, $lt: to } } },
  {
    $group: {
      _id: { $dateTrunc: { date: '$measuredAt', unit: 'hour', timezone } },
      avg: { $avg: '$temperature' },
      min: { $min: '$temperature' },
      max: { $max: '$temperature' },
      samples: { $sum: 1 },
    },
  },
  { $sort: { _id: 1 } },
];
```

An index on `{ deviceId: 1, measuredAt: 1 }` lets the `$match` step read only what it needs.

I return `min` and `max` as well. A 5-minute heat spike almost disappears in an hourly average, yet it is exactly what an operator needs to see.

## 4. How much did a counter increase?

The natural approach is to subtract the first value of the day from the last. Try it with this data:

| | First value | Last value | Last minus first |
|---|---|---|---|
| Day 1 | 100 | 190 | 90 |
| Day 2 | 200 | 290 | 90 |

The two days add up to 180, but the counter went from 100 to 290, which is **190**. The ten units between the last value of day 1 and the first value of day 2 have vanished.

The right way is to add up the difference between **each pair of neighbouring values**, including the pair that spans midnight:

```js
// readings are sorted by time and include the one just before the requested range
function increasePerBucket(readings, bucketOf, maxGapMs) {
  const buckets = new Map();

  for (let i = 1; i < readings.length; i++) {
    const prev = readings[i - 1];
    const curr = readings[i];
    const wasReset = curr.totalBytes < prev.totalBytes;

    const key = bucketOf(curr.measuredAt);
    const bucket = buckets.get(key) ?? { bytes: 0, resets: 0, gaps: 0 };

    bucket.bytes += wasReset ? curr.totalBytes : curr.totalBytes - prev.totalBytes;
    if (wasReset) bucket.resets += 1;
    if (curr.measuredAt - prev.measuredAt > maxGapMs) bucket.gaps += 1;

    buckets.set(key, bucket);
  }
  return buckets;
}
```

**When the counter resets.** A restarted router counts from 0 again, so the difference would be negative. The function treats the new value as the increase since the restart. This is a low estimate, because whatever was transferred just before the restart is lost.

Turning negative numbers into 0 and moving on is dangerous: the chart still looks fine while the incident stays hidden. That is why the function returns the number of resets. If the figure is used for billing, stop and have a person check it instead of estimating.

**When there is a long gap.** Everything transferred while offline lands in the bucket of the first reading afterwards. The total is still correct, but one bar will be unusually tall. `gaps` tells the interface to add a note.

## 5. Missing data is not zero

A temperature of 0 degrees and "no measurement" are two different things. A grouping query only returns hours that have data, so the missing ones must be added:

```js
function fillBuckets(rows, bucketStarts) {
  const byStart = new Map(rows.map((row) => [row._id.getTime(), row]));
  return bucketStarts.map(
    (start) =>
      byStart.get(start.getTime()) ?? { _id: start, avg: null, min: null, max: null, samples: 0 }
  );
}
```

The chart should **break the line** at `null` instead of drawing straight across. A connecting line is data we made up.

The `samples` field shows how reliable a point is. An hour with 6 of 60 measurements should not look the same as a complete one.

## 6. When does a day start?

The database stores time in UTC, but users live in local time. In Vietnam, a new day starts at 17:00 UTC on the previous day. If you group by UTC day, everything between midnight and 7 a.m. is counted as the day before.

I follow three rules:

- Store in UTC.
- Group by the time zone of **the place being measured**, using a name such as `Asia/Ho_Chi_Minh` instead of a fixed offset.
- Use half-open intervals, `[from, to)`.

Some places change their clocks during the year, so a day can last 23 or 25 hours. Don't build day boundaries by adding 24 hours.

## 7. The average of averages

The first hour has 60 measurements with an average of 30 degrees. The second has only 6, with an average of 41.

- Average of the two averages: 35.5 degrees.
- True average: (60 × 30 + 6 × 41) ÷ 66 = **31 degrees**.

To combine small groups into larger ones, store the **sum and the count**, not the average. `min` and `max` can be combined directly. Percentiles such as p95 cannot: you can't calculate a day's p95 from 24 hourly p95 values.

## 8. Pre-aggregation

200 routers reporting every minute produce 288,000 records per day, or about 105 million per year. Aggregated by hour, that drops to about 1.75 million, 60 times fewer.

```js
const rollupHours = ({ from, to }) => [
  { $match: { measuredAt: { $gte: from, $lt: to } } },
  {
    $group: {
      _id: {
        deviceId: '$deviceId',
        hour: { $dateTrunc: { date: '$measuredAt', unit: 'hour' } },
      },
      sum: { $sum: '$temperature' },
      count: { $sum: 1 },
      min: { $min: '$temperature' },
      max: { $max: '$temperature' },
    },
  },
  { $merge: { into: 'temperature_hourly', whenMatched: 'replace', whenNotMatched: 'insert' } },
];
```

The `_id` contains the device and the hour, so running it again **replaces** the old result instead of adding to it. `from` and `to` must fall on the hour, otherwise a complete hour would be overwritten with partial data.

Late data is handled by recalculating the last few hours on every run. Filtering by time across all devices needs another index, on `measuredAt`.

UTC hours can be combined into Vietnamese days because the offset is exactly 7 hours. For an offset of 5 hours 30 minutes, as in India, the base group must be 30 minutes or smaller.

## 9. How many points to return?

A phone screen is a few hundred pixels wide. Sending 43,200 measurements for a 30-day chart only slows the app down.

| Range | Resolution | Points |
|---|---|---|
| 6 hours | 1 minute | 360 |
| 7 days | 1 hour | 168 |
| 1 year | 1 day | 365 |

The server should pick the resolution from the range and always enforce an upper limit. The response should state the resolution and time zone used, so web and mobile show the same thing.

## 10. Scenarios to test

| Scenario | Expected result |
|---|---|
| 30 minutes of data are missing | Later groups are not shifted |
| Readings span midnight | The days add up to the whole period |
| The counter resets | No negative numbers, and it is flagged |
| An hour has no data | Returns `null`, not 0 |
| A reading at 00:30 in Vietnam | Belongs to the new day |
| The rollup runs twice | The result does not change |

The most useful check is something that **must always be true**: when there are no resets, the increases of all groups must add up to the last value minus the first value of the whole range.

## 11. Pros and cons

**Pros:** numbers can be explained, long-range queries are fast, and missing data is shown honestly.

**Cons:** another job to monitor, more derived data, and the most recent figures may still change.

For a few devices and a few weeks of data, calculating directly is enough. At a larger scale, consider MongoDB time-series collections, TimescaleDB with continuous aggregates, or Prometheus for operational metrics.

## Summary

1. Decide whether a measurement is a gauge or a counter before calculating.
2. Group by the time of measurement.
3. Add up differences between neighbours, and report resets.
4. When data is missing, say so.
5. Store the sum and count, not the average.
6. Pre-aggregate, and make it safe to run again.
