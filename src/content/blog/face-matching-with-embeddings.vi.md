---
title: "Nhận diện khuôn mặt bằng embedding: điểm cao nhất chưa chắc là đúng người"
date: "2026-12-22"
description: "So khớp vector, chọn ngưỡng bằng dữ liệu, xác nhận qua nhiều khung hình và bảo vệ dữ liệu sinh trắc học."
tags: ["Python", "NumPy", "Face Recognition", "Privacy", "Computer Vision"]
---

> Bài viết trình bày một thiết kế tham khảo. Kịch bản, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một phòng gym cho hội viên **tự nguyện** đăng ký check-in bằng khuôn mặt. Ai không muốn thì quẹt thẻ như bình thường.

Bản thử nghiệm hoạt động ngay trong ngày đầu. Đưa vào dùng thật thì gặp chuyện:

- Khách lạ đi ngang được chào bằng tên của một hội viên.
- Hai người vào cùng lúc, chỉ một người được ghi nhận.
- Một người đứng trước camera 5 giây tạo ra 15 lượt check-in.
- Có người hỏi: "Ảnh của tôi được lưu ở đâu, bao lâu?"

## 2. Embedding là gì?

Model biến một khuôn mặt thành một dãy số, ví dụ 512 số, gọi là **embedding**. Hai ảnh của cùng một người cho ra hai vector gần cùng hướng.

Luồng xử lý:

1. Phát hiện khuôn mặt trong ảnh.
2. Căn chỉnh theo mắt, mũi, miệng.
3. Tạo embedding.
4. So với các embedding đã đăng ký.
5. Quyết định: là ai, hoặc **không biết**.

Bước 5 là phần do lập trình viên thiết kế, và cũng là nơi phần lớn lỗi phát sinh.

## 3. So khớp trong bộ nhớ

Khi mọi vector đã được chuẩn hóa về độ dài 1, độ tương đồng cosine chính là tích vô hướng. So với toàn bộ hội viên chỉ còn là một phép nhân ma trận:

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

Một nghìn vector 512 chiều kiểu `float32` chỉ chiếm khoảng 2 MB. Với quy mô này, tính trực tiếp trong RAM vừa nhanh vừa chính xác tuyệt đối về mặt tìm kiếm.

`Gallery` không thay đổi sau khi tạo. Khi có hội viên mới, ta dựng một bản mới rồi thay cả tham chiếu. Mọi luồng xử lý phải đọc từ **cùng một nơi**, nếu không sẽ có luồng dùng mãi dữ liệu cũ.

**Khi nào cần tìm vector trong database?** Khi số lượng rất lớn, khi nhiều máy cùng truy vấn, hoặc khi cần lọc kèm điều kiện. PostgreSQL có `pgvector` cho việc này. Nên nhớ chỉ mục gần đúng như HNSW nhanh hơn nhưng có thể bỏ sót kết quả tốt nhất.

## 4. Biết nói "không biết"

Phép tìm kiếm **luôn** trả về một người gần nhất, kể cả khi người đứng trước camera chưa từng đăng ký. Vì vậy cần hai điều kiện:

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

- **`min_score`:** đủ giống chưa?
- **`min_margin`:** có hơn hẳn người đứng thứ hai không? Nếu hai người đạt 0,62 và 0,60, hệ thống nên từ chối thay vì đoán.

Một người có thể có nhiều ảnh đăng ký, nên phải gộp điểm theo người trước khi so hạng nhất với hạng nhì.

## 5. Ngưỡng không phải con số để chép

Ngưỡng tìm thấy trên mạng được đo với model khác, camera khác và ánh sáng khác. Cách đúng là gom hai nhóm điểm số từ chính môi trường của mình, với sự đồng ý của người tham gia: các cặp cùng người và các cặp khác người.

```python
import numpy as np


def error_rates(same_person, different_people, threshold):
    missed = np.mean(np.asarray(same_person) < threshold)
    confused = np.mean(np.asarray(different_people) >= threshold)
    return float(missed), float(confused)
```

- **`missed`:** đúng người nhưng bị từ chối. Gây phiền.
- **`confused`:** khác người nhưng được chấp nhận. Gây sai.

Tăng ngưỡng thì giảm nhầm nhưng tăng bỏ sót. Chọn điểm nào là quyết định của nghiệp vụ: check-in phòng gym khác với mở két sắt.

