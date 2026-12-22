---
title: "Nhập dữ liệu từ Excel: báo lỗi đúng dòng, chạy nhanh và gửi lại an toàn"
date: "2026-12-22"
description: "Đọc file Excel do con người tạo ra, kiểm tra theo lô, cho xem trước, chống trùng bằng unique index và xuất file an toàn."
tags: ["Node.js", "Excel", "MongoDB", "Data Import", "UX"]
---

> Bài viết trình bày một thiết kế tham khảo. Ứng dụng, số liệu và code đều là ví dụ giả định, không mô tả hệ thống của công ty hay khách hàng nào.

## 1. Bài toán

Một thư viện chuyển sang phần mềm mới và có 5.000 đầu sách trong file Excel. Nhập tay từng cuốn là không thể, nên cần chức năng tải file lên.

Phiên bản đơn giản là một vòng lặp: đọc dòng, kiểm tra, lưu. Phiên bản đó gặp vấn đề khi người dùng thật bắt đầu dùng:

- Báo "dòng 128 bị lỗi", nhưng dòng 128 trong Excel lại đúng.
- Mã sách `0012345` biến thành `12345`.
- File 5.000 dòng chạy quá lâu, trình duyệt báo timeout, người dùng tải lên lần nữa.
- Nhập được một nửa thì lỗi. Giờ phải làm gì với nửa còn lại?

## 2. Đọc file do con người tạo ra

```js
const text = (value) => String(value ?? '').trim();

function readRows(workbook) {
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return XLSX.utils
    .sheet_to_json(sheet, { defval: null })
    .map((values) => ({ line: values.__rowNum__ + 1, values }));
}
```

**Số dòng phải khớp với Excel.** Cách tính quen thuộc là lấy vị trí trong mảng cộng 2. Nhưng thư viện SheetJS bỏ qua các dòng trống, nên sau dòng trống đầu tiên, mọi số dòng đều lệch. `__rowNum__` giữ vị trí gốc.

**Mã không phải là số.** Excel tự đổi `0012345` thành số và xóa các số 0 ở đầu, trước khi ta đọc được file. Code không thể khôi phục lại. Cách phòng là cung cấp **file mẫu** có cột mã định dạng sẵn là văn bản, và kiểm tra độ dài mã khi nhập.

Ngày tháng cũng tương tự: `03/04` là 3 tháng 4 hay 4 tháng 3? Hãy ghi rõ định dạng trong file mẫu, và hiển thị lại ngày đã hiểu ở bước xem trước.

## 3. Kiểm tra từng dòng, gom mọi lỗi

```js
function parseBook({ values }) {
  const book = {
    isbn: text(values['ISBN']).replace(/-/g, ''),
    title: text(values['Title']),
    copies: Number(values['Copies']),
  };

  const problems = [];
  if (!/^(\d{13}|\d{9}[\dX])$/.test(book.isbn)) problems.push('invalid_isbn');
  if (!book.title) problems.push('missing_title');
  if (!Number.isInteger(book.copies) || book.copies < 1) problems.push('invalid_copies');

  return { book, problems };
}
```

Hàm này trả về **mọi lỗi của dòng**, không dừng ở lỗi đầu tiên. Không ai muốn sửa một lỗi, tải lên lại, rồi phát hiện lỗi thứ hai.

Lỗi được trả về dưới dạng mã, để giao diện dịch sang ngôn ngữ của người dùng.

## 4. Kiểm tra với database theo lô

Kiểm tra trùng cho từng dòng tạo ra 5.000 truy vấn, rồi thêm 5.000 lệnh ghi. Nếu mỗi lượt mất 2 mili-giây, chỉ riêng việc chờ đã là 20 giây.

Tôi hỏi database một lần cho cả file:

```js
async function checkRows(rows) {
  const candidates = [];
  const errors = [];
  const seen = new Set();

  for (const row of rows) {
    const { book, problems } = parseBook(row);
    if (seen.has(book.isbn)) problems.push('duplicate_in_file');
    seen.add(book.isbn);

    if (problems.length) errors.push({ line: row.line, problems });
    else candidates.push({ line: row.line, book });
  }

  const isbns = candidates.map(({ book }) => book.isbn);
  const found = await books.find({ isbn: { $in: isbns } }).toArray();
  const existing = new Set(found.map(({ isbn }) => isbn));

  const ready = [];
  for (const item of candidates) {
    if (existing.has(item.book.isbn)) errors.push({ line: item.line, problems: ['already_exists'] });
    else ready.push(item);
  }

  return { ready, errors: errors.sort((a, b) => a.line - b.line) };
}
```

Trùng **trong cùng file** cần được kiểm tra riêng, vì database chưa biết về các dòng đó.

## 5. Xem trước rồi mới ghi

Tôi chia thành hai bước:

