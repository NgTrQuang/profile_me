---
title: "Importing data from Excel: correct line numbers, fast checks and safe retries"
date: "2026-12-22"
description: "Read spreadsheets made by people, validate in batches, offer a preview, prevent duplicates with a unique index and export files safely."
tags: ["Node.js", "Excel", "MongoDB", "Data Import", "UX"]
---

> This post presents a reference design. The application, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

A library is moving to new software and has 5,000 titles in an Excel file. Typing them in by hand is out of the question, so it needs a file upload.

The simple version is a loop: read a row, check it, save it. That version runs into trouble when real people use it:

- It says "line 128 is wrong", but line 128 in Excel is fine.
- The book code `0012345` turns into `12345`.
- 5,000 rows take so long that the browser times out, and the user uploads the file again.
- It fails halfway. What now with the half that was saved?

## 2. Reading a file made by people

```js
const text = (value) => String(value ?? '').trim();

function readRows(workbook) {
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return XLSX.utils
    .sheet_to_json(sheet, { defval: null })
    .map((values) => ({ line: values.__rowNum__ + 1, values }));
}
```

**Line numbers must match Excel.** The familiar trick is the array position plus 2. But the SheetJS library skips blank rows, so after the first blank row every line number is off. `__rowNum__` keeps the original position.

**A code is not a number.** Excel turns `0012345` into a number and drops the leading zeros before we ever read the file. Code cannot bring them back. The way to prevent it is to provide a **template** whose code column is already formatted as text, and to check the length on import.

Dates are similar: is `03/04` the 3rd of April or the 4th of March? State the format in the template, and show the interpreted date in the preview.

## 3. Check each row and collect every problem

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

This function returns **every problem in the row** instead of stopping at the first. Nobody wants to fix one error, upload again and then discover a second.

Problems are returned as codes, so the interface can translate them into the user's language.

## 4. Check the database in batches

Checking each row for duplicates means 5,000 queries, followed by 5,000 writes. If each round trip takes 2 milliseconds, that is 20 seconds of waiting alone.

I ask the database once for the whole file:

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

Duplicates **within the file** need their own check, because the database does not know about those rows yet.

## 5. Preview before writing

I split the process into two steps:

1. **Check:** upload the file and get "4,870 valid rows, 130 with errors" plus a list. Nothing is written yet.
2. **Confirm:** the user imports the valid rows, or cancels and fixes the file.

The preview also catches mistakes that code cannot see, such as swapping the title and author columns.

Offer a download containing only the failed rows, with an extra column for the reason. Users can fix that file and upload it again.

Partial import, or all or nothing? A book catalogue suits a partial import. Accounting entries that must balance should only be accepted when the whole file is correct.

## 6. Write in batches and let the database decide

Between the preview and the confirmation, someone else may have added the same book. A unique index on `isbn` is the last line of defence:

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
      if (writeErrors.length === 0) throw err; // infrastructure, not a data problem

      for (const { index, code } of writeErrors) {
        const problem = code === 11000 ? 'already_exists' : 'not_saved';
        failed.push({ line: chunk[index].line, problems: [problem] });
      }
    }
  }

  return { inserted: ready.length - failed.length, failed };
}
```

With `ordered: false`, one duplicate does not block the rows after it. The `index` in each error leads back to the right line in Excel.

Thanks to the unique index, uploading the same file twice does not create duplicates. The second time, it simply reports rows that already exist.

`importId` records which import each document came from. When someone imports the wrong file, it is the only clean way to undo it.

## 7. Large files run in the background

For a few thousand rows, processing inside the request is fine once the work is batched. Larger files belong in a queue: the API returns a job ID and the interface shows progress.

Reading Excel is CPU-heavy and blocks the Node.js event loop. While one large file is being read, **every other user waits**. Do it in a separate worker.

## 8. Safety

**When receiving files:**

- Limit the size and the number of rows. An `.xlsx` file is compressed, and a small one can expand enormously.
- Check the content; don't rely on the extension alone.
- The user must have rights to **each record mentioned in the file**, not just to the import feature.
- Keep the parsing library up to date, because it handles untrusted data.

**When exporting CSV:** if a book title is `=HYPERLINK(...)`, Excel will run it as a formula on the computer of whoever opens the file. Neutralise it:

```js
const safeCsvCell = (value) =>
  typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
```

In an `.xlsx` file, a value written to a string cell is not run as a formula.

## 9. Scenarios to test

| Scenario | Expected result |
|---|---|
| The file has a blank row in the middle | Reported line numbers match Excel |
| One row has three problems | All three are reported |
| Two rows in one file share a code | The later one is reported as a duplicate |
| The same file is uploaded twice | No duplicate data |
| Someone adds a book between the two steps | The right line is reported and the others are saved |
| The database disconnects halfway | A system error, and uploading again is safe |

## 10. Pros and cons

**Pros:** users can fix their own files, it runs fast, retries are safe, and imports can be undone.

**Cons:** two steps are more complex than one button, and the check result must be stored temporarily.

If the data comes regularly from another system, build an API to synchronise it. Excel is good for people, not as a protocol between two programs.

## Summary

1. Report the line number the user sees.
2. Return every problem at once.
3. Query the database in batches.
4. Show a preview before writing.
5. The unique index has the final say.
6. Record where data came from so it can be undone.
