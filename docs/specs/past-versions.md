# History from before Nexgile

A document that is brought into Nexgile often has years of versions and approvals behind it, in SharePoint, in
Confluence, or in the signature table on its first page. This page is how that history is taken over, so that an auditor
sees it beside the document, and never mistakes it for an approval made here (JSY-5). The service is the "History from
before Nexgile" section of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#history-from-before-nexgile).

## What it is, and what it is not

An entry says what another system or a paper says about an earlier version of a document: its version, the day it was
made, who made it, who approved it and when, what the approval stands for, and what proves all that.

- It is a **record in the words of the original**. Names are text. They are never matched with people of the
  organisation, also when they are the same.
- It is **no approval in Nexgile**. It opens no phase, locks no phase, counts for no
  [approval policy](approvals.md) and is not in the list of a document's approvals.
- It is **no version that can be compared or restored**. Nexgile has no text of it: open the original for that.
- It is **never changed** after it was taken over. A wrong entry is removed and taken over again.
- It is **never from after the document was made here**: from that day on the document has a history of its own
  ([versions](versions.md)). The day is counted in UTC, and the day itself still counts.

Spec documents and project documents can have it. A note of the [project knowledge](knowledge.md) cannot.

## Where to find it

The **History** tab of a document's side panel has the part **Before Nexgile** under the document's own versions. Each
entry has the badge **Taken over**, says who approved what "as written in the document" or "as a person wrote it down",
and names what the person **corrected** before they took it over: those words are not the original's. It
has its proof: a file to download, or a link to the original. Of a file whose [text alone is kept here](knowledge.md#only-the-text-and-a-link)
the link is **Open in** its document system; who may not read the file gets no link. **Details** shows the words the entry rests on, the
file's version and its SHA-256 sum, and who took the entry over and when.

| Who | Sees the entries | Sees what waits, takes over, removes |
|---|---|---|
| Owner, Admin of the project | yes | yes |
| Editor, Commenter, Viewer | yes | no |

## Take history over

Press **Take over earlier history** in the History tab. There are four ways. Whatever the agent finds and whatever
SharePoint or Confluence lists only waits in the dialog until a person has checked it; other people do not see it.

### From a file, read by the agent

1. Add the old document to the project's [knowledge](knowledge.md): the Word file or the PDF with the signature table.
2. In the dialog choose **In a file**, choose the file and press **Read this file**.
3. The agent proposes one entry for each version and each signature it finds. You can close the dialog and come back.
4. Check each entry against the words of the original that stand below it. **Correct** changes it before it is taken
   over, **Discard** drops it, **Take over** keeps it.

The agent only proposes what stands in the file: a name or a day that is not there is dropped before you see it. An empty line
of the table gives no entry. A line that says that nobody signed ("not signed", "rejected") names no approver: at most the
version is proposed, with its author and its day. A day such as 03/04/2023 can be two days, so when the file does not say
which, the entry has none and you enter it. For a long file the agent reads the parts that have tables, dates and
the words of a sign-off. It uses the organisation's own AI key, as every [agent job](agent-jobs.md) does. When not everybody of
the project may read the file, you are [asked first](restricted-sources.md).

### From SharePoint or Confluence

When a file came into the knowledge from a connected source that keeps versions, choose **In a connected source**,
choose the file that is the copy of the original and press **List the versions**. Nexgile asks the source for all of
them, with who made each one and when. The list says who made a version, not who
approved it: add the approval with **Correct** if you know it.

### By hand

Choose **Somewhere else: I write it down** when only you know, or when the proof is somewhere Nexgile cannot read. Give
a day, and at least a version, a name or the day of an approval. A proof is needed: a file of the knowledge, a link that
starts with `https://`, or both.

### For many documents, from a table

In the menu (**⋯**) of the project's page **What happened**, **Take over history from a table** reads one CSV file or Excel
workbook (`.xlsx`) of the knowledge for many documents at once. One row is one entry:

```csv
document;version;date;author;approved by;approved on;meaning;link
refunds/requirements.md;1.0;2021-03-12;S. Lindt;K. Weber;2021-03-14;Released for production;https://archive.example.com/4711
Refunds / Design;2.0;14.03.2023;;;;;
```

| Column | Needed | What it is |
|---|---|---|
| `document` | yes | The document: its path in an export (`refunds/requirements.md`, `product.md`), its spec and kind (`Refunds / Requirements`), the title of a project document, or its id |
| `date`, `approved on` | one of them | `2023-03-12`, `12.03.2023` or `2023/03/12`. For `03/12/2023` the whole column decides which number is the day; when it does not tell, the row says so |
| `version`, `author`, `approved by`, `meaning` | no | As in an entry. A row that has nothing but a date is refused |
| `link` | no | The address of the original, with `https://`. The table itself is always a proof |

The names of the columns can be German or French too (`Dokument`, `Freigegeben von`, `Approuvé le`). Other columns are
named and left out. Commas, semicolons and tabs work, and so do the files Excel writes. Of a workbook the first sheet with these
columns is read.

**Opening the table in a spreadsheet can change its versions**: `1.10` becomes `1.1`, and `1.0` becomes `1`, because a spreadsheet takes
them for numbers. What the cell shows is what is taken over. Look at the versions before you save, or import that column as text.

**Read the table** shows what each row would do and takes nothing over: rows that are new, rows the history has already,
and rows with a problem, each with the reason. The button below, such as **Take over 40 entries**, takes the new rows
over. Correct the others in the file,
upload it again and read it again: what is there already is not taken over twice. When the file changed between the two
steps, you are asked to look again.

## Leave names out

Names of people in old documents are personal data. If you may not keep them, or do not need them:

- Tick **Leave the names out** before you take entries over, from a file, a source or a table. The entries then have the
  versions, the days, the meaning and the proof, and say that names were left out. The words of the original are left
  out too, because the names stand in them.
- When you write an entry by hand, leave the two names empty.
- **The proof can still hold the names.** A Word file or a table that you keep as proof has them in its text. If they must
  not be in Nexgile at all, do not upload that file: write the entry by hand with a link to the original.
- To take names out later, remove the entry and take it over again without them.

The organisation's rules for [personal data](personal-data.md) also apply to what an entry says, such as an email
address in a name.

## The proof stays

- An entry keeps the name, the version and the SHA-256 sum of the file that proves it.
- That file cannot be deleted while an entry names it, and that version of it is kept when newer versions come. Remove
  the entries first, then delete the file. Proposals that nobody confirmed do not stop it: they go with the file.
- A file that has to go, because its original was deleted or for legal reasons, is deleted all the same
  ([removed-files.md](removed-files.md)). The entry stays, says that the file was removed and when, and keeps the day, the names and
  the SHA-256 sum, but not the file's name or its words.
- A link is kept as you wrote it. Nexgile does not open it and does not check that it still works.

## For an auditor

- The [download of a release](releases.md#the-download) lists the entries of its documents in `CONTENTS.md`, in a part of
  its own named **Taken over from before Nexgile**, and in `release.json` as `takenOver`. They are never among the
  approvals. Only what was taken over before the release was frozen is in it.
- The [audit log](../cloud/audit-log.md) has `specs.past_version.taken_over` and `specs.past_version.removed`, with the
  number of entries and never a name.

## Limits

| What | Limit |
|---|---|
| Entries of one document, the waiting ones among them | 500 |
| Entries taken over or removed at once | 200 |
| The table | 1 MB and 2,000 rows |
| Files one person has the agent read | 20 an hour |
| Version, meaning; name | 100, 200; 200 characters |

## When something does not work

| You see | Why | What to do |
|---|---|---|
| This day is after the document was made in Nexgile | Only what happened until that day can be taken over | Check the day. What happened since is in the document's own versions |
| Somebody took over or discarded an entry meanwhile | Another Admin was faster | Look at the list again |
| This file can't be a proof | The file is still being read, was refused, or is a note | Wait, or choose another file |
| This file proves entries in a document's earlier history, so it can't be deleted | An entry names the file | Remove those entries first |
| The agent found nothing new in the file | The file has no signatures or versions the agent can read, or everything is there already | Write the entries down yourself |
| The agent can't read files for this right now | The organisation has no AI key, or an operator turned the agent off | Write the entries down yourself, or ask an Owner about the [agent](agent-jobs.md) |
| The source refused the connection | The connection of the source has ended or lacks a right | Check the source in the project settings |
| No button to take history over | You are not an Admin or Owner of the project, or an operator turned off `specs.past_versions` ([runbook](../runbooks/kill-switches.md#specspast_versions)) | Ask an Admin. The entries stay readable |

Of Confluence, the version lists of Confluence Cloud are read. Confluence Data Center has none that can be read this way:
use a file, a table or your own words there.
