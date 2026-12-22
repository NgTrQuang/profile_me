---
title: "Safe motor control on an ESP32: state machines, limit switches and unreliable networks"
date: "2026-12-22"
description: "Reverse with a pause, stop at the end of travel, detect jams and keep motor control independent of wifi using FreeRTOS."
tags: ["Embedded", "ESP32", "FreeRTOS", "C++", "Motor Control"]
---

> This post presents a reference design. The scenario, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

An auditorium wants to open and close its stage curtain from a phone. The motor runs in both directions, with a limit switch at each end.

Code that works takes only a few lines. But a motor is a physical thing, and a software bug here can burn a circuit or snap a cable:

- Switching straight from opening to closing makes the current spike.
- The curtain jams, the switch is never reached, and the motor keeps running.
- Wifi drops while the curtain is moving; the program is busy reconnecting and **stops looking at the switches**.

The third is the scariest, because everything is perfect when tested somewhere with good wifi.

## 2. Hardware decides the safe state

Before writing code, answer this: what does the motor do while the chip is not running?

- **The driver's enable pin needs a pull-down resistor.** During start-up, ESP32 pins have no defined level.
- **Limit switches should be normally closed.** The circuit is closed in normal use and opens when the switch is hit or **when a wire breaks**. Both cases stop the motor.
- **There must be a fuse or a current limit.** Software must never be the only protection.

With a normally open switch, a broken wire looks exactly like "not at the end yet", and the curtain runs forever.

## 3. Reading a mechanical switch

Mechanical contacts bounce for a few milliseconds. The usual debounce waits for a stable signal before trusting it.

For a safety switch, I treat the two directions differently:

```cpp
class LimitSwitch {
 public:
  bool update(uint32_t now, bool raw) {
    if (raw) {
      active_ = true; // stop on the very first contact
      lastSeen_ = now;
    } else if (now - lastSeen_ >= 30) {
      active_ = false; // release only after 30 ms of quiet
    }
    return active_;
  }

 private:
  bool active_ = false;
  uint32_t lastSeen_ = 0;
};
```

Stopping by mistake because of noise is only annoying. Stopping late can break something. So the stop reacts at once, and only the release waits.

## 4. The state machine

The key is to separate **what the user wants** from **what the motor is doing**. Commands only change the wish, and a single function decides the output:

```cpp
enum class Drive { Stop, Open, Close };
enum class Fault { None, Timeout, BothLimits };

class CurtainController {
 public:
  void request(Drive target) { target_ = target; }

  void clearFault() {
    fault_ = Fault::None;
    target_ = Drive::Stop; // never resumes by itself
  }

  Drive update(uint32_t now, bool openLimit, bool closedLimit) {
    if (openLimit && closedLimit) fault_ = Fault::BothLimits;
    if (output_ != Drive::Stop && now - startedAt_ >= kMaxTravelMs) fault_ = Fault::Timeout;

    if (fault_ != Fault::None) target_ = Drive::Stop;
    if (target_ == Drive::Open && openLimit) target_ = Drive::Stop;
    if (target_ == Drive::Close && closedLimit) target_ = Drive::Stop;

    if (target_ != output_) {
      if (output_ != Drive::Stop) { // always stop before reversing
        output_ = Drive::Stop;
        stoppedAt_ = now;
      } else if (now - stoppedAt_ >= kDeadTimeMs) {
        output_ = target_;
        startedAt_ = now;
      }
    }
    return output_;
  }

  Fault fault() const { return fault_; }

 private:
  static constexpr uint32_t kDeadTimeMs = 400;
  static constexpr uint32_t kMaxTravelMs = 25000;

  Drive target_ = Drive::Stop;
  Drive output_ = Drive::Stop;
  Fault fault_ = Fault::None;
  uint32_t startedAt_ = 0;
  uint32_t stoppedAt_ = 0;
};
```

The safety rules all live in one place:

- **Always stop and pause for 400 ms before reversing.** Pressing open, close, open quickly cannot skip this step.
- **Check the level of the switch, not the moment it changes.** If the curtain was already at the end before power-up, there is no change to catch.
- **Running for more than 25 seconds is a fault.** This comes from the measured travel time plus a margin.
- **Both switches active at once is a fault.** That is mechanically impossible, so the wiring must be wrong.
- **A fault needs a person to acknowledge it.** The device never restarts by itself.

`update` does not call `millis()` or `digitalRead()`. That is why a 25-second jam can be tested on a computer in a thousandth of a second.

## 5. The network must not slow down the motor

With everything in `loop()`, one wifi reconnection can block the program for several seconds. During that time, nobody reads the limit switches.

The ESP32 comes with FreeRTOS, so I give the motor its own task, with a higher priority than the application's network code:

```cpp
QueueHandle_t commands; // created with xQueueCreate(4, sizeof(Drive))

void motorTask(void*) {
  CurtainController curtain;
  LimitSwitch openLimit, closedLimit;
  TickType_t wake = xTaskGetTickCount();
  esp_task_wdt_add(nullptr); // restart if this task hangs

  for (;;) {
    Drive next;
    while (xQueueReceive(commands, &next, 0) == pdTRUE) curtain.request(next);

    const uint32_t now = millis();
    const bool open = openLimit.update(now, digitalRead(OPEN_LIMIT_PIN) == HIGH);
    const bool closed = closedLimit.update(now, digitalRead(CLOSED_LIMIT_PIN) == HIGH);
    applyDrive(curtain.update(now, open, closed));

    esp_task_wdt_reset();
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(10));
  }
}
```

The network side may only **put commands in a queue**. It never touches the control pins or shares variables with the motor task. Slow MQTT, a stuck web page or lost wifi cannot affect stopping the curtain.

The watchdog is the last layer: if this task hangs for too long, the chip restarts. The pull-down resistor from section 2 then keeps the motor still.

**Should the switches use interrupts?** For a slow curtain, reading every 10 ms is enough: at 20 cm per second it travels another 2 mm. Interrupts matter at high speed, and the code inside them must be very short.

## 6. One entry point for every source of commands

The curtain can take commands from a wall button, a local web page and MQTT. All three should call the same function to submit a command.

Don't let the MQTT code call the web page's handler because it is convenient. That handler also sends an HTTP response, and at that moment no browser is waiting for one. Bugs like this are hard to find because the motor itself still behaves.

On the web page, control commands must use `POST` and require a login. With `GET`, a browser that preloads a link could be enough to move the curtain.

## 7. Report the true state

"Open command received" is different from "fully open". The device should report in turn: received, moving, arrived, or failed with a reason.

"Arrived" must come from the switch, not from the time that has passed.

## 8. Scenarios to test

| Scenario | Expected result |
|---|---|
| Press close while opening | Stop, pause, then close |
| Open, close, open very quickly | Never reverses directly |
| Press open when already at the end | The motor does not run |
| The curtain jams | Stops and reports a fault on time |
| A switch wire breaks | It cannot move in that direction |
| Wifi is lost while the curtain moves | It still stops in the right place |

The first four run on a computer. The last two need the real device, ideally before the motor is attached to the curtain.

## 9. Pros and cons

**Pros:** safety rules in one place, fast tests, and a network failure does not become a mechanical one.

**Cons:** several tasks require an understanding of synchronisation and stack memory. For a device without a network, one non-blocking `loop()` is enough.

Machines that can injure people need an emergency stop that cuts the power directly, and must follow the relevant safety standards. An ESP32 does not replace those layers.

## Summary

1. Power loss, a broken wire or a frozen chip must all end in a stop.
2. Separate the wish from the actual output.
3. Read the switch's level, not only its changes.
4. Always limit the running time.
5. The network only makes requests; it does not drive the motor.
