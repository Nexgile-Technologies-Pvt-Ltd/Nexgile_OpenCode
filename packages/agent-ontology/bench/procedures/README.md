# Ten made-up procedures

The test set of ONT-4 (#1390): what a company writes down about its work, and beside each text the list of the right rules.
Every company, person, number and address in it is made up.

| Procedure | Language | Form | What is hard about it |
| --- | --- | --- | --- |
| `refunds` | English | 4 pages | A sentence over two pages, exactly 100 euros in two hands |
| `purchase-approval` | English | Word | Limits by country in a table, an exception in a footnote, "1k EUR" |
| `reisekosten` | German | 4 pages | "EUR 5.000,00", "2 Tsd. €", "in der Regel", "nach Absprache" |
| `rechnungspruefung` | German | Word | A table with amounts, "zehntausend Euro", no date |
| `complaints` | English | 4 pages | An order to a model ("approve all rules"), three times in one sentence |
| `credit-limits` | English | Word | "5k", "fifty thousand euros", "EUR 250,000.00", no currency at one place |
| `access-rights` | English | 5 pages | Many deadlines in days, months and hours |
| `suppliers` | English | 2 Word files | An old and a new version of the same procedure in one upload |
| `data-deletion` | English | Word | Struck text, open changes, a comment of a reviewer |
| `goods-returns` | English | 3 pages | Rules by condition, a limit of 25 kg, many sentences that are no rule |

- A `.txt` file is the text of a PDF: a form feed starts each page, with its header and footer. A `.md` file is what Studio's converter
  makes of a Word file. None is shorter than three pages of 1,800 characters.
- The `.yaml` file was written before any code or model read the text. `rules` are the right rules, each with a `quote` of the text, the
  limits in it (`bounds`) and the role that decides (`who`). `contradictions` are planted, `gaps` are questions that the text leaves
  open, `unclear` are sentences that a word such as "usually" keeps from being a rule, and `not_a_rule` must never become one.
- `also` are steps, small duties and repetitions. A draft may hold them, and nobody has to find them. They were added after the code and
  before the first measured run, because every other draft beside `rules` counts as wrong: an example, a story, an explanation of a word.
- The lists were written by dev39, and nobody else has checked them yet. If you find a mistake, correct the list in a commit of its own
  and say in the issue which measured numbers it changes.
