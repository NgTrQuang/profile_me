---
title: "IoT devices with poor signal: MQTT, SMS and remote configuration"
date: "2026-12-22"
description: "Handle commands outside the callback, talk to a SIM module with AT commands, ignore duplicates and change settings without losing the device."
tags: ["Embedded", "ESP32", "MQTT", "4G", "IoT"]
---

> This post presents a reference design. The scenario, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

Weather stations are scattered across a mountain. One main station has wifi and MQTT. The smaller ones only get a weak mobile signal, so the main station talks to them by **SMS**, for example to turn on a heater that prevents icing.

```text
Server ──MQTT──▶ [Main station] ──SMS──▶ [Substation] ──▶ heater
   ◀──HTTPS───       ESP32       ◀──SMS──    ESP32
```

Every lost device means a climb up the mountain. So the most important question is not "does it work?" but "when it breaks, can it come back by itself?"

## 2. Why SMS?

| | SMS | 4G data |
|---|---|---|
| Weak signal | Often still gets through | Connections drop |
| Cost | Per message | Per amount of data |
| Speed | Seconds, sometimes minutes | Fast |
| Keeps order | No | Yes, within one TCP connection |

SMS suits a few commands a day. It does not suit sending measurements every minute.

## 3. The callback receives, it does not work

The MQTT message handler is called **from inside** the MQTT library. If it spends 5 seconds sending an SMS, the library cannot send its keep-alive, and the server thinks the device is dead.

Worse, if the callback disconnects and deletes the MQTT object to free RAM, the library carries on running in deleted memory once the callback returns. The result is random restarts that are very hard to trace.

My rule: the callback only checks, copies and queues.

```cpp
QueueHandle_t inbox; // xQueueCreate(4, sizeof(Command))

void onMqttMessage(char*, uint8_t* payload, unsigned int length) {
  char text[80];
  if (length >= sizeof(text)) return;
  memcpy(text, payload, length);
  text[length] = '\0';

  Command command;
  if (!parseCommand(text, command)) return;
  if (xQueueSend(inbox, &command, 0) != pdTRUE) ++rejectedCommands; // full: count it, don't wait
}
```

Use a queue with several slots rather than a single variable, because two commands arriving close together would overwrite each other.

## 4. Commands have an ID and run once

A command looks like `a81f heater on`, where the first part is its ID:

```cpp
struct Command {
  char id[16];
  char name[16];
  char value[32];
};

bool parseCommand(const char* text, Command& out) {
  char extra;
  return sscanf(text, "%15s %15s %31s %c", out.id, out.name, out.value, &extra) == 3;
}

class RecentIds {
 public:
  bool addIfNew(const char* id) {
    for (const auto& seen : ids_) {
      if (strcmp(seen, id) == 0) return false;
    }
    strncpy(ids_[next_], id, sizeof(ids_[0]) - 1);
    next_ = (next_ + 1) % kSize;
    return true;
  }

 private:
  static constexpr size_t kSize = 8;
  char ids_[kSize][16] = {};
  size_t next_ = 0;
};
```

The length limits in `sscanf` stop a long message from overflowing memory. A malformed command is rejected, not guessed at.

`RecentIds` ignores a command that arrives twice. Commands should describe the **desired state**, such as "on", rather than "toggle". On twice is still on.

This list lives in RAM. For commands that must not repeat after a power cut, save the last ID to flash.

## 5. Talking to the SIM module

A SIM module takes AT commands over a serial port. The common approach is to send a command and then `delay(5000)`. That is slow when the network is good and wrong when it is bad, because nobody knows whether the command worked.

```cpp
enum class AtState { Idle, Waiting, Ok, Error, Timeout };

class AtRequest {
 public:
  void begin(uint32_t now, uint32_t timeoutMs) {
    state_ = AtState::Waiting;
    startedAt_ = now;
    timeout_ = timeoutMs;
  }

  // Returns false if the line does not belong to this request.
  bool onLine(const char* line) {
    if (state_ != AtState::Waiting) return false;
    if (strcmp(line, "OK") == 0) state_ = AtState::Ok;
    else if (strcmp(line, "ERROR") == 0 || strncmp(line, "+CMS ERROR", 10) == 0) state_ = AtState::Error;
    else return false;
    return true;
  }

  AtState poll(uint32_t now) {
    if (state_ == AtState::Waiting && now - startedAt_ >= timeout_) state_ = AtState::Timeout;
    return state_;
  }

 private:
  AtState state_ = AtState::Idle;
  uint32_t startedAt_ = 0;
  uint32_t timeout_ = 0;
};
```