**Số người càng đông, càng dễ nhầm.** Giả sử tỉ lệ nhầm của một cặp là 0,01% và các lần so sánh độc lập với nhau. So một người lạ với 1.000 hội viên, xác suất giống ít nhất một người là khoảng **9,5%**. Vì vậy ngưỡng tốt cho 50 người có thể không còn tốt cho 1.000 người.

Cũng nên đo riêng theo từng nhóm người và điều kiện ánh sáng. Con số trung bình đẹp có thể che đi một nhóm thường xuyên bị nhận sai.

## 6. Từ khung hình đến một lượt check-in

Một khung hình chưa đủ để kết luận. Bộ lọc dưới đây yêu cầu nhận ra cùng một người vài lần trong thời gian ngắn, rồi mới ghi nhận **một** lượt:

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

Điểm quan trọng là thời gian nghỉ được tính **riêng cho từng người**. Nếu tính chung cho cả camera, người đi ngay phía sau sẽ bị bỏ qua.

Nếu có nhiều camera, bộ lọc này phải dùng chung giữa các camera, hoặc để database chặn trùng bằng một ràng buộc duy nhất.

## 7. Ảnh đăng ký quyết định một nửa kết quả

- Chỉ chấp nhận ảnh có **đúng một** khuôn mặt. Lấy đại khuôn mặt đầu tiên có thể gán nhầm người đứng phía sau.
- Từ chối ảnh quá nhỏ, mờ hoặc nghiêng nhiều, và báo rõ lý do.
- Dùng cùng model và cùng cách tiền xử lý với lúc nhận diện, kể cả thứ tự kênh màu.
- Lưu phiên bản model bên cạnh vector. Đổi model là phải tạo lại toàn bộ, vì vector của hai model không so được với nhau.

## 8. Ảnh in và màn hình điện thoại

Nhận diện trả lời "giống ai", không trả lời "có phải người thật đang đứng đây". Một tấm ảnh có thể đánh lừa hệ thống nếu không có bước **chống giả mạo**.

Tùy rủi ro mà chọn: kiểm tra thực thể sống, camera chiều sâu, thêm thẻ hoặc mã PIN, hay có nhân viên quan sát. Với việc quan trọng, không nên chỉ dựa vào khuôn mặt.

## 9. Quyền riêng tư là một phần của thiết kế

Mật khẩu lộ thì đổi được, khuôn mặt thì không.

- **Đồng ý thật sự:** giải thích rõ và luôn có cách khác để check-in. Với trẻ em cần sự chặt chẽ hơn nhiều, gồm cả sự đồng ý của người giám hộ.
- **Lưu ít nhất:** nếu không cần ảnh thì đừng lưu ảnh. Không giữ hình của người lạ đi ngang.
- **Có thời hạn:** tự động xóa, và khi hội viên rút lại đồng ý thì xóa cả ảnh, vector lẫn bản sao.
- **Bảo vệ:** mã hóa khi truyền và khi lưu, phân quyền xem, ghi lại ai đã xem. Embedding cũng là dữ liệu nhạy cảm.
- **Không đưa ảnh vào log.**
- **Đọc luật tại nơi triển khai**, vì dữ liệu sinh trắc học thường có quy định riêng.

Ngoài ra, hãy kiểm tra **giấy phép của model**, không chỉ của thư viện. Có thư viện mã nguồn mở cho phép dùng thương mại, nhưng model huấn luyện sẵn đi kèm chỉ được dùng cho nghiên cứu.

## 10. Ưu và nhược điểm

**Ưu điểm:** thêm người mới không cần huấn luyện lại, tìm kiếm nhanh, và từng bước đều kiểm thử được bằng dữ liệu giả.

**Nhược điểm:** luôn có tỉ lệ sai, phụ thuộc ánh sáng và góc mặt, và mang theo trách nhiệm lớn về dữ liệu. Phải có cách để con người sửa một kết quả sai.

## Tóm lại

1. Tìm kiếm luôn trả về ai đó. Hệ thống phải biết nói "không biết".
2. Chọn ngưỡng bằng dữ liệu của chính mình và đo lại khi số người tăng.
3. Xác nhận qua nhiều khung hình, chống trùng theo từng người.
4. Kiểm soát chất lượng ảnh ngay từ lúc đăng ký.
5. Quyền riêng tư và giấy phép phải được xét trước khi viết code.
