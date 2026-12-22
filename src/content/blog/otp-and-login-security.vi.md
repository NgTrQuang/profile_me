---
title: "OTP và đăng nhập an toàn: sáu chữ số cần những lớp bảo vệ nào?"
date: "2026-12-22"
description: "Tạo, lưu và kiểm tra OTP đúng cách với Redis, giới hạn số lần thử, không để lộ tài khoản tồn tại và quản lý phiên đăng nhập có thể thu hồi."
tags: ["Node.js", "Redis", "Security", "Authentication", "System Design"]
---

> Bài viết trình bày một thiết kế tham khảo. Ứng dụng, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một ứng dụng đặt vé cần xác minh email khi đăng ký. Luồng nhìn qua rất đơn giản: tạo mã 6 số, gửi email, người dùng nhập lại.

Nhưng 6 chữ số chỉ có 1.000.000 khả năng. Với máy tính, đó là con số nhỏ. Độ an toàn của OTP vì vậy không nằm ở bản thân mã, mà ở **các giới hạn xung quanh nó**:

- Mã sống trong bao lâu?
- Được nhập sai mấy lần?
- Được yêu cầu gửi mã mấy lần?
- Mã có dùng lại được không?
- Phản hồi có để lộ ai đã có tài khoản không?

## 2. Tạo và lưu mã

```js
const digest = (challengeId, code) =>
  createHmac('sha256', OTP_KEY).update(`${challengeId}:${code}`).digest('hex');

async function createChallenge({ email, purpose }) {
  const challengeId = randomUUID();
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const key = `challenge:${challengeId}`;

  await redis
    .multi()
    .hset(key, { email, purpose, digest: digest(challengeId, code), attempts: 0 })
    .expire(key, 300)
    .exec();

  await emailQueue.add({ to: email, template: 'otp', code });
  return challengeId; // client giữ mã này, không bao giờ nhận được OTP
}
```

**Dùng bộ sinh ngẫu nhiên mật mã.** `randomInt` của module `crypto` được thiết kế cho việc này. `Math.random` thì không, vì kết quả có thể bị đoán.

**Lưu HMAC, không lưu mã gốc.** Băm thông thường là chưa đủ: chỉ có một triệu khả năng, nên ai đọc được Redis có thể thử hết trong chớp mắt. HMAC cần thêm một khóa nằm ngoài Redis.

**Gắn mã với mục đích.** Mã xác minh email không được dùng để đặt lại mật khẩu. Trường `purpose` đảm bảo điều đó.

**Gửi email qua hàng đợi.** Người dùng không phải chờ máy chủ email. Hàng đợi có chứa mã gốc nên cũng cần được bảo vệ, và công việc phải được xóa sau khi gửi.

## 3. Kiểm tra mã trong một bước

Kiểm tra OTP gồm nhiều việc: đọc mã, tăng số lần thử, so sánh, rồi xóa. Nếu làm bằng nhiều lệnh rời, hai request song song có thể cùng vượt qua giới hạn hoặc cùng dùng một mã.

Redis chạy một script Lua trọn vẹn, không xen lệnh khác vào giữa:

```js
const VERIFY = `
  local c = redis.call('HMGET', KEYS[1], 'digest', 'purpose', 'email')
  if not c[1] then return false end

  local attempts = redis.call('HINCRBY', KEYS[1], 'attempts', 1)
  if attempts > tonumber(ARGV[3]) then
    redis.call('DEL', KEYS[1])
    return false
  end

  if c[1] ~= ARGV[1] or c[2] ~= ARGV[2] then return false end

  redis.call('DEL', KEYS[1])
  return c[3]
`;

// Trả về email đã xác minh, hoặc null
const verifyChallenge = ({ challengeId, code, purpose }) =>
  redis.eval(VERIFY, 1, `challenge:${challengeId}`, digest(challengeId, code), purpose, 5);
```

Ba điều được đảm bảo cùng lúc:

1. Tối đa 5 lần thử cho mỗi mã.
2. Mã đúng bị xóa ngay, nên chỉ dùng được một lần.
3. Email lấy từ dữ liệu server đã lưu, không lấy từ request. Người dùng không thể xác minh email này rồi đăng ký bằng email khác.

Mọi trường hợp thất bại đều trả về cùng một kết quả: "Mã không đúng hoặc đã hết hạn".

## 4. Giới hạn số lần gửi

Giới hạn 5 lần thử sẽ vô nghĩa nếu có thể xin mã mới liên tục. Gửi mã không giới hạn còn khiến hộp thư của người khác bị làm phiền và tốn chi phí.

```js
async function allow(key, limit, windowSeconds) {
  const results = await redis
    .multi()
    .set(key, 0, 'EX', windowSeconds, 'NX') // chỉ tạo khi chưa có
    .incr(key)
    .exec();
  return results[1][1] <= limit;
}
```

Gộp hai lệnh trong `MULTI` tránh trường hợp bộ đếm được tăng nhưng không có thời hạn, khiến người dùng bị chặn vĩnh viễn.

Ví dụ cho phép 5 mã mỗi giờ cho một email, mỗi mã 5 lần thử. Kẻ tấn công có tối đa 25 lần đoán mỗi giờ trên một triệu khả năng, tức khoảng 0,0025%.

Nên giới hạn theo nhiều chiều:

| Theo | Chặn được | Điểm yếu nếu dùng một mình |
|---|---|---|
| Email | Dồn vào một người | Kẻ xấu có thể cố tình làm người khác bị chặn |
| Địa chỉ IP | Một nguồn thử nhiều email | Nhiều người dùng chung IP, hoặc kẻ xấu đổi IP |
| Toàn hệ thống | Tấn công phân tán, chi phí tăng vọt | Quá thô, chỉ nên dùng để cảnh báo và giảm tải |

