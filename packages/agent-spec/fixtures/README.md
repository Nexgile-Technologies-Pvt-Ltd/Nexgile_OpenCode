# Example packages of every version of the format

Each folder `v<n>` holds packages of that version. They stay forever: a test reads all of them, so that a new version of the reader never
loses an old package (`src/files/__tests__`). Add packages, and do not change old ones.

| Package | Shows |
| --- | --- |
| `v1/smallest` | One agent and nothing else |
| `v1/refund` | A complete small process: read, decide by a table, ask a person above a limit, book. It is the example of [the page about the format](../../../docs/agents/package-format.md) |
| `v1/credit` | A team: an agent that asks four helpers, one of which may write, with one budget for the case |
| `v1/credit-check` | A flow and an agent that [other packages](../../../docs/agents/other-packages.md) may use, with the rules and the approval of its own team. Its agent has a helper too |
| `v1/new-offer` | A package that uses them: a step calls the flow, and an agent has the other one as its helper. What it expects of both stands in its own files, and its tests say what they answer |
| `v1/helpdesk` | An agent that people talk with |
| `v1/offer` | People outside the company answer: a customer a question, and an auditor an approval. With emails in its own words, in two languages |
| `v1/price-check` | Many people outside answer: three of eight suppliers have to say yes to a price, and one of each group at the customer to a drawing. The emails have a design, lines with what it is about, and their own button |
| `v1/tasks` | Ready connections: what a system of [the catalogue](../../../docs/agents/ready-connections.md) reads and does |
| `v1/orders` | Steps that [reshape data](../../../docs/agents/reshape-data.md): two lists as one, sums for groups, dates and numbers of another country. No agent and no model |
| `v1/bulk-order` | A step that takes [the rows of an Excel file](../../../docs/agents/reshape-data.md#the-rows-of-an-excel-or-csv-file) as data: two sheets, a day, a number that is written as text. No agent and no model |
| `v1/supplier-claims` | Steps that [write files](../../../docs/agents/written-files.md): a letter from a template of Word as a PDF, which is written again until a person says that it is right, a table from one of Excel, slides from one of PowerPoint, a note in Markdown and a list as CSV. Nothing leaves before the finance lead has said yes |
| `v1/product-pages` | Files for a shop and for programs: a page of HTML [from a template](../../../docs/agents/written-files.md#a-page-of-html) with three pictures in it, one from blocks, [JSON in a shape](../../../docs/agents/written-files.md#json), a line for each entry and a feed in XML. An agent writes the turnover of a month in the shape that the books expect, and hears each place that does not fit |
| `v1/signed-contract` | [Files that go to a system and come from one](../../../docs/agents/http.md#files): a contract is fetched as a file, its bytes are sent to check the signature, and it is filed in a form with parts beside a note. After a no the note is taken away again. No agent and no model |
| `v1/contract-changes` | [Files in ServiceNow, in SharePoint and on a server](../../../docs/agents/file-places.md): the last contract is fetched, compared with the new one, and the comparison goes into a folder and beside the ticket. Every answer to a name that is there already, a folder that is made, and a contract beside a ticket that goes to the archive |
| `v1/deliveries` | Steps with [code of their own](../../../docs/agents/scripts.md): a script in Python and one in JavaScript, whose results decide which way the case goes |
| `v1/parcels` | [An agent of another platform](../../../docs/agents/other-agents.md) is asked where a parcel is, and to deliver it on another day |
| `v1/data-delivery` | [A workbench for an agent](../../../docs/agents/workbench.md): an agent unpacks a delivery of many files, repairs those that do not fit with a script, and hands out a table and the script. A second agent has a small workbench as its tool and counts again |
| `v1/small-repair` | [Git repositories on a workbench](../../../docs/agents/repositories.md): an agent reads an issue, repairs the mistake on a branch of its own, opens a pull request after a yes, waits for the checks of the server and repairs again when one is red |
| `v1/many-repositories` | [Many repositories in one run](../../../docs/agents/repositories.md#many-repositories-in-one-run): one change in each repository of a list, on a server without pull requests, with a branch and a result for each |
| `v1/supplier-portal` | [A computer for an agent](../../../docs/agents/computer.md): an agent fetches the prices from the portal of a supplier in a browser of its own, and a person sees each order before it is sent |
| `v1/parts-offer` | [Plan and share out](../../../docs/agents/plans.md): one agent plans an offer for many parts, up to eight workers look them up side by side, and a person looks at the plan first |
| `v1/helpdesk` | An agent that [people talk with](../../../docs/agents/conversations.md), without a workflow around it |
| `v1/customs-news` | [The web](../../../docs/agents/web.md#ask-a-question): a question that a service answers with its sources, and a search for news, pictures and videos, with a time, a country and a language |
| `v1/opening-hours` | [The web](../../../docs/agents/web.md): a search on named sites, the text of one page, and a browser that fills in and clicks |
| `v1/incoming-letters` | [Steps with scores](../../../docs/agents/scores.md): what a letter is about and how sure that is, the best of the earlier answers first, and an answer that is written until it is good enough |
| `v1/open-invoices` | [Long lists in a short form](../../../docs/agents/short-lists.md): an agent looks at all open invoices, which stand in what its model reads with the names of their fields once, and answers with a table |
| `v1/targets` | [Tables that came as files](../../../docs/agents/questions.md#tables-from-files): an agent answers questions about the rows of an Excel file and of a CSV, which lie in the package. No database is asked |
| `v1/judges` | One agent, and [judges](../../../docs/agents/judges.md) of every kind that say whether its answers are good |
| `v1/judged-desk` | The help desk of `v1/helpdesk`, and every [ready judge that looks at the work](../../../docs/agents/judges.md#how-the-work-went): its tools, its searches, what left it, and whole conversations |
| `v1/severe-desk` | One agent, and judges that say [how bad](../../../docs/agents/judges.md#how-bad-a-finding-is) each result is that is not good |
| `v1/bills` | One agent that reads bills, and judges that are [programs of the package](../../../docs/agents/judges.md#a-program-of-your-own), in Python and in JavaScript |
| `v1/complaints` | An agent that writes to a customer: a person looks at each answer before it is sent |
| `v1/knowledge` | Knowledge bases of the area: a search that decides by their approved rules, and one that explains with the rights of a person |
| `v1/closed-tickets` | [A step that puts a document into a knowledge base](../../../docs/agents/knowledge-bases.md#a-step-that-keeps-a-document): the solution of a closed ticket is found by the next one, without the address of the customer, and old ones are taken out. No agent and no model |
| `v1/waiting-orders` | Questions over the facts of a knowledge base: which orders wait because of a part, over two documents |
| `v1/lamp-help` | An agent for [people without an account](../../../docs/agents/public-agents.md): who asks about an order proves first that it is theirs, and who wants a person begins a case |
| `v1/turnover` | An agent that puts [charts, tables and texts beside the chat](../../../docs/agents/sheets.md), and changes them when somebody asks for it |
| `v1/everything` | Every field of the format at least once. Its content makes no sense as a process |
| `v1/one-customer` | One customer that lies in three sources: [things](../../../docs/agents/package-format.md#things) with a rule for each key, links that go across sources, a number over a thing, and the words of the company, one of which says when its business year begins and one on which days it works |
| `v1/customer-papers` | Contracts that name customers: a [search](../../../docs/agents/knowledge-facts.md#things-of-the-company-map) that knows which customer of the CRM a document is about, and an agent that goes from a customer to the documents and from a document to the invoices |
| `v1/client-by-name` | One customer in two sources that have no number in common, so that a [match](../../../docs/agents/matching.md) finds which client is which account |

`test-reports` holds reports about a release (EVL-3), for pages and tests that need one. `*.json` is the file `.release/test-report.json` of a
release, and `*.md` is what `explainReport` says about it. The results are made up. [The page about the report](../../../docs/agents/test-report.md)
explains them. `UPDATE_FIXTURES=1 bun test ./packages/agent-spec/src/test-report/__tests__/examples.test.ts` writes them again after the
format or a sentence changed.
