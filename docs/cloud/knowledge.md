# Answers from your code, your data and your notes

For administrators. Five things let people and agents find an answer where it stands already, instead of guessing. Each has a switch of its own, which whoever runs the service turns on. This page says for each one where it is, what it needs from you, what it costs and who sees what.

## Where to begin

| First | Because |
| --- | --- |
| The wiki of one repository that new people have to learn | It changes nothing in the code, its cost has a limit, and one look at the first page says whether it is right |
| The index of your code | Questions about the code then need no workspace |
| Tidy memory and the look back | They cost next to nothing, and only propose: a person decides |
| Databases | They need an account of the database that can only read, and a decision about what may be seen |

## The wiki of a repository

**Where:** **Cowork**, **Overviews**, **Wikis**. **What it needs:** an AI connection that every workspace of the organisation may use.

- An agent reads the code and writes the pages. Behind each sentence stand the lines it rests on; a sentence without one is thrown away before the page is saved.
- After a push to the default branch only the parts are written again whose lines changed. What a person wrote stays theirs.
- **What it costs:** each question to the model counts in your usage. The limits for a month are 20 US dollars for one wiki and 100 for all of them, until an administrator sets others under **Settings of all wikis**.
- **Who sees it:** whoever may open the repository. Editors change pages; only Owners and Admins have it written, stop it or delete it.

## Questions about code without a workspace

**Where:** the chat on Cowork's first page. The index itself stands under **Settings**, **Git**, **Index of your code**.

- Every connected repository has an index of its default branch, made again after each push. The card says which commit is searched, how old it is, and why one is missing.
- A hidden machine makes it. Nobody can open it, and it reaches your Git host and nothing else. It counts as a machine that runs, and it lets people go first.
- What looks like a password or a key is replaced before the index is stored.
- **Who sees it:** the rights are asked anew for each question. Who may not open a repository gets no name, no path and no line of it.
- **Remove** on the card takes a repository out; pushes then build no new index.

## Databases that a chat can ask

**Where:** **Settings**, **Databases**. **What it needs:** an account of the database, made for this alone, that can read the tables and change nothing. An account that can change one table is refused, and the check says which table.

- You choose the schemas or tables that may be seen, and the columns that are hidden. Until then nobody can ask anything. What is not chosen is not there for a chat, not even by name.
- A question is measured before it is asked. At first one question may read 10 GB, one person 20 GB in a day, and the database works 60 seconds on it at most.
- The password stays with the platform. A workspace gets rows only.
- **Asked before** of a connection has every question with its statement, who asked and what it read, for 180 days, and never the rows.
- PostgreSQL and SQL Server were tried with real servers. Snowflake, BigQuery, Databricks and Amazon Redshift were tried with made-up ones so far: try yours with one small table first.

## Answers about data, and kept pages

**Where:** the mode **Data** of a chat; kept pages stand under **Cowork**, **Overviews**, **Kept answers**.

- The number on a card comes from the database and not from the agent. It is counted in a second way where there is one, and the card says whether both agree.
- A page that is opened asks the database again, with the rights of whoever opens it. Who may not ask the database does not see the page either.
- A page can be asked by the clock. That happens with the rights that the person who ordered it has at that moment.
- **Notes** on tables and words, such as what counts as an active customer, make the answers better than anything else: write the first ten yourself.

## Looking back at a chat

**Where:** the menu of a chat or a thread, **Look back**. Whether chats can be looked back at stands under **Settings**, **AI**.

- It says where the time and the money went, what failed again and again, and what a person had to correct. It proposes up to three things for the next time: a line for the instructions, a note, a rule or a skill.
- The numbers are counted from the record of the chat. A small model writes the sentences, for at most 3 percent of what the chat cost and at most 10 cents.
- It is about the chat and never about a person: nothing is ranked, and no sum has a name.
- Nothing is taken over without a person, and what was taken over can be undone for 30 days. How much an agent may do is never a proposal.

## A memory that is tidy

**Where:** the settings of a workstream, **Memory**, and **Settings**, **Memory** of a workspace: **Look through the notes**.

- It finds notes that say the same, that contradict each other, that name a file which is gone, or that nobody used for 90 days, and shows what the repository says.
- A person decides about each of them, and each change can be taken back for 30 days.
- A note that reads like an order to the agent ("ignore all other notes") goes to no chat until a person allows it.
- **Who may do it:** whoever may change the settings of the workspace. An agent cannot.

## What an agent can never do here

- Write over a part of a wiki that a person wrote, or approve its own pages.
- Change a row of a database, or see a table or a column that you did not choose.
- Take over a proposal, decide about a note, or change how much it may do itself.
