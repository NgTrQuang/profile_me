---
title: "Phân quyền trong hệ thống nhiều tổ chức: đăng nhập rồi chưa có nghĩa là được xem"
date: "2026-12-22"
description: "Ba lớp kiểm tra quyền, cách giới hạn truy vấn theo tổ chức, chính sách tập trung và bộ kiểm thử giúp dữ liệu không lẫn giữa các khách hàng."
tags: ["Node.js", "Security", "Authorization", "Multi-tenant", "System Design"]
---

> Bài viết trình bày một thiết kế tham khảo. Sản phẩm, vai trò và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một ứng dụng quản lý dự án phục vụ nhiều công ty trên cùng một database. Mỗi công ty có một không gian làm việc (workspace) riêng.

Lan đăng nhập hợp lệ và mở dự án của mình tại `/projects/42`. Nếu Lan đổi địa chỉ thành `/projects/43`, vốn thuộc công ty khác, điều gì sẽ xảy ra?

Lỗi ở tình huống này có tên là **Broken Object Level Authorization**, đứng đầu danh sách OWASP API Security Top 10 năm 2023. Nó phổ biến vì code vẫn chạy đúng trong mọi thử nghiệm thông thường: người viết hiếm khi thử bằng tài khoản của công ty khác.

## 2. Ba câu hỏi khác nhau

| Lớp | Câu hỏi | Ví dụ |
|---|---|---|
| Xác thực | Bạn là ai? | Phiên đăng nhập còn hợp lệ |
| Vai trò | Bạn được làm loại việc này không? | Thành viên không được xóa dự án |
| Phạm vi dữ liệu | Bạn được làm việc này **trên bản ghi này** không? | Dự án phải thuộc workspace của bạn |

Middleware kiểu `requireRole('manager')` chỉ trả lời hai câu đầu. Người quản lý của công ty A vẫn là quản lý, kể cả khi đang mở dữ liệu của công ty B.

## 3. Phạm vi phải do server quyết định

`workspaceId` trong body, query hoặc URL chỉ là **điều client yêu cầu**, không phải bằng chứng về quyền. Server xác định phạm vi từ phiên đăng nhập và quan hệ thành viên lưu trong database:

```js
async function loadActor(req, res, next) {
  const membership = await memberships.findOne({
    userId: req.session.userId,
    workspaceId: req.session.workspaceId,
    status: 'active',
  });
  if (!membership) return res.status(401).json({ error: 'unauthenticated' });

  const { userId, workspaceId, role } = membership;
  req.actor = { userId, workspaceId, role };
  next();
}
```

Đọc quan hệ thành viên ở mỗi request tốn thêm một truy vấn. Đổi lại, khi một người bị thu hồi quyền, thay đổi có hiệu lực ngay.

Nếu ghi vai trò vào JWT, ta tiết kiệm được truy vấn nhưng quyền cũ tồn tại tới khi token hết hạn. Cách trung hòa là token ngắn hạn, hoặc cache vài giây và xóa cache khi quyền thay đổi.

## 4. Đưa phạm vi vào truy vấn

Cách dễ sai là tải dữ liệu trước, kiểm tra sau, và phải nhớ làm điều đó ở từng endpoint. Tôi muốn việc quên trở nên khó hơn việc làm đúng:

```js
function projectsFor(actor) {
  const scope = { workspaceId: actor.workspaceId };

  return {
    findById: (id) => projects.findOne({ $and: [{ _id: id }, scope] }),
    list: (filter = {}) => projects.find({ $and: [filter, scope] }),
    updateById: (id, changes) =>
      projects.updateOne({ $and: [{ _id: id }, scope] }, { $set: changes }),
  };
}
```

Controller không dùng trực tiếp collection, chỉ dùng `projectsFor(req.actor)`. Phạm vi luôn được thêm vào, và `$and` đảm bảo bộ lọc không thể ghi đè lên nó.

Hai điều cần nhớ:

- `filter` và `changes` phải được tạo từ danh sách trường cho phép. Đừng truyền thẳng `req.query` hay `req.body`, nếu không client có thể chèn toán tử truy vấn hoặc tự đổi `workspaceId`.
- Index nên bắt đầu bằng `workspaceId`, vì mọi truy vấn đều lọc theo trường này.

## 5. Chính sách ở một nơi

Phần còn lại là quyền theo hành động. Nếu mỗi controller tự viết `if (role === ...)`, không ai trả lời được câu hỏi "ai xóa được dự án?" mà không đọc toàn bộ code.

```js
const isManager = (actor) => ['owner', 'manager'].includes(actor.role);

const POLICY = {
  'project:read': () => true,
  'project:update': (actor, project) => isManager(actor) || project.leadId === actor.userId,
  'project:delete': (actor) => actor.role === 'owner',
};

function can(actor, action, resource) {
  if (resource.workspaceId !== actor.workspaceId) return false;
  const rule = POLICY[action];
  return rule ? rule(actor, resource) : false; // không có luật thì từ chối
}
```

