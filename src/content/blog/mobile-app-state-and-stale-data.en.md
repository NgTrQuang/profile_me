---
title: "Showing the right data in a Flutter app: late responses, lost connections and auto-refresh"
date: "2026-12-22"
description: "Model screen states, stop old responses from overwriting new ones, refresh without draining the battery and keep users logged in when offline."
tags: ["Flutter", "Dart", "Mobile", "State Management", "UX"]
---

> This post presents a reference design. The application, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

A coffee chain has an app where managers check sales. The user picks a store, and the app loads the figures and refreshes them every minute.

On office wifi it works perfectly. In the real world:

- You pick store A and quickly switch to B. The screen says B but shows A's numbers.
- The connection drops and the screen goes blank, although there was data a minute ago.
- The app keeps calling the API all night from inside a pocket.
- You open the app without a signal and are thrown back to the login screen.

None of these bugs crash the app, so no crash report is ever sent.

## 2. Name every state

A common approach is a few separate variables: `isLoading`, `data` and `error`. Three variables allow many meaningless combinations, such as loading and failed at once.

Dart 3 has `sealed class`, which lets you list exactly the states that exist:

```dart
sealed class ViewState<T> {
  const ViewState();
}

class Loading<T> extends ViewState<T> {
  const Loading();
}

class Failed<T> extends ViewState<T> {
  const Failed();
}

class Ready<T> extends ViewState<T> {
  const Ready(this.data, this.updatedAt, {this.isStale = false});

  final T data;
  final DateTime updatedAt;
  final bool isStale;
}
```

With `switch`, the compiler makes you handle every case. A forgotten error screen becomes a compile error instead of something a customer finds.

`Ready` with an empty list needs its own design too. "No orders yet today" is very different from "Could not load data".

## 3. Old responses must not overwrite new ones

Request A may be sent first but arrive after B. If you display whatever comes in, the final result depends on network speed.

I number every load and accept only the result of the latest one:

```dart
class SalesController extends ChangeNotifier {
  SalesController(this._fetchSales);

  final Future<List<int>> Function(String storeId) _fetchSales;
  ViewState<List<int>> state = const Loading();
  String? _storeId;
  int _latest = 0;

  Future<void> selectStore(String storeId) {
    _storeId = storeId;
    state = const Loading(); // don't keep the previous store's figures
    notifyListeners();
    return refresh();
  }

  Future<void> refresh() async {
    final storeId = _storeId;
    if (storeId == null) return;
    final request = ++_latest;

    ViewState<List<int>> next;
    try {
      next = Ready(await _fetchSales(storeId), DateTime.now());
    } catch (_) {
      next = switch (state) {
        Ready(:final data, :final updatedAt) => Ready(data, updatedAt, isStale: true),
        _ => const Failed(),
      };
    }

    if (request != _latest) return; // a newer load has started
    state = next;
    notifyListeners();
  }

  @override
  void dispose() {
    _latest++; // ignore any response still on its way
    super.dispose();
  }
}
```

One small mechanism solves three problems: switching stores quickly, pulling to refresh repeatedly, and leaving the screen before a request finishes.

You can also cancel the old request, for example with Dio's `CancelToken`, to save bandwidth. Keep the number anyway, because the response may have arrived just before the cancellation.

## 4. Old data beats a blank screen

In the code above, if a refresh fails while data is available, the app **keeps it and marks it as stale**. The interface shows "Updated at 9:42, no connection".

Never hide the failure. With an empty `catch` block, users look at yesterday's figures and think they are today's. In a management app, that is worse than an error message.

## 5. Refreshing properly

`Timer.periodic` has two problems: it fires again even if the last call has not finished, and it keeps running when nobody is looking. I only schedule the next run once the current one is done:

```dart
class Poller {
  Poller(this._task, this._interval);

  final Future<void> Function() _task;
  final Duration _interval;
  Timer? _timer;
  int _run = 0;
  bool _active = false;

  void start() {
    if (_active) return;
    _active = true;
    _loop(++_run);
  }

  void stop() {
    _active = false;
    _run++;
    _timer?.cancel();
  }

  Future<void> _loop(int run) async {
    try {
      await _task();
    } catch (_) {
      // the task reports its own errors; the loop must survive
    }
    if (run == _run) _timer = Timer(_interval, () => _loop(run));
  }
}
```

The `_run` variable ensures that stopping and immediately starting again does not create two parallel loops.

The app calls `stop()` when it goes to the background and `start()` when it returns, based on `AppLifecycleState`. Because `start()` loads right away, users always see fresh figures when they open the app.

The frequency should match how fast the data changes. If the server only has new figures every few minutes, asking every 5 seconds just wastes battery.

## 6. Logging in without a connection

When the app opens, there is a saved token but the server cannot be reached. These are two different situations:

| Result | Meaning | Action |
|---|---|---|
| Server returns `401` | The token is no longer valid | Delete it and go to the login screen |
| Timeout, no network, `5xx` | Unknown | Keep the token, show old data or a retry button |

The router must handle the second case as well. If it only knows "logged in" and "logged out", the app gets stuck on the splash screen or throws users out for no reason.

Store the token with `flutter_secure_storage`, which uses Keychain and Keystore. `SharedPreferences` is fine for display settings, not for secrets. HTTP logging should also mask the `Authorization` header and passwords, even in debug builds.

## 7. Long lists

Page-number pagination has a subtle bug: when new orders are inserted at the top, page 2 repeats part of page 1.

For lists that change constantly, I use a **cursor**: "give me the 20 items before this one". Results don't shift, and the database does not have to skip thousands of rows.

If you can't change the API yet, remove duplicates by ID in the app. Also, only advance the page number **after a successful load**, or one network error will lose a whole page.

## 8. The contract between app and server

A website can be updated instantly, but an app cannot: people may keep an old version for months. So:

- The server only **adds** fields; it does not rename or remove them right away.
- The app ignores unknown fields and has defaults for missing ones.
- There is one consistent response format. The app should not have to guess whether the data is in `data`, in `items` or at the root.
- There is a way to require an update when a version is too old.

## 9. Scenarios to test

| Scenario | Expected result |
|---|---|
| Pick A, then B; A responds last | B's figures are shown |
| Data is on screen and a refresh fails | Data stays, marked as stale |
| Switch stores and the load fails | An error, not the previous store's figures |
| Leave the screen while loading | No error |
| Loading takes longer than the refresh interval | No two requests in parallel |
| Open the app with no network | Still logged in |

These classes don't depend on the interface, so they can be unit tested with a fake load function and no emulator.

## 10. Pros and cons

**Pros:** clear states, no mixed-up data, less battery use, easy to test.

**Cons:** more code than `setState`. For a static screen, `FutureBuilder` is enough.

With many screens, consider Riverpod or Bloc, which already include most of these mechanisms. Understanding the problem first helps you use the library well.

## Summary

1. List every state, including empty and stale.
2. Accept only the response to the latest request.
3. Keep old data, but say that it is old.
4. Stop refreshing when nobody is looking.
5. Being offline is not the same as being logged out.
