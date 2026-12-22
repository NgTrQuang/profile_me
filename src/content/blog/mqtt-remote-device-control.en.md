---
title: "Remote device control over MQTT: a sent command is not a completed one"
date: "2026-12-22"
description: "Separate desired state from actual state, track each command's life cycle, make repeated delivery harmless and know which devices are offline."
tags: ["MQTT", "IoT", "Node.js", "MongoDB", "System Design"]
---

> This post presents a reference design. The scenario, topic names, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

A greenhouse has 500 irrigation valves that are controlled remotely. An operator taps "Open valve" on a phone, and the interface says "Opened".

But is the valve really open? There are at least four other possibilities:

- The command never left the server.
- It reached the broker, but the device is offline.
- The device received it, but the valve is stuck.
- The valve opened, but the response was lost on the way back.

If the server records "opened" right after sending, all four look identical. In software that controls physical things, that mismatch is dangerous.

## 2. Why MQTT for control?

Devices usually sit behind a router or on a mobile network, so the server cannot open a connection to them. With MQTT, the device connects out to a broker and keeps that connection open. The server just publishes, and the broker passes the command down.

| Approach | Good fit when |
|---|---|
| Device polls the server over HTTP | Commands are not urgent, the device sleeps most of the time |
| MQTT | Fast response, many devices, unreliable networks |
| WebSocket | The infrastructure already exists and you accept building routing and acknowledgement yourself |

A system does not have to use one protocol in both directions. Sending readings over HTTP and receiving commands over MQTT is a sensible combination, because the two directions have different needs.

## 3. Separate desired from actual

The key idea is to store two separate states:

- **Desired:** what the user asked for.
- **Reported:** what the device says its state is.

```text
[User] ──▶ [API] ── store command ──▶ [MongoDB]
             │                           ▲
             │ publish                   │ update reported state
             ▼                           │
         [Broker] ◀── acknowledge ── [Device]
             └──────── command ─────────▶
```

Only the device may change the reported state. Each command has its own life cycle:

```text
pending ──▶ sent ──▶ acked
   │          ├────▶ failed
   └──────────┴────▶ expired
```

The interface can then tell the truth: "Sending", "Opened", "Device reported an error" or "Device not responding".

## 4. Sending a command

```js
async function requestState({ deviceId, desired, userId }) {
  const now = Date.now();
  const command = {
    _id: randomUUID(),
    deviceId,
    desired,
    requestedBy: userId,
    status: 'pending',
    createdAt: new Date(now),
    expiresAt: new Date(now + COMMAND_TTL_MS),
  };

  await commands.insertOne(command); // store first, send second
  await publishCommand(command).catch(() => {}); // on failure, a background job resends
  return command._id;
}

async function publishCommand({ _id, deviceId, desired, expiresAt }) {
  const secondsLeft = Math.floor((expiresAt - Date.now()) / 1000);
  if (secondsLeft <= 0) return;

  await mqtt.publishAsync(
    `greenhouse/${deviceId}/commands`,
    JSON.stringify({ commandId: _id, desired }),
    { qos: 1, retain: false, properties: { messageExpiryInterval: secondsLeft } }
  );
  await commands.updateOne({ _id, status: 'pending' }, { $set: { status: 'sent' } });
}
```

Four details matter here:

**Store before sending.** If the server stops halfway, the command is still `pending` and a background job can resend it.

**Commands expire.** A command to open a valve from three hours ago should not run when the device comes back online. MQTT 5's `messageExpiryInterval` lets the broker discard outdated messages.

**Commands are not retained.** The broker sends a retained message every time a device subscribes, so an old command could run again after a restart.

**The update is conditional.** The acknowledgement may arrive before the server has written `sent`. The `status: 'pending'` condition stops `sent` from overwriting `acked`.

## 5. QoS 1 does not mean "done"

| QoS | Guarantee between client and broker |
|---|---|
| 0 | At most once, may be lost |
| 1 | At least once, may be duplicated |
| 2 | Exactly once, at the cost of extra round trips |

When you publish with QoS 1, `PUBACK` only tells you that the **broker** has the message. It says nothing about the device, let alone the valve. You still need an acknowledgement at the application level.

I use QoS 1 and make commands idempotent. QoS 2 would not help with a device that restarts right after opening the valve.

The simplest way to get idempotency is to describe the **target state**, not the action:

- `{"valve": "open"}` received twice: the valve is still open.
- `"toggle"` received twice: the valve is back where it started.

## 6. Handling acknowledgements

```js
async function handleAck(deviceId, ack) {
  const { commandId, ok, state, stateVersion, reason } = ack;

  await commands.updateOne(
    { _id: commandId, deviceId, status: { $in: ['pending', 'sent'] } },
    { $set: { status: ok ? 'acked' : 'failed', reason: reason ?? null, finishedAt: new Date() } }
  );

  // Accept only a state newer than the stored one
  await devices.updateOne(
    { _id: deviceId, stateVersion: { $lt: stateVersion } },
    { $set: { reported: state, stateVersion, reportedAt: new Date() } }
  );
}
```

`stateVersion` is an increasing number that the device keeps in persistent storage. It lets the server ignore old messages that arrive late.

The two updates are separate on purpose. A late acknowledgement does not revive an expired command, but the valve's actual state still has to be recorded.

A scheduled job closes commands that were never acknowledged:

```js
const expireCommands = () =>
  commands.updateMany(
    { status: { $in: ['pending', 'sent'] }, expiresAt: { $lte: new Date() } },
    { $set: { status: 'expired', finishedAt: new Date() } }
  );
```

`expired` means **the outcome is unknown**, not "it didn't happen". The interface should say exactly that.

## 7. Is the device online?

MQTT has a built-in feature called **Last Will**: the device registers a message in advance, and the broker publishes it if the connection drops unexpectedly.

- On connect: publish `online` with `retain: true`.
- Last Will: `offline` with `retain: true`.

The broker does not notice a lost network immediately. It waits about 1.5 times the keep-alive interval. With a 60-second keep-alive, the interface may wrongly show "online" for around 90 seconds.

So I also store `lastSeenAt` and always show it. "Last contact 2 minutes ago" is more useful than a green dot of unknown reliability.

## 8. Staying safe without a connection

Suppose a valve is opened to irrigate for 10 minutes, and the network fails at minute 5. If closing it depends on another command from the server, the water never stops.

The principle: **the stop condition must live on the device.** The command should be "open, for at most 10 minutes", and the device runs its own timer. The server coordinates; it is not the last line of safety.

Access rules should also be clear from the start:

- Every device has its own identity, which can be revoked.
- Connections use TLS.
- The broker only lets a device read and write its own topics.
- The API checks that the user has rights to the device before creating a command.

## 9. Scenarios to test

| Scenario | Expected result |
|---|---|
| Device goes offline, the command expires, device returns | The command does not run |
| The same command is delivered twice | The final state is unchanged |
| The acknowledgement arrives before the server writes `sent` | The command stays `acked` |
| An old state arrives after a newer one | The old state is ignored |
| The server stops after storing, before sending | The background job resends |
| The network fails while the valve is open | The device closes it on time |

## 10. Pros and cons

**Pros:** the interface reflects reality, there is a command history to consult, and unstable networks are tolerated.

**Cons:** more states, more complex firmware and a broker to operate.

For a non-critical device on a local network, a direct HTTP call may be enough. When commands affect water, electricity or machinery, the extra complexity is worth it.

## Summary

1. Sent, received and done are three different things.
2. Only the device may report the actual state.
3. Commands need an ID, an expiry, and must be safe to receive twice.
4. When the outcome is unknown, say so.
5. The safety stop must live on the device.
