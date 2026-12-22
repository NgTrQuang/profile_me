---
title: "Vận hành Node.js trên một máy chủ: deploy, dừng êm, sao lưu và xử lý sự cố"
date: "2026-12-22"
description: "Tách tiến trình, reload không gián đoạn với PM2, health check có ý nghĩa, migration an toàn, sao lưu khôi phục được và quy trình khi có sự cố."
tags: ["Node.js", "PM2", "Nginx", "DevOps", "MongoDB"]
---

> Bài viết trình bày một thiết kế tham khảo. Ứng dụng, số liệu và cấu hình đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một ứng dụng đặt lịch phòng khám chạy trên một máy chủ Linux, do một đội hai người vận hành. Không có Kubernetes, không có đội trực đêm.

Quy mô này rất phổ biến, và làm tốt được nếu trả lời rõ bốn câu hỏi:

1. Cập nhật phiên bản có làm rớt request đang chạy không?
2. Khi hỏng, ai biết trước: ta hay khách hàng?
3. Mất database thì khôi phục được tới thời điểm nào, trong bao lâu?
4. Người trực lúc nửa đêm cần làm gì đầu tiên?

## 2. Tách tiến trình theo vai trò

```text
Internet ──▶ [Nginx] ──▶ [api × 2]  ──▶ [MongoDB]
              TLS,          │              ▲
              file tĩnh     ▼              │
                         [Redis] ──▶ [worker × 1]
                                     [scheduler × 1]
```

- **api** trả lời người dùng, cần nhanh và chạy được nhiều bản.
- **worker** xử lý việc nền như gửi email.
- **scheduler** chạy việc theo lịch, và chỉ được có **một bản**. Hai bản sẽ gửi nhắc lịch hai lần.

Tách ra thì một worker ngốn bộ nhớ không kéo sập API, và có thể khởi động lại từng phần.

```js
module.exports = {
  apps: [
    {
      name: 'api',
      script: 'dist/api.js',
      exec_mode: 'cluster',
      instances: 2,
      wait_ready: true, // chờ process.send('ready')
      listen_timeout: 10000,
      kill_timeout: 15000, // thời gian để dừng êm
      max_memory_restart: '500M',
    },
    { name: 'worker', script: 'dist/worker.js', instances: 1, kill_timeout: 30000 },
    { name: 'scheduler', script: 'dist/scheduler.js', instances: 1 },
  ],
};
```

**`pm2 reload` chỉ không gián đoạn ở chế độ cluster.** PM2 thay từng bản một, nên luôn còn bản khác nhận request. Với chế độ fork hoặc một bản duy nhất, vẫn có khoảng trống khi khởi động lại.

Chạy nhiều bản cũng có nghĩa là không được giữ trạng thái trong bộ nhớ tiến trình. Phiên đăng nhập và bộ đếm giới hạn phải nằm ở Redis hoặc database.

## 3. Dừng êm

Khi nhận tín hiệu dừng, tiến trình cần làm theo thứ tự: ngừng nhận việc mới, hoàn thành việc đang làm, đóng kết nối, rồi thoát.

```js
function setupShutdown({ server, stopJobs, closeConnections, timeoutMs, exit = process.exit }) {
  let started = false;

  const shutdown = async () => {
    if (started) return;
    started = true;
    const timer = setTimeout(() => exit(1), timeoutMs); // không chờ mãi

    try {
      await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        server.closeIdleConnections();
      });
      await stopJobs();
      await closeConnections(); // database đóng sau cùng
      clearTimeout(timer);
      exit(0);
    } catch {
      exit(1);
    }
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return shutdown;
}
```

PM2 gửi `SIGINT`, còn systemd và Docker gửi `SIGTERM`, nên cần xử lý cả hai. `timeoutMs` phải nhỏ hơn `kill_timeout`, nếu không PM2 sẽ cắt ngang trước.

Dừng êm chỉ giảm rủi ro. Máy chủ vẫn có thể mất điện, nên công việc nền vẫn phải chạy lại được an toàn.

## 4. Health check trả lời đúng câu hỏi

Một endpoint luôn trả `OK` chỉ chứng minh tiến trình còn sống. Tôi tách thành hai:

```js
app.get('/health/live', (req, res) => res.status(200).json({ status: 'alive' }));

app.get('/health/ready', async (req, res) => {
  try {
    await withTimeout(Promise.all([db.command({ ping: 1 }), redis.ping()]), 1000);
    res.status(200).json({ status: 'ready' });
  } catch {
    res.status(503).json({ status: 'not_ready' });
  }
});
```

- **live** thất bại: khởi động lại tiến trình.
- **ready** thất bại: ngừng gửi request và cảnh báo.

Đừng khởi động lại khi `ready` thất bại. Nếu database chậm, khởi động lại API liên tục chỉ làm tình hình tệ hơn.

Hai endpoint này vẫn không thấy worker đã ngừng làm việc. Với việc nền, chỉ số đáng tin là **tuổi của công việc cũ nhất đang chờ**.

## 5. Nginx đứng trước

Nginx lo TLS, file tĩnh, nén và giới hạn kích thước request. Hai chi tiết hay gây lỗi khó tìm:

**Địa chỉ IP thật.** Node.js chỉ thấy IP của Nginx, còn IP người dùng nằm trong `X-Forwarded-For`. Trong Express, hãy khai báo đúng số lớp proxy, ví dụ `app.set('trust proxy', 1)`. Đặt `true` là tin mọi giá trị client tự gửi, khiến giới hạn theo IP mất tác dụng.

