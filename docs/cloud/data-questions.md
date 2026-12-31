# Questions about data

A right number needs more than a right statement: which table is the true one, and what counts as a customer. This page says how the people of an organisation
keep that beside their database, and what an agent gets of it. How a database is connected, and what may be seen in it, is in
[Databases that a chat can ask](data-connections.md).

The switch is `cloud.data_agent`, the same as for the databases. It is off until the owner of the installation turns it on
([kill switches](../runbooks/kill-switches.md)).

## Notes on tables and words

A note is one sentence about a table, or about a word that people use:

| About | Note |
|---|---|
| the table `sales.orders_old` | Never use this one. It ends in March. |
| "active customer" | One with a paid order in the last 90 days, without the customers of tests. |

- **Who writes them.** Whoever may ask the database: they read all of its notes, write some, and change and delete their own. An Owner or Admin changes and
  deletes all of them.
- **An agent can propose one**, for example after somebody told it in a chat what they mean by a word. A proposed note is given to no agent until a person takes it
  over, as it is or in other words. Everybody who may ask the database can take it over, or say no to it.
- **An agent gets the notes that fit**: with a question those about its words, with a table those about the table, and with an answer those about the tables that it
  asked. "How many customers are active" is about "active customer", and a question about orders is about the table `orders_old` too. When a database has few
  notes, the agent gets the others behind them.
- **Two notes on the same thing** may say different things. Both stand, each with the name of whoever wrote it, and the agent asks which one counts.
- **A table that may not be seen** has no notes for anybody but Owners and Admins, and no agent gets one. When it may be seen again, its notes are back.

A note says what something means. It never changes what may be asked: hidden columns, limits and rights are as they were.

## For whoever runs it

- The notes are in the table `data_notes` ([the schema of the database](database.md)). They go with their connection. They are in the export of the organisation,
  and those that a person wrote are in that person's export.
- The audit log says who wrote, changed, took over or deleted a note (`data.note_added`, `data.note_changed`, `data.note_deleted`), and never its text.
- The limits are in [limits](limits.md).
- Routes: `data.notes`, `data.addNote`, `data.updateNote` and `data.deleteNote` for people; a token with `data:read` reads them. For a workspace the notes come
  with `runner.data` and `runner.dataAsk`, and `runner.dataNote` proposes one.
