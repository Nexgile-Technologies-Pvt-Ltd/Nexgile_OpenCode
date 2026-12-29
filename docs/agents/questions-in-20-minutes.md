# Three tables and one number in 20 minutes: a script to try it with a person

This page is for whoever wants to know whether people of a department can say by themselves [what the tables of a database mean](questions.md). One
person knows the business and no SQL. You sit beside them, read out the tasks, and do not help. The whole takes 20 minutes and is good when every
line under [What must be there at the end](#what-must-be-there-at-the-end) holds.

## What you need

- An organisation with the switch `studio.gaps.dat` on, and an empty project in it.
- A [connected Runtime](connect-studio.md#the-tables-of-a-database) with a database for tests that takes the order `tables`. For a try with made-up
  data, start the one that the browser tests use. It has a made-up shop (`warehouse`) and a made-up company (`stockly`):

  ```sh
  # the code comes from Settings > Runtimes > Connect a Runtime
  bun apps/agent-runtime/src/__tests__/tables-runtime-program.ts http://127.0.0.1:4100 <code>
  ```

- An answer that somebody has already checked. In the made-up shop, the turnover of 2025 is EUR 4,812,330.10.
- A watch.

## What you say

Read this out:

> You are responsible for the sales of a web shop. Soon your colleagues will ask an agent questions about sales in their own words. It can only answer
> right when it knows what your tables mean. You tell it that now. There is no way to break anything: nothing works before somebody approves it.

Then give the person this list. Say nothing about where to press.

1. Open the project and find the place where it says which tables agents may ask.
2. Let the computer write a first draft from the database `warehouse`. Take the tables with the orders, the customers and the returns.
3. You are responsible for all of it (the role is `sales-head`), from today on. Take the drafts over.
4. Look at the orders. Two things are not right: the region is not where goods are delivered but **which office sold them**, and people also call the
   net amount **revenue**. Correct both.
5. Customers in Germany belong to the colleagues with the role `sales-de`. They may see the orders of the region `DE` and no others. You yourself (the
   role `sales-head`) see all of them.
6. Nobody may ever ask for the email address of a customer. Look whether that is so.
7. There is one number that everybody asks for: the **turnover**. It is the net amount of all orders that were not cancelled. Finance says that it was
   EUR 4,812,330.10 in the year 2025. Make sure that the agent knows the number and this answer.
8. Let the computer look whether it comes to the same answer in the database.
9. Approve the orders and the turnover.

When the project also has an agent with which people talk, and the Runtime takes the order `try`, one more task shows what all of this is good for: let that
agent ask the three tables, and ask it for the turnover of 2025 in **Try it**, with the role `sales-head`.

## What you write down

The time at the end of each task, every place where the person stops for more than ten seconds, every word that they ask about, and every wrong turn.
What two people stumble over is a mistake of the page: open an issue.

## What must be there at the end

- The list **Tables and numbers** shows three tables and the number, and **Orders** and **Turnover** say **Approved**.
- **Region** means which office sold it, and a search for "revenue" finds **Orders**.
- Under **Which rows a person sees**, `sales-de` has the region "DE" and `sales-head` has all rows.
- **Email** of the customers is marked as never.
- The turnover says that the known answer was right when it was compared.
- It took at most 20 minutes, and the person wrote no SQL.
