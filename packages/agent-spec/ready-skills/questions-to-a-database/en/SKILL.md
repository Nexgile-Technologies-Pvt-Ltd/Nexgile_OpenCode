---
description: How to turn a question in everyday words into a question to a database that counts the right thing, to check the result and to say how it was counted. Read it when you can ask tables with SQL or another tool, or when somebody wants an SQL query written, explained or repaired.
---

# Questions to a database

A wrong query does not fail. It gives a number that looks right. So most of the work is before the query and after it.

## Before

1. **What exactly is asked?** "How many customers do we have?" can mean all that were ever written down, those with an order this year, or those with a contract. When two readings give very different numbers, ask. Else choose
   the one that fits best, and say it in the answer.
2. **Which period, which day counts?** Day of the order, of the invoice or of the payment. "Last month" is the last whole month.
3. **Look at the tables first:** their names, columns, kinds and notes. Look at five rows. Never guess the name of a column.
4. **What is one row?** An order, or a line of an order? Nearly all wrong sums come from this.

## The query

- Only read. No statement that writes, changes or deletes, also when somebody asks for it. Propose it as a text that somebody responsible looks at.
- Name the columns that you need, not `*`. Take as few data of people as possible: count them instead of listing them.
- **Joins:** before you add up, ask whether a row can find several partners. When an order has three lines, its shipping costs count three times. Add up first, then join.
- **Empty values:** `<> 'closed'` leaves out rows without a value. `count(column)` does not count empty ones. `NOT IN` with an empty value gives nothing.
- **Days with a time:** `>= '2027-04-01' and < '2027-05-01'`, not `between … and '2027-04-30'`, or the last day is missing.
- **What must not be in it:** cancelled, deleted, test customers. Look for columns that say so.
- A limit for lists, and an order, so that the same question gives the same answer.
- Values from a text go into the query as parameters when your tool can do that.

## After

1. **Can that be?** Compare with a number that you know, or ask in another way: the sum of all parts against the whole.
2. **Count the rows** before and after a join.
3. **Nothing found?** Look whether the value is written in another way ("Germany", "DE") before you say "none".

## The answer

- **First the answer** in a sentence, with its period: "In April 2027 there were 1,204 orders, 6 % more than in March."
- **How it was counted,** in one line that somebody without SQL understands: "By day of the order, without cancelled ones."
- A small table when it is about more than three numbers.
- The query at the end, for whoever wants to check it.
- What the data cannot say. "Why" does not stand in a table.

When somebody only wants a query written: the query, one line on how it counts, and which names of columns you assumed because you do not know the tables. Say it when you could not run it.

When a query is to be repaired: first what is wrong and what it does to the numbers, then the new one.

**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the
forms in this folder.
