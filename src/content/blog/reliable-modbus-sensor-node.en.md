---
title: "Reading a Modbus sensor with an ESP32: from raw registers to data you can trust"
date: "2026-12-22"
description: "Decode floats from registers, tell errors apart from real values, sample without blocking and keep data when the network is down."
tags: ["Embedded", "ESP32", "Modbus", "C++", "IoT"]
---

> This post presents a reference design. The scenario, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

A cold store has a temperature and humidity sensor connected over RS485. An ESP32 board reads it every minute and sends the data to a server.

Getting the first number usually takes an afternoon. The rest is harder:

- The temperature shows `-1`. Is that a real value or an error code?
- Wifi is down for two hours, and the chart has a two-hour hole.
- Someone unplugs the sensor and the whole device freezes.
- It runs well for 49 days and then behaves strangely.

## 2. RS485 and Modbus in one minute

RS485 is the **electrical layer**: it sends a voltage difference over two wires, so it resists noise and covers long distances. The line is usually half-duplex, meaning only one side talks at a time.

Modbus RTU is the **language** on top: the master asks, the device with the matching address answers, and every frame ends with a CRC.

When nothing can be read, I check in this order:

1. Are wires A and B swapped? Is there a common ground?
2. Do the baud rate, parity and stop bits match?
3. Is the device address right?
4. Is it the right kind of register? *Input* and *holding* registers are separate areas.
5. Does the manual number registers from 0 or from 1?
6. Does the direction pin switch back to receiving in time?

## 3. Decoding a float

A Modbus register is 16 bits and a float is 32, so it takes two registers. The Modbus standard does not say which one comes first, and vendors differ.

```cpp
float decodeFloat(uint16_t first, uint16_t second, bool lowWordFirst) {
  const uint16_t high = lowWordFirst ? second : first;
  const uint16_t low = lowWordFirst ? first : second;
  const uint32_t bits = (uint32_t(high) << 16) | low;

  float value;
  static_assert(sizeof(value) == sizeof(bits), "float must be 32 bits");
  memcpy(&value, &bits, sizeof(value));
  return value;
}
```

Use `memcpy` rather than a pointer cast, because the cast breaks C++ aliasing rules and the compiler may optimise it incorrectly.

Spotting the wrong order is simple: compare with the sensor's own display. If it says 4.5 and you get something extremely small or large, flip `lowWordFirst`.

## 4. An error is not a number

Returning `-1` when a read fails is a dangerous habit. In a cold store, -1 °C is a perfectly normal temperature.

```cpp
struct Reading {
  bool ok;
  float temperature;
  float humidity;
};

template <typename ReadBlock>
Reading readSensor(ReadBlock readBlock) {
  uint16_t regs[4];

  for (int attempt = 0; attempt < 3; ++attempt) {
    if (!readBlock(0x0000, 4, regs)) continue; // timeout or bad CRC

    const float temperature = decodeFloat(regs[0], regs[1], false);
    const float humidity = decodeFloat(regs[2], regs[3], false);
    const bool plausible = temperature > -60 && temperature < 60 &&
                           humidity >= 0 && humidity <= 100; // also rejects NaN
    if (plausible) return {true, temperature, humidity};
  }
  return {false, 0, 0};
}
```

Three things to notice:

- **`ok` is separate from the values**, so nobody mistakes an error for data.
- **All four registers are read as one block.** That means fewer requests, and the temperature and humidity belong to the same moment.
- **Values are checked against a sensible range.** A CRC only proves the data arrived intact, not that the sensor is healthy.

At 9600 baud, each byte takes about 1 ms. A block of four registers needs 8 bytes to ask and 13 to answer, so about 22 ms plus the sensor's processing time.

But when the sensor **does not answer**, every read waits for the full timeout. With a 2-second timeout and 3 attempts, the device stands still for 6 seconds. Work out the worst case, not just the good one.

## 5. Sampling on time

