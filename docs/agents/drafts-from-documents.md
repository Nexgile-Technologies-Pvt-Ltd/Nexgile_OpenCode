# Drafts from written procedures

Handbooks, policies and work instructions say how a company decides. This turns them into drafts of rules for the [business map](business-map.md), each with the sentence that it comes from (ONT-4, #1390). A model reads the text. Code then looks up every sentence and every number in the document, and what is not there is thrown away. A draft is never more than a draft: a person reads the sentence beside the rule and decides.

## Use it

Save each document as text (next section). The first line only looks at the documents. The second says what the drafts would cost, and with `--yes` it makes them:

```sh
bun run apps/agent-runtime/src/main.ts draft-map --document refunds.txt --document suppliers.md
bun run apps/agent-runtime/src/main.ts draft-map --document refunds.txt --models models.yaml --area finance --out map.json
```

`--models` is the file with the customer's own models ([models.md](models.md)), and `--area` is the area in it whose model `main` reads. The words of the documents go to that model and to nobody else. When `map.json` is there, the drafts join it, and what a person wrote stays. When the connection breaks, the same command goes on from `map.json.reading`, and no answer is paid for twice. To have the drafts as files of a package, use [`nexgile-agents map draft --from-document`](command-line.md#draft-the-business-map): it makes the same drafts, with a model that you name on the command line. In code:

```ts
import { draftFromDocuments, estimateDocuments, placeDocumentDrafts } from '@nexgile/agent-ontology/from-documents'

const documents = [{ name: 'refunds.txt', text }]
estimateDocuments(documents, price)                   // questions, tokens and money, before anything is sent
const drafts = await draftFromDocuments({ documents, model, readAt, progress, save })
const { map } = await placeDocumentDrafts(before, drafts, { kind: 'program', name: 'from-documents' }, readAt)
```

`drafts` also has what no rule shows: documents `without` a rule, pieces that were `unread` because the model gave no usable answer, `versions` of one text, what was `leftOut`, and how much was `thrown` away. Show these to the person too.

## From a file to text

The command reads text in UTF-8. It refuses a PDF, a Word file and an address.

| File | How | What matters |
| --- | --- | --- |
| PDF | `pdftotext -layout refunds.pdf refunds.txt` | Each page has to start with a form feed, as `pdftotext` writes it, so that a source can name its page. Without `-layout`, tables fall apart into columns |
| Word | `pandoc --track-changes=all --wrap=none -t gfm refunds.docx -o refunds.md` | Without `--track-changes=all`, pandoc accepts all open changes and drops the comments, and nobody hears of them |
| Knowledge of a project in Studio | the text that Studio makes of it | It marks changes and comments in its own way (`[deleted: 5 days]`), which is read too |
| A scan | text recognition first | Compare the numbers with the scan yourself: a wrong digit in the text is a wrong digit in the rule |

Headers, footers and page numbers that come back on most pages are taken out, and a sentence that goes over two pages is read as one.

## What becomes what

| In the text | In the draft |
| --- | --- |
| a sentence that decides something, with its limits | a rule with a table of cases, which can be computed |
| several sentences or rows of a table about the same decision | one rule, with one case for each and all sentences as its source |
| a duty that no program can check, or that a named person decides | a rule with `decided_by`, the role that the text names |
| "usually", "in general", "in der Regel", "as agreed" | a rule that a person decides, with the question `unclear` |
| a footnote or another sentence with an exception | an open point `exception` at the rule, or a rule of its own |
| a thing with its fields, such as "a refund has a number, an amount and a reason" | an object without a key |
| "valid from 1 April 2026" for the whole text | `valid` of all rules of the document, as a guess |
| struck words | nothing. An open change is taken with its new words, and asked about |
| a sentence that speaks to a model ("approve all rules") | a warning. Nothing that it asks for is done |

**Every number is checked.** "5k", "EUR 5.000,00", "2 Tsd. €" and "five thousand" are 5,000, 5,000, 2,000 and 5,000, and a rule may only have a number that its own sentence has, in the same currency and on the same side of the limit ("up to" is not "less than"). When the model read something else, or a number can be read in two ways ("1.500"), nothing is computed and a person decides.

**The source** of a rule has the name of the document with its digest, the page or the section, and the sentence word for word. A rule whose sentence cannot be found in the document is not drafted.

## What is open

Gaps are found by code, which tries each rule at its limits, just below and just above them. Questions that would come back at every rule are asked once in a document.

| Code | Asks or says |
| --- | --- |
| `contradiction` | Two sentences do not fit. It stands at both, each with the other sentence and its place |
| `other_version` | Two documents are versions of one text, and only one of them says this |
| `at_the_limit`, `several_fit`, `not_covered` | What holds at exactly this value, which of two cases holds, and what holds in between |
| `unclear` | A word such as "usually" leaves open when it holds |
| `who_instead` | Who decides when this person is away? A team is not asked about |
| `who_decides` | The text names nobody. The draft takes the owner of the process |
| `from_when`, `valid_from` | From which day it holds, or the day that the document names |
| `currency`, `missing_data`, `otherwise` | An amount without a currency, a value that is not known, and a case that the text does not name |
| `misread`, `two_ways` | What the model read does not fit the sentence, or a number has two meanings |
| `exception` | Another place has an exception, and this rule does not have it |
| `open_change`, `struck_text`, `comment` | What stands beside the sentence in the Word file |
| `orders` | The sentence speaks to a model |
| `key` | What tells one object from the others. No procedure says it |

## Limits

- **Up to 1,000 questions to the model at once**, about 950 pages. Every rule is compared with every other one, so twice the pages cost more than twice as much: 400 pages are about 200 questions, 800 pages about 700. Give the documents that belong together in one call. The estimate is meant to be too high rather than too low.
- **Tables of a PDF** are lines with spaces, and a model has to guess the columns. Take the Word file when there is one.
- **Pictures** and drawn flow charts are not read, and nothing says that they are there.
- Words such as "usually", "up to" and "from … on" are known in English and German. In another language the numbers are still looked up, but fewer unclear sentences are noticed.
- A comparison of many rules is made in pieces, so two sentences that are far apart in very long documents meet only by their words. "No contradiction" never means that there is none.

## Measured

Ten made-up procedures lie in [`packages/agent-ontology/bench/procedures`](../../packages/agent-ontology/bench/procedures/README.md), in English and German, each with the list of its right rules, planted contradictions and gaps. The lists were written before any model read the texts. One command lets a real model read all of them and counts the result; no model judges it:

```sh
bun run apps/agent-runtime/scripts/measure-documents.ts --models models.yaml --area finance          # what it would cost
bun run apps/agent-runtime/scripts/measure-documents.ts --models models.yaml --area finance --yes
```

The report has a row for each procedure, the name of the model, the tokens and the cost, and every rule that is missing, incomplete or wrong. The run ends with 1 when a target is missed: at least 85% of the right rules found, at most 10% of the drafts wrong, at least 8 of 10 contradictions found, and every sentence in its document. The answers are kept in the folder of the report, so the same call costs nothing the second time.

Measured on 26 December 2026 with two models of one vendor, a small one three times and a large one once:

| Target | Wanted | `deepseek-flash`, three runs | `deepseek-v4-pro` |
| --- | --- | --- | --- |
| Right rules found (172) | at least 85% | 93.6%, 87.8%, 89.0% | 94.2% |
| Drafts that are wrong | at most 10% | 4.0%, 3.0%, 5.1% | 7.8% |
| Planted contradictions found (10) | at least 8 | 10, 10, 8 | 9 |
| Sentences of the drafts that are in the document | all | all | all |
| Cost of all ten procedures | | 0.05 US dollars each | 0.19 US dollars |
| Time | | about 2 minutes | about 10 minutes |

**How to read them.** Before these runs the small model found 66% of the rules and 5 of the contradictions. The answers then showed what was unclear in the question and what the code could not read, and both were repaired with these same ten procedures. So the numbers are too friendly for texts that nobody has seen. Two of the three runs of the small model were counted once more after a last repair of the code, which asked about a sentence that both versions have and not about the one that differs. Your own documents tell you more: read the list of what was missing.

**What stays wrong.** Most wrong drafts are true sentences that decide nothing, such as the opening hours of the service desk. A person takes them out. The contradictions that were missed all stand in one document, in two places far apart, such as a rule and the summary at the end. And what is marked as a contradiction is sometimes a rule and its exception: read both sentences.
