---
title: "Face recognition with embeddings: the top score is not always the right person"
date: "2026-12-22"
description: "Match vectors, choose thresholds from data, confirm over several frames and protect biometric data."
tags: ["Python", "NumPy", "Face Recognition", "Privacy", "Computer Vision"]
---

> This post presents a reference design. The scenario, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

A gym lets members **volunteer** to check in with their face. Anyone who prefers not to can swipe a card as usual.

The prototype works on the first day. Real use brings surprises:

- A visitor walking past is greeted with a member's name.
- Two people enter together and only one is recorded.
- Someone standing at the camera for 5 seconds creates 15 check-ins.
- A member asks: "Where is my photo stored, and for how long?"

## 2. What is an embedding?

A model turns a face into a list of numbers, for example 512 of them, called an **embedding**. Two photos of the same person give two vectors pointing in nearly the same direction.

The flow is:

1. Detect the face in the image.
2. Align it using the eyes, nose and mouth.
3. Create the embedding.
4. Compare it with the enrolled embeddings.
5. Decide who it is, or answer **unknown**.

Step 5 is the part developers design, and it is where most mistakes begin.

## 3. Matching in memory

Once every vector is normalised to length 1, cosine similarity is simply the dot product. Comparing against every member becomes one matrix multiplication:

```python
from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class Gallery:
    person_ids: tuple
    matrix: np.ndarray


def normalize(vector):
    vector = np.asarray(vector, dtype=np.float32)
    length = np.linalg.norm(vector)
    if not np.isfinite(length) or length == 0:
        return None
    return vector / length


def build_gallery(rows):
    person_ids, vectors = [], []
    for person_id, vector in rows:
        unit = normalize(vector)
        if unit is not None:
            person_ids.append(person_id)
            vectors.append(unit)
    matrix = np.stack(vectors) if vectors else np.empty((0, 0), np.float32)
    return Gallery(tuple(person_ids), matrix)
```

A thousand 512-dimension `float32` vectors take only about 2 MB. At this size, computing directly in RAM is fast, and the search itself is exact.

`Gallery` never changes after it is built. When a member joins, we build a new one and swap the reference. Every processing thread must read from **the same place**, or some of them will keep using old data forever.

**When does vector search belong in the database?** When there are very many vectors, when several machines query them, or when the search needs extra filters. PostgreSQL offers `pgvector` for this. Remember that approximate indexes such as HNSW are faster but can miss the best match.

## 4. Being able to say "unknown"

The search **always** returns a nearest person, even when the face at the camera was never enrolled. That is why two conditions are needed:

```python
def best_two(gallery, query):
    unit = normalize(query)
    if unit is None or not gallery.person_ids:
        return []
    best = {}
    for person_id, score in zip(gallery.person_ids, gallery.matrix @ unit):
        best[person_id] = max(best.get(person_id, -1.0), float(score))
    ranked = sorted(best.items(), key=lambda pair: pair[1], reverse=True)
    return ranked[:2]


def decide(candidates, min_score, min_margin):
    if not candidates or candidates[0][1] < min_score:
        return None
    if len(candidates) > 1:
        if candidates[0][1] - candidates[1][1] < min_margin:
            return None
    return candidates[0][0]
```

- **`min_score`:** is it similar enough?
- **`min_margin`:** is it clearly ahead of the second person? With scores of 0.62 and 0.60, the system should decline rather than guess.

One person may have several enrolled photos, so scores must be grouped by person before comparing first and second place.

## 5. A threshold is not a number to copy

Thresholds found online were measured with another model, another camera and other lighting. The right way is to collect two groups of scores from your own environment, with the participants' consent: pairs of the same person and pairs of different people.

```python
import numpy as np


def error_rates(same_person, different_people, threshold):
    missed = np.mean(np.asarray(same_person) < threshold)
    confused = np.mean(np.asarray(different_people) >= threshold)
    return float(missed), float(confused)
```

- **`missed`:** the right person is rejected. This is annoying.
- **`confused`:** a different person is accepted. This is wrong.

Raising the threshold reduces confusion but increases misses. Where to stop is a business decision: checking in at a gym is not the same as opening a safe.

**The more people enrolled, the easier it is to confuse them.** Suppose one pair is confused 0.01% of the time and the comparisons are independent. When a stranger is compared with 1,000 members, the chance of matching at least one is about **9.5%**. A threshold that suits 50 people may no longer suit 1,000.

Measure separately for different groups of people and lighting conditions too. A good average can hide a group that is regularly misidentified.

## 6. From frames to one check-in

A single frame is not enough to decide. The filter below requires the same person to be recognised several times within a short period before recording **one** check-in:

```python
from collections import deque


class CheckInFilter:
    def __init__(self, votes=3, window=2.0, cooldown=60.0):
        self.votes = votes
        self.window = window
        self.cooldown = cooldown
        self.hits = {}
        self.last_event = {}

    def observe(self, person_id, now):
        last = self.last_event.get(person_id, float("-inf"))
        if now - last < self.cooldown:
            return False
        hits = self.hits.setdefault(person_id, deque())
        hits.append(now)
        while now - hits[0] > self.window:
            hits.popleft()
        if len(hits) < self.votes:
            return False
        del self.hits[person_id]
        self.last_event[person_id] = now
        return True
```

The important point is that the cooldown is kept **per person**. If it were shared by the whole camera, whoever walks right behind would be ignored.

With several cameras, they must share this filter, or the database must block duplicates with a unique constraint.

## 7. Enrolment photos decide half of the result

- Accept only photos with **exactly one** face. Taking whichever face comes first may enrol someone standing in the background.
- Reject photos that are too small, blurred or turned too far, and explain why.
- Use the same model and preprocessing as at recognition time, including the colour channel order.
- Store the model version next to the vector. Changing the model means regenerating everything, because vectors from two models cannot be compared.

## 8. Printed photos and phone screens

Recognition answers "who does this look like", not "is a real person standing here". A photo can fool the system if there is no **anti-spoofing** step.

Choose according to the risk: liveness detection, a depth camera, an added card or PIN, or a member of staff watching. Important actions should not rely on a face alone.

## 9. Privacy is part of the design

A leaked password can be changed. A face cannot.

- **Real consent:** explain clearly and always offer another way to check in. Children need far stricter care, including a guardian's consent.
- **Store as little as possible:** if the photo is not needed, do not keep it. Do not keep images of strangers passing by.
- **Set a time limit:** delete automatically. When a member withdraws consent, remove photos, vectors and copies.
- **Protect it:** encrypt in transit and at rest, limit who can view it, and record who did. Embeddings are sensitive data too.
- **Keep images out of the logs.**
- **Read the law where you deploy**, because biometric data often has its own rules.

Also check the licence of the **model**, not only of the library. Some open-source libraries allow commercial use while the pretrained models they come with are for research only.

## 10. Pros and cons

**Pros:** adding a person requires no retraining, search is fast, and every step can be tested with synthetic data.

**Cons:** there is always an error rate, results depend on lighting and face angle, and the data carries a heavy responsibility. People must have a way to correct a wrong result.

## Summary

1. A search always returns someone. The system must be able to say "unknown".
2. Choose thresholds from your own data and measure again as the number of people grows.
3. Confirm over several frames and remove duplicates per person.
4. Control photo quality at enrolment.
5. Consider privacy and licences before writing code.
