---
title: "Handling many RTSP cameras: always work on the newest frame"
date: "2026-12-22"
description: "Separate reading from processing, drop old frames on purpose, reconnect automatically and share inference fairly between cameras."
tags: ["Python", "OpenCV", "RTSP", "Concurrency", "Computer Vision"]
---

> This post presents a reference design. The scenario, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

A warehouse has 12 cameras looking down at its conveyor belts. The software must spot torn parcels and alert the staff right away.

With one camera, everything is smooth. With all 12:

- The picture on screen falls behind and is minutes late after an hour.
- RAM keeps growing until the program is killed.
- One camera loses power. The power returns, but the picture does not.
- Camera 1 is processed constantly while camera 12 is almost forgotten.

All four come back to one question: **when frames arrive faster than we can process them, where does the excess go?**

## 2. Work out the budget before writing code

**Raw image data.** A 1920 × 1080 frame with 3 bytes per pixel takes about 6.2 MB. Twelve cameras at 25 frames per second produce about **1.9 GB every second**, and each copy costs that much memory bandwidth again.

**Inference capacity.** Suppose the model needs 80 ms per frame. One processor handles 12.5 frames per second. Shared between 12 cameras, that is about **one run per second per camera**.

So most of the 300 frames arriving each second have to be dropped. The only choice is whether to drop them on purpose, or let a queue grow until something breaks.

## 3. Use the sub-stream where it fits

Many cameras publish two streams: a sharp main stream and a low-resolution sub-stream. With a 640 × 360 sub-stream, the raw data of all 12 cameras drops to about 207 MB per second, **9 times less**.

| Task | Use |
|---|---|
| Showing a grid of cameras | Sub-stream |
| Detecting large, nearby objects | Sub-stream, after measuring |
| Small or distant objects, or fine detail | Main stream |
| Enlarging one camera | Main stream, only while viewing |

The sub-stream is not always enough. When an object covers too few pixels, even a good model will struggle.

## 4. A box that holds one frame

In live video, an old frame is worth almost nothing. A queue holding 100 frames at 25 frames per second means we are watching what happened **4 seconds ago**.

Instead of a queue, each camera gets a single slot. A new frame overwrites the old one:

```python
import threading


class LatestFrame:
    def __init__(self):
        self._cond = threading.Condition()
        self._item = None
        self.dropped = 0

    def put(self, frame, captured_at):
        with self._cond:
            if self._item is not None:
                self.dropped += 1
            self._item = (frame, captured_at)
            self._cond.notify()

    def take(self, timeout=1.0):
        with self._cond:
            self._cond.wait_for(lambda: self._item is not None, timeout)
            item, self._item = self._item, None
            return item
```

Two details matter:

- `take` removes the frame, so no frame is processed twice.
- `dropped` counts discarded frames. Dropping is normal, but it must be measurable.

Watch out for **hidden queues**. Many UI toolkits pass signals between threads through an event queue of their own. If every frame goes through it, memory can still grow even though the next stage keeps only one frame. It is safer to let the UI fetch the newest frame at its own pace, for example 10 times per second.

## 5. Reconnecting automatically

Cameras lose their connection every day. The reading loop has to treat that as a normal state:

```python
import random
import time


def backoff_seconds(failures, rand=random.random):
    base = min(30.0, 2.0 ** min(failures - 1, 5))
    return base * (0.5 + rand() / 2)


def capture_loop(open_capture, slot, stop, on_state,
                 clock=time.monotonic, rand=random.random):
    failures = 0
    while not stop.is_set():
        capture = None
        online = False
        try:
            capture = open_capture()
            while not stop.is_set():
                ok, frame = capture.read()
                if not ok:
                    raise ConnectionError("camera returned no frame")
                if not online:
                    online, failures = True, 0
                    on_state("online", None)
                slot.put(frame, clock())
        except Exception as error:
            on_state("offline", str(error))
        finally:
            if capture is not None:
                capture.release()
        failures += 1
        stop.wait(backoff_seconds(failures, rand))
```

- **Growing delays:** 1, 2, 4, 8 and at most 30 seconds, so a camera that is still booting is not hammered.
- **Added randomness:** when the whole network cabinet loses power, the 12 cameras do not all reconnect at the same instant.
- **`stop.wait` instead of `sleep`:** pressing stop takes effect at once rather than after 30 seconds.
- **`release` always runs in `finally`:** otherwise each dropout leaks a connection.

The function that opens the camera needs timeouts. Without them, `read()` can hang for a long time without reporting an error:

```python
import cv2


def open_rtsp(url):
    capture = cv2.VideoCapture(url, cv2.CAP_FFMPEG, [
        cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 5000,
        cv2.CAP_PROP_READ_TIMEOUT_MSEC, 5000,
    ])
    if not capture.isOpened():
        capture.release()
        raise ConnectionError("cannot open camera")
    return capture
```

Do not write RTSP addresses to the log. They often contain the camera's username and password.

## 6. Taking turns fairly

When 12 cameras compete for one model through a shared lock, nothing guarantees the order. A simple scheduler makes it explicit:

```python
class FairScheduler:
    def __init__(self, slots, min_interval=0.5, max_age=1.0):
        self.slots = slots
        self.ids = list(slots)
        self.min_interval = min_interval
        self.max_age = max_age
        self.start = 0
        self.last_run = {}

    def pick(self, now):
        for step in range(len(self.ids)):
            index = (self.start + step) % len(self.ids)
            camera_id = self.ids[index]
            last = self.last_run.get(camera_id, float("-inf"))
            if now - last < self.min_interval:
                continue
            item = self.slots[camera_id].take(timeout=0)
            if item is None:
                continue
            frame, captured_at = item
            if now - captured_at > self.max_age:
                continue
            self.start = (index + 1) % len(self.ids)
            self.last_run[camera_id] = now
            return camera_id, frame, captured_at
        return None
```

The scheduler remembers which camera it just served and starts from the following one next time. It also discards frames that are too old, because an alert about a parcel that left long ago helps nobody.

Times here come from a monotonic clock (`time.monotonic`), which is unaffected when the system clock is adjusted. Timestamps stored in the database should use UTC instead.

## 7. TCP or UDP?

| | TCP | UDP |
|---|---|---|
| Packet loss | Resent, image stays intact | Image may break up |
| Delay on a bad network | Grows | Lower |
| Passing through firewalls | Easier | Harder |

For image analysis I usually start with TCP, because a broken frame can produce a wrong result.

FFmpeg options that shrink its buffers reduce delay, but going too far can stop a stream from opening at all. Change one option at a time and measure on the camera model you will actually use.

## 8. What to monitor

For each camera:

- The age of the frame when processing starts.
- How many times per second it is processed.
- The number of dropped frames.
- The number of reconnections and the last time a frame arrived.

**Frame age** matters most. If it keeps growing, there is a queue somewhere that we do not know about.

## 9. Pros and cons

**Pros:** memory is bounded, delay is stable, and one broken camera does not affect the others.

**Cons:** an event lasting only an instant can be missed. If nothing may be missed, record the video and process it later, or add hardware. No design can process every frame, instantly, on a machine that is not powerful enough.

## Summary

1. Work out the budget first: data coming in and processing capacity.
2. For live video, newest matters more than complete.
3. Drop frames on purpose and count them.
4. Treat lost connections as normal.
5. Share turns fairly between cameras.
6. Measure frame age, not just frames per second.
