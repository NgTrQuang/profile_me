---
title: "Sending data from a desktop app to a server: no network, no lost tickets"
date: "2026-12-22"
description: "Use an outbox to save first and send later, classify errors, retry with control and remove duplicates on the server."
tags: ["Python", "SQLite", "Outbox", "Reliability", "Desktop"]
---

> This post presents a reference design. The scenario, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

A farm produce buying station runs its weighing software on a local computer. Each weighing creates a ticket, and the ticket must reach the server at the office.

The station's network is unreliable. The first approach is to call the API right after weighing, and it fails in several ways:

- When the network is down, the ticket is lost, or the screen freezes while waiting.
- The server saved the ticket but its reply was lost. The station sends again and there are two tickets.
- One ticket with bad data is sent over and over.
- The network returns, many stations send at once and the server is overloaded.

## 2. Save first, send later

The principle: **weighing depends only on the local disk, never on the network**.

When saving a ticket, we also write a row to the `outbox` table. A background worker takes care of sending.

```python
import json
import uuid

SCHEMA = """
CREATE TABLE IF NOT EXISTS tickets (
    id TEXT PRIMARY KEY, farmer TEXT NOT NULL, grams INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS outbox (
    id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at REAL NOT NULL,
    last_error TEXT
);
CREATE INDEX IF NOT EXISTS outbox_due ON outbox (state, next_attempt_at);
"""


def save_ticket(db, farmer, grams, now):
    ticket_id = str(uuid.uuid4())
    payload = json.dumps({"id": ticket_id, "farmer": farmer, "grams": grams})
    with db:
        db.execute("INSERT INTO tickets VALUES (?, ?, ?)",
                   (ticket_id, farmer, grams))
        db.execute("INSERT INTO outbox (id, payload, next_attempt_at) "
                   "VALUES (?, ?, ?)", (ticket_id, payload, now))
    return ticket_id
```

Both writes are in **the same transaction**. If they were separate, a sudden shutdown in between would leave a ticket that is never sent, without anyone knowing.

The ticket ID is a UUID created by the station. With auto-increment numbers, stations A and B would both have a ticket number 1, and the server could not tell them apart.

## 3. Not every error should be retried

```python
def classify(status):
    if 200 <= status < 300:
        return "sent"
    if status in (401, 403):
        return "auth"
    if status in (408, 425, 429) or status >= 500:
        return "retry"
    return "rejected"


def retry_delay(attempts):
    return min(900, 5 * 2 ** min(attempts, 8))
```

| Situation | Action |
|---|---|
| The server is busy or returns 5xx | Retry, waiting longer each time |
| The network is down | Stop the whole round and try later |
| Wrong access key (401, 403) | Stop sending and tell the administrator |
| Invalid data (400, 422) | Mark as rejected for a person to review |

Authentication errors deserve separate handling. When a key expires, **every** ticket is refused, yet the tickets are fine. Marking them all as bad only creates a mess to clean up.

## 4. The sending loop

```python
def deliver_due(db, post, now, limit=20):
    rows = db.execute(
        "SELECT id, payload, attempts FROM outbox "
        "WHERE state = 'pending' AND next_attempt_at <= ? "
        "ORDER BY next_attempt_at, id LIMIT ?", (now, limit)).fetchall()

    for ticket_id, payload, attempts in rows:
        try:
            status = post(ticket_id, payload)
            outcome, error = classify(status), f"HTTP {status}"
        except OSError as problem:
            outcome, error = "offline", type(problem).__name__

        if outcome == "auth":
            return "auth"
        with db:
            if outcome in ("retry", "offline"):
                db.execute(
                    "UPDATE outbox SET attempts = attempts + 1, "
                    "next_attempt_at = ?, last_error = ? WHERE id = ?",
                    (now + retry_delay(attempts), error, ticket_id))
            else:
                db.execute(
                    "UPDATE outbox SET state = ?, last_error = ? WHERE id = ?",
                    (outcome, None if outcome == "sent" else error, ticket_id))
        if outcome == "offline":
            return "offline"
    return "ok"
```

Some points worth noting:

- **A failed ticket is rescheduled**, so it does not block those behind it. If we always took the oldest tickets, a few dozen bad ones could use up every round forever.
- **A network failure stops the round at once.** There is no need to wait for a timeout on each ticket when we know it will fail.
- **No transaction is held during the network call**, so weighing is never locked.
- Catching `OSError` covers most network errors from the standard library, and `requests.RequestException` inherits from it as well.

The background worker should wait on an event with a time limit: a new ticket wakes it immediately, and otherwise it still checks periodically. Run only **one** sender per machine, even if the interface has a "send again" button. That button should just move the schedule to now and wake the sender.

With many stations, add a random amount to the delay so they do not all retry together.

## 5. Removing duplicates on the server

When a reply is lost, the station cannot know whether the server received the ticket. The only safe choice is to **send again and let the server recognise it**:

```python
def receive(db, ticket_id, payload):
    with db:
        cursor = db.execute(
            "INSERT INTO received (id, payload) VALUES (?, ?) "
            "ON CONFLICT (id) DO NOTHING", (ticket_id, payload))
    return "created" if cursor.rowcount == 1 else "duplicate"
```

Both cases return success. If a duplicate returned an error, the station would think sending had failed.

To be precise, delivery is "**at least once**", while storage happens "once" thanks to the primary key on the server.

If the ID is the same but the content differs, that is not a resend but a bug. The server should compare the content, reject it and record it for investigation.

## 6. Sending photos

If each ticket comes with a photo, avoid putting the photo into the JSON as Base64 unless you must. It makes the data about one third larger, and a small ticket has to wait for the whole image.

Send the ticket first, then upload the photo separately with the same ticket ID. On a weak network, the figures still arrive in time.

Either way, use HTTPS and **never write access keys or image content to the log**. The log only needs the ticket ID, the result and the time.

## 7. Show the status to users

People at the station need to know three things:

- How many tickets are unsent, and how old the oldest one is.
- When sending last succeeded.
- Which tickets were rejected, and why.

**The age of the oldest unsent ticket** is a good signal for alerts. Ten tickets waiting for a minute is normal. One ticket waiting for two days is not.

## 8. Scenarios to test

| Scenario | Expected result |
|---|---|
| The network drops during weighing | The ticket is saved and sent later |
| The server saves but its reply is lost | It is sent again, and the server still has one ticket |
| The access key expires | Sending stops and no ticket is marked as bad |
| One ticket has bad data | Only that ticket is rejected, the others go through |
| Writing to the outbox fails | The ticket is not saved either |

The send function and the time are both passed in from outside, so all five scenarios run without a network.

## 9. Pros and cons

**Pros:** work continues without a network, no ticket is lost when the machine shuts down, and it is easy to see what is missing.

**Cons:** data reaches the server late, the station's disk becomes important and needs a backup, and the outbox table must be cleaned regularly.

## Summary

1. Save locally first, send later.
2. Write the ticket and the outbox row in the same transaction.
3. Classify errors before retrying.
4. One bad ticket must not block the others.
5. The server removes duplicates using an ID created by the station.