`delay(60000)` stops the device from doing anything else. Instead, I ask "is it time yet?" on every pass through the loop:

```cpp
class Every {
 public:
  explicit Every(uint32_t intervalMs) : interval_(intervalMs) {}

  bool due(uint32_t now) {
    if (uint32_t(now - last_) < interval_) return false; // still correct when millis() wraps
    last_ = now;
    return true;
  }

 private:
  uint32_t interval_;
  uint32_t last_ = 0;
};
```

`millis()` is a 32-bit number that returns to 0 after about **49.7 days**. The unsigned subtraction `now - last_` still gives the right answer when that happens. Writing `now >= last_ + interval_` does not.

This kind of bug never shows up in the lab, so write a test with values close to the wrap-around.

## 6. Losing the network without losing data

Samples go into a buffer first and are sent afterwards:

```cpp
template <typename T, size_t Capacity>
class RingBuffer {
 public:
  void push(const T& item) {
    if (count_ == Capacity) { // full: drop the oldest and record it
      head_ = (head_ + 1) % Capacity;
      --count_;
      ++dropped_;
    }
    items_[(head_ + count_) % Capacity] = item;
    ++count_;
  }

  bool empty() const { return count_ == 0; }
  const T& front() const { return items_[head_]; }
  void pop() {
    if (count_ == 0) return;
    head_ = (head_ + 1) % Capacity;
    --count_;
  }
  size_t size() const { return count_; }
  uint32_t dropped() const { return dropped_; }

 private:
  T items_[Capacity];
  size_t head_ = 0;
  size_t count_ = 0;
  uint32_t dropped_ = 0;
};
```

```cpp
struct Sample {
  uint32_t sequence;
  uint32_t measuredAt; // Unix seconds, from NTP
  float temperature;
  float humidity;
};

template <typename Buffer, typename Send>
void uploadOne(Buffer& buffer, Send send) {
  if (buffer.empty()) return;
  if (send(buffer.front())) buffer.pop(); // remove only once the server has it
}
```

Each sample carries its **measurement time** and a **sequence number**. The server must not use the arrival time as the measurement time, because once the network returns, 120 samples will arrive almost together.

If the server saved a sample but its reply was lost, the device sends it again. So the server needs a unique index on device ID and sequence number. To keep that pair from repeating after a restart, add a boot session ID, or save the sequence number to flash in blocks.

A buffer in RAM is lost when the power goes. If data must survive longer, write it to flash, but **in batches**, because each area of flash only survives a limited number of erases.

## 7. Prefer cumulative counters

If the sensor offers a running total, such as how many times the door has been opened, send that total rather than the increase since last time.

Lose a few running totals and the final figure is still right. Lose one increase and it is wrong forever.

Mind the data type as well. A 32-bit float has only about 7 significant digits, so a large counter loses its decimals. Passing a float through an `int` along the way loses them immediately, with no warning at run time.

## 8. Scenarios to test

| Scenario | Expected result |
|---|---|
| The sensor is unplugged | A clear error, and the device keeps running |
| The first read fails, the second works | Correct data |
| The sensor returns NaN or 900 °C | Rejected |
| `millis()` wraps around | The sampling rhythm does not change |
| The network drops and comes back | Everything is sent with its original time |
| The buffer is full | The oldest sample is dropped and counted |

The code above receives the time and the read function from outside, so the tests run on an ordinary computer without a board.

## 9. Pros and cons

**Pros:** errors are never mistaken for data, network loss is tolerated, and testing is easy.

**Cons:** the buffer uses RAM, and the clock must be right. A device that has not synchronised its clock yet must mark its samples as "time unknown".

## Summary

1. Check wiring, speed and address before blaming the code.
2. Confirm the register order against the sensor's display.
3. Keep errors separate from values.
4. Plan the timing for a device that does not answer.
5. Store first, send later, and delete once confirmed.
6. Prefer cumulative counters.
