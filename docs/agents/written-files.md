# Files that a workflow or an agent writes

A letter to a supplier, a table with the differences, a protocol: many tasks end with a file. A program writes it from the data of the run, so an amount in the letter is the amount of the run, and no model types it.

A [step](#the-step) writes a file that is always due. An [agent](#files-that-an-agent-writes) writes one when its task needs it.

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

It has one of five things to write from:

| Field | What is written |
| --- | --- |
| `template` | The file of Word, Excel, PowerPoint, [HTML](#a-page-of-html) or [XML](#xml) with this name in `templates/`, with its places filled from `with` |
| `content` | A text in Markdown with the same places, as a document of Word, slides, a page of HTML, Markdown or plain text (`as`) |
| `blocks` | A list of headings, texts, figures, tables and pictures, as a [page of HTML](#a-page-of-html) or everything that `content` can be |
| `rows` | A list, as a sheet of Excel, a CSV file or a page of HTML. `columns` says which fields of an entry, in which order and under which headings |
| `value` | A value of the run, as a file of [JSON](#json) in the shape that `shape` says |

`language` says how numbers and days are written: `de` for 1.234,50. The time zone is that of the workflow. All fields are in the [package format](package-format.md#workflows).

It gives `file`, `name` and `version` to the steps after it. `file` goes into every input that takes a file: that of an [action or a read](files.md#files-that-go-to-a-system-and-that-come-from-one), of an agent, of a question.

Such a step needs an area that [works with files](files.md). In another one it fails with `files_not_here`.

### A page of HTML

A page that somebody opens in a browser, puts on a web site or sends by mail. It is one file: its look and its pictures stand in it, so nothing has to be sent along, and it asks no server for anything.

```yaml
- id: page
  title: Make the page
  kind: write-file
  name: ${input.name}
  template: product.html          # a page with places, in templates/
  language: en
  with: { name: "${input.name}", price: "${input.price}", front: "${input.front}" }
```

There are three ways to one:

- **From a template,** `product.html`, that somebody has made with their own look. It has the same [places](#a-template) as a file of Word: `<h1>{{name}}</h1>`. A part between `{{#sizes}}` and `{{/sizes}}` can be a row, an entry of a list or any other whole element.
- **From blocks,** for a page without a template. Each block is one thing: `heading`, `text` in Markdown, `figures` such as a price or a number of pieces, `table` with a list of the run, or `picture`.
- **From a text in Markdown** or from `rows`, with `as: html`.

```yaml
- id: report
  title: Write the page for the shop lead
  kind: write-file
  name: Turnover ${input.month}
  blocks:
    - { heading: "Turnover of {{month}}" }
    - { figures: [{ label: Articles that are open, value: "{{count}}" }] }
    - { table: days, columns: [{ field: day, heading: Day }, { field: sales, heading: Sales }] }
    - { picture: chart, alt: "Turnover of {{month}}, day by day" }
  with: { month: "${input.month}", count: "${steps.count.output.open}", days: "${input.days}", chart: "${input.chart}" }
```

**Pictures.** A place in `src` of an `img` takes a file of the case: `<img src="{{front}}" alt="{{name}}, from the front">`, with `front: "${input.front}"`. The picture stands in the page itself, so the page has it wherever it goes. It is a PNG, a JPEG, a GIF or a WebP with at most 10 MB, and all pictures of a page have at most 36 MB together. A picture needs words (`alt`), for whoever has the page read out. Give the page `overflow-wrap: anywhere` in its style, so that a long word or number of a case does not run out of it on a phone. The check says at a template which picture has none.

**What is taken out.** A page can do harm where somebody opens it, so everything that runs, sends or loads is taken out before the page is written: scripts, also those in `onclick`, frames, forms, addresses that begin with `javascript:`, and styles, fonts and pictures from other servers. A list of what is allowed decides, and not one of what is known to be bad. It holds for the template, and once more for the finished page with all values in it. A value is always words: `<b>` in the name of a product stands in the page as `<b>`. The check says at a template what will be missing ([`TAKEN_OUT_OF_PAGE`](checks.md)). Two things can stay when the package says so, and whoever approves a release sees both:

| Field | What stays |
| --- | --- |
| `html: { scripts: true }` | The scripts that stand in the template, word for word. One that comes with a value never does, and one that has a place in it is refused |
| `html: { pictures_from: [img.shop.test] }` | The addresses of pictures on these servers. Whoever opens the page asks them for the picture, so they see who looks |

**What every page has:** a title, a language, and a rule for the browser that stops everything which is not named in it. It prints without cut rows and pictures, and is readable on a telephone. Name the language in the template (`<html lang="en">`) or with `language`. A page without a template gets a plain look and headings, tables with heads and lists as such, so a screen reader finds its way.

A page can become a PDF: `as: pdf` is for a text, blocks and the files of Office. Take a template of Word when the paper is what counts.

### JSON

For a program that takes the result, such as the books, a shop or another workflow:

```yaml
- id: data
  title: Write the same for the shop
  kind: write-file
  name: ${input.sku}
  value: { sku: "${input.sku}", price: { amount: "${input.price}", currency: EUR }, sizes: "${input.sizes}" }
  shape:
    type: object
    properties:
      sku: { type: string }
      price:
        type: object
        properties:
          amount: { type: string, format: decimal, currency_field: currency }
          currency: { type: string, enum: [EUR] }
        required: [amount, currency]
      sizes: { type: array, items: { type: object, properties: { size: { type: string }, pieces: { type: integer } }, required: [size, pieces] } }
    required: [sku, price, sizes]
```

- **`shape` is what the other program expects.** The file has its fields in this order, and nothing else: what the value has besides is left out. When something is missing or is of another kind, no file is written.
- **Amounts keep every digit.** They stand as texts, `"1234.50"`, because many programs turn a number with a fraction into another one. `amounts: number` writes 1234.50, for a program that wants it so. The digits are those of the run.
- **`layout: compact`** writes everything in one line. Without it, each field has a line of its own.
- **`as: jsonl`** writes a list with one entry in each line, without anything around it. Many programs take large lists only in this way.

The file is UTF-8 without a mark at its beginning, and the same value gives the same bytes.

**When the value does not fit,** the step fails with `file_not_written`, and the message names the first places: `price.amount: The field "amount" is missing.` In the Console, the run has a **draft** with this name: what came, and what is wrong at which place. A draft is no file: no step after it gets one, nobody can send it, and it is no version of the file. The record has `file.not_written` for it, with the number of places. A draft goes away when the same step writes the file after all. The line in “What happened” stays, without a link.

### XML

For a program that reads no other form. Put a template such as `feed.xml` into `templates/`: the text stays as it is, sign by sign, and the places are filled. A place can be the text of an element or of an attribute, and every sign of a value is escaped. A file that would not be well formed is not written, and a template with a `<!DOCTYPE>` is refused, because that could bring in other files. A line with nothing but `{{#sizes}}` in it goes away. How XML gets to a system says [XML and SOAP](xml.md).

There is no other way to a file of XML: every program wants its own names, and a template shows them.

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

LibreOffice prints it, in the [service that also opens files of old Office programs](files.md#files-of-old-office-programs). An operator sets that service up once. A letter takes about a second, one with a table of 1,000 rows about three, and one with 5,000 rows about 40: send so many rows as a workbook. Its fonts are in the PDF, so it looks the same everywhere, and headings, tables and links are marked in it, so a screen reader can read it. The comments of a template are not printed. A workbook is printed with the results of its formulas.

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

### The mark of an AI

When a text of an agent stands in the file, its properties say so, for programs: [A program can see that an agent wrote it](written-by-ai.md). Nothing of it is seen in the text, and a table of numbers has none.

### When no file is written

| Code | Why |
| --- | --- |
| `file_not_written` | A value is missing at a place, a value does not fit, [JSON](#json) is not in its shape, a picture of a page is too large or no picture, the file would be larger than 50 MB, it takes more than a minute or 1 GB of memory, its name is empty, or the program that looks for viruses found one in it. The message names the place, and never what stands in the data |
| `pdf_not_made` | Making the PDF took more than a minute or 1 GB of memory, it would be larger than 50 MB, or nothing here makes one. The file that it was to be made of is there |
| `too_many_files` | The case has 1,000 written files, or 1 GB of them, with all versions |
| `files_not_here` | The area does not work with files |

`on_failure` can answer each of them. While the [program for viruses](files.md) gives no answer, the service that makes PDFs is away, or the server has no memory left, the step waits and tries again by itself.

### Who can open it

Whoever sees all that went into it: who may read the values of the run up to this step. Whoever decides about an action with the file opens it too, and whoever is asked a question that names it. One that was made of what was read with the [own access of a person](person-access.md) opens for this person and auditors, and for whoever decides only when the action gets it. The record has `file.written` with the name, the size, the SHA-256, the version and the template, so it can be shown later which file it was, and `file.not_written` for a [draft](#json). What the area [hides](content-checks.md) from models and people stands in the file as it is, because a letter without the account number is of no use. The name of the file keeps the signs in its place.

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

A page out of blocks, and JSON for the next program:

```ts
w.writeFile('report', {
  name: `Turnover ${w.input.month}`,
  blocks: [
    { heading: 'Turnover of {{month}}' },
    { table: 'days', columns: [{ field: 'day', heading: 'Day' }, { field: 'sales', heading: 'Sales' }] },
    { picture: 'chart', alt: 'Turnover of {{month}}, day by day' },
  ],
  with: { month: w.input.month, days: w.input.days, chart: w.input.chart },
})
w.writeFile('data', { name: w.input.sku, value: { sku: w.input.sku, price: w.input.price }, shape: { sku: 'text', price: 'decimal' } })
```

```python
from nexgile_adk import blocks, data

w.write_file(
    "report",
    f"Turnover {w.input.month}",
    blocks=[
        blocks.heading("Turnover of {{month}}"),
        blocks.table("days", {"day": "Day", "sales": "Sales"}),
        blocks.picture("chart", "Turnover of {{month}}, day by day"),
    ],
    input={"month": w.input.month, "days": w.input.days, "chart": w.input.chart},
)
w.write_file("data", w.input.sku, value={"sku": w.input.sku, "price": w.input.price}, shape={"sku": data.text(), "price": data.decimal()})
```

Whole packages with such steps are [`supplier-claims`](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/tree/main/packages/agent-spec/fixtures/v1/supplier-claims), for a letter, a table and slides, and [`product-pages`](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/tree/main/packages/agent-spec/fixtures/v1/product-pages), for pages, JSON and XML. `product-pages` also shows how a file gets a second version before it goes on: the step that writes the page stands in a [`repeat`](scores.md#until-it-is-good-enough) with a question to the shop lead, who says yes or gives another price.

## Files that an agent writes

An agent with `write_files` has a tool that writes a file, and one for each template that it may fill. It says what stands in the file, and a program makes it.

```yaml
# agents/claims-clerk.yaml
write_files:
  kinds: [docx, xlsx]           # in its own words
  templates:
    - template: claim.docx      # a tool of its own: fill-claim
      name: Letter to ${input.supplier}
      with: { order: "${input.order}", day: "${run.startedAt}" }
      as: pdf
  language: en
```

| Field | What the agent may do |
| --- | --- |
| `kinds` | The tool `write-file`: a text in Markdown as a document of Word, slides, a PDF, a page of HTML, Markdown or plain text, and one table as a sheet of Excel or a CSV file |
| `kinds` with `picture` | The tool `make-picture`: another model draws a [picture](pictures.md) from the words of the agent, where the area has one for the role `picture` |
| `templates` | A tool for each template, at most 20. A program fills the places from `with`, out of the input of the agent and the run. The agent writes only the places that begin with `free` and that `with` does not name |
| `data` | A tool for each file of [JSON](#json), at most 20: `write-turnover` for the one with the `id` `turnover`. Its input is the shape of the file, without the fields that `with` fills |
| `language` | Nothing. It says how numbers and days are written |

So whoever makes the template decides what a model writes freely, and nothing else in the file comes from it. The check of the package says which place has no value: a place without `free` needs one in `with`. A [helper](teams.md) gets its input from the agent that asks it, so there the values of `with` come from a model too. Values that have to be right belong into a step of the workflow.

**A file of JSON for a program** is a piece of work of its own, because the other program refuses a file with one wrong field:

```yaml
# agents/bookkeeper.yaml
write_files:
  data:
    - id: turnover                # a tool of its own: write-turnover
      name: turnover-${input.month}
      description: The turnover of a month for the books.
      shape: { type: object, properties: { month: { type: string, format: date }, total: { type: string, format: decimal, currency: EUR } }, required: [month, total] }
      with: { month: "${input.month}" }   # a program fills it, and the agent cannot change it
      amounts: number
```

The agent gives the values, and a program looks at each one before anything is written. When some do not fit, the agent hears every place and what belongs there, and writes the file again with all of it right. It counts for `max_tool_calls` each time. Until then there is no file, only a [draft](#json) that people can look at.

What an agent writes gets into the same case, with the same versions, and into the record as `file.written`, with the agent and whoever called it. People open it with the run, with an approval and with a question. In a chat, it stands below the answer. For the agent:

- **It hears the number of the file,** and hands it to an action or a read that takes a file. When that needs a yes, the yes is for this version. Another one, written afterwards, needs its own.
- **It writes a next version by writing the file once more with the same name.** The same words make none.
- **Its programs find the file in their folder,** when it also [calculates with code](calculate.md).
- **It hears why a file was not written,** and can write it in another way: a kind that is not allowed, a row with too many cells, an amount that is none, a PDF that could not be made. It never says that a file is there when none is.

A file is held to the same rules as an answer to a person. A [stop](stops.md) of the agent, or of the one that asked it, holds it before it is written. The [rules for the content](content-checks.md) look at every word of the model first, and what they do not let out is in no file. A sign that stands for a hidden value becomes the value in the file, and stays a sign in its name. An amount in a file that an agent wrote is said by nobody: money that a [program has worked out](calculate.md) waits for a person all the same.

Each call counts for `max_tool_calls`. A text has at most 500,000 characters, a table 5,000 rows and 100 columns. While the program for viruses or the service for PDFs is away, the agent waits for up to five minutes, and then hears that there is no file.

```ts
const clerk = agent('claims-clerk', {
  // role, instructions, input, output and limits as always
  writeFiles: {
    kinds: ['docx', 'xlsx'],
    templates: ({ input, run }) => [{ template: claimLetter, name: `Letter to ${input.supplier}`, with: { order: input.order, day: run.startedAt }, as: 'pdf' }],
    language: 'en',
  },
})
```

```python
clerk = agent(
    "claims-clerk",
    # role, instructions, input, output and limits as always
    write_files=write_files(
        kinds=["docx", "xlsx"],
        templates=[
            fill_template(
                claim_letter,
                lambda c: f"Letter to {c.input.supplier}",
                lambda c: {"order": c.input.order, "day": c.run.started_at},
                as_="pdf",
            )
        ],
        language="en",
    ),
)
```

Files of JSON stand beside them: `data: ({ input }) => [{ id: 'turnover', name: 'Turnover', shape: { total: 'decimal' }, with: { month: input.month } }]` in TypeScript, and `data=[data_file("turnover", "Turnover", {"total": data.decimal()}, lambda c: {"month": c.input.month})]` in Python.

A Runtime from before this field refuses a package that has it, and names it.

## Looking at a file before it leaves

In the Console, the tab **Files** of a run has what came in on the left, and below it what the agents and the steps wrote. Each file has a line that says what is in it, such as `2 pages, from the template “claim” · version 2` or `1 sheet, 14 rows`, and a button that saves it. A press on its name shows it, without a download:

- **A document of Word, slides and a PDF are there page by page,** as pictures. The [service that makes PDFs](#pdf) prints them when somebody looks for the first time. They stay in the memory of the Runtime for a while, and are stored nowhere. Where no such service is set up, the text of the file stands there.
- **A table is there as rows,** at most 1,000, and a text as text.
- **A page of HTML is there as it looks,** in a window that is closed: no script in it runs, it opens no other page, and it loads nothing. Pictures from a server that the package names are not loaded there either, and an empty frame stands in their place. Below it stands what was taken out of the page, and whether it has a title and a language. **As text** shows its source.
- **JSON is there as a tree,** where each group and each list opens and closes, also with thousands of entries, and beside it as text. A draft has a line at each place that does not fit. XML is there as text.
- **The text of the file** can be opened below its pages, for whoever reads with a screen reader or searches for a word.
- **An older version is there too.** Choose it above the page. A line says that there is a newer one.
- **Compare with 1** shows what is different: which lines went, which came, and which words in them. It compares what a reader sees, so a new letter head or another picture is no difference. Two versions with nothing in common are said to be different as a whole.
- **Who still has to say yes** stands below: `Nothing leaves the company before the finance lead has said yes.`

The same view is on the page of an approval, for each file that the action would send away, and it is open there. When there is a newer version than the one that the approval is about, the page says so, because the yes counts for the one that the approval names. In a chat, a written file stands below the answer with the button **Look at the pages**.

A question shows a file when its text names it, for example `question: Is the letter right? The letter is ${steps.letter.output.file}.` The text says the name of the file in place of its number, also on a card in Teams or Slack, and below it stands **Look at the pages**. Whoever is asked sees the files that the question names, and no other file of the case: name the one before as well when they should compare the two.

| Route | What it gives |
| --- | --- |
| `GET …/files/{file}/versions` | The versions, the newest first, at most 100, and the approvals that name this one and are still open |
| `GET …/files/{file}/text` | A page of HTML, JSON or XML as text, at most 500,000 characters of it. For a page also its title, its language and what was taken out, and for a draft each place that does not fit |
| `GET …/files/{file}/shown` | A page of HTML, for the closed window. The answer forbids the browser everything but the look and the pictures of the page itself |
| `GET …/files/{file}/lines` | The beginning of its text, line by line: at most 2,000 lines. `isWhole` says whether that is all |
| `GET …/files/{file}/compare?with={other}` | What is different between two versions, from the first 20,000 lines of each. It does not matter which of the two is asked for first |
| `GET …/files/{file}/pages` and `…/pages/{page}/picture` | [The pages](files.md#a-person-says-what-a-word-is), as those of a scan. `isAway` says that the service that prints gives no answer at the moment. The picture answers 503 `no_printer` then |

Each of them is for [whoever can open the file](#who-can-open-it). Everybody else gets 404, as for a file that is not there. A version that somebody may not open is not in the list.

## A template

A template is a file of Word (`.docx`), Excel (`.xlsx`) or PowerPoint (`.pptx`) that somebody makes in the program they know, or a page of [HTML](#a-page-of-html) (`.html`) or a file of [XML](#xml) (`.xml`). Where a value belongs, its name stands between two braces.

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

Take the letter that you have already. A file that was saved as a template (`.dotx`, `.xltx`, `.potx`) or as a show (`.ppsx`) works too: in the package its name ends with `.docx`, `.xlsx` or `.pptx`. These things are there for the people who made the letter, so they do not go into the files: comments in Word and PowerPoint and who wrote them, the template of the company that the letter was made of, the addresses of its last mail merge, and the small picture of its first page.

**A link** can have places in its address: `https://shop.example/orders/{{order}}`, or `{{page}}` alone. In a list, each entry has a link of its own. A value becomes a part of the address, whatever signs it has. At the beginning of an address it has to be one that begins with `https:`, `http:`, `mailto:` or `tel:`, or one as people write it, such as `www.shop.example` or `ada@shop.example`. With anything else, such as `javascript:` or a file of a computer, no file is written. Where the address is empty, the words stay and lead nowhere.

**The title of the file** and its other properties, which Word shows under File, Info, can have places too. A value that is missing leaves them empty.

**Of a chart**, its title and those of its axes can have places. Its numbers cannot, except in Excel, where they come from the cells.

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

Places can stand in the text, in tables and text boxes, in the head and the foot of the page and in footnotes. What somebody writes freely gets the headings of the template, by their style, and the letters and the alignment of its place. [A text that somebody writes freely](#a-text-that-somebody-writes-freely) says how it is read.

A field of a mail merge, such as `«Customer»`, is no place, and nobody fills it. Write `{{customer}}` in its stead.

### Excel

A cell that holds nothing but a place keeps the kind of its value: a number can be summed, and a day can be sorted. The format of the cell says how it looks. A day in a cell without a format for days gets the short one of the reader's language. Without a value the cell is empty. A number with more than 15 digits stays a text, because Excel keeps no more.

What names a row goes with it. `=SUM(D5)` below a list becomes `=SUM(D5:D18)`, and `=B5*C5` in the row of the list means the same row in each copy. The same holds for formulas of other sheets, names, merged cells, tables, filters, rules for formats and for input, the area to print, charts, pictures and notes. An empty list leaves one empty row, so that a sum is zero and a table keeps its place. Excel calculates when it opens. The results stand in the file too, for whoever looks without Excel: a phone, the preview of a mail program, the protected view of a file that came by mail, a program that takes the numbers, or a person who approves it in the Console. These are results of the four operations, comparisons, texts put together, names that somebody has given to cells, the columns of a table, such as `Lines[Sum]`, whole columns, and these functions:

| For | Functions |
| --- | --- |
| Sums and numbers | `SUM`, `SUBTOTAL`, `SUMIF`, `SUMIFS`, `SUMPRODUCT`, `PRODUCT`, `AVERAGE`, `AVERAGEIF`, `AVERAGEIFS`, `MEDIAN`, `MIN`, `MAX`, `MINIFS`, `MAXIFS`, `LARGE`, `SMALL`, `ROUND`, `ROUNDUP`, `ROUNDDOWN`, `INT`, `MOD`, `ABS`, `SIGN`, `SQRT`, `POWER` |
| Counting | `COUNT`, `COUNTA`, `COUNTBLANK`, `COUNTIF`, `COUNTIFS`, `ROW`, `ROWS`, `COLUMN`, `COLUMNS` |
| Choosing and looking up | `IF`, `IFS`, `IFERROR`, `IFNA`, `CHOOSE`, `AND`, `OR`, `NOT`, `ISBLANK`, `ISNUMBER`, `ISTEXT`, `VLOOKUP`, `HLOOKUP`, `MATCH` and `INDEX`. A value is looked up only where the formula asks for an exact one |
| Texts | `LEFT`, `RIGHT`, `MID`, `LEN`, `TRIM`, `UPPER`, `LOWER`, `REPT`, `SUBSTITUTE`, `CONCATENATE`, `CONCAT`, `TEXTJOIN` |
| Days | `DATE`, `YEAR`, `MONTH`, `DAY`, `WEEKDAY`, `EDATE`, `EOMONTH`, `DAYS` |

A cell with anything else, such as `TODAY()` or `TEXT(…)`, is empty until Excel or LibreOffice opens the file. So is one whose result depends on the language or the version of Excel, and one that shows an error there. So is one that needs it.

Places can stand in the head and the foot of the printed page, in text boxes, and in the names of the columns of a table. Those names have to differ from each other, or no file is written. A pivot table is empty until Excel opens the file and makes it anew. A place cannot stand in a formula, in the name of a sheet, in a rule or in a note at a cell. Write it into a cell, and the name of that cell into the formula.

### PowerPoint

Places can stand in the texts and tables of the slides and in the notes for the speaker. A text box has no headings and tables, so in what somebody writes freely a heading is bold there, and a row of a table is a line.

### A text that somebody writes freely

A model knows nothing of Word. It writes Markdown, and seldom as its rules want it. So a free text is read as it was meant, in `{{free letter}}` of a template, in the tool **Write a file** of an agent, and in a page of HTML. The same holds for what an agent says in the Console, in Studio, in the [window for visitors](public-agents.md), in [Slack](slack-channel.md), [Teams](teams-channel.md) and [Telegram](telegram-channel.md), for a text that goes into [another system](work-systems.md) which knows headings, lists and bold letters, and for a mail, an answer to a customer or a note whose action says [`marked: true`](customer-systems.md#what-holds-for-all-of-them):

| What somebody writes | What stands in the file |
| --- | --- |
| New lines, as in an address | New lines. Where a program has broken a long text at a certain width, they become one line again |
| `•`, `–` or `▪` before some lines | The points of a list |
| `- [x] done`, `- [ ] open` | ☑ and ☐ |
| `H~2~O`, `x^2^`, `m<sup>2</sup>` | Little signs below and above the line. `~5 €` stays what it is: only two strokes, `~~old~~`, strike something out |
| `2*3*4`, `__init__.py`, `$5 and $10` | The same signs |
| A formula in the signs of LaTeX, `$\frac{p - c}{p}$` | `(p − c)/p`. One with a sign that is not known here stays as it was written |
| `[^1]`, and `[^1]: Source: …` somewhere else | A little number, and the words at the end of the text |
| `> [!WARNING]` | A quote with ⚠. There are also ℹ, 💡, ❗ and ⛔ |
| `<br>`, `<b>`, `<u>`, `<table>` and other simple tags of HTML | What they mean. Every other tag is a text: nothing of it runs |
| ```` ```markdown ```` around the whole text, or `title: …` between two lines at its beginning | The text in it, and the title as its heading |
| A link | Its words, and its address behind them |
| A picture | `[Picture: …]` with its description. Nothing is fetched from anywhere |

A value beside a free text, as in `Dear {{customer}}`, is never read in this way: each of its signs stays what it is. The same holds for a text in Markdown that stands in the package. There the rules of Markdown decide, and the two lines of an address need two spaces at the end of the first one.

**A table** gets columns as wide as its words need them, and the long ones go over several lines. With many columns its letters become smaller. In Word, a table for which that is not enough stands on a page that is turned, with its heading, and the next page is upright again. A table with more columns than anybody can read, about thirty, becomes a paragraph for each row: `Name: …; Price: …`.

### In Studio

Studio offers all of this where the [new parts for files](new-parts.md) are switched on for the organisation (`studio.gaps.fil`): the step **Write a file** on the canvas, and the switch **Write a file** among the tools of an agent, with the kinds and the templates that it may write.

**A new template** begins at the field **Template**, with **New…**:

- **With a first one that has a place for each value.** Studio makes a plain letter in Word, a workbook, slides, a page of HTML or a file of XML. Each value of the step has a line in it, a list has a table with a row for each entry, and what can be missing is left out together with its words. A step without values gets those that the workflow begins with. In a template for an agent, there is also a place for a text that the agent writes.
- **With a file from this computer.** This is a file of Word, Excel or PowerPoint, also one that was saved there as a template, or a page of HTML or a file of XML. A template has at most 1 MB, like every file of a package.

A page of HTML and a file of XML are texts: open them under **Code** and change them there. For the others, **Download** gets the template out. Open it in Word, Excel or PowerPoint, give it the look that you want, move the places and take out those that you do not need. **Put another file in its place** brings it back under the same name.

Below the field stands what the template needs: each value, what the template uses of it, and whether something fills it. For a value that is not filled in yet, choose one of the run. When the run has values with the same names, **Fill in 2 values with the same names** takes them, and says before where they come from. Each of these changes is one step for **Undo**. The same list stands below a text in Markdown and below blocks that have places.

The arrow beside the field opens the template by itself, with its name in the files. **All parts** lists the templates of the project.

**To see what comes of it**, [try the draft](try-a-draft.md): each step names the files that it wrote, or that its agent wrote, and leads to them in the Console.

The [assistant](assistant.md) writes such steps too. It hears what the places of a template need and fills them. It writes and changes templates of HTML and XML as well. It cannot make or change a file of Word, Excel or PowerPoint: when no template fits, it writes the text in `content`, and a person makes the template.

## Without a template

A text in Markdown becomes a document of Word, slides, a page of HTML or a plain text, and so do blocks. A list becomes a sheet of Excel, a CSV file or a page of HTML. On slides, each heading of the first two levels begins a slide, and so does `---`. In a text without a heading, lines that are only bold begin them. What has no room on a slide goes on on the next one with the same title: a list with its next number, a table with its head, and also a long paragraph, code or a cell. Where the slides of a company have large letters, they become smaller first, but not below 18 points. In a CSV, a text that a program would calculate, such as `=1+1`, gets a `'` before it.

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

A value is a text and nothing else. One with `{{`, with `<w:p>`, with `<script>` or with `=HYPERLINK(` in it stands in the file as somebody typed it. A template with a macro, and one that loads a picture or a table from another place when somebody opens it, is refused.

**The check says what would go out unseen.** With the code [`GOES_ALONG`](checks.md#goes_along) it warns of changes in Word that nobody has accepted or rejected, of hidden words, hidden sheets and hidden slides, of comments with answers in Excel, of the notes of a speaker (not when a place stands in them: then somebody has written them for just these files), and of the fields of a mail merge. The files are written all the same. A hidden sheet with nothing but what the cells offer to choose from is no mistake, and the check says nothing of it. With a price beside the choices it is one.

A file never has a hole. When a value is missing at a place, no file is written, and the message says at which one. The check of the package finds this before: it asks for `{{#discount}} … {{/discount}}` around a value that can be missing.

The same data give the same bytes. No date and no name of the person who made the file is added. The same holds for a PDF, as long as the service has the same LibreOffice and the same fonts. A PDF that was made once is not made again for the same file.