The timeout depends on the command. A basic check answers in under a second, while sending an SMS can take tens of seconds.

The module also sends lines **nobody asked for**, such as `+CMT` when a message arrives. They can appear while you are waiting for the result of something else. When `onLine` returns `false`, pass that line to the incoming-message handler; don't throw it away.

Sending an SMS has one more step: wait for the `>` prompt before sending the text. The prompt has no line ending, so a line-based reader needs to handle it separately.

## 6. "Sent" is not "done"

There are four different milestones:

1. The mobile network accepted the message.
2. The substation received the command.
3. The substation closed the relay.
4. The heater **is actually warming up**.

Only the fourth matters to the user. The substation should read a current or temperature sensor, then reply with the command ID: `a81f ok` or `a81f failed no_current`.

The feedback sensor must be able to tell **both** states apart. If it can only say "on", you cannot prove that it is off.

## 7. Changing settings without losing the device

Changing wifi remotely is convenient, until someone mistypes one character and the device disappears.

**Write the file safely.** Don't delete the old file before writing the new one, because a power cut in between loses both:

```cpp
bool saveConfig(const String& json) {
  File file = LittleFS.open("/config.tmp", "w");
  if (!file) return false;
  const bool written = file.print(json) == json.length();
  file.close();

  if (!written) {
    LittleFS.remove("/config.tmp");
    return false;
  }
  return LittleFS.rename("/config.tmp", "/config.json"); // the old file is intact until here
}
```

**Try it before keeping it.** New settings must prove that they can reach the server:

```cpp
enum class Verdict { Wait, Keep, RollBack };

class ConfigTrial {
 public:
  explicit ConfigTrial(uint32_t now) : startedAt_(now) {}

  Verdict update(uint32_t now, bool serverReachable) const {
    if (serverReachable) return Verdict::Keep;
    return now - startedAt_ >= kTrialMs ? Verdict::RollBack : Verdict::Wait;
  }

 private:
  static constexpr uint32_t kTrialMs = 120000;
  uint32_t startedAt_;
};
```

During the two-minute trial, the old settings still exist. If the server cannot be reached, go back to them. The "on trial" flag must be in flash, so that a power cut in the middle also leads back to the old settings.

It also helps to have a way in on site, such as a temporary wifi network started by holding a button for 5 seconds. It needs a different password on each device and should switch itself off after a few minutes.

## 8. Memory and security

**Memory fragmentation.** Every `String` concatenation may request a new piece of memory. After many days there is plenty free in total, but no single piece is large enough. Watch `ESP.getMaxAllocHeap()`, not only `ESP.getFreeHeap()`, and use fixed arrays in code that runs constantly.

**TLS needs a lot of RAM.** A TLS handshake needs tens of kilobytes in contiguous blocks, which is why many projects drop it. Try these first, in order: open one TLS connection at a time, reuse a connection, reduce buffer sizes, and then choose a chip with more RAM.

**TLS must verify the certificate.** Without that step the data is still encrypted, but you don't know who you are talking to.

**A sender's phone number is not a signature.** SMS sender numbers can be faked. Important commands need an authentication code, such as an HMAC with a counter.

**Don't print passwords to the serial port**, and give each device its own account so that each can be revoked separately.

## 9. Scenarios to test

| Scenario | Expected result |
|---|---|
| Two commands arrive back to back | Both are handled |
| The same command arrives twice | It runs once |
| A message arrives while waiting for an AT command | It is not lost |
| The SIM module does not answer | It times out and the device keeps running |
| Power is cut while saving settings | It starts with the old or the new settings, never with none |
| The wifi settings are wrong | It goes back after two minutes |

## 10. Pros and cons

**Pros:** control where the signal is weak, self-recovery, and fewer site visits.

**Cons:** SMS is slow, costs money and is not guaranteed. With so many steps, faults are hard to trace unless commands carry an ID.

If you need to send measurements regularly from remote places, look at LoRaWAN or NB-IoT first.

## Summary

1. The callback only queues; it does no heavy work.
2. Every command has an ID and is safe to repeat.
3. Wait for a real result instead of using `delay`.
4. Report success only when a sensor confirms it.
5. New settings must prove themselves before replacing the old ones.