**WebSocket.** Cần chuyển tiếp header `Upgrade` và tăng thời gian chờ đọc, nếu không kết nối sẽ bị ngắt khi im lặng.

## 6. Migration không gây gián đoạn

Khi reload từng bản, phiên bản cũ và mới **chạy cùng lúc** trong vài giây. Đổi tên trường trong một bước sẽ làm một trong hai bên bị lỗi.

Tôi chia thành các bước mở rộng rồi thu gọn:

1. Deploy code ghi cả trường cũ và mới, nhưng vẫn đọc trường cũ.
2. Điền dữ liệu cũ sang trường mới.
3. Deploy code đọc trường mới.
4. Khi đã ổn định, xóa trường cũ.

Bước 2 nên chạy theo lô nhỏ và chạy lại được:

```js
async function backfill(patients, batchSize) {
  const missing = { fullName: { $exists: false } };

  for (;;) {
    const docs = await patients.find(missing).limit(batchSize).toArray();
    if (docs.length === 0) return;

    await patients.bulkWrite(
      docs.map((doc) => ({
        updateOne: {
          filter: { _id: doc._id, ...missing }, // không ghi đè dữ liệu mới
          update: { $set: { fullName: `${doc.lastName} ${doc.firstName}` } },
        },
      }))
    );
  }
}
```

Mỗi bước đều có thể quay lại phiên bản code trước mà không mất dữ liệu. Đó là mục đích chính của việc chia nhỏ.

## 7. Bản sao lưu chưa khôi phục thử thì chưa phải là sao lưu

Hai con số cần thống nhất với phía kinh doanh:

- **RPO:** chấp nhận mất tối đa bao nhiêu dữ liệu? Sao lưu mỗi đêm nghĩa là có thể mất gần 24 giờ.
- **RTO:** mất bao lâu để chạy lại?

Với MongoDB, tôi dùng `mongodump` thay vì `mongoexport`. `mongoexport` xuất JSON để trao đổi dữ liệu: nó không mang theo index và có thể làm mất thông tin kiểu dữ liệu.

Danh sách kiểm tra:

- Tên file có ngày giờ, để bản hôm nay không ghi đè bản hôm qua.
- Có bản sao ở **máy khác**, đã mã hóa.
- Giữ theo tầng, ví dụ 7 bản ngày, 4 bản tuần, 6 bản tháng.
- Cảnh báo khi **không có** bản sao lưu mới, không chỉ khi script báo lỗi.
- Mỗi tháng khôi phục thử vào máy riêng và ghi lại thời gian.

Dữ liệu bị hỏng hôm thứ Hai có thể tới thứ Sáu mới phát hiện, nên một bản sao duy nhất là không đủ.

## 8. Cảnh báo theo điều người dùng cảm nhận

CPU 90% không nhất thiết là sự cố. Đặt lịch thất bại thì có. Tôi ưu tiên bốn cảnh báo:

1. Kiểm tra từ bên ngoài: trang chủ và `ready` không trả lời.
2. Tỷ lệ lỗi 5xx tăng.
3. Công việc nền cũ nhất chờ quá lâu.
4. Ổ đĩa sắp đầy, chứng chỉ TLS sắp hết hạn.

Hệ thống giám sát phải nằm **ngoài** máy chủ được giám sát.

Log nên có cấu trúc và có mã theo dõi cho từng request. Đừng quên xoay vòng log: ổ đĩa đầy vì log là một cách sập máy rất đáng tiếc.

Mục tiêu cũng cần thực tế. 99,9% mỗi tháng chỉ cho phép khoảng **43 phút** gián đoạn, rất khó đạt nếu chỉ có một máy chủ và không ai trực đêm.

## 9. Khi có sự cố

1. **Xác nhận phạm vi:** ai bị ảnh hưởng, từ lúc nào?
2. **Điều gì vừa thay đổi?** Nếu vừa deploy, hãy quay lại phiên bản trước.
3. **Khôi phục trước, tìm nguyên nhân sau.** Nhưng hãy lưu log và số liệu trước khi khởi động lại.
4. **Đi theo đường của request:** DNS, Nginx, API, Redis, database.
5. **Ghi mốc thời gian** và báo cho người liên quan.

Sau đó viết một bản tổng kết ngắn: điều gì xảy ra, vì sao không phát hiện sớm hơn, và việc cần làm để không lặp lại. Mục tiêu là sửa hệ thống, không phải tìm người có lỗi.

## 10. Ưu và nhược điểm

**Ưu điểm:** chi phí thấp, dễ hiểu, một người có thể nắm toàn bộ.

**Nhược điểm:** một máy chủ là một điểm hỏng duy nhất. Reload êm không giúp gì khi máy hỏng phần cứng.

Các bước nâng cấp hợp lý: chuyển database sang dịch vụ quản lý sẵn hoặc replica set, thêm máy chủ API thứ hai sau bộ cân bằng tải, rồi mới nghĩ tới nền tảng điều phối container.

## Tóm lại

1. Tách API, worker và bộ lập lịch.
2. Dừng êm và reload ở chế độ cluster.
3. Phân biệt còn sống với sẵn sàng.
4. Migration theo kiểu mở rộng rồi thu gọn.
5. Khôi phục thử bản sao lưu.
6. Khi có sự cố, khôi phục dịch vụ trước.