1. **Kiểm tra:** tải file lên, trả về "4.870 dòng hợp lệ, 130 dòng lỗi" kèm danh sách. Chưa ghi gì cả.
2. **Xác nhận:** người dùng chọn nhập các dòng hợp lệ, hoặc hủy để sửa file.

Bước xem trước cũng bắt được lỗi mà code không thấy, như nhầm cột tên sách với tên tác giả.

Nên cho tải về file chỉ gồm các dòng lỗi, có thêm cột lý do. Người dùng sửa ngay trong file đó và tải lên lại.

Ghi một phần hay tất cả hoặc không? Danh mục sách hợp với ghi một phần. Với bút toán kế toán phải cân bằng, chỉ nên chấp nhận khi toàn bộ file đúng.

## 6. Ghi theo lô, và để database quyết định

Giữa lúc xem trước và xác nhận, người khác có thể đã thêm cùng cuốn sách. Unique index trên `isbn` là lớp bảo vệ cuối cùng:

```js
async function insertRows(ready, importId) {
  const failed = [];

  for (let i = 0; i < ready.length; i += 500) {
    const chunk = ready.slice(i, i + 500);
    try {
      await books.insertMany(
        chunk.map(({ book }) => ({ ...book, importId })),
        { ordered: false }
      );
    } catch (err) {
      const writeErrors = [].concat(err.writeErrors ?? []);
      if (writeErrors.length === 0) throw err; // lỗi hạ tầng, không phải lỗi dữ liệu

      for (const { index, code } of writeErrors) {
        const problem = code === 11000 ? 'already_exists' : 'not_saved';
        failed.push({ line: chunk[index].line, problems: [problem] });
      }
    }
  }

  return { inserted: ready.length - failed.length, failed };
}
```

`ordered: false` để một dòng trùng không chặn các dòng sau. `index` trong lỗi cho phép truy ngược về đúng dòng trong Excel.

Nhờ unique index, tải cùng một file hai lần không tạo dữ liệu trùng. Lần thứ hai chỉ báo các dòng đã tồn tại.

`importId` ghi lại mỗi bản ghi đến từ lần nhập nào. Khi ai đó nhập nhầm file, đây là cách duy nhất để hoàn tác gọn gàng.

## 7. File lớn chạy nền

Với file vài nghìn dòng, xử lý ngay trong request là đủ khi đã làm theo lô. File lớn hơn nên đưa vào hàng đợi: API trả về mã công việc, giao diện hiển thị tiến độ.

Đọc Excel là việc tốn CPU và chặn event loop của Node.js. Trong lúc đọc một file lớn, **mọi người dùng khác đều phải chờ**. Hãy đọc trong worker riêng.

## 8. An toàn

**Khi nhận file:**

- Giới hạn dung lượng và số dòng. File `.xlsx` là file nén, một file nhỏ có thể bung ra rất lớn.
- Kiểm tra nội dung, đừng chỉ tin phần mở rộng.
- Người dùng có quyền với **từng bản ghi được nhắc đến trong file**, không chỉ quyền dùng chức năng nhập.
- Cập nhật thư viện đọc file, vì chúng xử lý dữ liệu không đáng tin.

**Khi xuất CSV:** nếu tên sách là `=HYPERLINK(...)`, Excel sẽ chạy nó như công thức trên máy người mở. Cần vô hiệu hóa:

```js
const safeCsvCell = (value) =>
  typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
```

Với file `.xlsx`, ghi giá trị vào ô kiểu chuỗi thì không bị chạy như công thức.

## 9. Những kịch bản cần kiểm thử

| Kịch bản | Kết quả mong đợi |
|---|---|
| File có dòng trống ở giữa | Số dòng báo lỗi khớp với Excel |
| Một dòng có ba lỗi | Báo đủ ba lỗi |
| Hai dòng cùng mã trong một file | Dòng sau báo trùng |
| Tải cùng file hai lần | Không có dữ liệu trùng |
| Người khác thêm sách giữa hai bước | Báo đúng dòng, các dòng khác vẫn lưu |
| Database mất kết nối giữa chừng | Báo lỗi hệ thống, tải lại được an toàn |

## 10. Ưu và nhược điểm

**Ưu điểm:** người dùng tự sửa được file, chạy nhanh, tải lại an toàn, có thể hoàn tác.

**Nhược điểm:** hai bước phức tạp hơn một nút bấm, và phải lưu tạm kết quả kiểm tra.

Nếu dữ liệu được nhập thường xuyên từ một hệ thống khác, hãy làm API đồng bộ. Excel hợp với con người, không hợp làm giao thức giữa hai phần mềm.

## Tóm lại

1. Báo đúng số dòng mà người dùng nhìn thấy.
2. Trả về mọi lỗi trong một lần.
3. Hỏi database theo lô.
4. Cho xem trước khi ghi.
5. Unique index quyết định cuối cùng.
6. Ghi lại nguồn gốc để hoàn tác được.
