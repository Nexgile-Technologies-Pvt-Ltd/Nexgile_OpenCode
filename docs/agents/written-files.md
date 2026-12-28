# Files that an agent writes

A letter to a supplier, a table with the differences, a protocol: many tasks end with a file. A program writes it from the data of the run, so an amount in the letter is the amount of the run. Only what is marked for it in the template is written by a model.

The step and the agents' tool that use it are being built ([#2025](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2025)). The code that fills a template is `packages/agent-spec/src/file-templates`. It is pure, so the check of a package, Studio, the Console and the Runtime use the same one.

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

## What a value cannot do

A value is a text and nothing else. One with `{{`, with `<w:p>` or with `=HYPERLINK(` in it stands in the file as somebody typed it. A template with a macro, and one that loads a picture or a table from another place when somebody opens it, is refused.

A file never has a hole. When a value is missing at a place, no file is written, and the message says at which one. The check of the package finds this before: it asks for `{{#discount}} … {{/discount}}` around a value that can be missing.

The same data give the same bytes. No date and no name of the person who made the file is added.