## 5. Không để lộ ai có tài khoản

Câu "Email này đã được sử dụng" rất tiện, nhưng cũng cho phép người lạ dò xem ai là khách hàng.

Cách kín đáo hơn là luôn trả lời giống nhau: "Nếu địa chỉ hợp lệ, chúng tôi đã gửi hướng dẫn". Khác biệt nằm trong email:

- Chưa có tài khoản: nhận mã xác minh.
- Đã có tài khoản: nhận thông báo kèm liên kết đăng nhập.

Đây là một đánh đổi về trải nghiệm. Với diễn đàn công khai, lộ email tồn tại có thể không đáng ngại. Với ứng dụng y tế hay tài chính, chỉ riêng việc có tài khoản đã là thông tin nhạy cảm.

## 6. Đăng nhập

```js
async function login({ email, password, ip }) {
  const allowed =
    (await allow(`login:ip:${ip}`, 30, 600)) && (await allow(`login:email:${email}`, 10, 600));
  if (!allowed) throw new TooManyAttempts();

  const user = await users.findOne({ email, status: 'active' });

  // Luôn so sánh để thời gian phản hồi không tiết lộ tài khoản có tồn tại
  const matches = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !matches) throw new InvalidCredentials();

  return createSession(user._id);
}
```

`email` và `password` phải được kiểm tra là chuỗi trước khi vào hàm này. Nếu client gửi một object, nó có thể trở thành toán tử truy vấn của MongoDB.

`DUMMY_HASH` là một chuỗi băm hợp lệ có cùng độ khó. Không có nó, tài khoản không tồn tại sẽ được trả lời nhanh hơn hẳn, và sự chênh lệch đó đủ để dò.

Bcrypt chỉ dùng 72 byte đầu của mật khẩu. Hãy giới hạn độ dài khi đăng ký, hoặc dùng Argon2id cho hệ thống mới.

## 7. Phiên đăng nhập có thể thu hồi

```js
async function createSession(userId) {
  const token = randomBytes(32).toString('base64url');
  await sessions.insertOne({
    _id: createHash('sha256').update(token).digest('hex'),
    userId,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  return token; // gửi qua cookie HttpOnly, Secure, SameSite=Lax
}
```

Database chỉ lưu bản băm của token. Nếu dữ liệu bị đọc trộm, bản băm không dùng để đăng nhập được. Ở đây SHA-256 là đủ, vì token có 256 bit ngẫu nhiên, khác hẳn mã 6 số.

| | Phiên lưu trên server | JWT tự chứa |
|---|---|---|
| Thu hồi ngay | Dễ, xóa bản ghi | Khó, phải thêm danh sách chặn |
| Chi phí mỗi request | Một lần tra cứu | Chỉ kiểm tra chữ ký |
| Hợp với | Ứng dụng web thông thường | Nhiều dịch vụ, token sống ngắn |

Nếu mỗi request vẫn phải đọc người dùng từ database, lợi thế chính của JWT gần như không còn.

Khi đổi mật khẩu, hãy xóa các phiên khác. `SameSite=Lax` giảm nhiều nguy cơ CSRF, nhưng các thao tác thay đổi dữ liệu vẫn nên kiểm tra `Origin` hoặc dùng CSRF token.

## 8. CAPTCHA nằm ở đâu?

CAPTCHA làm việc tự động hóa tốn kém hơn, nhưng **không thay thế** giới hạn số lần thử. Tôi dùng nó như một bước tăng cường: chỉ hiện khi có dấu hiệu bất thường, chẳng hạn sau vài lần sai.

- Kết quả phải được xác minh ở server.
- Cần quyết định trước khi dịch vụ CAPTCHA gặp sự cố thì cho qua hay chặn.
- Phải có lựa chọn cho người dùng trình đọc màn hình.

## 9. Ghi log đúng thứ

**Nên ghi:** loại sự kiện, mã người dùng, thời gian, IP, kết quả.

**Không bao giờ ghi:** OTP, mật khẩu, token, và toàn bộ body của request đăng nhập. Log thường được giữ lâu và nhiều người đọc được hơn database.

## 10. Những kịch bản cần kiểm thử

| Kịch bản | Kết quả mong đợi |
|---|---|
| Nhập sai 5 lần, lần 6 nhập đúng | Bị từ chối |
| Dùng lại mã đã thành công | Bị từ chối |
| Hai request cùng gửi một mã đúng | Chỉ một request thành công |
| Dùng mã xác minh email để đặt lại mật khẩu | Bị từ chối |
| Đăng nhập với email không tồn tại | Thông báo và thời gian tương đương |
| Đổi mật khẩu | Các phiên khác mất hiệu lực |

## 11. Ưu và nhược điểm

**Ưu điểm:** giới hạn rõ ràng, chịu được request song song, dữ liệu bị lộ khó dùng lại.

**Nhược điểm:** phụ thuộc Redis, thêm trạng thái phải quản lý, và người dùng thật đôi khi bị chặn nhầm.

OTP cũng có giới hạn của nó: người dùng vẫn có thể bị lừa nhập mã vào trang giả. Passkey chống được kiểu lừa này vì gắn với tên miền thật, và rất đáng cân nhắc cho hệ thống mới. Nếu không muốn tự vận hành, một dịch vụ định danh có sẵn thường an toàn hơn tự viết.

## Tóm lại

1. OTP an toàn nhờ giới hạn, không nhờ độ dài.
2. Kiểm tra, đếm và xóa mã trong một thao tác nguyên tử.
3. Giới hạn cả số lần thử lẫn số lần gửi.
4. Trả lời giống nhau khi thất bại.
5. Phiên đăng nhập phải thu hồi được.
6. Không ghi bí mật vào log.
