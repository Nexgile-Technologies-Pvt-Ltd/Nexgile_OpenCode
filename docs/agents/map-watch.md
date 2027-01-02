# The watch over the business map

A column gets a new name, a limit in a procedure is raised, and an agent goes on with the old map. Nothing breaks, so nobody notices. The Runtime therefore looks at the sources of the approved entries once a day. What is not true any more is not used until its owner has said something. The code is in `packages/agent-runtime/src/watch`, and the comparison is in `packages/agent-ontology/src/evidence`. No model takes part.

The tools of MCP servers have a watch of their own, once an hour: [mcp.md](mcp.md).

## What is looked at

The entries of the active releases, and of older releases as long as a run of theirs is open. When both have an entry, the active one counts.

| Source | What is asked | What an entry needs of it |
| --- | --- | --- |
| A database (`sql`) | Its catalogue, with the account of the connection. No row is read. MongoDB and DynamoDB have no list of their fields, so there some documents are looked at ([databases.md](databases.md#the-look-at-the-tables-themselves)) | The tables and columns of an object, a link or a read, and the columns that the formula and the conditions of a [number](questions.md#a-number-with-one-meaning) name. Of a query that a person wrote: that the database still knows everything in it, and [the columns that the read takes](#a-query-that-a-person-wrote) |
| A service (`http`) | Its OpenAPI file, at the `openapi` of the connection ([http.md](http.md)) | The operation of a read or an action, the fields that the entry sends, and those that it takes from the answer. For a link, the field that names the other thing |
| A document | Its text in the [folder for documents](#the-folder-for-documents) | The sentence or the row that a rule quotes |
| The entry itself | `valid.until` | The entry holds until the end of this day in the time zone of the area |

A field that the service marks `readOnly` is never asked of an entry, and one that is `writeOnly` is not looked for in an answer. A body that need not be there needs nothing of an action that sends none.

### A query that a person wrote

The database is asked which columns come out of the query, and no row is read. The read takes those that give a field of its `output`: the column with the name of the field, or the only one whose name differs in capitals alone. A single value, or a list of single values, comes from the first column. With `select *`, all other columns can come, go and change, and the entry stays as it is.

- A column that the read takes and that does not come any more stops the entry, also when its field is not in `required`. The read would go on and leave the field out, and nobody would notice.
- A field that no column ever gave stops the entry when it is in `required`. Otherwise its owner is asked once.
- Two columns with one name stop the entry, because each read is refused then. This happens with `select a.*, b.*` when one of the tables gets a new column. Name the columns that you need, and it cannot happen.

Each source is asked once for all entries that rest on it. 2,000 entries take less than a second of work.

When agents have [accounts of their own](identities.md#an-account-of-its-own) for a connection, it is asked with each of them. What one of these accounts sees is there. When one of them cannot look, the source counts as not read.

## What a change means

| What was found | What happens |
| --- | --- |
| Something new: a column, a table, an operation, a paragraph | Nothing, and nobody is told |
| Something that the entry needs is **gone or of another sort**: a column is gone, a number is a text, a service needs a field that is not sent, a sentence is not there. For a service this holds inside of the groups and lists that are sent and that come back too: the `price` of each line of an order | The entry is `outdated` at once. The gateway refuses each read and each action that uses it, in all runs of the area, also in one that waits for an approval. A rule [decides nothing](interpreter.md#when-a-rule-must-not-decide) |
| **A whole table** is gone | A second look after 30 minutes, because a deployment can take a table away. When it is still gone then, the entry is `outdated` |
| **Something else** about it has changed: a description, a list of values, a limit, the words around a sentence | The owner is asked. The entry stays in use for `confirmWithinDays` of the area (14 without this [setting](runtime.md#settings)), and is `outdated` after that |
| The last day of the entry **is near** | From 14 days before it, the owner and the operators know. The entry stays in use to the end of its last day |
| The last day of the entry is over | The entry is `outdated` until a new version names a later day |
| The source **cannot be read**, or what was found cannot be written down | Nothing changes. It is tried again after an hour. After three days, the owners of its entries and the operators are told once. When **nobody has said where to look** (the area names no folder for documents, or the connection does not say where its service describes itself), the pages say that it is not set up, and not that something failed |

While an entry is stopped, its source is looked at every 30 minutes. When it is as it was, the entry is used again without a word from anybody.

The state lies in the database of the Runtime (`entry_states`) and is read at each request, so it holds at once for all programs of the Runtime. Several programs share the work: one of them looks at a source, and what it found holds for all.

## Who is told

- **The owner** of the entry gets an email: everything that a round has found is in one, with at most 20 entries. It names the entry, what has changed, and the workflows that use it. It names tables, columns and sentences of the company, but never a value of a case. Of a last day they hear twice: 14 days before it, and when it is over. When a new version with a later day is active in between, there is nothing to be said any more.
- **Operators** see one trouble for each source with stopped entries (`map.stopped`), for a source that nobody can look at (`map.no_look`), for entries of which a source says nothing (`map.unclear`), and for an owner whom nobody is (`map.nobody`). `map.ends_soon` has the entries whose last day is near, in one line for each day of a package. A second kind of it is about open runs of an older version whose entries end soon or have ended, while the active version has them for longer but [with something else](#a-run-that-is-open-longer-than-an-entry-holds). All of them go away by themselves when it is not so any more: [when that is](problems.md).
- **The record of the area** has `map.stopped`, `map.asked`, `map.freed` and `map.confirmed`, with the entries.

## What the owner does

The email leads to the page **Changed sources** of the Console, `/areas/<id>/sources`. The owner reads what has changed and has two ways:

1. **The entry is still right.** They confirm it, and from then on the source is compared with what it is now. A confirmation is for exactly the changes that the person has read. When the source has changed once more, nothing is confirmed.
2. **The entry is wrong.** A new version of the package has the right one. When it becomes active, the watch looks at it with the next round.

Only who has the role of the owner at that moment can confirm. A last day cannot be confirmed, neither before it nor after it: that is for a new version. Change the day in the entry, let it be approved and signed, and have an operator activate the version.

Programs read the same at `GET /api/v1/areas/<id>/source-changes` and `…/source-changes/<package>/<kind>/<entry>`, with any role of the area. `POST …/confirm` takes the source and the `seen` of what was read, and only from a person.

## What happens with a run

An entry that is stopped makes the gateway refuse the action or the read with `outdated`. A refusal is never tried again, so the step fails, and its `on_failure` says what comes next ([interpreter.md](interpreter.md#when-a-step-fails)). Let it ask a person: then the case does not stay where it is.

```yaml
- id: book
  kind: action
  action: book-refund
  with: { invoiceId: "${input.invoiceId}", amount: "${input.amount}" }
  on_failure:
    steps:
      - id: ask-finance
        kind: ask
        to: role:finance-lead
        question: The refund for the invoice ${input.invoiceId} was not booked. What happens now?
        form: [{ id: note, label: What happens now?, kind: text, required: true, max_length: 1000 }]
        deadline: 48h
    then: stop
```

A run that waits for an approval at that moment is no exception. The person can still say yes, and the action is refused all the same.

### A run that is open longer than an entry holds

A run keeps the release with which it began, and in that release the last day of an entry stays as it is. So when a last day is over, the Runtime looks into the release that is **active** now:

| The active release has the entry | A run that began before |
| --- | --- |
| with a later day, approved, and nothing else about it is different | goes on with it, as if its own release had that day |
| with a later day, but another title, description, field, limit or condition | is refused: what it would do is not what was approved for so long. The refusal says that a new run takes the new version |
| with the same day, or not at all | is refused. The refusal says that the owner has to name a later day |

Who the owner is, who approved it and which source it names may be different: that does not change what the entry does.

So an owner who wants an entry to hold for another year changes only its last day, and an operator installs and activates that version. A run that waits needs nothing more. A run that failed already goes on when an operator lets its step [try again](console.md#trying-a-failed-step-again). To change what the entry does as well, make a version with the later day first, and one with the change after that.

## The folder for documents

A rule names its document, such as `refund-policy.pdf`, and quotes a sentence. The Runtime reads only text. So the folder, `documentsFolder` of the area, holds the text beside or instead of the document:

| The rule names | The folder has |
| --- | --- |
| `refund-policy.pdf` | `refund-policy.pdf.md`, `refund-policy.pdf.txt` or `refund-policy.pdf.markdown` |
| `notes.md` | `notes.md` |
| `finance/limits.docx` | `finance/limits.docx.md` |

- Whoever changes a document changes its text too, by hand or with a job. When the document is newer than its text, the look fails with this reason, and the entry stays as it is.
- An empty folder, one that is not there, a file that is no UTF-8 text and one of more than 20 MB are failures of the look, and not a change of the document.
- When the folder has other files but neither this document nor its text, the document counts as gone.
- A name or a link that leads out of the folder is not followed.

## Limits

- While runs of an older release are open, an entry that the older and the active release have is judged by the active one. When the active one is right again with a new version, those runs can use their older version of the entry too.
- What an action sends is watched as deep as its input says it. When its `body` has a text made of several values, or a written list of several things, only the fields around it are watched.
- What a service does not write into its OpenAPI file, and a new meaning of a column with the same name, nobody can see.