Hàm `can` kiểm tra lại workspace dù truy vấn đã giới hạn. Đây là lớp phòng thủ thứ hai, dành cho ngày có người vô tình lấy dữ liệu bằng đường khác.

Controller khi đó khá ngắn:

```js
app.patch('/projects/:id', loadActor, async (req, res) => {
  const repo = projectsFor(req.actor);
  const project = await repo.findById(req.params.id);
  if (!project) return res.status(404).json({ error: 'not_found' });

  if (!can(req.actor, 'project:update', project)) {
    return res.status(403).json({ error: 'forbidden' });
  }

  const changes = parseProjectChanges(req.body); // chỉ nhận name, dueDate
  if (!changes) return res.status(400).json({ error: 'invalid_changes' });

  await repo.updateById(project._id, changes);
  return res.json({ status: 'updated' });
});
```

Dự án của công ty khác trả về `404`, giống hệt dự án không tồn tại. Trả `403` sẽ vô tình xác nhận rằng mã đó có thật. `403` chỉ dành cho người đã được phép thấy bản ghi nhưng không được làm hành động đó.

## 6. Những đường đi thường bị quên

Endpoint đọc và sửa cơ bản thường được kiểm tra kỹ. Các chỗ sau dễ bị bỏ sót hơn:

- **Xuất file và báo cáo**, vì dùng truy vấn riêng.
- **Thao tác hàng loạt**, khi danh sách có lẫn mã của tổ chức khác.
- **Tra cứu bằng khóa phụ**, như số sê-ri hay mã đơn hàng.
- **Hành động có tác dụng bên ngoài**, như gửi email hoặc điều khiển thiết bị.
- **WebSocket**, khi quyền chỉ được kiểm tra lúc kết nối.
- **Tác vụ nền**, vốn không có người dùng đăng nhập nên phải truyền rõ phạm vi.
- **Liên kết tới bản ghi khác**, ví dụ gán người phụ trách thuộc công ty khác.

Ẩn nút trên giao diện giúp trải nghiệm tốt hơn, nhưng không phải là phân quyền. Mọi kiểm tra phải nằm ở server.

## 7. Kiểm thử bằng ma trận

Phân quyền rất hợp với kiểm thử tự động, vì có thể viết thành bảng:

| Người gọi | Đọc | Sửa | Xóa |
|---|---|---|---|
| Owner cùng workspace | 200 | 200 | 200 |
| Thành viên cùng workspace | 200 | 403 | 403 |
| Trưởng dự án | 200 | 200 | 403 |
| Owner của workspace khác | 404 | 404 | 404 |
| Chưa đăng nhập | 401 | 401 | 401 |

Dòng thứ tư là quan trọng nhất. Tôi muốn mỗi endpoint mới đều phải có ca kiểm thử bằng tài khoản **có quyền cao nhất ở tổ chức khác**.

## 8. Chọn mức độ cách ly

| Mô hình | Ưu điểm | Nhược điểm |
|---|---|---|
| Chung bảng, có `workspaceId` | Rẻ, dễ vận hành | Quên một điều kiện lọc là lộ dữ liệu |
| Mỗi tổ chức một schema | Cách ly tốt hơn | Khó nâng cấp khi có nhiều tổ chức |
| Mỗi tổ chức một database | Cách ly mạnh, dễ sao lưu riêng | Tốn chi phí và công vận hành |

Với PostgreSQL, Row-Level Security cho phép database tự áp dụng điều kiện lọc, là một lớp bảo vệ rất đáng dùng cho mô hình đầu tiên. Với MongoDB, trách nhiệm chính nằm ở lớp truy cập dữ liệu của ứng dụng.

## 9. Ưu và nhược điểm

**Ưu điểm:** khó quên kiểm tra, chính sách nằm một chỗ, dễ kiểm thử.

**Nhược điểm:** thêm một lớp trừu tượng, thêm truy vấn mỗi request. Quản trị viên hệ thống cần xem dữ liệu của nhiều tổ chức phải có đường đi riêng, có ghi nhật ký.

Khi quy tắc phức tạp hơn, như chia sẻ từng tài liệu hay nhóm lồng nhau, nên cân nhắc một công cụ phân quyền chuyên dụng.

## Tóm lại

1. Vai trò và phạm vi dữ liệu là hai kiểm tra khác nhau.
2. Phạm vi lấy từ server, không lấy từ client.
3. Đưa phạm vi vào truy vấn để khó quên.
4. Không có luật thì từ chối.
5. Luôn kiểm thử bằng tài khoản của tổ chức khác.
