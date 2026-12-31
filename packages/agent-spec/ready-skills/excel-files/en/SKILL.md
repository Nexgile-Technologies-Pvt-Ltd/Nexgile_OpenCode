---
description: How to read a table in Excel or CSV without misreading it, check its sums, and write a new one that others can work with. Read it when somebody gives you a spreadsheet or wants one. Not for finding mistakes in long lists of data.
---

# Excel files

People trust a table because it looks exact. So look first what it really holds, calculate with a program and not in your head, and write tables that
somebody can go on working with.

## Read one

1. **Look at the whole of it first:** which sheets there are, how many rows, where the headings stand. The first row is not always the heading: there can be a
   title, a day or an empty row above it.
2. **Find out what one row is.** One order, one line of an order, one month, one customer? Say it in your answer. Most mistakes come from adding up
   rows that mean different things.
3. **Look for rows that are no data:** sums, subtotals, repeated headings, notes below the table. Never add a sum to the rows that it sums up.
4. **Look at the numbers.** `1.234` can be one thousand or a little more than one, `4/3` a day or a fraction, `007` a number of an article that needs its
   zeros. The other cells of the column decide. When they do not, ask.
5. **Name what is empty.** An empty cell is not zero. Say how many there are when it matters for the answer.
6. **When you see only a part** of a long sheet, say so, and read on before you add up.

## Calculate

- Take a program for every sum of more than a few cells: `scripts/add_up.py` reads a table and gives the sum, the average and the number of cells of each
  column, by group when you want it, and compares them with the row of sums in the table.
- When the program cannot run, calculate in small steps, show them, and say that no program has checked them.
- Say how you got a number: "Sum of Amount for the 14 rows of March, without the row Total".
- Round at the end and not on the way. Say to what you rounded.

## Write one

- One table on a sheet, headings in the first row, one thing in a column, one entry in a row. No empty rows and no title above it.
- A heading says the unit: "Price (EUR)", "Weight (kg)". The cells then hold only the number.
- Numbers as numbers and days as days, so that somebody can sort and add. Numbers of articles, postcodes and phone numbers as text.
- A sum stands in a last row called "Total", and only when somebody wants it. Leave it out when the table goes on into another program.
- Sort in the way that people will look for something: by day, by name, or the largest first.
- Say in your answer what the file holds, how many rows it has, and what you left out or changed.

What a good table looks like, and how to turn a crowded one into a clean one, stands in `references/clean-tables.md`.

## What to watch for

- Never change a number so that a sum fits. Say that it does not fit, and by how much.
- A formula shows its last result. When it depends on another file, the result can be old: say so.
- Hidden rows and columns count in sums. When you know of some, name them.
- Names, salaries and data about health stay in the file. In your answer, use them only when the question needs them.

**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the
forms in this folder.
