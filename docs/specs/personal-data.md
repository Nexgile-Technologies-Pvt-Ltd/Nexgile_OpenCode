# Personal data in uploaded files

What happens when personal data is found in something people store, what the finder looks for, how often it is right,
and what it cannot do. The finder is `packages/shared/src/personal-data/`, the service
`apps/platform-api/src/knowledge/personal-data/` (DSI-6). The finder runs on our own servers and in the browser: no text
goes to another service or to a model for it.

**It does not find everything.** It finds values with a clear shape and columns with a clear heading. A name or a
street address in a sentence is not looked for at all
([ADR 0020](../adr/0020-personal-data-names.md) has the measurements behind this). A file without a finding can still
hold personal data: whoever adds it stays responsible for what is in it.

## What happens with it

For each kind of personal data, the organisation has one of four rules. Every member reads them under **Settings,
Knowledge, Personal data**; Owners and Admins change them. A new organisation asks about every kind.
They hold for what a [guest](guests.md) writes too, whose page says so before a comment is sent.

| Rule | A file | A note | A comment, or a question to the agent |
| --- | --- | --- | --- |
| **Ask the person** | It waits, and nobody can open or find it, until a person decides ([below](#deciding-about-a-file)). | It is not saved until the person hides the values or gives a reason why they stay. | A line under the text says what it holds, with **Hide personal data**. It can be sent as it is. |
| **Always hide** | The values are hidden, and only that file is stored. | The same. | The values are hidden when it is sent. |
| **Refuse** | It is not stored. The list says which kind it was. | It is not saved. | It is not sent. |
| **Don't look for them** | Nothing happens. | Nothing happens. | Nothing happens. |

**Refuse** holds for everyone: no choice on the page, no reason, no API token and no agent gets past it. The strictest
rule among the kinds in a text or file decides.

Where nobody is there to ask:

- **A file or note that comes with an API token** ([knowledge-sources.md](knowledge-sources.md)): what a person would be
  asked about is refused.
- **A coding agent** that writes a note gets the answer `personal_data_found` with the kinds, and nothing is saved
  ([mcp.md](mcp.md#answers-and-errors)).
- **A note the agent proposed in a chat**: the values are hidden when a person creates it.
- **A file attached to a chat** is used as it is with a note that it holds personal data, which the model is told too.
  Under **Always hide** the model gets it with the values hidden, and under **Refuse** it is refused.
- **What is typed into a note in the editor** is looked at a few seconds later. The note then says so in the list and
  waits for a decision like a file stored before; under **Refuse** it leaves the search until the values are taken out.

These rules are not for the files that [test data](test-data.md#rows-made-harmless) is made from: there a person decides about each column,
and the files are deleted after 24 hours at the latest.

When two people change the rules at the same time, the second one's **Save** changes nothing: the page shows both changes
together and asks to save again. A change of the rules counts from then on. A file that waits follows the rules of the moment of the decision.

## Deciding about a file

A file with personal data shows **Waiting for a decision** in the list, with what was found. The people who may change
the place's files (a project's Editors, Admins and Owners; the organisation's Owners and Admins for its own files) press
**Decide…**. Everyone else reads only that personal data was found. The dialog names each kind with its number, the
columns or lines it stands in, and up to three examples that are partly covered (`a•••@m•••.net`). For each kind:

- **Hide the values** puts a mark such as `[name hidden]` in place of each one. The formats, the formulas and the other
  columns of the file stay as they are.
- **Leave this column out** empties the column instead. Its heading stays.
- **Keep them** stores the values. It needs a reason, which goes into the audit log with the person's name. The reason
  may hold no personal data itself.

**Hide and store** makes a new file without the values. It takes the place of the uploaded one, which is deleted from the
storage at once. **Don't store it** deletes the upload; an earlier version of the file is then the current one again.
Without a decision a file is deleted after 7 days.

Values can be hidden in Word (`.docx`), PowerPoint (`.pptx`), Excel (`.xlsx`), CSV, Markdown, plain text and HTML files and
in [transcripts of meetings](knowledge.md#recorded-meetings) (`.vtt`, `.srt`),
also in their comments, headers, links, speaker notes and hidden sheets, and in Office files inside them. They cannot be
hidden in a PDF, in a Visio or draw.io drawing, in an old Office file (`.doc`, `.xls`, `.ppt`, `.rtf`, OpenDocument), in a
saved email, in a file with an old embedded object, or in a note written in the editor: take them out of the original and
upload it again, or edit the note. An old Office file can be saved in today's format first.

**A saved email** (`.msg`, `.eml`) holds the addresses of the people it is from and to. They count as email addresses,
also though its text shows only their domains, because the stored file has them. The files attached to it are looked at
one by one, as if they had been uploaded in the same way.

**A recorded meeting** is looked at in the text that was written down from it. When values in that text are hidden, the
recording is deleted even where your organisation keeps recordings, because one could hear them.

**Files stored before this check** are read once by a job. One with personal data stays as it is, and its row says that
nobody has decided about it yet. Hiding values there also deletes its earlier versions that nobody kept on purpose, and
hides the values in the quotes that requirements took from it. An earlier version can be deleted alone from the list of
versions.

The audit log records what was found, each decision and each file deleted after 7 days, with kinds and numbers and never
a value ([audit-log.md](../cloud/audit-log.md)).

| What you see | Why | What to do |
| --- | --- | --- |
| Values can't be hidden in this kind of file | A PDF, a drawing, an old Office file, a saved email, or an Office file with an object that cannot be read. | Take the values out of the original and upload it again, or keep them with a reason. |
| Some values were still there after hiding, so nothing was stored | The new file is checked before it is stored, and a value was found in it. | The same. |
| Refused: … which your organisation's rules don't allow | The rule for this kind is **Refuse**. | Take the values out and upload the file again. |
| Someone else decided about this file already | Two people had the dialog open. | Close it; the list shows the file as it is now. |
| The check is turned off for now (in the settings) | An operator turned it off (`specs.personal_data`). Files added meanwhile are looked at when it is back on. | Nothing. |

## What it looks for

| Kind | In a sentence | In a column of a table |
| --- | --- | --- |
| Names of people | No | Under a heading such as First name, Child's name, Vorname, Prénom or 姓名. Under Name, Customer, Owner or 客户 only when the values look like a first name and a surname and the table has another personal column. |
| Email addresses | Yes, except the domains kept for examples (`example.com`, `.test`), names that hold only inside a network (`.local`, `.internal`), shared mailboxes (`support@`, `info@`) and logins in web addresses | Yes, under any heading |
| Telephone numbers | With their country (`+49`, `0049`), in the American form, or behind a word such as Tel., Phone or 手机 | With their country under any heading; every other form under Phone, Telefon, Mobile, 手机号 and the like |
| Street addresses | No | Under a heading such as Address, Straße or 收货地址, when the values hold a street and a number |
| Dates of birth | Behind words such as born on, date of birth, geboren am, née le or 出生日期 | Under a heading such as Date of birth, Geburtsdatum or 出生日期 |
| Bank accounts (IBAN) | Yes: the country's length and the check digits must be right | Yes, under any heading |
| Payment cards | Yes: the network, the length and the check digit must be right | Yes, under any heading |
| National numbers | Yes, by the country's own rule. A number whose shape many others have (tax ID, PESEL, BSN) only behind its word | Under any heading for the clear shapes, under their heading for the others |
| Public IP addresses | Yes, except private networks, the ranges kept for guides, networks, versions and sections | Under a heading such as IP or Client IP |

National numbers: Germany (tax ID, pension insurance number), Austria, Switzerland (AHV), France (NIR), the
Netherlands (BSN), Belgium, Italy (codice fiscale), Spain (DNI, NIE), Poland (PESEL), Sweden, the United Kingdom
(national insurance number), the United States (social security number), Brazil (CPF), India (Aadhaar) and China
(resident identity number, 身份证号).

Spaces and dashes inside numbers are allowed. That includes Word's spaces and hyphens that do not
break, soft hyphens and other characters nobody sees, and full-width digits. In Chinese, where no space stands between the words, a value is found right
beside its word too, as in `手机138…`. A Chinese heading is read by its end: `收货人手机号` is a telephone number,
`手机品牌` is none.

A PDF, an email or a text with short lines ends a line where it is full, also in the middle of a number: a value that
goes over one line end is found too, and hidden whole. A telephone, card or national number needs words before it on its
first line for that, because two lines of numbers would make many by chance. In a table, in a CSV file and between two
paragraphs of a Word or PowerPoint file, a value ends with its cell, its row or its paragraph.

## Columns

A column is judged by its heading and a sample of up to 500 values, then counted in full, so the finding is one line:
"Column C: 2,998 of 3,000 look like email addresses". A finding holds the kind, the counts, the sheet, the column and
the first 20 lines, never a value.

## How often it is right

Measured on made-up values and on values that only look alike, 300 of each for every kind
(`bun scripts/personal-data/rates.ts`; the same set every time). Real files are less tidy than made-up ones, so expect
lower rates there.

<!-- rates -->
| Kind | Found of 300 made-up examples | Wrong findings in 300 near misses |
| --- | --- | --- |
| columns of names | 100 % | 0 % |
| email addresses | 100 % | 0 % |
| telephone numbers | 100 % | 0 % |
| columns of street addresses | 100 % | 0 % |
| dates of birth | 100 % | 0 % |
| bank account numbers (IBAN) | 100 % | 0 % |
| payment card numbers | 100 % | 0 % |
| national numbers | 100 % | 0 % |
| public IP addresses | 100 % | 0 % |
<!-- /rates -->

Of the documents in this repository (guides, records and descriptions), fewer than 1 in 100 have a finding.
`scripts/__tests__/personal-data-rates.test.ts` runs with the unit tests and each night. It fails when a kind is found
in fewer than 95 % of its examples, when more than 2 % of the look-alikes are marked, or when this table is out of
date. After a change to the finder, write the table again: `bun scripts/personal-data/rates.ts --write`.

## Speed

The time grows with the length of the text only. The longest text a knowledge file may have (2,000,000 characters)
takes less than a second on one core (`packages/shared/src/personal-data/__tests__/speed.test.ts` holds this for
texts made to be slow).
