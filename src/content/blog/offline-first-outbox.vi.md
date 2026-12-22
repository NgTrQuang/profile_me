---
title: "Phần mềm máy trạm gửi dữ liệu về server: mất mạng vẫn không mất phiếu"
date: "2026-12-22"
description: "Dùng outbox để lưu trước gửi sau, phân loại lỗi, thử lại có kiểm soát và chống trùng ở phía server."
tags: ["Python", "SQLite", "Outbox", "Reliability", "Desktop"]
---

> Bài viết trình bày một thiết kế tham khảo. Kịch bản, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một trạm thu mua nông sản có phần mềm cân chạy trên máy tính tại chỗ. Mỗi lần cân tạo một phiếu, và phiếu phải về được server ở văn phòng.

Mạng ở trạm hay chập chờn. Cách làm đầu tiên là cân xong thì gọi API ngay, và nó hỏng theo nhiều kiểu:

- Mất mạng thì phiếu mất theo, hoặc màn hình đứng chờ.
- Server đã lưu nhưng câu trả lời bị rớt. Máy trạm gửi lại và có hai phiếu.
- Một phiếu sai dữ liệu bị gửi đi gửi lại mãi.
- Mạng có lại, nhiều trạm cùng gửi dồn và server quá tải.

## 2. Lưu trước, gửi sau

Nguyên tắc: **việc cân chỉ phụ thuộc vào ổ đĩa tại chỗ, không phụ thuộc vào mạng**.

Khi lưu phiếu, ta ghi thêm một dòng vào bảng `outbox`, tức "hộp thư đi". Một tiến trình nền sẽ lo việc gửi.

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

Hai lệnh ghi nằm trong **cùng một transaction**. Nếu tách ra, máy tắt đột ngột ở giữa sẽ để lại một phiếu không bao giờ được gửi mà không ai biết.

Mã phiếu là UUID do máy trạm tạo. Nếu dùng số tự tăng, trạm A và trạm B đều có phiếu số 1, và server không phân biệt được.

## 3. Không phải lỗi nào cũng nên thử lại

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

| Tình huống | Xử lý |
|---|---|
| Server bận hoặc lỗi 5xx | Thử lại, chờ lâu dần |
| Mất mạng | Dừng cả lượt, thử lại sau |
| Sai khóa truy cập (401, 403) | Dừng gửi và báo người quản trị |
| Dữ liệu không hợp lệ (400, 422) | Đánh dấu bị từ chối, để người xem lại |

Lỗi xác thực cần được tách riêng. Khi khóa hết hạn, **mọi** phiếu đều bị từ chối, nhưng phiếu không sai. Đánh dấu hỏng cả loạt sẽ tạo thêm một đống việc phải dọn.

## 4. Vòng gửi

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

Mấy điểm đáng để ý:

- **Phiếu lỗi được dời lịch**, nên không chặn phiếu phía sau. Nếu luôn lấy các phiếu cũ nhất, vài chục phiếu hỏng có thể chiếm hết lượt mãi mãi.
- **Mất mạng thì dừng ngay cả lượt.** Không cần chờ hết thời gian cho từng phiếu trong khi biết chắc sẽ thất bại.
- **Không giữ transaction trong lúc gọi mạng**, để việc cân không bị khóa.
- Bắt `OSError` bao được hầu hết lỗi mạng của thư viện chuẩn, và `requests.RequestException` cũng kế thừa từ lớp này.

Tiến trình nền nên chờ trên một sự kiện có thời hạn: có phiếu mới thì được đánh thức ngay, không có gì thì vẫn kiểm tra định kỳ. Chỉ chạy **một** bộ gửi trên mỗi máy, kể cả khi có nút "gửi lại" trên giao diện. Nút đó chỉ nên dời lịch về hiện tại rồi đánh thức bộ gửi.

Khi có nhiều trạm, hãy cộng thêm một khoảng ngẫu nhiên vào thời gian chờ để chúng không gửi lại cùng lúc.

## 5. Chống trùng ở server

Máy trạm không thể biết chắc server đã nhận hay chưa khi câu trả lời bị mất. Cách duy nhất an toàn là **gửi lại, và để server nhận ra phiếu đã có**:

```python
def receive(db, ticket_id, payload):
    with db:
        cursor = db.execute(
            "INSERT INTO received (id, payload) VALUES (?, ?) "
            "ON CONFLICT (id) DO NOTHING", (ticket_id, payload))
    return "created" if cursor.rowcount == 1 else "duplicate"
```

Cả hai trường hợp đều trả về thành công. Nếu trả lỗi cho phiếu trùng, máy trạm sẽ tưởng gửi hỏng.

Nói chính xác thì việc gửi là "**ít nhất một lần**", còn kết quả lưu là "một lần" nhờ khóa chính ở server.

Nếu cùng mã nhưng nội dung khác, đó không phải là gửi lại mà là lỗi. Server nên so sánh nội dung, từ chối và ghi nhận để kiểm tra.

## 6. Gửi kèm ảnh

Nếu mỗi phiếu có một tấm ảnh, đừng nhét ảnh dạng Base64 vào JSON khi không cần. Nó làm dữ liệu lớn thêm khoảng một phần ba, và một phiếu nhỏ phải chờ cả tấm ảnh.

Nên gửi phiếu trước, rồi gửi ảnh riêng với cùng mã phiếu. Mạng yếu thì số liệu vẫn về kịp.

Dù theo cách nào, hãy dùng HTTPS, và **không ghi khóa truy cập hay nội dung ảnh vào log**. Log chỉ cần mã phiếu, kết quả và thời gian.

## 7. Cho người dùng thấy trạng thái

Người ở trạm cần biết ba điều:

- Còn bao nhiêu phiếu chưa gửi, và phiếu cũ nhất từ lúc nào.
- Lần gửi thành công gần nhất.
- Phiếu nào bị từ chối, vì sao.

**Tuổi của phiếu chưa gửi cũ nhất** là chỉ số tốt để cảnh báo. Mười phiếu chờ trong một phút là bình thường, một phiếu chờ hai ngày thì không.

## 8. Những kịch bản cần kiểm thử

| Kịch bản | Kết quả mong đợi |
|---|---|
| Mất mạng khi đang cân | Phiếu vẫn lưu, gửi sau |
| Server lưu xong nhưng rớt câu trả lời | Gửi lại, server vẫn chỉ có một phiếu |
| Khóa truy cập hết hạn | Dừng gửi, không phiếu nào bị đánh dấu hỏng |
| Một phiếu sai dữ liệu | Chỉ phiếu đó bị từ chối, phiếu khác vẫn đi |
| Ghi outbox thất bại | Phiếu cũng không được lưu |

Hàm gửi và thời gian đều truyền từ ngoài vào, nên cả năm kịch bản chạy được mà không cần mạng.

## 9. Ưu và nhược điểm

**Ưu điểm:** làm việc được khi mất mạng, không mất phiếu khi tắt máy, dễ biết còn thiếu gì.

**Nhược điểm:** dữ liệu ở server đến trễ, ổ đĩa của máy trạm trở nên quan trọng nên cần sao lưu, và bảng outbox phải được dọn định kỳ.

## Tóm lại

1. Lưu tại chỗ trước, gửi sau.
2. Ghi phiếu và outbox trong cùng một transaction.
3. Phân loại lỗi trước khi thử lại.
4. Một phiếu hỏng không được chặn phiếu khác.
5. Server chống trùng bằng mã do máy trạm tạo.
