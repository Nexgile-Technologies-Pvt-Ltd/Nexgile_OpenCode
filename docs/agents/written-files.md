# Files that a workflow writes

A letter to a supplier, a table with the differences, a protocol: many tasks end with a file. A program writes it from the data of the run, so an amount in the letter is the amount of the run, and no model types it.

The code that fills a template is `packages/agent-spec/src/file-templates`. It is pure, so the check of a package, Studio, the Console and the Runtime use the same one.

## The step

```yaml
- id: letter
  title: Write the letter
  kind: write-file
  name: Letter to ${input.supplier.name}
  template: claim.docx            # in templates/ of the package
  with: { order: "${input.order}", lines: "${steps.compare.output.short}" }
  language: en
```

It has one of three things to write from:

| Field | What is written |
| --- | --- |
| `template` | The file of Word, Excel or PowerPoint with this name in `templates/`, with its places filled from `with` |
| `content` | A text in Markdown with the same places, as a document of Word, slides, Markdown or plain text (`as`) |
| `rows` | A list, as a sheet of Excel or a CSV file. `columns` says which fields of an entry, in which order and under which headings |

`language` says how numbers and days are written: `de` for 1.234,50. The time zone is that of the workflow. All fields are in the [package format](package-format.md#workflows).

It gives `file`, `name` and `version` to the steps after it. `file` goes into every input that takes a file: that of an [action or a read](files.md#files-that-go-to-a-system-and-that-come-from-one), of an agent, of a question.

Such a step needs an area that [works with files](files.md). In another one it fails with `files_not_here`.

### PDF

With `as: pdf` the step writes the file of Word, Excel or PowerPoint as always, and then a PDF of it. Both are there: `file` is the PDF, and `madeFrom` the file that it was made of.

```yaml
- id: letter
  title: Write the letter
  kind: write-file
  name: Letter to ${input.supplier.name}
  template: claim.docx
  as: pdf
  retry: { attempts: 3, wait: 30s }
  with: { order: "${input.order}", lines: "${steps.compare.output.short}" }
```

LibreOffice prints it, in the [service that also opens files of old Office programs](files.md#files-of-old-office-programs). An operator sets that service up once. A letter takes about a second. Its fonts are in the PDF, so it looks the same everywhere, and headings, tables and links are marked in it, so a screen reader can read it. The comments of a template are not printed. A workbook is printed with the results of its formulas.

- **A PDF that takes too long fails, and the other file stays.** The step ends with `pdf_not_made` and says so, and `retry` tries again. The file of Word is in the record and in the case, and the next attempt takes it as it is.
- **While the service is away,** the step waits, and goes on by itself when the service is back.
- **In a test of a package, and in a try where no service is set up,** a text stands in for the PDF. A real run fails with `pdf_not_made` there.

The image `agent-office` has fonts of the same width as Calibri, Cambria, Arial, Times New Roman and Courier New, so lines and pages end where they end in Word, and letters for Arabic, Chinese, Hebrew, Hindi, Japanese, Korean, Thai and many other scripts. A template with another font needs that one in the image, or in the folder `/usr/local/share/fonts` of its container. Without it, LibreOffice takes the most similar one. This writes a PDF of any file with the fonts of the service, so somebody sees a template as it will be printed:

```sh
nexgile-agent-runtime office print claim.docx claim.pdf
```

### Versions

A file belongs to its case, with the name of the step and the ending of its kind. Another one with this name in the same case is its **next version**, whether the same step writes it in another round, another step, or another run of the case. The earlier one stays as it was, under its own number. When the data have not changed, the bytes are the same, and there is no new version.

So a yes to a file holds for exactly this file. The input of an action names it by its number, the page of the approval shows the input, and an approval counts only for [the input that a person has seen](approvals.md). Whoever changes the letter afterwards has a new version with another number, and that one needs a yes of its own.

### When no file is written

| Code | Why |
| --- | --- |
| `file_not_written` | A value is missing at a place, a value does not fit, the file would be larger than 50 MB, it takes more than a minute or 1 GB of memory, its name is empty, or the program that looks for viruses found one in it. The message names the place, and never what stands in the data |
| `pdf_not_made` | Making the PDF took more than a minute or 1 GB of memory, it would be larger than 50 MB, or nothing here makes one. The file that it was to be made of is there |
| `too_many_files` | The case has 1,000 written files, or 1 GB of them, with all versions |
| `files_not_here` | The area does not work with files |

`on_failure` can answer each of them. While the [program for viruses](files.md) gives no answer, the service that makes PDFs is away, or the server has no memory left, the step waits and tries again by itself.

### Who can open it

Whoever sees all that went into it: who may read the values of the run up to this step. Whoever decides about an action with the file opens it too, and whoever is asked a question that names it. The record has `file.written` with the name, the size, the SHA-256, the version and the template, so it can be shown later which file it was. What the area [hides](content-checks.md) from models and people stands in the file as it is, because a letter without the account number is of no use. The name of the file keeps the signs in its place.

A file is deleted with the case.

### In code

```ts
import { template } from '@nexgile/adk'
import { readFileSync } from 'node:fs'

const claimLetter = template('claim.docx', readFileSync(new URL('./claim.docx', import.meta.url)))

// in the steps of a workflow
const letter = w.writeFile('letter', { name: `Letter to ${w.input.supplier.name}`, template: claimLetter, with: { order: w.input.order } })
w.action('send', sendClaim, { letter: letter.output.file })
```

```python
from pathlib import Path
from nexgile_adk import template

claim_letter = template("claim.docx", Path("claim.docx"))

# in the steps of a workflow
letter = w.write_file("letter", f"Letter to {w.input.supplier.name}", template=claim_letter, input={"order": w.input.order})
w.action("send", send_claim, {"letter": letter.output.file})
```

A whole package with such steps is [`supplier-claims`](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/tree/main/packages/agent-spec/fixtures/v1/supplier-claims).

## A template

A template is a file of Word (`.docx`), Excel (`.xlsx`) or PowerPoint (`.pptx`) that somebody makes in the program they know. Where a value belongs, its name stands between two braces.

| In the template | In the file |
| --- | --- |
| `{{invoice.number}}` | The value, in the letters that the place has |
| `{{#lines}} … {{/lines}}` | What stands between them, once for each entry of the list |
| `{{#discount}} … {{/discount}}` | The same for a value that can be missing: what stands between them is there when the value is. A yes counts as there, and a no, an empty text and an empty list do not |
| `{{^lines}} … {{/lines}}` | The opposite: there when the list is empty or the value is missing |
| `{{.}}` | The entry itself, in a list of texts or numbers |
| `{{@number}}` | The number of the entry in its list, from 1 |
| `{{free letter}}` | A text that somebody writes freely, a model for example, with headings, lists and tables. It stands alone in its line |

A name is looked for in the entry first, and then in what is around it: in `{{#lines}}`, `{{part}}` is the part of the line, and `{{invoice.number}}` that of the invoice. Nothing is calculated in a template. Do that in [a step for data](reshape-data.md), and give the result a name.

A place can have several letters in it. Word cuts a text into pieces where somebody typed on, and that changes nothing.

### What a list repeats

| Where its two marks stand | What is there for each entry |
| --- | --- |
| In a line, with other words beside them | The words between them |
| In a line in which nothing else stands | The line |
| In two lines | All lines and tables between them. A line that only holds a mark goes away |
| In the same row of a table | The row |
| In two rows | All rows between them. A row that only holds a mark goes away |

So a table with a row for each part needs one row: `{{#lines}}{{part}}` in its first cell, and `{{amount}}{{/lines}}` in its last one. A row can be there for one list only; a second list needs a table of its own.

### Word

Places can stand in the text, in tables and text boxes, in the head and the foot of the page and in footnotes. What somebody writes freely gets the headings of the template, by their style, and the letters and the alignment of its place. The address of a link stands behind its words. Of a picture only its description is left: nothing is fetched from anywhere.

### Excel

A cell that holds nothing but a place keeps the kind of its value: a number can be summed, and a day can be sorted. The format of the cell says how it looks. A day in a cell without a format for days gets the short one of the reader's language. Without a value the cell is empty. A number with more than 15 digits stays a text, because Excel keeps no more.

What names a row goes with it. `=SUM(D5)` below a list becomes `=SUM(D5:D18)`, and `=B5*C5` in the row of the list means the same row in each copy. The same holds for formulas of other sheets, names, merged cells, tables, filters, rules for formats and for input, the area to print, charts, pictures and notes. An empty list leaves one empty row, so that a sum is zero and a table keeps its place. No result of a formula stands in the file: Excel calculates when it opens.

### PowerPoint

Places can stand in the texts and tables of the slides and in the notes for the speaker. A text box has no headings and tables, so in what somebody writes freely a heading is bold there, and a row of a table is a line.

## Without a template

A text in Markdown becomes a document of Word, slides, or a plain text, and a list becomes a sheet of Excel or a CSV file. On slides, each heading of the first two levels begins a slide, and what has no room on it goes on on the next one. In a CSV, a text that a program would calculate, such as `=1+1`, gets a `'` before it.

### The look of the company

What is written without a template looks plain, in Arial on a white page. An administrator of the area gives it the letter head and the slides of the company, in the settings of the Runtime:

```yaml
areas:
  finance:
    features: [files]
    files:
      look:
        word: /etc/nexgile-agents/letter-head.docx
        powerPoint: /etc/nexgile-agents/slides.pptx
```

- **`word`** is a document of Word with the head, the foot, the logo and the letters of the company. The text begins where `{{free text}}` stands, alone in its line. The headings of the text get the styles "Heading 1" to "Heading 6" of this document. A PDF that is made of a text has the same look.
- **`powerPoint`** is a presentation. Its slide masters say what the slides look like: a slide with a title and one with a text are taken from its layouts. Its own slides only show an example, and none of them comes into a file.

Each file has at most 10 MB. The Runtime reads them when it starts, and says there what is wrong with them: `nexgile-agent-runtime check` says it before. A new letter head counts for all files that are written after the next start. Files that are there stay as they are.

A template of a package has a look of its own, and this setting changes nothing in it. For the letters of one task, take a template: it is a part of the package, so it is tested, approved and released with it.

## What a value cannot do

A value is a text and nothing else. One with `{{`, with `<w:p>` or with `=HYPERLINK(` in it stands in the file as somebody typed it. A template with a macro, and one that loads a picture or a table from another place when somebody opens it, is refused.

A file never has a hole. When a value is missing at a place, no file is written, and the message says at which one. The check of the package finds this before: it asks for `{{#discount}} … {{/discount}}` around a value that can be missing.

The same data give the same bytes. No date and no name of the person who made the file is added. The same holds for a PDF, as long as the service has the same LibreOffice and the same fonts. A PDF that was made once is not made again for the same file.
