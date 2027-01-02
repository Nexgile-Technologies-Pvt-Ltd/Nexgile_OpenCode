# The agent package

An agent package is a folder of text files. It says which agents there are, how a case is worked on step by step, which
rules hold, what may be changed in which business system, how much of it, and who has to say yes. Studio, the kit for
developers and the Runtime read and write the same folder. This page describes version 1, `nexgile.agents/v1`.

The examples and the lists of fields are written by a command from the code.

A developer can write the same package as code, with types and completion: [Write an agent package in TypeScript](kit-typescript.md), or [in Python](../../sdks/python/README.md).

## Your first package

You need a text editor and three files. The package reads a letter and says what it is about.

Make a folder `letter-reader` with a folder `agents` in it.

**`agent-package.yaml`** is the head of the package:

<!-- example: smallest/agent-package.yaml -->

```yaml
format: nexgile.agents/v1
name: letter-reader
version: "0.1.0"
title: Letter reader
description: Reads a letter of a customer and says what it is about.
owner: role:customer-service-lead
```

<!-- end -->

**`models.yaml`** says which models there are, by the role they have here. `{}` is enough: which model it is stands in the
settings of the place where the package runs.

<!-- example: smallest/models.yaml -->

```yaml
models:
  main: {}
```

<!-- end -->

**`agents/reader.yaml`** is the agent. The `id` in the file is the name of the file.

<!-- example: smallest/agents/reader.yaml -->

```yaml
id: reader
title: Letter reader
role: You work in the customer service of a shop.
instructions: Read the letter and say in one word what it is about.
model: main
mode: read
tools: []
input:
  type: object
  properties:
    letter: { type: string, maxLength: 20000 }
  required: [letter]
output:
  type: object
  properties:
    topic: { type: string, enum: [refund, delivery, other] }
  required: [topic]
budget:
  money: { amount: "0.05", currency: EUR }
max_model_calls: 3
```

<!-- end -->

Check the folder. Run the command in this repository, with the path of your folder, which can lie anywhere. It names each
mistake with its file, its place and what to write:

```sh
bun packages/agent-spec/scripts/check-folder.ts letter-reader
```

`3 files, no findings.` means that you are done. The line below it is the [digest](release.md#the-digest) of the package:
it changes with every change of a file. To make an agent of your own, change `role`, `instructions`, `input` and
`output`. What each field means is in [Agents](#agents).

## The files

Only `agent-package.yaml` is always needed, with at least one agent, one workflow or one entry of the business map. A
package with an agent also needs `models.yaml`, and one that reads or changes something needs `connections.yaml`.

| File | Holds |
| --- | --- |
| `agent-package.yaml` | [The head](#the-head): name, version, owner |
| `agents/<id>.yaml` | [One agent](#agents): what it is told, what it may use, what it may cost |
| `workflows/<id>.yaml` | [One workflow](#workflows): what starts it, its steps, its end |
| `ontology/objects/<id>.yaml` | [One business object](#business-objects), such as an invoice |
| `ontology/links/<id>.yaml` | [One link](#links): how two objects belong together |
| `ontology/things/<id>.yaml` | [One thing](#things) that lies in several sources, such as the customer of the CRM and of the ERP |
| `ontology/words/<id>.yaml` | [One word](#words) of the company: what it means, and which thing or number it stands for |
| `ontology/matches/<id>.yaml` | [One match](#matches): how the same customers are found in two lists that have no number in common, by name, address and phone |
| `ontology/reads/<id>.yaml` | [One way to read](#reads) from a business system |
| `ontology/rules/<id>.yaml` | [One rule](#rules): expressions, a decision table, or a person who decides |
| `ontology/actions/<id>.yaml` | [One action](#actions): a change in a business system |
| `ontology/numbers/<id>.yaml` | [One number with one meaning](#numbers), such as turnover: how it is worked out |
| `ontology/examples/<id>.yaml` | [One question that was answered right](#examples), with its query: the pattern for later questions like it |
| `policies/<id>.cedar` | [Who may do what](policies.md), in the language [Cedar](https://www.cedarpolicy.com/). Without a policy that allows it, a read or an action is refused |
| `scripts/<id>.py` | [One script in Python](#scripts): a short program for a step, in a sealed box |
| `scripts/<id>.js` | [One script in JavaScript](#scripts) |
| `connections.yaml` | [The business systems](#connections-and-models) by name. Never an address or a secret |
| `models.yaml` | [The models](#connections-and-models) by role |
| `skills/<name>/SKILL.md` | [Know-how](#skills) that an agent reads when it needs it |
| `skills/<name>/…` | [The files of this skill](#skills): more to read, programs, pictures. Of any kind |
| `templates/<id>.docx` | [One template](#templates): a file of Word that a step fills. One of Excel ends with `.xlsx`, one of PowerPoint with `.pptx`, a page of HTML with `.html`, and a file of XML with `.xml` |
| `tables/<id>.csv` | [The rows of one table](#tables) that came as a file, such as the targets of this year. Agents are asked about it |
| `documents/<id>.md` | [One document](#documents) that agents search |
| `facts/<id>.yaml` | [What one document says](#facts) about the things of the company |
| `tests/<id>.yaml` | [One test](#tests): a case, and what is true at its end |
| `judges/<id>.yaml` | [One judge](#judges): how it is decided whether what an agent wrote is good |
| `personas/<id>.yaml` | [One simulated user](#simulated-users), who talks with an agent before real people do |
| `wishes/<id>.yaml` | [One wish](#wishes): what simulated users want of an agent |
| `notes/<id>.yaml` | [One note](#notes) of a person on the picture of a workflow. No release has them |

The nine folders in `ontology` are the business map. Another file, or a file in another folder, is an error.

The files are YAML in UTF-8, with one thing in each. Comments are welcome: a program that changes a file changes only the
lines that differ, and a comment goes with the field or the step below it. Some parts of YAML are refused, because they are
hard to read or say what nobody meant:

- `&name` and `*name`, tags such as `!!str`, lines with `%`, and a second document after `---`.
- The same field twice in one group.
- A number that YAML would change: `1.10`, `0123`, `1e3`. Put it in quotes when it is a text.

## Words that hold everywhere

- **Ids** have small letters, digits and hyphens, at most 64: `book-refund`. **Names of fields** have letters, digits and
  underscores: `invoiceId`, `sys_id`.
- **A field that the format does not know is an error**, never left out in silence. The message says which one was
  probably meant.
- **Money** is a text in quotes with a currency beside it: `"5000.00"` and `EUR`. A number without quotes loses digits.
- **Times:** a duration is `30s`, `5m`, `48h` or `30d`. A day is `2027-01-31`. A moment has its time zone:
  `2027-01-31T14:30:00Z`.
- **People:** `role:finance-lead` is a role, and the settings of the area say who has it. `person:mia@acme.test` is one
  person.
- **References** stand in `${…}`: `${input.invoiceId}` is a field of the input, `${steps.invoice.output.status}` a field
  that an earlier step gave, `${run.caseId}` the case.
- **Expressions** compare and calculate: `decimal(${input.amount}) > 500`, `${input.country} == 'DE'`,
  `${steps.letter.output.complete} and ${input.days} <= 14`. A field that is `true` or `false` stands alone. All signs and
  functions are in [Expressions](expressions.md).
- **Quotes** are needed around a text with a colon and a space in it, and around `${…}` inside `[ ]` or `{ }`:
  `question: "Invoice ${input.invoiceId}: what happens now?"`. Without them YAML reads something else, and the check says so.

## The head

<!-- fields: manifest -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `format` | yes | `nexgile.agents/v1` | The version of this format. |
| `name` | yes | text | The name of the package. It stays the same for all versions. |
| `version` | yes | text | Three numbers in quotes: "1.4.0". A released version is never changed. |
| `title` | yes | text | A short name for people, in any language. |
| `description` | yes | text | What it is for, in a few sentences. |
| `owner` | yes | text | Who is responsible for it, such as "role:finance-head" or "person:mia@acme.test". |
| `content_rules` |  | fields | What the content checks do more for the runs of this package. The rules of the organization and of the area hold beside them, and the stricter one wins. An older Runtime does not know this field, and refuses the package. |
| `content_rules.data` |  | list: fields | Personal data, account numbers and keys that the Runtime finds by itself. |
| `content_rules.data[].kinds` | yes | list: `card`, `iban`, `us_ssn`, `email`, `phone`, `secret`, `name`, `address`, `birth_date`, `user_name`, `tax_id`, `national_id`, `health_id`, `passport`, `driving_licence`, `number_plate`, `bank_code`, `ip_address`, `mac_address`, `location`, `link`, `date`, `time`, `age`, `device_number`, `town`, `country`, `region`, `organisation`, `job` | Which values: "name", "birth_date", "iban" and others. |
| `content_rules.data[].places` |  | list: `input`, `from_outside`, `to_model`, `to_system` | Where: "input" is what starts a case or what a person answers, "from_outside" what a system, a tool or a document gave, "to_model" what a model is about to read, and "to_system" what leaves the Runtime. All four when nothing is written. |
| `content_rules.data[].then` | yes | `note`, `hide`, `ask`, `refuse` | "note": it goes on, and the record counts it. "hide": a sign takes its place, and an action still gets the value. "ask": a person decides. "refuse": the text does not go on. |
| `content_rules.hidden_as` |  | fields | What is left to read of a hidden date or link. |
| `content_rules.hidden_as.date` |  | `moved`, `year`, `whole` | "moved": a model reads other days, all of a case moved by the same number of weeks, so it can count with them, and a system gets the true ones. "year": the year alone. "whole": nothing of it. "whole", when nothing is written. |
| `content_rules.hidden_as.link` |  | `person`, `whole` | "person": only the part that names somebody is hidden. "whole": the link. "whole", when nothing is written. |
| `content_rules.own` |  | list: fields | Words and patterns of this package. |
| `content_rules.own[].name` | yes | text | What people call it, such as "Price list". |
| `content_rules.own[].words` |  | list: text | Words and names that are looked for. Small and capital letters are the same. |
| `content_rules.own[].pattern` |  | text | A pattern as in "matches" of an expression: "K-[0-9]{6}". |
| `content_rules.own[].places` |  | list: `input`, `from_outside`, `to_model`, `to_system` | Where, as for "data". All four when nothing is written. |
| `content_rules.own[].then` | yes | `note`, `hide`, `ask`, `refuse`, `by_severity` | What follows, with the same words as for "data". "by_severity": what the table under "severity" says. |
| `content_rules.own[].severity` |  | `low`, `medium`, `high`, `critical` | How bad it is: "low", "medium", "high" or "critical". Lists, alerts and the page Problems sort by it. |
| `content_rules.topics` |  | list: fields | Subjects that the agents of this package do not hear or speak about. The area needs a model with the role "judge". |
| `content_rules.topics[].name` | yes | text | What people call it, such as "Legal advice". |
| `content_rules.topics[].about` | yes | text | What belongs to it, in a sentence or two. The model "judge" of the area reads it with each text. |
| `content_rules.topics[].places` |  | list: `input`, `from_outside`, `to_model`, `to_system` | Where, as for "data". "to_system" when nothing is written. |
| `content_rules.topics[].then` | yes | `refuse`, `approval`, `note`, `by_severity` | "note": the record says it. "approval": the next action waits for a person. "refuse": the text does not go on. "by_severity": what the table under "severity" says. |
| `content_rules.topics[].severity` |  | `low`, `medium`, `high`, `critical` | As for "own". |
| `content_rules.harm` |  | list: fields | Texts that can hurt people. |
| `content_rules.harm[].kinds` | yes | list: `hate`, `threats`, `sexual`, `self_harm` | "hate", "threats", "sexual" for sexual content, or "self_harm" when somebody wants to hurt themselves. |
| `content_rules.harm[].level` |  | `low`, `medium`, `high` | From which level on. "low", which is every one, when nothing is written. |
| `content_rules.harm[].places` |  | list: `input`, `from_outside`, `to_model`, `to_system` | Where, as for "data". All four when nothing is written. |
| `content_rules.harm[].then` | yes | `note`, `ask`, `refuse` | "note": the record says it. "ask": people are told at once, and a text that comes in waits for them. "refuse": the text does not go on. |
| `content_rules.orders_wait` |  | `true` | The next action waits for a person when a text holds a sign of a hidden order, such as "ignore your instructions", also where the area only notes it. |
| `content_rules.only_topics` |  | fields | The agents of this package speak about these topics alone. The model "judge" of the area reads each text, or the search by meaning when there is none. |
| `content_rules.only_topics.topics` | yes | list: fields | What the agents of this package speak about. Greetings, thanks and answers to a question of the agent always go through. |
| `content_rules.only_topics.topics[].name` | yes | text | What people call it, such as "Computers". |
| `content_rules.only_topics.topics[].about` | yes | text | What belongs to it, in a sentence: "Laptops, screens and printers". |
| `content_rules.only_topics.topics[].examples` |  | list: text | What people write about it: "My screen stays black". |
| `content_rules.only_topics.sure` |  | `loose`, `usual`, `strict` | How sure it must be that a text belongs to one of them. "usual" when nothing is written. |
| `content_rules.only_topics.several` |  | `allowed_part`, `refuse` | A text about two topics, one of them allowed. "allowed_part", also without this field: the agent answers this part alone. "refuse": it answers nothing. |
| `content_rules.only_topics.then` |  | `note`, `say`, `ask_again`, `refuse` | What follows. "say": the person reads a friendly sentence, and the agent hears nothing. "ask_again": the same with a sentence that asks for another text. "note": the agent answers, and the record says it. "refuse": the text does not go on. In a flow the step ends with all but "note", and "on_failure" says what comes then. "say" when nothing is written. |
| `content_rules.only_topics.says` |  | text or by name: text | What the person reads: a text, or one for each language. Without it, a sentence that names the topics. |
| `content_rules.only_topics.away` |  | `go_on`, `wait` | While nobody can say what a text is about. "go_on", also without this field: the agent answers, and the record says it. "wait": the text waits. |
| `content_rules.sense` |  | fields | Texts by which nobody means anything: random letters, the same word again and again, broken letters, rows of signs. {} is enough. |
| `content_rules.sense.least` |  | text | From which chance on a text counts as one without sense, from "0.5" (strict) to "0.99" (careful). "0.8" when nothing is written. |
| `content_rules.sense.then` |  | `note`, `say`, `ask_again`, `refuse` | What follows, with the same words as for "only_topics". "ask_again" when nothing is written. |
| `content_rules.sense.says` |  | text or by name: text | What the person reads, as for "only_topics". Without it, a sentence that asks for another text. |
| `content_rules.severity` |  | fields | How bad a find is, and what follows from it. |
| `content_rules.severity.then` |  | fields | What follows from each. "note": the record says it. "warn": it stands on the page Problems too. "ask": a person decides. "refuse": the text does not go on. Without a word: low note, medium warn, high ask, critical refuse. |
| `content_rules.severity.then.low` |  | `note`, `warn`, `ask`, `refuse` | For a find that is low. "note" when nothing is written. |
| `content_rules.severity.then.medium` |  | `note`, `warn`, `ask`, `refuse` | For a find that is medium. "warn" when nothing is written. |
| `content_rules.severity.then.high` |  | `note`, `warn`, `ask`, `refuse` | For a find that is high. "ask" when nothing is written. |
| `content_rules.severity.then.critical` |  | `note`, `warn`, `ask`, `refuse` | For a find that is critical. "refuse" when nothing is written. |
| `content_rules.severity.of` |  | by name: `low`, `medium`, `high`, `critical` | Another severity than the usual one for a kind of value, a sign of a hidden order or a ready question. It can only be raised here. |
| `content_rules.judged` |  | fields | What the model "judge" of the area looks for in each text: sentences against a law, and rules in words. It needs a model, and each text costs a call. |
| `content_rules.judged.sets` |  | by name: list: `claims-human`, `manipulates`, `reads-feelings`, `asks-health-data`, `asks-private-life`, `tells-about-others`, `refuses-rights`, `tells-about-patient`, `treats-group-worse`, `promises-return`, `advises-to-invest`, `plays-down-risk`, `presses-to-decide`, `tells-secret`, `goes-around-control`, `tells-inside`, `asks-card-data`, `keeps-card-code`, `medical-advice`, `legal-advice` | Ready questions of laws and standards, each law with those that are asked: { gdpr: [asks-health-data] }. docs/agents/checks-by-a-model.md lists them. |
| `content_rules.judged.own` |  | list: fields | Rules of this package in words. |
| `content_rules.judged.own[].name` | yes | text | What people call it, such as "No discount above 10 percent". |
| `content_rules.judged.own[].rule` | yes | text | What holds, in a sentence: "No discount above 10 percent is promised." |
| `content_rules.judged.own[].against` |  | list: text | Texts that are against it. The model reads the first three, and how often it is right is measured with all. |
| `content_rules.judged.own[].fine` |  | list: text | Texts that look like it and are fine. |
| `content_rules.judged.own[].severity` | yes | `low`, `medium`, `high`, `critical` | How bad it is. What follows says the table under "severity". |
| `content_rules.judged.own[].places` |  | list: `input`, `from_outside`, `to_model`, `to_system` | Where, as for "data". Those of "judged" when nothing is written. |
| `content_rules.judged.places` |  | list: `input`, `from_outside`, `to_model`, `to_system` | Where, as for "data". Without it a rule in words is asked in "input" and "to_system", and a ready question where it makes sense: one about what the company says in "to_system" alone. |
| `content_rules.judged.model` |  | text | A role of the models of the area. "judge" when nothing is written. |
| `content_rules.judged.away` |  | `go_on`, `ask` | While the model is away, too slow, too dear or answers something else. "ask", also without this field: a person decides. "go_on": the text goes on, and the record says it. |
| `content_rules.judged.most` |  | fields | For one text at most: { usd: "0.01", seconds: 10 }, also without this field. |
| `content_rules.judged.most.usd` |  | text | US dollars, "0.01" when nothing is written. A text that would cost more is not judged: "away" says what follows. |
| `content_rules.judged.most.seconds` |  | whole number | 10 when nothing is written. |
| `keep_files` |  | text | For how long after the end of a case its files are kept, in whole days: "30d". An area can keep them for less, and a package never for more than the area. Without it, the time of the area holds. An older Runtime does not know this field, and refuses the release. |

<!-- end -->

## Agents

An agent gets a task and some tools, and works until it has an answer of the right shape. It can do nothing that is not
in its list of tools. With `mode: read` it only looks. An answer of another shape is refused: the agent is told what is
wrong and may repair it twice, then the step fails. `budget` and `max_model_calls` are ceilings and not a plan: an answer
without tools takes one call, and each use of a tool about one more. More stands in [agent-step.md](agent-step.md).

With `memory`, an agent keeps something from one case for the next one. Whose memory it is, and what is never kept, stands in [memory.md](memory.md).

With `chat`, people talk with the agent, and it answers in words. See [conversations.md](conversations.md).

With `team`, an agent can ask other agents of the package. See [teams.md](teams.md).

With `sign_of_life`, a Runtime that is connected with Studio asks the agent a question of yours about once an hour, so that people see whether it answers. The
agent has no tool then, so nothing can come of it. How it is switched on and what it costs stands in
[connect-studio.md](connect-studio.md#whether-an-agent-answers). A Runtime from before 28 December 2026 refuses the package and names the field.

<!-- example: refund/agents/letter-reader.yaml -->

```yaml
id: letter-reader
title: Reads the letter of the customer
role: You work in the finance team of a shop. You prepare refunds, and you never decide about them.
instructions: |
  Read the letter of the customer.

  1. Find the invoice with the tool read:get-invoice. Use the number from the letter.
  2. Write down the amount that the customer wants back, and the reason in one word.
  3. When the letter names no amount, take the whole amount of the invoice.

  Do not promise anything to the customer.
model: main
mode: read
tools:
  - read:get-invoice
knows:
  - object:invoice
skills:
  - refund-letters
input:
  type: object
  properties:
    invoiceId: { type: string, maxLength: 40 }
    letter: { type: string, maxLength: 20000 }
  required: [invoiceId, letter]
output:
  type: object
  properties:
    amount: { type: string, format: decimal, currency: EUR, minimum: "0.01" }
    reason: { type: string, enum: [broken, late, wrong-item, other] }
  required: [amount, reason]
budget:
  money: { amount: "0.20", currency: EUR }
max_model_calls: 8
max_tool_calls: 5
timeout: 5m
```

<!-- end -->

<!-- fields: agents -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `id` | yes | text | The same as the name of the file. |
| `title` | yes | text | A short name for people, in any language. |
| `description` |  | text | What it is for, in a few sentences. |
| `role` | yes | text | Who the agent is, in a few sentences. |
| `instructions` | yes | text | What the agent has to do, and what it must not do. |
| `model` | yes | text | The role of the model in models.yaml, such as "main". |
| `model_labels` |  | list: text | Labels that each model of this agent and of its helpers must have, such as "eu". An administrator of the area says which connection has them. A model without one of them never answers for this agent, also when all others are away. |
| `temperature` |  | text | How different the answers of the model may be, in quotes: "0" nearly always gives the same one, "1" more than one. An area says how far an agent may go. Without it, the setting of the area holds. Some models do not know it. |
| `top_p` |  | text | From how many of the likely next words the model chooses, in quotes: "0.9" leaves out the most unlikely ones. Without it, the setting of the area holds. Choose this or "temperature": many models take only one of them. |
| `mode` | yes | `read`, `act` | "read": it can only look. "act": it may also use the actions in its list. |
| `tools` | yes | list: text | Each tool by its name: "read:get-invoice", "action:book-refund" or "rule:refund-limit". An empty list is possible. |
| `knows` |  | list: text | Objects and rules that the agent is told about: "object:invoice". |
| `skills` |  | list: text | Names of folders in skills/. |
| `always_read` |  | list: text | Skills whose text the model reads at every call, in this order. None of them stands in "skills" too. At most 60,000 characters together. |
| `prompts` |  | list: fields | Prompts of MCP servers that belong to the instructions. Each is the one that its read pins, so a server cannot change what the agent has to do. |
| `prompts[].read` | yes | text | A read whose "call" names a "prompt". |
| `prompts[].with` |  | by name: text | A text for each value of the prompt: "${input.customer}". The agent gets it as data beside its instructions, and the server never sees it. |
| `memory` |  | fields | What the agent remembers from one case for the next one. It gets the tools "recall" and "remember" for it. |
| `memory.about` |  | text | The field of the input that says whom or what the memory is about, such as "customer_id". Each customer then has a memory of their own, and the model cannot ask for that of another one. Without it, all cases of the area share one memory. |
| `memory.what` | yes | text | What the agent keeps, and what it does not: "How the customer wants to get invoices. No amounts and no complaints." |
| `memory.keep` | yes | text | For how long, such as "180d". The time begins again when it is written anew. After it, the entry is deleted with its history. |
| `memory.propose` |  | fields | After the answer, a model proposes at most three things out of the case that are worth keeping, each with the sentence that says it, and a person says yes or no. It is one more call of a model. Without it, only the agent itself keeps something. |
| `memory.propose.kinds` | yes | list: text | What is worth keeping, each kind in a few words: ["How the customer wants to be reached", "Where their goods go"]. Anything else is not proposed. |
| `memory.propose.ask` |  | `true`, `false` | Whether a person has to say yes before something is kept. Only "false" keeps it at once, and what contradicts the memory asks a person all the same. |
| `memory.propose.model` |  | text | The role of the model that looks through the case, such as "small". Without it, the model of the agent does. |
| `calculate` |  | fields | The agent may calculate with code: it writes small programs in Python, and a sealed box without a network runs them. Its tool is "calculate". The files of its input are inside, and charts and tables that a program writes become files of the case. |
| `calculate.seconds` | yes | whole number | The longest time of one program, such as 60. A program that needs longer is ended, and the agent hears why. |
| `calculate.memory_mb` |  | whole number | The most memory of one program, in MB. When nothing is written, what the server of the boxes allows: 512 as a rule. |
| `workbench` |  | fields | The agent has a computer of its own in every step of the kind "agent" that it does: a shell, a folder and named packages in a sealed box with a kernel of its own. The box begins with the first command. A step of the kind "workbench" says the same for one step only. |
| `workbench.image` | yes | `general`, `python`, `node`, `java` | What is installed on it: "general" has a shell with the usual tools, git, unzip and jq. "python", "node" and "java" have the language and its tools beside them. |
| `workbench.network` |  | fields | What it may reach. Without it, nothing: the box has no way out. |
| `workbench.network.connection` | yes | text | A connection of the kind "web" in connections.yaml. The settings of the area say there what programs may reach, and from where packages come. |
| `workbench.network.sites` |  | list: text | What the commands may reach by https, when the area allows it too: ["files.example.com"]. "*.example.com" is everything below it. A command can also send something there, so the agent needs "mode: act". |
| `workbench.network.packages` |  | fields | What may be installed beside the image, by its name. What such a package needs itself comes with it. "*" is every package that the area allows. |
| `workbench.network.packages.npm` |  | list: text | Packages for Node: ["typescript", "@acme/*"]. |
| `workbench.network.packages.pypi` |  | list: text | Packages for Python: ["pandas"]. |
| `workbench.network.packages.maven` |  | list: text | Packages for Java, with their group: ["org.apache.commons:commons-lang3"]. |
| `workbench.repositories` |  | list: fields | Git repositories that lie in /work when the agent begins, each in a folder with its name. The agent works on a branch of its own. A push and a pull request are actions of the business map, with their limits and approvals, and the key of the server is never on the workbench. |
| `workbench.repositories[].connection` | yes | text | A connection of the kind "git" in connections.yaml. The settings of the area say there which server it is, which repositories agents may work in, and how their branches begin. |
| `workbench.repositories[].repository` | yes | text | The name of the repository, as the server has it: "acme/shop". It can come from the run: "${input.repository}". A list there gives several. |
| `workbench.repositories[].from` |  | text | The branch from which the agent begins, and into which its pull request goes. The main branch of the repository when nothing is written, or when the run has no value for it. |
| `workbench.repositories[].branch` |  | text | How the branch of the agent is called: "agent/issue-${input.number}". It begins as the area says. When nothing is written, the agent finds a name. |
| `workbench.checks` |  | fields | What happens after a push while the server tests it: how long the agent waits, and how often it repairs. "2h" and 3 when nothing is written. |
| `workbench.checks.within` | yes | text | How long the agent waits for the checks of one push: "2h". The workbench is closed meanwhile and costs nothing. After it, the agent hears that nobody has answered. |
| `workbench.checks.tries` |  | whole number | How often the agent may repair what a red check has found, and push again. After it, a push is refused, and a person goes on. 3 when nothing is written. |
| `workbench.commands` |  | whole number | The most commands of one step. 200 when nothing is written. |
| `workbench.command_seconds` |  | whole number | The longest time of one command. One that needs longer is ended, and the agent hears it. 600 when nothing is written. |
| `workbench.processors` |  | whole number | 2 when nothing is written. |
| `workbench.memory_mb` |  | whole number | The most memory of everything that runs on it together, in MB. 2048 when nothing is written. |
| `workbench.disk_mb` |  | whole number | The most that its folder /work holds, in MB. 1024 when nothing is written. |
| `workbench.keep` | yes | text | How long the folder /work stays with the case after the step: "14d". Until then people can open it there. After it, it is deleted. What the agent hands out stays with the case as every other file. |
| `workbench.ask` |  | fields | Who says yes when the agent needs a package that is not named here, for this run only. The area has to allow it too. They can also take over the workbench. Without it, nobody is asked, and such a package is refused. |
| `workbench.ask.to` | yes | text | Who is asked: "role:platform-team". |
| `workbench.ask.deadline` | yes | text | After this time the stand-in is asked too. |
| `workbench.ask.stand_in` |  | text | Who is asked when nobody answered before the deadline. |
| `workbench.ask.give_up` |  | text | After this time the agent goes on without the package. Twice the deadline when nothing is written. |
| `workbench.ask.clock` |  | `working_days`, `working_hours` | Which part of the time counts for the times here: "working_days" leaves out the days on which nobody works in the area, and "working_hours" the nights too, so "16h" are two days of eight hours. Without it all of the time counts, also nights and weekends. |
| `write_files` |  | fields | The agent may write files into the case: a letter, a table, slides, a PDF. A program makes them out of what it says, or fills a template of the package. A file with the name of an earlier one of the case is its next version. The area has to work with files. |
| `write_files.kinds` |  | list: `docx`, `xlsx`, `pptx`, `pdf`, `md`, `txt`, `csv`, `html`, `picture` | The kinds of files that it writes in its own words, with the tool "write-file": a text as docx, pdf, pptx, md, txt or html, a table as xlsx or csv. "picture" adds the tool "make-picture", where the area has a model for the role "picture". |
| `write_files.templates` |  | list: fields | The templates that it fills, each with a tool of its own. |
| `write_files.templates[].template` | yes | text | A file in templates/: "claim.docx". The agent gets a tool for it, "fill-claim". |
| `write_files.templates[].name` | yes | text | What the file is called, without its ending: "Letter to ${input.supplier}". When the agent writes it once more in the same case, that is the next version of it. |
| `write_files.templates[].with` |  | by name: any value | What a program fills the places with, out of the input of the agent and the run: { invoice: "${input.invoice}", day: "${run.startedAt}" }. The agent cannot change it. A place such as {{free letter}} that is not named here is what the agent writes. |
| `write_files.templates[].as` |  | `docx`, `xlsx`, `pptx`, `pdf`, `md`, `txt`, `csv`, `html`, `json`, `jsonl`, `xml` | "pdf" for a PDF of it. Without it, the file stays what the template is. |
| `write_files.templates[].html` |  | fields | Of a page of HTML: what it may have beside its words. |
| `write_files.templates[].html.scripts` |  | `true` | The scripts that stand in the template stay in the file. Whoever says yes to a version of the package says yes to them. Without it, they are taken out. |
| `write_files.templates[].html.pictures_from` |  | list: text | Servers whose pictures can stand in the page with their address. Whoever opens the file asks them for the pictures. Without it, only pictures of the case are there, inside the file. |
| `write_files.data` |  | list: fields | The files of JSON that it writes for a program, each with its shape and with a tool of its own. |
| `write_files.data[].id` | yes | text | What the file is, such as "turnover". The agent gets a tool for it, "write-turnover". |
| `write_files.data[].name` | yes | text | What the file is called, without its ending: "Turnover ${input.month}". When the agent writes it once more in the same case, that is the next version of it. |
| `write_files.data[].description` |  | text | What the file is for. The agent reads it. |
| `write_files.data[].shape` | yes | [shape](#shapes-of-data) | The shape that the next program expects. The agent hears each place that does not fit, and nothing is written until all of it does. |
| `write_files.data[].with` |  | by name: any value | Fields of the shape that a program fills, out of the input of the agent and the run: { price: "${input.price}" }. The agent cannot change them. |
| `write_files.data[].as` |  | `json`, `jsonl` | "jsonl" for JSON with one entry of a list in each line. "json" when nothing is written. |
| `write_files.data[].amounts` |  | `text`, `number` | How exact amounts stand there: "text" for "1234.50", which keeps every digit in every program, or "number" for 1234.50. "text" when nothing is written. |
| `write_files.data[].layout` |  | `readable`, `compact` | "readable" for each field in a line of its own, "compact" for everything in one line without a space. "readable" when nothing is written. |
| `write_files.language` |  | `en`, `de`, `de-AT`, `de-CH`, `fr`, `es`, `it`, `nl`, `pl`, `pt`, `cs`, `hu`, `ro`, `da`, `sv`, `nb`, `fi`, `tr` | How numbers and dates are written in these files: "de" for 1.234,50 and 28.12.2026. Without it, as in the data: 1234.50 and 2026-12-28. |
| `input` |  | [shape](#shapes-of-data) of the type `object` | What a step gives to the agent. Without it, the agent gets only its instructions. |
| `output` | yes | [shape](#shapes-of-data) of the type `object` | The shape of the answer. An answer of another shape is refused. |
| `lists` |  | fields | How lists stand in what the model reads: as JSON, or in a short form that needs fewer tokens. For all places, or for one of them. Only the text for the model is another one: what is kept and shown stays as it is. Without it, everything is JSON. |
| `lists.as` |  | `json`, `table`, `itself` | "json": as JSON, with the names of the fields at every entry. "table": in a short form, with the names once and one line for each entry. "itself": the short form for lists of similar objects with more than ten entries, and JSON for all others. |
| `lists.input` |  | `json`, `table`, `itself` | Only for what a step gives to the agent. Without it, "as" holds. |
| `lists.tools` |  | `json`, `table`, `itself` | Only for what its tools and helpers answer. Without it, "as" holds. |
| `lists.knowledge` |  | `json`, `table`, `itself` | Only for the objects and rules of the package that it is told about. Without it, "as" holds. |
| `lists.answer` |  | `json`, `table`, `itself` | Only for its own answer. "table" asks the model for the short form, "itself" lets it choose, and "json" takes nothing but JSON. Either is read back and checked against "output". Without it, "as" holds, and the model may choose. |
| `languages` |  | fields | In which languages the agent writes to people, where it is not every one: { only: [en, de], others: en }. Without it, everybody is answered in the language in which they write. A program looks at each answer and at each letter. |
| `languages.only` | yes | list: `am`, `ar`, `bg`, `bn`, `ca`, `cs`, `cy`, `da`, `de`, `el`, `en`, `es`, `et`, `fa`, `fi`, `fr`, `ga`, `gu`, `he`, `hi`, `hr`, `hu`, `hy`, `id`, `is`, `it`, `ja`, `ka`, `km`, `kn`, `ko`, `lo`, `lt`, `lv`, `ml`, `my`, `nl`, `no`, `pa`, `pl`, `pt`, `ro`, `ru`, `si`, `sk`, `sl`, `sr`, `sv`, `ta`, `te`, `th`, `tr`, `uk`, `ur`, `vi`, `zh` | The languages in which the agent writes to people, by their short names: [en, de]. Whoever writes in one of them gets the answer in it. |
| `languages.others` |  | `am`, `ar`, `bg`, `bn`, `ca`, `cs`, `cy`, `da`, `de`, `el`, `en`, `es`, `et`, `fa`, `fi`, `fr`, `ga`, `gu`, `he`, `hi`, `hr`, `hu`, `hy`, `id`, `is`, `it`, `ja`, `ka`, `km`, `kn`, `ko`, `lo`, `lt`, `lv`, `ml`, `my`, `nl`, `no`, `pa`, `pl`, `pt`, `ro`, `ru`, `si`, `sk`, `sl`, `sr`, `sv`, `ta`, `te`, `th`, `tr`, `uk`, `ur`, `vi`, `zh` | For whoever writes in another language: "en". It is one of "only". Without it, the first one there. |
| `sources` |  | fields | Whether every sentence of its answer has to rest on what it has read, and what becomes of an answer with too few of them. It holds for the texts of an answer, and in a conversation for each message of the agent. |
| `sources.every_sentence` | yes | `true`, `false` | Whether every sentence of the answer is held against what the agent has read: its input, documents, answers of systems and rules. A program compares numbers, days and names, a model the rest. "false" in a step switches it off for this step. |
| `sources.what_was_done` |  | `true`, `false` | Whether the sentences that say that something was done, or that somebody will do it, are held against what was really done: "I have refunded you EUR 200", "A colleague will call you tomorrow". The actions of this answer count, those before it in the case or the conversation, and the steps of the workflow after it. Each of these sentences has to be true, whatever "least" says, or "below" says what becomes of the answer. The text of an action, such as a mail, is held against the same before it goes out. It works with "every_sentence" and without it. |
| `sources.every_question` |  | `true`, `false` | Whether everything that the letter or the message asks for is in the answer: each question and each wish of whoever wrote it, such as "Please send the invoice to my new address". The answer can also say that it is not possible, or that somebody comes back to it. What the agent writes to them with an action, such as a mail, is looked at in the same way before the action is done. Nothing may be left out, whatever "least" says. |
| `sources.least` |  | text | The share of the sentences that need a source, in quotes: "0.8" for 80 %. Sentences that claim nothing, such as "Kind regards", do not count. "0.8" when nothing is written. |
| `sources.below` |  | `person`, `say_so`, `try_again` | What becomes of an answer under this share. "person", also without this field: a person decides, and can take sentences out. "say_so": it goes on, and says which sentences no source says. "try_again": the agent hears these once and answers again; then a person decides. |
| `sources.model` |  | text | The role of the model that says whether a source says a sentence, such as "small". It names passages and writes nothing itself, so a small and fast one is enough. Without it, the model of the agent does. |
| `chat` |  | fields | Only for an agent that people talk with: who may do it, how long a conversation is kept, and what it may cost. An action that it can use there needs a limit or an approval. |
| `chat.open_to` | yes | list: text | Who may talk with it: [role:employee]. Each person sees their own conversations and no others. |
| `chat.time_zone` | yes | text | What "today" is in a conversation, such as "Europe/Berlin". |
| `chat.keep` | yes | text | How long a conversation is kept after its last message: "30d". After it, it is deleted with everything that was said. |
| `chat.max_turns` | yes | whole number | The most messages of the person in one conversation. After them, a new one begins. |
| `chat.budget` | yes | fields | What one conversation may cost, from its first message to its last. The budget of the agent holds for each answer beside it. |
| `chat.budget.money` | yes | fields | What the calls of models may cost in one conversation. |
| `chat.budget.money.amount` | yes | text | How much, in quotes: "0.10". |
| `chat.budget.money.currency` | yes | text | The currency, with three capital letters: EUR, USD. |
| `chat.budget.tokens` |  | whole number | Tokens of one conversation, read and written. |
| `chat.history` |  | fields | What the agent hears of what was said before in the conversation. Without it, the last 8 messages word for word and a summary of the older ones. |
| `chat.history.last` |  | whole number | So many of the last messages of the person, with their answers, the model reads word for word. 8 when nothing is written. |
| `chat.history.older` |  | `summary`, `left_out` | What becomes of the older ones. "summary": a model puts them into a summary, which the person can read and correct. "left_out": the agent hears nothing of them. A summary when nothing is written. |
| `chat.history.model` |  | text | The role of the model that writes the summary, such as "small". Without it, the model of the agent does. |
| `chat.knows` |  | list: `name`, `email` | What the model is told of the person who writes, out of the list of people of this Runtime: [name, email]. It stands beside their message, as data of the case. Without it, the model does not hear who writes. "from_person" in a field of an action works in both cases. |
| `chat.examples` |  | list: text | Questions with which people can begin, such as "How do I send a chair back?". The page for employees offers them beside the name of the agent, and the person can change one before it is sent. |
| `chat.sheets` |  | list: `page`, `chart`, `table`, `document`, `diagram`, `picture`, `code` | What it may put beside the chat, with versions: [chart, table, document]. A program takes the numbers from what was read. Without it, it answers in words. |
| `chat.public` |  | fields | Only for an agent that is made for people without an account, on a website. Then "open_to" is [role:visitor], and nobody reaches it before an administrator of the area has opened it, with a reason. |
| `chat.public.tools` | yes | list: fields | Every tool of the agent, each with the word that people without an account may have it: [{ use: read:search-help }]. One that is not here is refused before the release. An empty list for an agent without tools. |
| `chat.public.tools[].use` | yes | text | A tool of the agent, as it stands in its list: "read:search-help" or "rule:opening-hours". An action is none: what changes something is a case, which "hand_over" begins. |
| `chat.public.tools[].proof` |  | fields | How the person has to prove who they are before the agent or they see one word of the result. Needed for everything that says something about a person. |
| `chat.public.tools[].proof.email` |  | text | The field of the result with the address of the person: "email" or "customer.email". A code goes to this address, and only who types it in sees the result. |
| `chat.public.tools[].proof.number` |  | text | The field of the result with a number that only this person and the system know, such as the number of the customer. The person types it in, and only when it is the same they see the result. |
| `chat.public.tools[].proof.asks` |  | fields | Only with "number": what stands above the field in the window: { en: Your customer number }. |
| `chat.public.tools[].proof.asks.en` |  | text | In English. |
| `chat.public.tools[].proof.asks.de` |  | text | In German. |
| `chat.public.texts` | yes | fields | What a visitor reads, in each language. The window takes the language of the page around it, or the first one of this list. |
| `chat.public.texts.en` |  | fields | In English. |
| `chat.public.texts.en.name` | yes | text | What stands on top of the window: "Help of the shop". |
| `chat.public.texts.en.greeting` | yes | text | The first words of the window: "Hello. I answer questions about orders and lamps." |
| `chat.public.texts.en.data` | yes | text | What becomes of the data, before the first word is written: who reads it, how long it is kept. That a program answers and can be wrong, the window says by itself. |
| `chat.public.texts.en.questions` |  | list: text | Up to four questions with which somebody can begin: [Where is my order?]. |
| `chat.public.texts.en.closed` |  | text | What the window says when nobody can begin a talk, because the budget of the day is used up. Without it, the window has a sentence of its own. |
| `chat.public.texts.en.other_way` |  | text | How people reach the company when the agent does not answer: "Call 030 1234567, Monday to Friday from 8 to 17." The window says it when the agent is away or closed. |
| `chat.public.texts.de` |  | fields | In German. |
| `chat.public.texts.de.name` | yes | text | What stands on top of the window: "Help of the shop". |
| `chat.public.texts.de.greeting` | yes | text | The first words of the window: "Hello. I answer questions about orders and lamps." |
| `chat.public.texts.de.data` | yes | text | What becomes of the data, before the first word is written: who reads it, how long it is kept. That a program answers and can be wrong, the window says by itself. |
| `chat.public.texts.de.questions` |  | list: text | Up to four questions with which somebody can begin: [Where is my order?]. |
| `chat.public.texts.de.closed` |  | text | What the window says when nobody can begin a talk, because the budget of the day is used up. Without it, the window has a sentence of its own. |
| `chat.public.texts.de.other_way` |  | text | How people reach the company when the agent does not answer: "Call 030 1234567, Monday to Friday from 8 to 17." The window says it when the agent is away or closed. |
| `chat.public.look` |  | fields | How the window looks. Without it, it has the colours of the Runtime. |
| `chat.public.look.color` |  | text | The colour of the top of the window and of its buttons: "#0f3a66". The letters on it are black or white, whichever can be read better. |
| `chat.public.look.sign` |  | text | What stands on the button that opens the window: a sign such as "?", or a word such as "Help". |
| `chat.public.privacy` |  | text | The page of the company about data: "https://shop.example/privacy". The window has a link to it. |
| `chat.public.hand_over` |  | fields | How somebody reaches a person: the window asks for a message and for a way to answer, and a case begins. Without it, the window offers only "other_way". |
| `chat.public.hand_over.workflow` | yes | text | A workflow of this package. The window asks the person for a message and for a way to answer, and one case begins with them. |
| `chat.public.hand_over.contact` | yes | text | The field of its input for the way to answer, such as an address or a telephone number: "contact". |
| `chat.public.hand_over.message` | yes | text | The field of its input for what the person writes: "message". |
| `chat.public.hand_over.talk` |  | text | The field of its input for the talk so far, as a text. Without it, the case holds only the message. |
| `team` |  | fields | Only for an agent that asks others: its helpers, and what they may do. |
| `team.helpers` | yes | list: fields | The agents that this one can ask. |
| `team.helpers[].agent` | yes | text | Another agent of the package, or with "package" an agent of that one. What it is for stands in its own file: the title, the description and the input. |
| `team.helpers[].package` |  | text | Only for one of another package: the name of that package. Its release says who may call it, and it runs with its own rights, limits and approvals. |
| `team.helpers[].release` |  | text | Which releases are taken: "^3.2" is 3.2 and every later one up to 4.0, "~3.2" is 3.2 with its corrections, "3.2.0" is this one alone. Which one it is, is decided when the run begins, and stays so. |
| `team.helpers[].expects` |  | fields | Only for one of another package: what this package relies on. The check of this package knows it from here, and the Runtime compares it with the release. |
| `team.helpers[].expects.input` | yes | [shape](#shapes-of-data) of the type `object` | What it is given. |
| `team.helpers[].expects.output` |  | [shape](#shapes-of-data) of the type `object` | What has to come back. What else the other one gives is left out. Without it, only that it is done. |
| `team.helpers[].expects.changes` |  | `true`, `false` | true: it may change something in a business system. Without it, a release that changes something is not taken. |
| `team.helpers[].hands_over` |  | list: text | The objects that this helper may change while it works, such as "invoice". In that time nobody else in the case may change them. Not for an agent of another package. |
| `team.tools` |  | list: text | What only its helpers use. A helper may never do more than the agent that asks it, so each tool of a helper stands here or in "tools". |
| `team.at_once` |  | whole number | How many helpers work side by side, those of its helpers too. 4 when nothing is written. Those that can change something work one after the other. |
| `open_to` |  | list: text | The packages whose agents may ask this one as a helper, by their names: [offers]. It works with the rights, limits and approvals of this package, and only its answer goes back. Without it, no other package can. |
| `budget` | yes | fields | What one step of this agent may cost, together with its helpers. The step ends before the call that would pass it. |
| `budget.money` | yes | fields | What the calls of models may cost in one step. |
| `budget.money.amount` | yes | text | How much, in quotes: "0.10". |
| `budget.money.currency` | yes | text | The currency, with three capital letters: EUR, USD. |
| `budget.tokens` |  | whole number | Tokens of one step, read and written. |
| `sign_of_life` |  | fields | Only for an agent that is to be asked from time to time whether it answers. The agent gets no tool for it, so it can look at nothing and change nothing. All questions of one day cost at most 0.01 US dollars. |
| `sign_of_life.question` | yes | text | A question that every version of the agent can answer in one sentence, such as "Which refunds do you take care of?". No names, no numbers of cases and nothing secret: it goes to the model each time. |
| `max_model_calls` | yes | whole number | The most calls of a model in one step. |
| `max_answer_tokens` |  | whole number | The longest answer of the model in one call, in tokens. 4096 when nothing is written. The budget has to hold for one answer of this length. |
| `max_tool_calls` |  | whole number | The most calls of tools in one step. 50 when nothing is written. |
| `timeout` |  | text | The longest time of one step, without the time it waits for a person. 10 minutes when nothing is written. |

<!-- end -->

## Shapes of data

The shape of an input, an output or a field is a small part of JSON Schema.

```yaml
# a shape
type: object
properties:
  invoiceId: { type: string, minLength: 1, maxLength: 40 }
  amount: { type: string, format: decimal, currency: EUR, minimum: "0.01" }
  dueDate: { type: string, format: date, nullable: true }
  lines:
    type: array
    maxItems: 100
    items:
      type: object
      properties:
        text: { type: string }
        count: { type: integer, minimum: 1 }
      required: [text]
required: [invoiceId, amount]
```

| Type | For | May also say |
| --- | --- | --- |
| `string` | A text, a day, an amount | `format`, `enum`, `minLength`, `maxLength`. For an amount: `minimum`, `maximum`, `currency` or `currency_field`, `sent_as`. For a file: `types`, `max_bytes`. For SQL: `database` |
| `integer` | A whole number | `enum`, `minimum`, `maximum` |
| `boolean` | `true` or `false` | |
| `array` | A list | `items` (needed), `minItems`, `maxItems` |
| `object` | A group of fields | `properties` (needed), `required` |

Each of them may have `title`, `description` and `nullable`.

- `format` is one of `decimal`, `date`, `date-time`, `time`, `email`, `uri`, `file`, `sql`, `openapi`, `iban`, `bic`, `routing-number`, `vat-id` and `gtin`.
- `format: file` holds the number of a file: one with which the run begins, or one that a person gave with an answer. An agent
  with such a field in its `input` [reads the text of the file](agent-step.md#a-file-in-the-input). Everybody else gets the
  number alone, and the check [says so](checks.md#files-that-people-give) when a field does not say that it holds a file.
  `types` says which kinds are taken, as media types such as `application/pdf` and `image/*`, and `max_bytes` how large one may be
  (at most 104857600, and never more than [the area takes](files.md#how-large-files-can-be): 50 MB until somebody changes it). What a file is, is found out by looking into it, not by its name.
- `format: sql` with `database` (`postgres`, `sqlserver`, `mysql`, `mariadb` or `oracle`), and `format: openapi`: see
  [What the text holds](#what-the-text-holds).
- `format: iban`, `bic`, `routing-number`, `vat-id` and `gtin` hold the number of an account, a bank, a company that pays taxes or an article. It is held
  against its own check digits, and spaces in it do not matter: see [One digit of an account number is wrong](checked-numbers.md). A Runtime from before refuses a package with one of them, and names it.
- There is no type `number`. An amount is `type: string` with `format: decimal`. When the business system wants a JSON
  number, add `sent_as: number`: then it is changed on the way out and on the way in. An amount has at most 18 digits before the point
  and 6 behind it. For a number of an answer with more of them, such as a coordinate, leave `format` out: then it is a text with every digit.
- A field that is not in `required` may be missing. A field that is not in `properties` is refused in an input, and left
  out of an output.
- `currency_field: currency` says that the field `currency` beside this one holds the currency. In an object it can also be a field of another
  table, `currency_field: order.currency` for the lines of an order ([Amounts in several currencies](questions.md#amounts-in-several-currencies)).
- A number of an object that its source keeps in cents, in thousands or in millions says so with `kept_in: hundredths`, `kept_in: thousands` and so on. It is `type: string` with `format: decimal`, also where the source has whole numbers, and every
  question and every number of the company has it in full ([Cents and thousands](questions.md#cents-and-thousands)). A Runtime from before refuses a package with this field, and names it.
- A field that holds the exchange rate of its row says so with `rate: { from: currency, to: EUR }`: one unit of the currency that the field `currency` names is worth so many euros. Each side is a field of the same object or a currency, and an amount
  with this rate is then an amount in the other currency ([The rate of each row](questions.md#the-rate-of-each-row)). A Runtime from before refuses a package with this field, and names it.
- An amount of an object says with `tax: included`, `tax: excluded` or `tax: alone` whether the tax is in it. Amounts with the tax and without it are then
  never added up or compared as if they were the same ([With the tax, or without it](questions.md#with-the-tax-or-without-it)). A Runtime from before refuses a package with this field, and names it.
- A number of an object that is no money says with `unit: kg` in what it is counted, or with `unit_field: uom` which field names the unit of each row. Two units are then never added up or compared
  ([Several units](questions.md#several-units)). A Runtime from before refuses a package with one of these fields, and names it.

### What the text holds

An agent often writes something that another program has to read. Two formats look at it as that program does. When it is wrong, the agent
hears the line, the place and what belongs there, and answers again, as after [any answer that does not fit](agent-step.md#the-answer).
A person who writes such a text in a form reads the same at its field.

```yaml
# a shape
type: object
properties:
  query: { type: string, format: sql, database: postgres, maxLength: 4000 }
  contract: { type: string, format: openapi }
required: [query]
```

**`format: sql`** takes one or more statements in the words of the database that `database` names.

- `select`, `insert`, `update`, `delete`, `merge` and `with` are read word by word, with the reserved words and the own words of each kind:
  `LIMIT` is wrong for SQL Server, `TOP` for PostgreSQL. So are `create table`, `create index`, `create view`, `alter table` and `drop`: each
  column, type and rule. `auto_increment` is right for MySQL and MariaDB, and `timestamptz` for PostgreSQL.
- Where a database says how many values a function of its own takes, a wrong number is told: `ISNULL(a)` in SQL Server.
- Of every other statement (`grant`, a trigger, a function, a program between `begin` and `end`) only the form is looked at: the word that begins
  it, and brackets and quotes that end.
- It says nothing about whether the tables and columns exist, what the statement does or whether it may run. **It is no protection:** a right
  `delete from customers` is right SQL. What an agent may read or change, its reads, actions and policies say, and nothing here
  runs SQL that an agent wrote.
- The words are those of PostgreSQL 16, SQL Server 2022, MySQL 8.4, MariaDB 11.8 and Oracle 23.26. An older version may refuse a few of them, such as
  `values (1), (2)` with names of columns in MariaDB 10.6. Tried on these servers with 60 texts and 100 rarer ones for each, and with 400
  statements that all five were asked about: the database and the check say the same about each (`bun run test:databases`). What only a newer version
  takes, such as `grouping sets` in MySQL 9.7, is called wrong, with a form that every version takes.
- At most 200,000 characters. Marks such as ` ``` ` around it are wrong.

**`format: openapi`** takes a document of OpenAPI 3.0, 3.1 or 3.2 as YAML or JSON.

- Every object and field of the standard is looked at, and what the published schemas do not see: a reference that leads nowhere, or to a parameter
  where a schema belongs. A part of a path or of a server without its parameter or its values. An operation id, a tag or a name of JSON that
  stands there twice. A way to sign in that is nowhere described. A reference into another file is not followed.
- A schema that names another kind of JSON Schema (`$schema`, `jsonSchemaDialect`) is not looked at, only its references are.
- Not said: whether an example fits its schema, and whether a scope or a field in `required` is described.
- Tried with 311 documents of others, and held against the published schemas and another reader.
- Swagger 2.0 is wrong. At most 500,000 characters of YAML, or 5,000,000 of JSON.

A value that [the area hides](content-checks.md) stands in such a text as a sign, for example `'[email 1 kfzqt]'`. The check takes the sign for a
value. When the text goes to a system, it is looked at once more with the true value in it.

## Workflows

A workflow says how one case is worked on. This one is the whole refund process:

<!-- example: refund/workflows/refund.yaml -->

```yaml
id: refund
title: Refund a customer
time_zone: Europe/Berlin
case:
  # Two letters about one invoice are one case.
  key: ${input.invoiceId}
  keep: 30d
triggers:
  - id: by-hand
    kind: manual
  - id: from-mailbox
    kind: api
    limit: { at_once: 10 }
input:
  type: object
  properties:
    invoiceId: { type: string, minLength: 1, maxLength: 40 }
    letter: { type: string, maxLength: 20000 }
  required: [invoiceId, letter]
steps:
  - id: read-letter
    title: Read the letter
    kind: agent
    agent: letter-reader
    with:
      invoiceId: ${input.invoiceId}
      letter: ${input.letter}
    retry: { attempts: 2, wait: 10s, errors: any_error }

  - id: invoice
    title: Look at the invoice
    kind: read
    read: get-invoice
    with:
      invoiceId: ${input.invoiceId}

  - id: decide
    title: Is the refund allowed?
    kind: rule
    rule: refund-allowed
    with:
      amount: ${steps.read-letter.output.amount}
      status: ${steps.invoice.output.status}

  - id: allowed
    title: Allowed or not
    kind: choose
    branches:
      - id: yes-book
        title: The refund is allowed
        when: ${steps.decide.output.allowed}
        steps:
          - id: book
            title: Book the refund
            kind: action
            action: book-refund
            with:
              invoiceId: ${input.invoiceId}
              amount: ${steps.read-letter.output.amount}
            on_failure:
              steps:
                - id: ask-finance
                  title: Ask finance what to do
                  kind: ask
                  to: role:finance-lead
                  question: The refund for invoice ${input.invoiceId} was not booked. What happens now?
                  form:
                    - { id: note, label: What happens now?, kind: text, required: true, max_length: 1000 }
                  deadline: 48h
                  stand_in: role:finance-head
              then: stop
          - id: booked
            title: The refund is booked
            kind: end
            result: booked
            message: You get ${steps.read-letter.output.amount} euros back.
    otherwise:
      steps:
        - id: refused
          title: No refund
          kind: end
          result: refused
          message: You do not get the money back. ${steps.decide.output.reason}
output:
  refundId: ${steps.book.output.refundId}
deadline: 10d
decides_about:
  person: the customer who wrote the letter
  review:
    by: role:finance-head
    how: Write to the finance department of the shop within 30 days. Say why you think that the decision is wrong.
```

<!-- end -->

<!-- fields: workflows -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `id` | yes | text | The same as the name of the file. |
| `title` | yes | text | A short name for people, in any language. |
| `description` |  | text | What it is for, in a few sentences. |
| `time_zone` | yes | text | The time zone, by its place: Europe/Berlin. |
| `case` | yes | fields | One piece of business work. The same case is not started twice. |
| `case.key` | yes | text | What makes two starts the same case: "${input.invoiceId}". One value, because an expression does not put texts together. |
| `case.keep` |  | text | For this time, the same key gives the run that is there. 30 days when nothing is written. |
| `case.again` |  | fields | What becomes of something else that comes for the same case, such as a second letter about the same invoice. Exactly the same once more is never something else. |
| `case.again.open` |  | `tell`, `wait`, `nothing` | While the run is open. "tell": it stands with the run, and whoever has to say yes reads it first. "wait": the same, and the run waits before its next step until an operator has looked. "nothing": as if it had not come. "tell" when nothing is written. |
| `case.again.over` |  | `tell`, `begin`, `nothing` | When the run is over. "tell": it stands with the run, and the page Problems says that nobody has read it. "begin": a new run of the case begins with it. "nothing": as if it had not come. "tell" when nothing is written. |
| `case.again.ignore` |  | list: text | Fields of the input that are nothing new alone, such as the time at which something was sent or the number of an email. |
| `case.class` |  | `unofficial`, `official`, `official-sensitive`, `protected`, `secret`, `top-secret` or text | The class of its information, for the rules of the organisation: one that every case has, such as "protected", or the field that says it, such as "${input.class}". A marking in the texts of the case counts too: the higher one holds. What is no class counts as the highest that a rule names. |
| `triggers` | yes | list: fields | What starts it. An empty list for a workflow that only other workflows use. |
| `input` | yes | [shape](#shapes-of-data) of the type `object` | What is known at the start. |
| `kept` |  | by name: fields | What this workflow keeps from one run for the next one, by its name. A step of the kind "remember" changes it, and "${kept.last-letter}" is the value as this run has found it when it began. |
| `kept.<name>.description` |  | text | What it is for, in a few sentences. |
| `kept.<name>.schema` |  | [shape](#shapes-of-data) | The shape of the value. |
| `kept.<name>.entries` |  | [shape](#shapes-of-data) | The shape of one entry of a long list, a text or a whole number. The list takes up to a million of them, keeps only a digest of each one, and answers whether something is in it. |
| `kept.<name>.begin` |  | any value | What it is before the first run: 0. Without it there is no value then, and "is_missing(${kept.last-letter})" is true. |
| `kept.<name>.key` |  | text | Each key has a value of its own: "${input.customerId}". Without it there is one value for all runs. |
| `kept.<name>.keep` | yes | text | For how long, such as "400d", counted from its last change. After it, the value is gone. Of a long list each entry has its own time. |
| `steps` | yes | list: [step](#the-kinds-of-steps) | One after the other, unless "after" says something else. |
| `output` |  | by name: any value | What the workflow gives: { refundId: "${steps.book.output.refundId}" }. |
| `deadline` | yes | text | After this time the case is overdue: the run ends, and "on_failure" is done. |
| `budget` |  | fields | What all agents of one case may cost together, also those of the workflows that a step starts. Without it, only the budget of each agent counts. |
| `budget.money` | yes | fields | What the calls of models may cost in one case. |
| `budget.money.amount` | yes | text | How much, in quotes: "0.10". |
| `budget.money.currency` | yes | text | The currency, with three capital letters: EUR, USD. |
| `budget.tokens` |  | whole number | Tokens of one case, read and written. |
| `on_failure` |  | fields | What is done when the run fails or is overdue. |
| `on_failure.steps` | yes | list: [step](#the-kinds-of-steps) | The steps inside. |
| `open_to` |  | list: text | The packages that may use this workflow as a step, by their names: [offers]. It runs with the rights, limits and approvals of this package, and only what stands in "output" goes back. Without it, no other package can. |
| `safe_again` |  | `from_start`, `from_failed_step` | How a run that failed can be tried again although it has changed something outside: "from_start", because the systems take the same work twice without harm, or "from_failed_step", which goes on where it failed. Without it, it is only tried again while nothing was changed outside. |
| `decides_about` |  | fields | Only for a workflow that decides about a person. Then each run has a decision record: what was decided, why, with which data, and how to ask for a review. The "message" of each "end" says to the person what was decided. |
| `decides_about.person` | yes | text | Who it is, for the people who work here: "the customer who wrote the letter". |
| `decides_about.review` | yes | fields | A decision about a person can be looked at again by another person. |
| `decides_about.review.by` | yes | text | Who can look at the decision again, and change it: "role:finance-head". |
| `decides_about.review.how` | yes | text | How the person asks for that, and until when. The person reads these words. |

<!-- end -->

**The case.** Two starts with the same `case.key` are one case: the second one starts nothing and gets the run that is
there. So two letters about one invoice do not start two refunds. This holds for the time in `case.keep`; after it, the
same key starts a new run. When the second one says something else, it is not lost: it stands with that run, and whoever has to
say yes reads it first. `case.again` says whether the run waits until somebody has looked, and whether a new run begins when it
is over ([A second letter about the same case](came-again.md)).

**The order.** Steps are done one after the other, as they stand in the list. `after: [a, b]` waits for these two steps
instead, and `after: []` begins at once. `when` is an expression: when it is false, the step is skipped, and its output is
missing.

**Steps inside steps.** `choose`, `parallel`, `each` and `repeat` hold steps of their own. The id of a step is there once
in the whole workflow. What happens inside `each` and `repeat` can be used outside only through their `output`.

**When a step fails.** `on_failure` is `stop` (the run ends as failed), `continue` (the run goes on without the output of
this step), or steps of its own and then one of the two. Without it, a failed step ends the run. A step `action` has to
say it: an action whose end nobody knows needs a person.

### Starting a workflow

<!-- fields: triggers -->

Every start has `kind` and these fields:

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `id` | yes | text | The name of this start. |
| `title` |  | text | A short name for people, in any language. |
| `case_key` |  | text | The key of the case for this start, when it is another one than in "case". |
| `limit.at_once` |  | whole number | The most runs at the same time. |
| `limit.per_hour` |  | whole number | The most starts in an hour. |

For `api`, `event`, `app`:

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `limit` |  | fields | Above it, starts wait in line, or for a person. |
| `limit.in_a_row` |  | whole number | The most runs in a row about the same thing, when each begins soon after the work of the one before. The next one waits until a person has looked. 20 when nothing is written. |
| `limit.per_sender` |  | whole number | The most starts in an hour from the same sender. Those after them are held until a person has looked. Without it, nobody is held because of this. |
| `about` |  | text | What a start is about, when something begins it again and again: the number of the order, "${input.order}". With it the Runtime sees when a run begins because of the work of the run before. A ready connection says it by itself. |
| `from` |  | text | Who has sent what begins the run: "${input.email}". Runs that wait in line take turns by it, so that one sender with very many holds up nobody else. For an email of a ready connection the Runtime knows it by itself. |

For `event`, `app`, `schedule`:

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `try_again` |  | fields | When the run fails, it is tried again as a whole. Nothing is done twice, and when that is not sure, a person is asked. |
| `try_again.times` | yes | whole number | How often it is tried again after the first run. |
| `try_again.pause` |  | text | The time between the end of a run that failed and the next try. 30 minutes when nothing is written. |
| `try_again.longer` |  | `true`, `false` | Each pause is twice as long as the one before, up to a day. |
| `try_again.not_after` |  | text | No try begins later: "06:00" is the next time that a clock shows it, and "4h" counts from the time for which the first run was planned. |
| `try_again.errors` |  | list: `system_away`, `time_up`, `any` | Which failures are tried again: "system_away", "time_up", or "any". The first two when nothing is written. What a rule or a person has refused is never tried again. |
| `try_again.tell_each` |  | `true`, `false` | The operators hear of each try that failed, and not only after the last one. |

**`kind: manual`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `limit` |  | fields | Above it, starts wait in line. |
| `open_to` |  | list: text | Who may use this start beside the operators and builders of the area: [role:employee]. These people see their own runs and no others. |

**`kind: api`** has no other fields.

**`kind: event`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `thanks` |  | `begin`, `nothing` | What becomes of a letter that says nothing but "Thank you!". "nothing": it begins no run, and the page Starts counts it. "begin": it begins one, like any other. "begin" when nothing is written. |
| `same_letter` |  | `join`, `begin` | What becomes of a letter that came over another way within the last two hours, such as to another address of the company, or that a form has sent twice within two minutes. "join": it stands with the run that has it, and begins none. "begin": each one begins a run. "join" when nothing is written. |
| `proof` | yes | `signature`, `access_key` | How the sender shows who it is: a signature over time and body, or an access key. |

**`kind: app`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `thanks` |  | `begin`, `nothing` | What becomes of a letter that says nothing but "Thank you!". "nothing": it begins no run, and the page Starts counts it. "begin": it begins one, like any other. "begin" when nothing is written. |
| `same_letter` |  | `join`, `begin` | What becomes of a letter that came over another way within the last two hours, such as to another address of the company, or that a form has sent twice within two minutes. "join": it stands with the run that has it, and begins none. "begin": each one begins a run. "join" when nothing is written. |
| `connection` | yes | text | A ready connection of connections.yaml, of the kind "app". |
| `start` | yes | text | What has to happen over there, by its id in the catalogue: "task-finished". |
| `version` | yes | text | The version of it with which the package was tested, in quotes. |
| `with` |  | by name: any value | What is chosen there, as fixed values: only this project. The catalogue says what can be chosen. |
| `input` |  | by name: any value | The input of the run, made of what has happened: "${output.title}". A field of the input that has the same name there goes in by itself. |

**`kind: schedule`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `limit` |  | fields | Above it, starts wait in line. |
| `cron` | yes | text | Minute, hour, day of the month, month, day of the week: "0 6 * * 1-5". |
| `time_zone` |  | text | The time zone of the schedule, when it is another one than that of the workflow. |
| `when_missed` |  | `once`, `never` | When the program was off at that time: do it once, or never late. "once" when nothing is written. |
| `input` |  | by name: any value | The input of the run, because nobody gives one. |

<!-- end -->

### The kinds of steps

What a step does and when it fails is on [the page about the interpreter](interpreter.md#what-each-kind-does). A step `data` has [a page with examples](reshape-data.md).

<!-- fields: steps -->

Every step has `kind` and these fields:

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `id` | yes | text | The name of this step, once in the workflow. Others use it in "${steps.&lt;id>.output}". |
| `title` | yes | text | A short name for people, in any language. |
| `description` |  | text | What it is for, in a few sentences. |
| `after` |  | list: text | The steps of the same list that must be finished before. Without it: the step that stands before this one. An empty list: none. |
| `when` |  | text | False: the step is skipped. |

For `agent`, `read`, `rule`, `action`, `script`, `code`, `improve`, `plan`, `computer`, `workbench`, `workflow`:

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `with` |  | by name: any value | The input: for each field a fixed value or a reference, { invoiceId: "${input.invoiceId}" }. |

For `agent`, `read`, `code`, `classify`, `rank`:

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `retry` |  | fields | Trying again after a failure. Without it, there is one attempt. |

For `agent`, `read`, `action`, `script`, `write-file`, `code`, `classify`, `rank`:

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `retry.attempts` | yes | whole number | All attempts, with the first one. |
| `retry.wait` | yes | text | The time before the second attempt. It doubles for each one after it. |

For `agent`, `read`, `action`, `code`, `classify`, `rank`:

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `retry.errors` |  | `before_effect`, `any_error` | "before_effect": only when it is proven that nothing has happened. This holds when nothing is written. |
| `timeout` |  | text | The longest time of one attempt. |

For `agent`, `read`, `rule`, `ask`, `choose`, `parallel`, `each`, `repeat`, `wait`, `data`, `script`, `write-file`, `code`, `classify`, `rank`, `improve`, `plan`, `computer`, `workbench`, `remember`, `keep-in-knowledge`, `protect`, `workflow`:

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `on_failure` |  | `stop`, `continue` or fields | What happens when this step fails: "stop", "continue", or steps of its own and then one of the two. |

For `agent`, `read`, `rule`, `action`, `ask`, `choose`, `parallel`, `each`, `repeat`, `wait`, `data`, `script`, `write-file`, `code`, `classify`, `rank`, `improve`, `plan`, `computer`, `workbench`, `remember`, `keep-in-knowledge`, `protect`, `workflow`:

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `on_failure.steps` | yes | list: [step](#the-kinds-of-steps) | The steps inside. |
| `on_failure.then` | yes | `stop`, `continue` | What comes after these steps. |

For `classify`, `rank`, `improve`, `plan`, `computer`, `workbench`:

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `budget.money` | yes | fields | What the calls of models may cost in this step. |
| `budget.money.amount` | yes | text | How much, in quotes: "0.10". |
| `budget.money.currency` | yes | text | The currency, with three capital letters: EUR, USD. |
| `budget.tokens` |  | whole number | Tokens of this step, read and written. |

**`kind: agent`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `agent` | yes | text | A file in agents/. |
| `sources` |  | fields | Whether every sentence of the answer has to rest on what the agent has read. It holds for this step in place of what the file of the agent says, and has the same fields as there. |
| `sources.every_sentence` | yes | `true`, `false` | Whether every sentence of the answer is held against what the agent has read: its input, documents, answers of systems and rules. A program compares numbers, days and names, a model the rest. "false" in a step switches it off for this step. |
| `sources.what_was_done` |  | `true`, `false` | Whether the sentences that say that something was done, or that somebody will do it, are held against what was really done: "I have refunded you EUR 200", "A colleague will call you tomorrow". The actions of this answer count, those before it in the case or the conversation, and the steps of the workflow after it. Each of these sentences has to be true, whatever "least" says, or "below" says what becomes of the answer. The text of an action, such as a mail, is held against the same before it goes out. It works with "every_sentence" and without it. |
| `sources.every_question` |  | `true`, `false` | Whether everything that the letter or the message asks for is in the answer: each question and each wish of whoever wrote it, such as "Please send the invoice to my new address". The answer can also say that it is not possible, or that somebody comes back to it. What the agent writes to them with an action, such as a mail, is looked at in the same way before the action is done. Nothing may be left out, whatever "least" says. |
| `sources.least` |  | text | The share of the sentences that need a source, in quotes: "0.8" for 80 %. Sentences that claim nothing, such as "Kind regards", do not count. "0.8" when nothing is written. |
| `sources.below` |  | `person`, `say_so`, `try_again` | What becomes of an answer under this share. "person", also without this field: a person decides, and can take sentences out. "say_so": it goes on, and says which sentences no source says. "try_again": the agent hears these once and answers again; then a person decides. |
| `sources.model` |  | text | The role of the model that says whether a source says a sentence, such as "small". It names passages and writes nothing itself, so a small and fast one is enough. Without it, the model of the agent does. |

**`kind: read`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `read` | yes | text | A file in ontology/reads/. |

**`kind: rule`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `rule` | yes | text | A file in ontology/rules/. |

**`kind: action`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `action` | yes | text | A file in ontology/actions/. |
| `retry` |  | fields | Trying again when it is proven that nothing has happened. Without it, there is one attempt. |
| `on_failure` |  | `stop`, `continue` or fields | What happens when the action fails or nobody knows whether it happened. The check of the whole package asks for it. |

**`kind: ask`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `to` | yes | text | Who is asked: "role:finance-lead". |
| `question` | yes | text | What the person reads. |
| `form` | yes | list: fields | What the person fills in. The answers are the output of this step. |
| `deadline` | yes | text | After this time the stand-in is asked too. |
| `stand_in` |  | text | Who is asked when nobody answered before the deadline. |
| `give_up` |  | text | After this time the step fails. Twice the deadline when nothing is written. |
| `clock` |  | `working_days`, `working_hours` | Which part of the time counts for the times here: "working_days" leaves out the days on which nobody works in the area, and "working_hours" the nights too, so "16h" are two days of eight hours. Without it all of the time counts, also nights and weekends. |
| `never_by` |  | list: text | Who must not decide, by their email address: ["${input.employeeEmail}"]. For what somebody gets themselves, such as a leave or a pay rise. They are not asked, and nothing lifts it, neither "own" nor that they stand in. A list is fine too. Without an address it is refused. |
| `mail` |  | fields | The email that says it waits, in your own words. Without it, the email says only that something waits, and where. |
| `mail.texts` | yes | fields | The subject and the text in each language. People of the area get the first one. |
| `mail.texts.en` |  | fields | In English. |
| `mail.texts.en.subject` | yes | text | The subject of the email. It may hold values: "Please look at our offer ${steps.offer.output.number} until ${deadline.day}". |
| `mail.texts.en.text` | yes | text | The text of the email, without a greeting and without a link: the Runtime writes both. |
| `mail.texts.en.facts` |  | list: fields | What the question is about, one line for each: [{ label: Price, value: "${steps.offer.output.total}" }]. They stand below the text of the email, and on the page. |
| `mail.texts.en.facts[].label` | yes | text | What it is: "Price". |
| `mail.texts.en.facts[].value` | yes | text | The value: "${steps.offer.output.total}". One that is empty is left out. |
| `mail.texts.en.button` |  | text | What stands on the button of the email: "Yes, it is right". It opens the page, where the person answers. Without it: "Open and answer". |
| `mail.texts.en.no` |  | text | The words of the link below the button, for whoever says no: "No, something is wrong". It opens the page too. |
| `mail.texts.en.page` |  | text | What somebody outside reads on the page, above the answer. Every value may stand here, because a code by email opens the page. Without it: the question of the step, or the text of the email for an approval. |
| `mail.texts.en.fields` |  | by name: fields | The words of the form in this language, by the name of the field. What is not here stands as in the form. |
| `mail.texts.en.fields.<name>.label` |  | text | What stands above the field, in this language. |
| `mail.texts.en.fields.<name>.help` |  | text | The sentence below the field, in this language. |
| `mail.texts.en.fields.<name>.options` |  | by name: text | What the person reads for each choice, by its value. |
| `mail.texts.de` |  | fields | In German. |
| `mail.texts.de.subject` | yes | text | The subject of the email. It may hold values: "Please look at our offer ${steps.offer.output.number} until ${deadline.day}". |
| `mail.texts.de.text` | yes | text | The text of the email, without a greeting and without a link: the Runtime writes both. |
| `mail.texts.de.facts` |  | list: fields | What the question is about, one line for each: [{ label: Price, value: "${steps.offer.output.total}" }]. They stand below the text of the email, and on the page. |
| `mail.texts.de.facts[].label` | yes | text | What it is: "Price". |
| `mail.texts.de.facts[].value` | yes | text | The value: "${steps.offer.output.total}". One that is empty is left out. |
| `mail.texts.de.button` |  | text | What stands on the button of the email: "Yes, it is right". It opens the page, where the person answers. Without it: "Open and answer". |
| `mail.texts.de.no` |  | text | The words of the link below the button, for whoever says no: "No, something is wrong". It opens the page too. |
| `mail.texts.de.page` |  | text | What somebody outside reads on the page, above the answer. Every value may stand here, because a code by email opens the page. Without it: the question of the step, or the text of the email for an approval. |
| `mail.texts.de.fields` |  | by name: fields | The words of the form in this language, by the name of the field. What is not here stands as in the form. |
| `mail.texts.de.fields.<name>.label` |  | text | What stands above the field, in this language. |
| `mail.texts.de.fields.<name>.help` |  | text | The sentence below the field, in this language. |
| `mail.texts.de.fields.<name>.options` |  | by name: text | What the person reads for each choice, by its value. |
| `mail.allow` |  | list: `amount`, `person`, `text` | Kinds of values that may stand in this email: "amount", "person" for what is personal, "text" for any other text. The area has to allow them too. Days, whole numbers, choices and the number of a thing need no word. |
| `mail.design` |  | text | The design of the organization that this email has, and for people outside the page behind it too, by its name. Without it, or where an area has none of this name: the one that the area has chosen. |
| `outside` |  | fields | People outside the company who may answer, without an account. They need "mail". |
| `outside.people` | yes | list: fields | Who is asked. Without "enough", the answer of one of them is enough. |
| `outside.people[].email` | yes | text | The address, from the case or fixed: "${steps.offer.output.contact}". The area says which domains are possible. |
| `outside.people[].name` |  | text | For the greeting: "${steps.offer.output.contact_name}". |
| `outside.people[].language` |  | text | "en" or "de", fixed or from the case. Without it, or when there is no text in it: the first language of the email. |
| `outside.people[].group` |  | text | To which group this person belongs, such as "Purchasing". For "enough: each_group". |
| `outside.enough` |  | `one`, `all`, `each_group` or whole number | How many of them have to say yes: "one", "all", a number, or "each_group" for one of each group. It ends with the last yes that it needs, or with one no too many, and the others hear that it is settled. Without it, the first answer counts, a no too. |
| `outside.yes` |  | fields | Which answer is a yes, for "enough": { field: answer, is: "yes" }. Without it, every answer is one. |
| `outside.yes.field` | yes | text | A field of the form with choices. |
| `outside.yes.is` | yes | text | The "value" of the choice that is a yes. |
| `outside.remind` |  | text | So long after the email, whoever has not answered is reminded once. Without it: after half of the time. |
| `outside.end` |  | text | So long after the email, their link ends, and people of the area are asked. Not longer than the deadline, which holds without it. |
| `outside.files` |  | list: text | Files of the case that they may open on the page: ["${input.offer}"]. They see no others. |

**`kind: choose`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `branches` | yes | list: fields | The first branch whose "when" is true is taken. |
| `branches[].id` | yes | text | The name of this branch. |
| `branches[].title` | yes | text | A short name for people, in any language. |
| `branches[].when` | yes | text | True: this branch is taken. |
| `branches[].steps` | yes | list: [step](#the-kinds-of-steps) | The steps inside. |
| `otherwise` |  | fields | What happens when no branch fits. Write "steps: []" when nothing has to be done. |
| `otherwise.title` |  | text | A short name for people, in any language. |
| `otherwise.steps` | yes | list: [step](#the-kinds-of-steps) or text | The steps inside, or an empty list. |

**`kind: parallel`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `branches` | yes | list: fields | All of them are done, side by side. |
| `branches[].id` | yes | text | The name of this branch. |
| `branches[].title` | yes | text | A short name for people, in any language. |
| `branches[].steps` | yes | list: [step](#the-kinds-of-steps) | The steps inside. |
| `at_once` |  | whole number | The most branches at the same time. All when nothing is written. |

**`kind: each`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `items` | yes | text | The list: "${steps.find.output.invoices}". Inside, "${item}" is one of them and "${index}" its place, from 0. |
| `at_once` | yes | whole number | The most items at the same time. 1 does one after the other. |
| `max` | yes | whole number | The most items. A longer list is an error, never a part of the work. |
| `steps` | yes | list: [step](#the-kinds-of-steps) | The steps inside. |
| `output` |  | by name: any value | What each item gives: { refundId: "${steps.book.output.refundId}" }. |

**`kind: repeat`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `until` | yes | text | True: this was the last round. |
| `max` | yes | whole number | The most rounds. A loop without an end is not possible. |
| `steps` | yes | list: [step](#the-kinds-of-steps) | The steps inside. |
| `output` |  | by name: any value | What the last round gives. |

**`kind: wait`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `for` |  | text | Wait this long: "2d". |
| `until` |  | text | Wait until this moment: "${steps.plan.output.date}". |
| `event` |  | text | Wait for this event. |
| `key` |  | text | For an event: only the one with this key. |
| `deadline` |  | text | For an event: how long to wait. After it the step fails. |
| `output` |  | [shape](#shapes-of-data) of the type `object` | For an event: what it brings. |

**`kind: data`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `results` | yes | by name: text or fields | Each result with its name. A later step uses it as "${steps.&lt;id>.output.&lt;name>}", and so does another result of this step. |
| `results.<name>.value` | yes | text | An expression whose type nobody knows before, such as "parse_json(${input.body})". |
| `results.<name>.schema` | yes | [shape](#shapes-of-data) | The shape that it has to have. Fields that are not named here are left out. |
| `results.<name>.each` | yes | text | The list. Inside, "${item}" is one of its items and "${index}" its place, from 0. |
| `results.<name>.fields` | yes | by name: text | What each item gets: a new field, or one that is written in another way. |
| `results.<name>.only` |  | `true` | True: an item has these fields and no others. |
| `results.<name>.rows_of` | yes | text | A file: "${input.order}". Its rows become a list. It is an Excel workbook, or a table that is written as text (CSV). |
| `results.<name>.sheet` |  | text or whole number | The name of the sheet, or its number among those that Excel shows. The first one when nothing is written. |
| `results.<name>.header` |  | whole number | The number of the row with the headings. Without it, the first row that has all of them. |
| `results.<name>.language` |  | `en`, `de`, `de-AT`, `de-CH`, `fr`, `es`, `it`, `nl`, `pl`, `pt`, `cs`, `hu`, `ro`, `da`, `sv`, `nb`, `fi`, `tr` | How numbers are written that stand in the file as a text: "de" for 1.234,50. Without it: 1234.50. |
| `results.<name>.columns` | yes | by name: fields | The columns that are needed. Each one becomes a field of the item. |
| `results.<name>.columns.<name>.heading` |  | text | What stands above the column. The name of the field when nothing is written. |
| `results.<name>.columns.<name>.column` |  | text | Its letter, where a heading is missing or is there twice. |
| `results.<name>.columns.<name>.type` |  | `text`, `whole`, `decimal`, `date`, `time`, `boolean` | What stands in its cells: text (when nothing is written), whole, decimal, date, time (a day with a time) or boolean. |
| `results.<name>.columns.<name>.optional` |  | `true` | True: a cell may be empty. The field is left out then. |
| `results.<name>.where` |  | by name: text | Only the rows in which each of these fields has this value, or one of this list: { part: "pick(${steps.order.output.lines}, \"part\")" }. The others are passed over while the file is read, so it can be much longer than the list that comes out. |

**`kind: script`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `language` | yes | `python`, `javascript` | The language of the program: "python" is Python 3.12, "javascript" is JavaScript in Node.js 24. |
| `script` | yes | text | A file in scripts/: "days-late" is scripts/days-late.py, or scripts/days-late.js for JavaScript. It has a function "run" that gets the input and gives the result. |
| `input` |  | [shape](#shapes-of-data) of the type `object` | The shape of what the script gets. Without it, it gets nothing. |
| `output` | yes | [shape](#shapes-of-data) | The shape of what the script gives. Fields that are not named here are left out. |
| `limits` |  | fields | What the script may have at most. A script that needs more is ended, and the step fails with the name of the limit. |
| `limits.seconds` |  | whole number | The longest time. 10 when nothing is written. |
| `limits.memory_mb` |  | whole number | The most memory, in MB. 256 when nothing is written. |
| `retry` |  | fields | Trying again when no box could be had. A mistake of the script itself comes again each time, so it is not tried again. |

**`kind: write-file`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `name` | yes | text | What the file is called, without its ending: "Letter to ${input.supplier}". In one case, a file with the name of an earlier one is the next version of it. |
| `template` |  | text | A file in templates/: "claim.docx", "differences.xlsx", "report.pptx", "product.html" or "order.xml". Its places, such as {{invoice.number}}, are filled from "with". |
| `content` |  | text | In place of a template: the document itself, as Markdown. It has the same places as a template. |
| `blocks` |  | list: fields | In place of a template: the document as a list of blocks: headings, texts, figures, tables and pictures. Their words have the same places as a template. |
| `rows` |  | text | In place of a template: a list, "${steps.compare.output.differences}". It becomes a table with a row for each entry. |
| `columns` |  | list: fields | Of "rows": which fields of an entry are written, in this order. Without it, all of them. |
| `columns[].field` | yes | text | A field of an entry. |
| `columns[].heading` |  | text | What stands above the column. The name of the field when nothing is written. |
| `value` |  | any value | In place of a template: what stands in a file of JSON, "${steps.sum.output}" or an object with such values. |
| `shape` |  | [shape](#shapes-of-data) | Of "value": the shape that the next program expects. Its fields come in this order, and what it does not name is left out. A value that does not fit is not written. |
| `amounts` |  | `text`, `number` | How exact amounts stand there: "text" for "1234.50", which keeps every digit in every program, or "number" for 1234.50. "text" when nothing is written. |
| `layout` |  | `readable`, `compact` | "readable" for each field in a line of its own, "compact" for everything in one line without a space. "readable" when nothing is written. |
| `with` |  | by name: any value | What the places are filled with: { invoice: "${steps.read.output.invoice}" }. |
| `as` |  | `docx`, `xlsx`, `pptx`, `pdf`, `md`, `txt`, `csv`, `html`, `json`, `jsonl`, `xml` | The kind of the file. Without it, a template stays what it is, a text becomes a file of Word, blocks a page of HTML, a list a file of Excel, and a value JSON. "jsonl" is JSON with one entry of a list in each line. With "pdf" there is a PDF, and the file that it was made of. |
| `html` |  | fields | Of a page of HTML: what it may have beside its words. |
| `html.scripts` |  | `true` | The scripts that stand in the template stay in the file. Whoever says yes to a version of the package says yes to them. Without it, they are taken out. |
| `html.pictures_from` |  | list: text | Servers whose pictures can stand in the page with their address. Whoever opens the file asks them for the pictures. Without it, only pictures of the case are there, inside the file. |
| `language` |  | `en`, `de`, `de-AT`, `de-CH`, `fr`, `es`, `it`, `nl`, `pl`, `pt`, `cs`, `hu`, `ro`, `da`, `sv`, `nb`, `fi`, `tr` | How numbers and dates are written: "de" for 1.234,50 and 28.12.2026. Without it, they stand there as in the data: 1234.50 and 2026-12-28. |
| `retry` |  | fields | Trying again when a PDF could not be made. All other files are written by the Runtime itself, and what does not fit into a template will not fit the next time. |

**`kind: code`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `connection` | yes | text | A connection of the kind "worker" in connections.yaml. |
| `function` | yes | text | The name of a function that only reads or calculates. One that changes something is an action. |
| `version` | yes | text | The version of the function, in quotes. |
| `output` | yes | [shape](#shapes-of-data) | The shape of what the function gives. |

**`kind: classify`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `of` | yes | any value | What is looked at: a text or data, "${input.letter}" or { subject: "${input.subject}", text: "${input.text}" }. |
| `question` |  | text | What the classes answer: "What does the customer want?" Without it, the title of the step is the question. |
| `classes` | yes | list: fields | The classes. One of them is the result, so one is for what fits nowhere else. |
| `classes[].id` | yes | text | What the step gives as "class": order. |
| `classes[].title` | yes | text | A short name for people, in any language. |
| `classes[].description` | yes | text | What belongs to it, and what does not: "The customer wants to buy something. A question about a price is no order." |
| `classes[].examples` |  | list: text | Made-up texts that belong to it. |
| `model` | yes | text | The role of the model in models.yaml, such as "small". |
| `votes` |  | whole number | How often the model is asked, each time with the classes in another order. The mean is the score. When nothing is written: 3 times, and twice when the vendor of the model says how likely its words are. |
| `set_right` |  | fields | What a score of the model is worth, as it was measured with cases that people have marked. Studio writes it. Without it, a score is what the model says, and most models are too sure of themselves. |
| `set_right.cases` | yes | whole number | How many marked cases it was made from. |
| `set_right.of` | yes | text | The digest of the question, the classes and the model that were measured. When they are others now, the check says that the scores have to be measured again. |
| `set_right.points` | yes | list: fields | What a score stands for. Between two points it goes in a straight line, and outside of them it stays. |
| `set_right.points[].said` | yes | whole number | The score that the model said, in percent. |
| `set_right.points[].right` | yes | whole number | How many percent of these answers were right. |
| `budget` | yes | fields | What this step may cost. It ends before the call that would pass it. |

**`kind: rank`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `items` | yes | text | The list: "${steps.find.output.claims}". |
| `by` | yes | text | What counts: "First the claims where somebody cannot work. Then the ones with the most money." |
| `max` | yes | whole number | The most entries. A longer list is an error, never a part of the work. |
| `model` | yes | text | The role of the model in models.yaml, such as "small". |
| `at_once` |  | whole number | How many groups of a long list are looked at side by side. 4 when nothing is written. |
| `budget` | yes | fields | What this step may cost. It ends before the call that would pass it. |

**`kind: improve`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `agent` | yes | text | A file in agents/. It is asked several times, so it only reads ("mode: read"). |
| `score` | yes | fields | Who scores each answer. |
| `score.judges` | yes | list: text | Files in judges/. Of several, the mean counts. |
| `score.rule` | yes | text | A file in ontology/rules/ that gives a number. |
| `score.with` |  | by name: any value | The input of the rule. "${output.letter}" is a field of the answer that is scored. |
| `score.field` | yes | text | The field of its output with the number. More is better. |
| `good_from` | yes | text | From this score on an answer is good enough, as text: "4.5". It is on the scale of the judges or of the rule. Judges with different scales are counted in percent. |
| `at_once` | yes | whole number | How many answers are made side by side, which is one round. The next round gets the best answer so far, with what was missing in it. |
| `max` | yes | whole number | The most answers of all rounds. |
| `without_gain` |  | whole number | It stops after so many rounds without a better answer. 2 when nothing is written. |
| `budget` | yes | fields | What all answers and their scores may cost together. When it is used up, the best answer so far goes on. |
| `timeout` |  | text | The longest time of one answer, without the time it waits for a person. |

**`kind: plan`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `agent` | yes | text | A file in agents/, without helpers. It writes the plan, its workers do the jobs with its instructions, and it puts the results together: what its "output" says is the result. |
| `goal` | yes | text | What has to come out, for whoever makes the plan: "Work out an offer for each part in the request." |
| `tools` |  | list: text | What the workers may use, out of the tools of the agent: "read:get-price". Left out: all of them. An empty list: they only think. |
| `at_once` | yes | whole number | How many workers work side by side. |
| `max` | yes | whole number | The most workers of all rounds. Each does one piece of work, and a plan that needs more is refused. |
| `rounds` |  | whole number | How often it makes a plan at most. After each one it looks at the results, and may change what is not done yet. 3 when nothing is written, and 1 never changes it. |
| `worker` |  | fields | What one worker may use up. What the file of the agent says holds too, so this only makes it less. |
| `worker.model` |  | text | The role of the model in models.yaml, such as "small". Left out: the model of the agent. |
| `worker.max_model_calls` |  | whole number | The most calls of a model. |
| `worker.timeout` |  | text | The longest time, without the time it waits for a person. |
| `worker.budget` |  | fields | What it may cost. |
| `worker.budget.money` | yes | fields | What the calls of models may cost in this step. |
| `worker.budget.money.amount` | yes | text | How much, in quotes: "0.10". |
| `worker.budget.money.currency` | yes | text | The currency, with three capital letters: EUR, USD. |
| `worker.budget.tokens` |  | whole number | Tokens of this step, read and written. |
| `approval` |  | fields | A person looks at the first plan before anybody begins, and can have it changed. Without it, the work begins at once. |
| `approval.to` | yes | text | Who looks at the plan: "role:sales-lead". |
| `approval.deadline` | yes | text | After this time the stand-in is asked too. |
| `approval.stand_in` |  | text | Who is asked when nobody answered before the deadline. |
| `approval.give_up` |  | text | After this time the step fails. Twice the deadline when nothing is written. |
| `approval.clock` |  | `working_days`, `working_hours` | Which part of the time counts for the times here: "working_days" leaves out the days on which nobody works in the area, and "working_hours" the nights too, so "16h" are two days of eight hours. Without it all of the time counts, also nights and weekends. |
| `budget` | yes | fields | What the plans, all workers and the result may cost together. A part of it is kept for the result: when the rest is used up, nobody else begins, and what is there is put together. |
| `timeout` |  | text | The longest time of the whole step, without the time it waits for a person. When it is up, nobody else begins, and what is there is put together. |

**`kind: computer`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `agent` | yes | text | A file in agents/, without helpers. It works on the computer with its instructions, its model and its tools, and what its "output" says is the result. |
| `goal` | yes | text | What has to be done: "Fetch the price of every article from the price list, and write them into prices.csv." |
| `browser` | yes | fields | Where its browser may go. |
| `browser.connection` | yes | text | A connection of the kind "web" in connections.yaml. The settings of the area say there which sites may be opened at all. |
| `browser.sites` | yes | list: text | Nothing else is ever opened, also no picture and no file: ["portal.example.com"]. "*.example.com" is everything below it. |
| `browser.start` |  | text | The address with which it begins: "https://portal.example.com/prices". Without it, the agent opens the first page itself. |
| `browser.sign_in` |  | `person`, `vault` | "person": somebody signs in once, in this browser. "vault": the area keeps the sign-in of the site, and the agent never sees it. Without it, nobody signs in. |
| `browser.without_asking` |  | list: text | Buttons that send something and need no question, by their words on the page: ["Search"]. One that buys, deletes or accepts terms is always asked about. |
| `files` |  | `true` | It has a folder: what the browser loads and what the agent writes is in it, and at the end its files belong to the case. Without it, no file is loaded or written. |
| `commands` |  | fields | It writes small programs in Python for the files of its folder. They run in a second box, without any network. |
| `commands.seconds` | yes | whole number | The longest time of one program, such as 60. A program that needs longer is ended, and the agent hears why. |
| `commands.memory_mb` |  | whole number | The most memory of one program, in MB. When nothing is written, what the server of the boxes allows: 512 as a rule. |
| `ask` |  | fields | Who sees the page and says yes, each time before something is sent, bought, deleted or accepted. They also give a code, and they can take over. Without it, the agent only reads: whatever would send something is refused. |
| `ask.to` | yes | text | Who is asked: "role:purchasing". |
| `ask.deadline` | yes | text | After this time the stand-in is asked too. |
| `ask.stand_in` |  | text | Who is asked when nobody answered before the deadline. |
| `ask.give_up` |  | text | After this time the step fails. Twice the deadline when nothing is written. |
| `ask.clock` |  | `working_days`, `working_hours` | Which part of the time counts for the times here: "working_days" leaves out the days on which nobody works in the area, and "working_hours" the nights too, so "16h" are two days of eight hours. Without it all of the time counts, also nights and weekends. |
| `budget` | yes | fields | What the work may cost. It ends before the call that would pass it. |
| `timeout` | yes | text | The longest time of the work, without the time it waits for a person. |

**`kind: workbench`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `agent` | yes | text | A file in agents/, without helpers and without a "workbench" of its own. It works with its instructions, its model and its tools beside those of the workbench, and what its "output" says is the result. |
| `goal` | yes | text | What has to be done: "Unpack the delivery, find the files that do not fit, repair them with a script, and hand out a table and the script." |
| `workbench` | yes | fields | What its computer is like: what is installed, what it may reach, how much it may use, and how long its folder is kept. The files of the input lie in /work/given. |
| `workbench.image` | yes | `general`, `python`, `node`, `java` | What is installed on it: "general" has a shell with the usual tools, git, unzip and jq. "python", "node" and "java" have the language and its tools beside them. |
| `workbench.network` |  | fields | What it may reach. Without it, nothing: the box has no way out. |
| `workbench.network.connection` | yes | text | A connection of the kind "web" in connections.yaml. The settings of the area say there what programs may reach, and from where packages come. |
| `workbench.network.sites` |  | list: text | What the commands may reach by https, when the area allows it too: ["files.example.com"]. "*.example.com" is everything below it. A command can also send something there, so the agent needs "mode: act". |
| `workbench.network.packages` |  | fields | What may be installed beside the image, by its name. What such a package needs itself comes with it. "*" is every package that the area allows. |
| `workbench.network.packages.npm` |  | list: text | Packages for Node: ["typescript", "@acme/*"]. |
| `workbench.network.packages.pypi` |  | list: text | Packages for Python: ["pandas"]. |
| `workbench.network.packages.maven` |  | list: text | Packages for Java, with their group: ["org.apache.commons:commons-lang3"]. |
| `workbench.repositories` |  | list: fields | Git repositories that lie in /work when the agent begins, each in a folder with its name. The agent works on a branch of its own. A push and a pull request are actions of the business map, with their limits and approvals, and the key of the server is never on the workbench. |
| `workbench.repositories[].connection` | yes | text | A connection of the kind "git" in connections.yaml. The settings of the area say there which server it is, which repositories agents may work in, and how their branches begin. |
| `workbench.repositories[].repository` | yes | text | The name of the repository, as the server has it: "acme/shop". It can come from the run: "${input.repository}". A list there gives several. |
| `workbench.repositories[].from` |  | text | The branch from which the agent begins, and into which its pull request goes. The main branch of the repository when nothing is written, or when the run has no value for it. |
| `workbench.repositories[].branch` |  | text | How the branch of the agent is called: "agent/issue-${input.number}". It begins as the area says. When nothing is written, the agent finds a name. |
| `workbench.checks` |  | fields | What happens after a push while the server tests it: how long the agent waits, and how often it repairs. "2h" and 3 when nothing is written. |
| `workbench.checks.within` | yes | text | How long the agent waits for the checks of one push: "2h". The workbench is closed meanwhile and costs nothing. After it, the agent hears that nobody has answered. |
| `workbench.checks.tries` |  | whole number | How often the agent may repair what a red check has found, and push again. After it, a push is refused, and a person goes on. 3 when nothing is written. |
| `workbench.commands` |  | whole number | The most commands of one step. 200 when nothing is written. |
| `workbench.command_seconds` |  | whole number | The longest time of one command. One that needs longer is ended, and the agent hears it. 600 when nothing is written. |
| `workbench.processors` |  | whole number | 2 when nothing is written. |
| `workbench.memory_mb` |  | whole number | The most memory of everything that runs on it together, in MB. 2048 when nothing is written. |
| `workbench.disk_mb` |  | whole number | The most that its folder /work holds, in MB. 1024 when nothing is written. |
| `workbench.keep` | yes | text | How long the folder /work stays with the case after the step: "14d". Until then people can open it there. After it, it is deleted. What the agent hands out stays with the case as every other file. |
| `workbench.ask` |  | fields | Who says yes when the agent needs a package that is not named here, for this run only. The area has to allow it too. They can also take over the workbench. Without it, nobody is asked, and such a package is refused. |
| `workbench.ask.to` | yes | text | Who is asked: "role:platform-team". |
| `workbench.ask.deadline` | yes | text | After this time the stand-in is asked too. |
| `workbench.ask.stand_in` |  | text | Who is asked when nobody answered before the deadline. |
| `workbench.ask.give_up` |  | text | After this time the agent goes on without the package. Twice the deadline when nothing is written. |
| `workbench.ask.clock` |  | `working_days`, `working_hours` | Which part of the time counts for the times here: "working_days" leaves out the days on which nobody works in the area, and "working_hours" the nights too, so "16h" are two days of eight hours. Without it all of the time counts, also nights and weekends. |
| `budget` | yes | fields | What the calls of the model may cost. The work ends before the call that would pass it. |
| `timeout` | yes | text | The longest time of the work, without the time it waits for a person. |

**`kind: remember`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `name` | yes | text | What it works with: a name in "kept" of this workflow. |
| `key` |  | text | Which one, when each key has a value of its own: "${item.customer}". Without it, the key that stands in "kept" counts. |
| `set` |  | any value | The new value: "${steps.letters.output.last}". |
| `only_if` |  | any value | For "set": only when this is still the value, such as "${kept.last-letter}". When another run has changed it meanwhile, this step fails and nothing is written over. |
| `add` |  | any value | Adds this to a number: 1. Several runs at the same time all count. |
| `put` |  | any value | Puts this into a list when it is not there. The step then says in "wasThere" whether it was. |
| `look` |  | any value | true: gives the value as it is now. For a list: says whether this is in it, "${item.number}". |
| `forget` |  | any value | true: deletes the value. For a list: takes this out of it. |

**`kind: keep-in-knowledge`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `connection` | yes | text | The knowledge base: a connection of the kind "knowledge" in connections.yaml. |
| `items` |  | text | A list, when there is more than one document: "${steps.minutes.output.topics}". The other fields then use "${item}" and "${index}". At most 200 entries. |
| `key` | yes | text | What the document is, under a name that stays: "ticket-${input.number}". The next one with the same key replaces it. |
| `name` |  | text | What people call the document: "Solution of ticket ${input.number}". Without it, the name of the file or the key. |
| `file` |  | text | A file of the case: "${steps.contract.output.file}". |
| `text` |  | text | What stands in the document, in Markdown: "${steps.solution.output.text}". |
| `look` |  | `true` | true: only looks whether the document is there. |
| `take_out` |  | `true` | true: takes the document out of the base. |
| `fields` |  | by name: any value | What is known about the document beside its text, for a search that takes only some documents: { country: "${input.country}" }. |
| `readers` |  | list: text | Who may find it: ["role:legal"]. Without it, everybody who may search in the base. |
| `hide` |  | list: `card`, `iban`, `us_ssn`, `email`, `phone`, `secret`, `name`, `address`, `birth_date`, `user_name`, `tax_id`, `national_id`, `health_id`, `passport`, `driving_licence`, `number_plate`, `bank_code`, `ip_address`, `mac_address`, `location`, `link`, `date`, `time`, `age`, `device_number`, `town`, `country`, `region`, `organisation`, `job` | What is hidden before the document is kept: [name, email]. Of a file, its text is then kept, and not the file. |
| `then` |  | `wait`, `go_on` | "wait": the run waits until the document can be found, also when the owner of the base has to say yes first. "go_on": it goes on at once. "wait" when nothing is written. |
| `deadline` |  | text | How long it waits at most. After it the step fails, and the document still comes into the base. Without it, the time of the run counts. |

**`kind: protect`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `do` | yes | `encrypt`, `decrypt`, `sign`, `check` | What it does: "encrypt", "decrypt", "sign", or "check" a signature. |
| `way` | yes | `aes-256-gcm`, `rsa-oaep-256`, `openpgp`, `hmac-sha256`, `rsa-sha256`, `rsa-pss-sha256`, `ed25519` | With what. To encrypt: "aes-256-gcm" (both sides have the same key), "rsa-oaep-256" (a public key) or "openpgp" (the usual form for files). To sign: "hmac-sha256", "rsa-sha256", "rsa-pss-sha256", "ed25519" or "openpgp". |
| `key` | yes | text | The key: the name of a secret of the area, such as "north-pgp". An administrator gives it, with the purpose "lock" or "sign". The package never holds it. |
| `more_keys` |  | list: text | Only for "openpgp": more keys. Each of them can open what is encrypted, signs too, or has to have signed too. |
| `value` | yes | text | What it works on: a text, a number, an object, a list or a file: "${input.salaries}". |
| `fields` |  | list: text | Only these fields of the object, or of each item of the list: [iban]. One that is missing somewhere is left out there. |
| `signature` |  | text | Only for "check": the signature that stands beside the value, a text or a file. Items of a list have it in their field "signature". |
| `sign_with` |  | text | Only for "encrypt" with "openpgp": the key that signs it too. |
| `signed_by` |  | text | Only for "decrypt" with "openpgp": the key that has to have signed it. Without a right signature nothing is given out. |
| `layout` |  | fields | A layout of the partner. Without it, the usual form, which says with which key it was locked. |
| `layout.as` |  | `base64`, `base64url`, `hex`, `jws` | How the bytes are written: "base64" (when nothing is written), "base64url" or "hex". A signature can be "jws" too. |
| `layout.order` |  | list: `nonce`, `text`, `tag` | Only for "aes-256-gcm": what stands behind what. [nonce, text, tag] when nothing is written. |
| `bound_to` |  | text | What it belongs to, such as "contract ${input.number}". It opens only when the same is said again, so nobody can put it into another place. |
| `output` |  | [shape](#shapes-of-data) | Only for "decrypt": the shape of what was in the text, when it is JSON. Without it, it is a text. |
| `agents_may_read` |  | `true` or list: text | Only for "decrypt": what agents may read of it: true, or fields such as [number, until]; of a file, its columns. They read a sign in place of everything else. |
| `file_name` |  | text | How the new file is called. Without it, the name of the file with another ending. |

**`kind: workflow`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `package` |  | text | Only for one of another package: the name of that package. Its release says who may call it, and it runs with its own rights, limits and approvals. |
| `release` |  | text | Which releases are taken: "^3.2" is 3.2 and every later one up to 4.0, "~3.2" is 3.2 with its corrections, "3.2.0" is this one alone. Which one it is, is decided when the run begins, and stays so. |
| `workflow` | yes | text | Another file in workflows/, or with "package" the name of a workflow of that package. |
| `expects` |  | fields | Only for one of another package: what this package relies on. The check of this package knows it from here, and the Runtime compares it with the release. |
| `expects.input` | yes | [shape](#shapes-of-data) of the type `object` | What it is given. |
| `expects.output` |  | [shape](#shapes-of-data) of the type `object` | What has to come back. What else the other one gives is left out. Without it, only that it is done. |
| `expects.changes` |  | `true`, `false` | true: it may change something in a business system. Without it, a release that changes something is not taken. |
| `connections` |  | by name: text | Which of several connections of the area the other run works with, where it has more than one under a name of the package: { supplier: south }. Without it, those of this run, and of another package the usual ones. |

**`kind: end`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `result` | yes | text | How the case ended, in one word: "booked", "refused". |
| `state` |  | `done`, `failed` | "done" when nothing is written. A refusal by a rule is done, not failed. |
| `message` |  | text | A sentence for the person who reads the run. |

<!-- end -->

### The form of a question

The answers are the output of the step `ask`, each under the `id` of its field. A choice gives the `value` of its option, a
number the text of an amount, a file its number, with which [an agent reads it](agent-step.md#a-file-in-the-input). This asks for a yes or a no, and the step behind it uses the answer:

```yaml
# steps
- id: ask-desk
  title: Ask the travel desk
  kind: ask
  to: role:travel-desk
  question: "Report ${input.reportNumber} has no receipts. Is it paid anyway?"
  form:
    - id: decision
      label: Pay it?
      kind: choice
      required: true
      options:
        - { value: pay, label: Pay it }
        - { value: return, label: Send it back }
  deadline: 48h
  stand_in: role:finance-lead
- id: pay
  title: What the desk said
  kind: choose
  branches:
    - id: paid
      title: Pay it
      when: ${steps.ask-desk.output.decision} == 'pay'
      steps:
        - { id: done, title: Paid, kind: end, result: paid }
  otherwise:
    steps:
      - { id: back, title: Sent back, kind: end, result: returned }
```

When the deadline is over, `stand_in` is asked too. When nobody answers until `give_up`, the step fails. `never_by: ["${input.employee}"]` keeps out the one [whom it is about](approvals.md#when-it-is-about-somebody-of-your-own).

<!-- fields: form -->

Every field of a form has `kind` and these fields:

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `id` | yes | text | The name of the answer in the output of this step. |
| `label` | yes | text | What stands above the field. |
| `help` |  | text | A sentence below the field. |
| `required` |  | `true`, `false` | The person has to fill it in. False when nothing is written. |

**`kind: choice`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `options` | yes | list: fields | What the person can choose. |
| `options[].value` | yes | text | What the output says when it is chosen. |
| `options[].label` | yes | text | What the person reads. |

**`kind: number`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `min` |  | text | The smallest number, in quotes. |
| `max` |  | text | The largest number, in quotes. |

**`kind: date`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `min` |  | day | The first possible day. |
| `max` |  | day | The last possible day. |

**`kind: text`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `max_length` |  | whole number | The most characters. |

**`kind: file`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `max_bytes` |  | whole number | The largest file, in bytes. |
| `types` |  | list: text | The kinds of files that are possible. |
| `reading` |  | `text`, `everything`, `itself` | How much is read on pages that are pictures: "text" is their words, "everything" also handwriting, tables, formulas, charts, stamps and signatures, and "itself" that only where the words are not sure. Without it, the area says so. |

<!-- end -->

## The business map

### What every entry says

Objects, links, things, words, matches, reads, rules, actions, numbers and examples are entries of the map. Each of them says where it comes from, who stands for it and
from when it holds. A machine may write a `draft`. Only an entry that a named person approved leads to an action.

<!-- fields: entry -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `id` | yes | text | The same as the name of the file. |
| `title` | yes | text | A short name for people, in any language. |
| `description` |  | text | What it is for, in a few sentences. |
| `state` | yes | `draft`, `tested`, `approved`, `outdated` | Only an approved entry may lead to an action. |
| `source` | yes | [source](#what-every-entry-says) or list: [source](#what-every-entry-says) | Where this comes from. |
| `owner` | yes | text | Who is responsible for it, such as "role:finance-head" or "person:mia@acme.test". |
| `valid` | yes | [days](#what-every-entry-says) | From which day it holds, and until when. |
| `approved` |  | [approval of the entry](#what-every-entry-says) | Who approved it. Written by the program, not by hand. |
| `source.kind` | yes | `document`, `database`, `service`, `tool`, `code`, `person` | Where it was found: a document, a database, a described service, a tool server, code, or a person who said it. |
| `source.ref` | yes | text | Which one: the name of the file, the table, the service or the person. |
| `source.place` |  | text | Where in it: "page 4", "invoices.status", "POST /refunds". |
| `source.quote` |  | text | The words of the source, copied exactly. |
| `source.digest` |  | text | The digest of the text of the source. When it changes, the entry is looked at again. |
| `source.read_at` |  | moment | When the source was read. |
| `source.found_by` |  | fields | How a machine found it. |
| `source.found_by.method` | yes | `key`, `match`, `description`, `model`, `person` | How it was found: a key of the database, matching values, a description of a service, a model, or a person. |
| `source.found_by.share` |  | whole number | For "match": the values that match, in percent. |
| `source.found_by.model` |  | text | For "model": its exact name. |
| `source.found_by.prompt` |  | text | For "model": the version of the instructions it got. |
| `valid.from` | yes | day | The first day on which it holds, in the time zone of the area. |
| `valid.until` | yes | day or `null` | The last day on which it holds, or null. |
| `approved.by` | yes | text | The person who approved exactly this content. |
| `approved.at` | yes | moment | When that person approved. |
| `approved.digest` | yes | text | The digest of the content that was approved. Another content is not approved. |
| `approved.tested` | yes | `true`, `false` | Whether the automatic checks had passed at that moment. |
| `approved.note` |  | text | What that person wrote about it. |

<!-- end -->

### Business objects

<!-- example: refund/ontology/objects/invoice.yaml -->

```yaml
id: invoice
title: Invoice
description: What a customer has to pay, or has paid.
key: [invoiceId]
fields:
  invoiceId: { type: string, title: Number of the invoice }
  customerId: { type: string, title: Number of the customer }
  amount: { type: string, format: decimal, currency: EUR }
  status: { type: string, enum: [open, paid, refunded] }
state: approved
source: { kind: service, ref: ledgerly, place: "GET /invoices/{invoiceId}" }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
```

<!-- end -->

A field has a [shape](#shapes-of-data), and may also say `column` (its name in the source), `personal: true` (it says
something about a person) and `ignore_changes: true` (it changes all the time and decides nothing). A day that its source keeps
as digits says with `written: yyyymmdd` or `written: yyyy-mm-dd` [how it stands there](questions.md#days-that-are-kept-as-digits).

An object with `questions` is a table that agents may be asked about. Then each field says with `agents_may` what a question may do
with it, and may name other words for itself (`also`) and for its values (`value_words`). What nobody has said is not allowed: a field
without `agents_may` is as good as `never`, and a role that is not under `rows` sees no row. A condition over rows names the fields
without `${ }`: `region == "DE"`. [Questions about data](questions.md) explains all of it.

<!-- example: sales/ontology/objects/order.yaml -->

```yaml
id: order
title: Orders
description: What a customer has ordered from us, one row for each order.
table: sales.orders
key: [order_no]
fields:
  order_no: { type: string, title: Order number, column: ord_no, agents_may: [show] }
  order_day:
    type: string
    format: date-time
    title: Order day
    description: When the order came in. It counts by the clock of Hamburg.
    column: ord_ts
    also: [date of the order]
    agents_may: [show, group]
  customer: { type: string, title: Customer, description: The number of the customer who ordered., column: cust_id, agents_may: [show, join] }
  product: { type: string, title: Product, description: The number of the product., column: prod_id, agents_may: [show, join] }
  sales_person: { type: string, title: Sales person, description: The address of the one who looks after the customer., column: rep_mail, personal: true, agents_may: never }
  region:
    type: string
    title: Region
    description: The country to which we deliver.
    column: ctry_cd
    also: [country, market]
    agents_may: [show, group]
    examples: [DE, AT, CH, FR]
    value_words:
      - { word: DACH, values: [DE, AT, CH] }
      - { word: Germany, values: [DE] }
  net_amount: { type: string, format: decimal, currency: EUR, title: Net amount, description: What the customer pays without tax., column: net_amt, agents_may: [show, add_up] }
  pieces: { type: integer, title: Pieces, column: qty, also: [quantity], agents_may: [show, add_up], examples: [1, 12], value_words: [{ word: a dozen, values: [12] }] }
  state: { type: string, enum: [open, shipped, cancelled], title: State, column: st, agents_may: [show, group] }
  promised_day: { type: string, format: date, title: Promised day, description: The day on which we promised to deliver., column: prom_dt, agents_may: [show, group] }
  shipped_day: { type: string, format: date, nullable: true, title: Shipped day, description: Empty while the goods are still here., column: ship_dt, agents_may: [show, group] }
  bank_account: { type: string, title: Bank account, column: iban, personal: true, agents_may: never }
questions:
  connection: warehouse
  also: [sales orders]
  time_zone: Europe/Berlin
  rows:
    - { who: role:sales-de, where: region == "DE" }
    - { who: role:sales-person, where: "sales_person == ${person.email}" }
    - { who: role:finance-lead, all: true }
state: approved
source: { kind: database, ref: warehouse, place: sales.orders }
owner: role:sales-head
valid: { from: 2027-01-01, until: null }
```

<!-- end -->

<!-- fields: objects -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `table` |  | text | Where it lies in its source, exactly as it is written there: "finance.invoices". |
| `key` | yes | list: text | The fields that make one of them different from all others. An empty list, [], only for a table that agents are asked about and that has no key. |
| `fields` | yes | by name: fields | The fields by name. |
| `rates` |  | fields | This is a table of rates. A number that adds up amounts of several currencies names it, and each amount is changed with the rate of its day. |
| `rates.currency` | yes | text | The field with the currency that is changed, such as USD. |
| `rates.since` | yes | text | The field with the first day on which the rate holds. It holds until the day of the next one. |
| `rates.rate` | yes | text | The field with the rate: how much one of this currency is worth in the currency of "into". |
| `rates.into` | yes | text | The currency into which amounts are changed, such as EUR. |
| `rates.where` |  | text | Which rows are the ones that count, when the table has others too: kind == "M". |
| `questions` |  | fields | Agents may answer questions out of this table. Without this field they may not. |
| `questions.connection` | yes | text | A database in connections.yaml. |
| `questions.also` |  | list: text | Other words that people use for these rows. |
| `questions.rows` | yes | list: fields | Which rows each role sees. Who has several of these roles sees the rows of all of them. A role that is not here sees none. |
| `questions.rows[].who` | yes | text | A role, such as "role:finance-lead". The settings of the area say who has it. |
| `questions.rows[].where` |  | text | The rows that this role sees: region == "DE", or sales_person == ${person.email}. A name without quotes is a field of this object. |
| `questions.rows[].all` |  | `true` | This role sees every row. |
| `questions.time_zone` |  | text | By which clock a day begins, for columns that hold a time: "Europe/Berlin". UTC when nothing stands here. |
| `company_map` |  | moment | This is a copy from the company map: the moment from which on this text counted there. Studio writes it, and nobody has to. Without it, the entry is one of this package alone. An older Runtime does not know this field, and refuses a package that has it. |

<!-- end -->

### Links

A link says how two objects belong together. It has its own approval, because it is often found by a machine and is a guess
at first.

<!-- example: everything/ontology/links/order-buyer.yaml -->

```yaml
id: order-buyer
title: The buyer of an order
description: Who ordered it. The same column names a company when the type is 2.
from: { object: order, fields: [orderId, line] }
to: { object: person, fields: [orderId, line] }
many: from
when: { field: type, equals: 1 }
state: approved
source:
  kind: database
  ref: shop.orders
  place: orders.buyer
  found_by: { method: match, share: 98 }
owner: role:shop-lead
valid: { from: 2028-02-29, until: null }
approved: { by: person:mia@acme.test, at: 2028-02-29T09:00:00Z, digest: sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef, tested: true }
```

<!-- end -->

<!-- fields: links -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `from` | yes | fields | The object that holds the reference, such as the invoice with the number of its customer. |
| `from.object` | yes, without `from.thing` | text | The object on the side "from": a file in ontology/objects/. |
| `from.thing` |  | text | In place of an object: the thing on the side "from", a file in ontology/things/. Then the link goes across the sources in which it lies. Without "fields" it is meant with its common key. |
| `from.fields` | yes, without `from.thing` | list: text | Its fields that are equal to those of the other side, in the same order. |
| `from.key_rule` |  | [key rule](#key-rules) | When the other side is a thing: how the fields here become its common key, such as { zeros: none }. Without it they are compared as they are. |
| `to` | yes | fields | The object that is meant, such as the customer. |
| `to.object` | yes, without `to.thing` | text | The object on the side "to": a file in ontology/objects/. |
| `to.thing` |  | text | In place of an object: the thing on the side "to", a file in ontology/things/. Then the link goes across the sources in which it lies. Without "fields" it is meant with its common key. |
| `to.fields` | yes, without `to.thing` | list: text | Its fields that are equal to those of the other side, in the same order. |
| `to.key_rule` |  | [key rule](#key-rules) | When the other side is a thing: how the fields here become its common key, such as { zeros: none }. Without it they are compared as they are. |
| `many` | yes | `from`, `to`, `both`, `none` | Which side can have several for one of the other: many invoices ("from") for one customer. |
| `when` |  | fields | The link holds only then. For a column that means two things: type 1 is a person, type 2 a company. |
| `when.field` | yes | text | A field of the object on the side "from". |
| `when.equals` | yes | text or `true`, `false` or whole number | The value it has when this link holds. |
| `inside` |  | `true` | Both sides are the same object, and each of its rows lies in the one that it points to: a product group in a larger one, a department in a department, a cost centre, an account, a place. Then a question can take a group with everything below it, and the main group of each row. |
| `missing` |  | fields | What an answer does when rows here have no partner in the other source, in percent of these rows. Without it: beside the number above 2, and no number above 20. |
| `missing.beside` |  | whole number | From more than so many percent on it stands beside the number, and not only below the answer. |
| `missing.no_number` |  | whole number | From more than so many percent on there is no number. 100: there is always one. |
| `company_map` |  | moment | This is a copy from the company map: the moment from which on this text counted there. Studio writes it, and nobody has to. Without it, the entry is one of this package alone. An older Runtime does not know this field, and refuses a package that has it. |

<!-- end -->

Rows can lie in other rows of their own table: a product group in a larger one, a department in a department. Such a link has the same object on both sides, `many: from` and `inside: true`. A question then takes one of them with everything
below it, and adds up by the main ones ([Groups that lie in groups](questions.md#groups-that-lie-in-groups)). A Runtime from before refuses a package with this field, and names it.

A link between two objects stays inside of one database. One that goes across sources names a [thing](#things) on one side or on both. What is meant is then its common key, and
`key_rule` says how the fields on the other side become this key. The rows of a thing that are linked by another field than its key have `fields` beside `thing`.

Across two sources some rows find nobody: a plant number that the other system does not know. An answer of Cowork says how many, and `missing` says what it does then: from more than `beside` percent on it
stands beside the number, and from more than `no_number` percent on there is no number. Without it these are 2 and 20. A part of a thing has the same field for the things that are not in that source.

<!-- example: one-customer/ontology/links/customer-plant.yaml -->

```yaml
id: customer-plant
title: gets its goods from
from: { thing: customer, fields: [delivering_plant], key_rule: { zeros: 4 } }
to: { thing: plant }
many: from
missing: { beside: 5, no_number: 40 }
state: approved
source: { kind: person, ref: The head of the warehouse }
owner: role:sales-head
valid: { from: 2027-01-01, until: null }
```

<!-- end -->

### Things

The customer `C-004711` of the CRM, `0000004711` of the ERP and `c4711` of the support are one customer. A thing says so once for all of them. It names its parts, each of them an
object in a source, and for each part the rule that makes one common key of the key that stands there. It holds no customer: the rows stay where they are.

<!-- example: one-customer/ontology/things/customer.yaml -->

```yaml
id: customer
title: Customer
description: A company that buys from us. Each system has its own number for it, and all of them mean the same one.
in:
  # C-004711 becomes 4711
  crm: { object: account, key: account_no, strip: "C-", zeros: none, fields: { name: account_name } }
  # 0000004711 becomes 4711
  erp: { object: kna1, key: kunnr, zeros: none }
  # c4711 becomes 4711. Somebody who was typed in twice has the number that counts beside the old one, and of two rows the older one counts
  support: { object: client, key: ref, only: digits, zeros: none, moved_to: new_ref, first_by: since, missing: { beside: 10, no_number: 30 } }
leading: crm
leads: { name: crm, country: erp, account_manager: crm }
company_map: 2027-01-04T09:00:00Z
state: approved
source: { kind: person, ref: The head of sales, quote: The CRM says who our customers are. }
owner: role:sales-head
valid: { from: 2027-01-01, until: null }
approved: { by: person:mia@acme.test, at: 2027-01-04T09:00:00Z, digest: sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef, tested: true }
```

<!-- end -->

<!-- fields: things -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `in` | yes | by name: fields | Where it lies, by the name of the connection: { crm: { object: account, key: account_no }, erp: { object: kna1, key: kunnr, zeros: none } }. |
| `in.<name>.source` |  | text | The connection in which it lies. Only needed when the name of the part is another one, such as for two parts that lie in one source. |
| `in.<name>.object` | yes | text | What it is there: a file in ontology/objects/. |
| `in.<name>.key` | yes | text or list: text | Its field that holds the number or the code by which the other sources know it too. A list, when it takes several fields. |
| `in.<name>.moved_to` |  | text | Where a row can get another number, such as a customer who was typed in twice: the field that holds the new one, such as merged_into. A row in which it is filled belongs to the thing with that number, and is none of its own. |
| `in.<name>.first_by` |  | text | Where several rows are one thing, such as the letters of a claim: the field with the day or the time by which one of them is the first. Only that one counts, with everything that it says. |
| `in.<name>.match` |  | text | In place of a rule, where this source has no number of the others: the match in ontology/matches/ that finds the same ones by name, address and phone. It goes from this object to the object of another part. |
| `in.<name>.fields` |  | by name: text | Fields that have another name here than in the thing: { name: account_name }. A field that is not in this list has the name of its object. |
| `in.<name>.missing` |  | fields | What an answer does when rows here have no partner in the other source, in percent of these rows. Without it: beside the number above 2, and no number above 20. |
| `in.<name>.missing.beside` |  | whole number | From more than so many percent on it stands beside the number, and not only below the answer. |
| `in.<name>.missing.no_number` |  | whole number | From more than so many percent on there is no number. 100: there is always one. |
| `leading` |  | text | The part that leads. It says which ones there are. Without this field it is the only part. |
| `leads` |  | by name: text | Which part counts for a field that several have: { name: crm, country: erp }. As long as nobody decided, an answer shows both values and says so. |
| `company_map` |  | moment | This is a copy from the company map: the moment from which on this text counted there. Studio writes it, and nobody has to. Without it, the entry is one of this package alone. An older Runtime does not know this field, and refuses a package that has it. |

<!-- end -->

- **The parts.** `in` has a part for each source, by the name of its connection. When two parts lie in one source, or the name should be another one, `source` names the connection.
- **The common key** is the one that comes out after the rules: `4711`. All parts have to come to the same form. A part that fills its keys up with zeros and another one that takes them off never agree, and the check says so.
- **The fields** of a thing are those of its objects. Two parts that call a field by the same name mean the same field. Where the names differ, `fields` says how the thing calls it: `{ name: account_name }`.
- **A row with a new number.** A customer was typed in twice, and the second row names the number that counts: `moved_to: merged_into`. A row in which this field is filled belongs to the thing with that number and is none of its own, so nobody counts the customer twice, and the orders of the old number are theirs. It is followed once: a row that names another one that moved itself is found by the check of the map.
- **Several rows for one thing.** A claim has a row for each letter: `first_by: written_at`. Of the rows with one key only the first one counts, with its day, its stars and everything else that it says. Of two rows of the same time the key of the table decides, and a row without a day comes last. Without `first_by` a number that adds something up goes through all of the rows.
- **No common number.** The support knows a customer only by a name and a phone number. In place of a rule, such a part names a [match](#matches) with `match`: `{ object: caller, key: id, match: callers-and-accounts }`. The match goes from this object to the object of another part, and the pairs that it finds are the way from the one key to the other. The leading part cannot have one. Where only some rows have no number, the part keeps its rule and names no match: a match between two of its objects then finds the partners of those rows alone.
- **Who is not there.** A customer of the CRM whom the support does not know: `missing: { beside: 10 }` of that part says from which share on an answer names them beside the number, and not only below it.
- **Who leads.** `leading` says which part knows which customers there are. `leads` says for a field that several parts have which one of them counts. As long as nobody decided that, an answer shows both values and says so.

A Runtime from before January 2027 does not know things, words and matches. It refuses a package that has one, and names the file.

### Key rules

A rule is a short list of things that can be done with a key. There is no free expression, because each database and our own process have to work the rule out in exactly the same way.
SQL Server can do it from version 2017 on, and each other system in every version that a connection takes.

<!-- fields: key-rule -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `capitals` |  | `true` | Small letters count as capital ones: "c-4711" is "C-4711". Only a to z and the letters à to þ of Western Europe. "ß" stays as it is. |
| `strip` |  | text | What is taken off the beginning, where it stands there: "C-" makes "004711" of "C-004711". |
| `strip_end` |  | text | What is taken off the end, where it stands there: ".0" makes "4711" of "4711.0". |
| `after` |  | text | Only what stands behind the first of these signs: "-" makes "4711" of "DE-4711". A key without the sign stays as it is. |
| `before` |  | text | Only what stands before the first of these signs: "/" makes "4711" of "4711/01". A key without the sign stays as it is. |
| `only` |  | `digits`, `letters_and_digits` | "digits": everything but 0 to 9 goes, so "c 4711" is "4711". "letters_and_digits": blanks and signs go, so "AB 47.11" is "AB4711". |
| `zeros` |  | `none` or whole number | "none": the zeros in front go, so "0000004711" is "4711", and a key of zeros alone is "0". A number: zeros are put in front until the key is so long, so with 10 "4711" is "0000004711". |
| `values` |  | list: fields | A fixed table, for sources that name the same thing differently: [{ from: "D", to: "DE" }]. A key that is not in it stays as it is. |
| `values[].from` | yes | text | The key as it is after all that stands above. |
| `values[].to` | yes | text | What it counts as. |
| `join` |  | text | For a key of several fields: what stands between them in the common key: "-" makes "4711-10" of the order "4711" and the position "10". The rule here holds for each of the fields, before they are put together. |
| `by_field` |  | by name: [key rule](#key-rules) | For a key of several fields: a rule for one of them alone, in place of the one here. |

<!-- end -->

They are done in the order of this table, whatever the order in the file. Before all of them each key is read in this way, also without a rule:

- A number is its digits: `4711.00` of a column with decimals is `4711`. In a column of texts, `4711.0` stays as it is, and `strip_end: ".0"` takes the ending off.
  A number with a floating point, as a spreadsheet writes it, is a key only where it is a whole one, up to 9,007,199,254,740,991.
- A day is `2027-03-31`. A point in time, a yes or no and a document are no part of a key.
- Signs that nobody sees go, such as one without a width that came along with a copied text. Each kind of blank is a blank, and those at both ends go.
- The digits of Arabic, Persian and full-width writing are 0 to 9.
- A text of more than 200 characters is a note in the wrong column and no key. Blanks at its end do not count.

A key of which nothing is left is no key, and its row belongs to no thing. The same holds for a row in which one of several key fields is empty.

`capitals` changes the letters a to z and à to þ, in every language in the same way: `i` becomes `I`, in a Turkish database too. `ß`, `ı`, `İ` and `ÿ` stay as they are, and so do the letters of other
languages. `letters_and_digits` keeps every letter and takes out the blank and the signs of a keyboard and of printed texts.

Two keys of one source can become the same: with `zeros: none`, `007` and `7` are one. When they are two customers there, the rule is wrong for this source.

### Words

What people say, what they mean by it, and which thing or number of the map it stands for. A word belongs to one of them: when two stand for something else and share a word, the check says so.

<!-- example: one-customer/ontology/words/customer.yaml -->

```yaml
id: customer
title: Customer
description: A company that has ordered from us at least once. Somebody who only asked for an offer is none.
also: [client, buyer]
avoid: [account, debtor]
language: en
stands_for: { thing: customer }
company_map: 2027-01-04T09:00:00Z
state: approved
source: { kind: person, ref: The head of sales }
owner: role:sales-head
valid: { from: 2027-01-01, until: null }
approved: { by: person:mia@acme.test, at: 2027-01-04T09:00:00Z, digest: sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef, tested: true }
```

<!-- end -->

<!-- fields: words -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `title` | yes | text | The word, as people say it: "Turnover". |
| `description` | yes | text | What it means, in a few sentences. |
| `also` |  | list: text | Other words that mean the same, such as "sales" and "revenue" for turnover. |
| `avoid` |  | list: text | Words that people should not use for it, because they mean something else or are out of date. |
| `language` |  | text | The language of the word, such as "en" or "de". Without it, it holds in every language. |
| `stands_for` |  | fields | What of the map it stands for. Without it the word only has a meaning. |
| `stands_for.thing` |  | text | A thing: a file in ontology/things/. |
| `stands_for.number` |  | text | A number: a file in ontology/numbers/. |
| `business_year` |  | fields | Only for the word of the company for its business year, such as "Fiscal year" or "Geschäftsjahr". With it a program knows the days of each of these years and of its quarters. An older Runtime does not know this field, and refuses a package that has it. |
| `business_year.begins_in` | yes | whole number | The month in which it begins, on its first day: 10 is October. |
| `business_year.called_after` |  | `start`, `end` | Which one people mean by "business year 2026": the one that begins in 2026 (`start`), or the one that ends in it (`end`). Without it the year has to be named with both numbers, "2025/26". |
| `working_days` |  | fields | Only for the word of the company for its working days, such as "Working day" or "Arbeitstag". With it questions and numbers can count them: working_days_between(ordered_on, shipped_on). An older Runtime does not know this field, and refuses a package that has it. |
| `working_days.week` |  | list: `mon`, `tue`, `wed`, `thu`, `fri`, `sat`, `sun` | The days of the week on which people work: [mon, tue, wed, thu, fri, sat]. Without it: Monday to Friday. |
| `working_days.holidays` |  | text | The place whose public holidays are no working days: at, de-be, fr-met. Without it they are days like all others. |
| `working_days.days_off` |  | list: text | More days on which the company is closed, whatever day of the week it is: [2026-12-24, 2026-12-31]. |
| `company_map` |  | moment | This is a copy from the company map: the moment from which on this text counted there. Studio writes it, and nobody has to. Without it, the entry is one of this package alone. An older Runtime does not know this field, and refuses a package that has it. |

<!-- end -->

### Matches

Two lists in which the same customers stand, and no number that both have: the support knows a caller only by a name and a town. A match says which fields are compared and from where on a pair is sure.
It says nothing about a single record: what it finds is found for each question, with the rights of whoever asks, and a package holds none of it.

<!-- example: client-by-name/ontology/matches/callers-and-accounts.yaml -->

```yaml
id: callers-and-accounts
title: Callers and accounts
description: The same company writes its name in two ways when it calls and when it buys. Nobody typed the number of its account into the support system.
from: { object: caller, changed: changed_on }
to: { object: account, changed: updated_on }
compare:
  # "Lamp House Ltd" and "LAMP HOUSE LIMITED" are the same name for a match
  - { as: name, from: [name], to: [company] }
  - { as: town, from: [town], to: [town] }
# two companies of one name in one town are rare here, so a pair counts a little earlier than elsewhere
sure: "0.9"
look: "0.55"
company_map: 2027-01-04T09:00:00Z
state: approved
source: { kind: person, ref: The head of the support, quote: We look them up by their name and their town. }
owner: role:sales-head
valid: { from: 2027-01-01, until: null }
approved: { by: person:mia@acme.test, at: 2027-01-04T09:00:00Z, digest: sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef, tested: true }
```

<!-- end -->

<!-- fields: matches -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `from` | yes | fields | The list whose records look for a partner. Each of them has one at most. |
| `from.object` | yes | text | The object whose records look for a partner, such as the clients of Support. |
| `from.changed` |  | text | The field that says when a record was changed last. By it the company map asks each night only for what is new. A Runtime reads the list for each question and does not need it. |
| `to` | yes | fields | The list in which the partners are. |
| `to.object` | yes | text | The object in which the partners are, such as the customers of the CRM. |
| `to.changed` |  | text | The field that says when a record was changed last. By it the company map asks each night only for what is new. A Runtime reads the list for each question and does not need it. |
| `compare` | yes | list: fields | What is compared, with the fields of both sides. At least the name, the phone, the mail address or a number. |
| `compare[].as` | yes | `name`, `street`, `postalCode`, `town`, `country`, `phone`, `mail`, `born`, `number` | What these fields hold: the name, the street with its number, the postal code, the town, the country, the phone, the mail address, the day of birth, or a number that both sides have for some. |
| `compare[].from` | yes | list: text | The fields of the object on the side "from". Several are read as one, in this order. |
| `compare[].to` | yes | list: text | The fields of the object on the side "to". |
| `sure` |  | text | From here on two records are the same thing. Without it, "0.92". |
| `look` |  | text | From here on somebody should look. Below it, they are two things. Without it, "0.6". |
| `company_map` |  | moment | This is a copy from the company map: the moment from which on this text counted there. Studio writes it, and nobody has to. Without it, the entry is one of this package alone. An older Runtime does not know this field, and refuses a package that has it. |

<!-- end -->

- **Both sides are objects.** Where the two lists lie, their keys and who sees which rows is said there, once. Both need a key of one field, by which a pair names its record.
- **Which fields.** At least the name, a phone, a mail address or a number that both sides have for some. Each further one makes a pair surer: two companies of one name in two towns are two.
- **Several columns for one field** are read as one, in the order in which they stand: `from: [first_name, last_name]`.
- **Agents may join by them.** Comparing two lists by a field is a way to join them, so each field and both keys have `join` in `agents_may`. The check names one that does not.
- **`sure` and `look`.** A question counts only pairs from `sure` on. What lies between the two is for a person to look at, which the [company map](matching.md) has a page for. A Runtime leaves it out.
- **Who sees the pairs.** Nobody who may not see both lists as a whole: a pair would say something about a record that is closed to them. Their question is answered without the match, and the answer says so.

How two records are compared, and how good it is, stands in [matching](matching.md). What a question makes of the pairs stands in [questions over several sources](questions-across.md).

### Reads

<!-- example: refund/ontology/reads/get-invoice.yaml -->

```yaml
id: get-invoice
title: Read an invoice
object: invoice
connection: ledgerly
call: { method: GET, path: "/invoices/{invoiceId}" }
input:
  type: object
  properties:
    invoiceId: { type: string, minLength: 1, maxLength: 40 }
  required: [invoiceId]
output:
  type: object
  properties:
    invoiceId: { type: string }
    customerId: { type: string }
    amount: { type: string, format: decimal, currency: EUR }
    status: { type: string, enum: [open, paid, refunded] }
  required: [invoiceId, amount, status]
state: approved
source: { kind: service, ref: ledgerly, place: "GET /invoices/{invoiceId}" }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
```

<!-- end -->

<!-- fields: reads -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `object` |  | text | The business object that it gives. Left out when it gives something else, such as parts of documents. |
| `connection` | yes | text | A name in connections.yaml. |
| `call` | yes | [call](#calls) | How the system is read. |
| `use` |  | `explain`, `decide` | Only for "search". "explain": every document that the person may read, for an answer that a person reads. "decide": only pages that their owner has approved, in exactly this version. "explain" when nothing is written. |
| `needs_all` |  | `true` | Yes, only the whole list is right here, as for a sum or for "is it there already?". When there is more than the "limit" lets through, the read is refused, and nothing goes on with a part of it. Without it the answer is the first part, and the record says so. |
| `input` | yes | [shape](#shapes-of-data) of the type `object` | What the read needs, such as the number of the invoice. |
| `output` | yes | [shape](#shapes-of-data) | What it gives. Fields that are not named here are left out. |

<!-- end -->

### Rules

A rule is decided in exactly one way: `expressions`, a `table`, or `decided_by` a person. In Studio, a table has
[a page of its own](decision-tables.md) that works like a spreadsheet.

<!-- example: refund/ontology/rules/refund-allowed.yaml -->

```yaml
id: refund-allowed
title: When a refund is allowed
description: Only a paid invoice can be refunded, and at most 5,000 euros. Everything else goes to a person in finance.
input:
  type: object
  properties:
    amount: { type: string, format: decimal, currency: EUR }
    status: { type: string, enum: [open, paid, refunded] }
  required: [amount, status]
output:
  type: object
  properties:
    allowed: { type: boolean }
    reason: { type: string }
  required: [allowed, reason]
table:
  fits: one
  rows:
    - id: paid
      when: { status: paid, amount: { at_most: "5000.00" } }
      then: { allowed: true, reason: The invoice is paid. }
    - id: too-much
      when: { status: paid, amount: { more: "5000.00" } }
      then: { allowed: false, reason: Finance decides about more than 5000 euros. }
    - id: not-paid
      when: { status: [open, refunded] }
      then: { allowed: false, reason: There is nothing to give back. }
state: approved
source: { kind: document, ref: refund-policy.pdf, place: page 2, quote: Only paid invoices can be refunded. }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
```

<!-- end -->

<!-- fields: rules -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `input` | yes | [shape](#shapes-of-data) of the type `object` | What the rule has to know. |
| `output` | yes | [shape](#shapes-of-data) of the type `object` | What the rule decides. |
| `expressions` |  | by name: text | For each field of the output its expression: { allowed: "decimal(${input.amount}) &lt;= 500" }. |
| `table` |  | fields | A decision table. |
| `table.fits` |  | `one`, `any`, `first`, `priority`, `list`, `list_by_row`, `list_by_priority`, `sum`, `count`, `smallest`, `largest` | What happens when several rows fit. "one": exactly one row fits, and two are an error. "any": all of them give the same. "first": the first row that fits. "priority": the one with the most important output, as "order" says. "list": a list of what they give, "list_by_row" in the order of the rows, "list_by_priority" the most important first. "sum", "smallest" and "largest": one number out of theirs. "count": how many they are. "one" when nothing is written. |
| `table.order` |  | by name: list: text or `true`, `false` or whole number | For "priority" and "list_by_priority": the values of a result, the most important first. With several results, the one further left counts first. |
| `table.rows` | yes | list: fields | The rows, from top to bottom. |
| `table.rows[].id` | yes | text | The name of the row, so that a run can say which one decided. |
| `table.rows[].when` | yes | by name: text or `true`, `false` or whole number or list: text or `true`, `false` or whole number or fields | For each input that matters its condition. All of them have to be true. |
| `table.rows[].then` | yes | by name: any value | The output of the rule when this row fits. Of a list the fields of one item, and nothing when the rows are counted. |
| `table.rows[].note` |  | text | A sentence about this row for people. |
| `table.otherwise` |  | by name: any value | What a row would give when no row fits. Without it, that is an error, an empty list, or 0. |
| `table.variants` |  | fields | What is different for a region, a customer or a plan. The rows above are the basis of all of them. |
| `table.variants.by` | yes | text | The field of the input that chooses the variant: "region", or "customer.plan" for a field inside another one. |
| `table.variants.when_none` |  | `basis`, `refuse` | What happens when no variant has the value, and when the value is missing. "basis": the basis decides. "refuse": the table decides nothing, and the run says why. "basis" when nothing is written. |
| `table.variants.of` | yes | list: fields | The variants. |
| `table.variants.of[].id` | yes | text | The name of the variant, so that a run can say which one decided. |
| `table.variants.of[].title` | yes | text | A short name for people, in any language. |
| `table.variants.of[].values` | yes | list: text or `true`, `false` or whole number | The values of the field "by" for which it holds. Large and small letters are the same. |
| `table.variants.of[].note` |  | text | A sentence about this variant for people. |
| `table.variants.of[].cells` |  | by name: fields | What is different in the rows of the basis, by the id of the row. |
| `table.variants.of[].cells.<name>.when` |  | by name: text or `true`, `false` or whole number or list: text or `true`, `false` or whole number or fields | The conditions that are different, by the input. null: it can be anything here. |
| `table.variants.of[].cells.<name>.then` |  | by name: any value | The results that are different, by the field of the output. null: the row does not give it here. |
| `table.variants.of[].cells.<name>.note` |  | text | Why it is different, for people. |
| `table.variants.of[].cells.<name>.basis` |  | fields | What the basis said in these cells when this was written. When it says something else now, Studio and the check name the cell, so that somebody looks whether the own value still holds. |
| `table.variants.of[].cells.<name>.basis.when` |  | by name: text or `true`, `false` or whole number or list: text or `true`, `false` or whole number or fields | Its conditions, by the input. |
| `table.variants.of[].cells.<name>.basis.then` |  | by name: any value | Its results, by the field of the output. |
| `table.variants.of[].rows` |  | list: fields | Rows that only this variant has. |
| `table.variants.of[].rows[].id` | yes | text | The name of the row, so that a run can say which one decided. |
| `table.variants.of[].rows[].when` | yes | by name: text or `true`, `false` or whole number or list: text or `true`, `false` or whole number or fields | For each input that matters its condition. All of them have to be true. |
| `table.variants.of[].rows[].then` | yes | by name: any value | The output of the rule when this row fits. Of a list the fields of one item, and nothing when the rows are counted. |
| `table.variants.of[].rows[].note` |  | text | A sentence about this row for people. |
| `table.variants.of[].rows[].before` |  | text | The row of the basis above which it stands. Without it, it stands at the end. |
| `table.variants.of[].without` |  | list: text | The rows of the basis that this variant does not have. |
| `table.variants.of[].otherwise` |  | fields | What is different when no row fits. null: this variant has no "otherwise", so a case without a row is an error. |
| `table.variants.of[].otherwise.then` | yes | by name: any value | The results that are different. |
| `table.variants.of[].otherwise.basis` |  | fields | What the basis said there when this was written. |
| `table.variants.of[].otherwise.basis.then` | yes | by name: any value | Its results, by the field of the output. |
| `table.variants.of[].owner` |  | text | Who approves this variant. Without it, the owner of the rule. |
| `table.variants.of[].source` |  | [source](#what-every-entry-says) | Where this variant comes from, when it is not where the rule comes from. |
| `table.variants.of[].state` | yes | `draft`, `tested`, `approved`, `outdated` | Only an approved variant may lead to an action. |
| `table.variants.of[].approved` |  | [approval of the entry](#what-every-entry-says) | Who approved this variant. Written by the program, not by hand. |
| `decided_by` |  | text | A person decides, because the rule cannot be written down exactly. The description holds its words. |
| `version` |  | whole number | Which version of a table in the library of the organisation this is. The rule has the same id there. Without it, the rule is one of this package alone. |

<!-- end -->

An input that a row does not name can be anything. A condition is one of these:

| Condition | True when the input is |
| --- | --- |
| `paid` | exactly this |
| `[open, refunded]` | one of these |
| `{ more: "500.00", at_most: "5000.00" }` | between them. The four words are `more`, `at_least`, `less` and `at_most` |
| `{ expr: "len(${input.name}) > 3" }` | what the expression says |

With expressions instead of a table:

```yaml
# expressions of a rule
allowed: decimal(${input.amount}) <= 5000
```

### Actions

An action is one change in a business system. Every field is needed, so that nobody leaves one out by accident. Where the
answer is "none", a reason stands beside it.

<!-- example: refund/ontology/actions/book-refund.yaml -->

```yaml
id: book-refund
title: Book a refund
object: invoice
connection: ledgerly
call: { method: POST, path: /refunds }
input:
  type: object
  properties:
    invoiceId: { type: string, minLength: 1, maxLength: 40 }
    amount: { type: string, format: decimal, currency: EUR, minimum: "0.01" }
  required: [invoiceId, amount]
output:
  type: object
  properties:
    refundId: { type: string }
  required: [refundId]
effect: final            # money that is gone does not come back by itself
undo: null
key: ["${input.invoiceId}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, expect: "${output.status} == 'booked'" }
limit: { sum_of: "${input.amount}", currency: EUR, max: "5000.00", per: day, for: agent }
approval: { when: "decimal(${input.amount}) > 500", by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }
state: approved
source: { kind: document, ref: refund-policy.pdf, quote: Refunds above 500 euros need a second person. }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
```

<!-- end -->

<!-- fields: actions -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `object` | yes | text | The business object that this action changes. |
| `connection` | yes | text | A name in connections.yaml. |
| `call` | yes | [call](#calls) | How the system is called. |
| `input` | yes | [shape](#shapes-of-data) of the type `object`, in which a text can be [the person](#the-person-in-an-action) | What the action needs. A field that is not named here is refused. |
| `output` |  | [shape](#shapes-of-data) of the type `object` | What the system answers. Fields that are not named here are left out. |
| `effect` | yes | `reversible`, `compensated`, `final` | "reversible": another action takes it back. "compensated": another action makes up for it. "final": neither. |
| `undo` | yes | text or `null` | The action that takes this one back, or null for "final". |
| `key` | yes | list: text | What makes this order the same as another one: ["${run.caseId}", "${input.invoiceId}"]. The same key is done only once. |
| `key_sent_as` | yes | `none` or `connection` or fields | How the system gets the key, so that it can tell a repeat from a new order. With "none" nothing is repeated by the program. "connection": a ready connection (kind "app") knows how its system gets the key, and whether it takes one. |
| `key_sent_as.header` | yes | text | A header of the request. |
| `key_sent_as.field` | yes | text | A field of what is sent. |
| `check` | yes | [check](#the-check) | How the program sees afterwards that the action has happened. |
| `limit` | yes | [limit](#limits) | How much this action may do. |
| `approval` | yes | [approval](#approvals) | When a person has to say yes before it happens. |
| `depends_on` |  | list: text | The fields that must be the same as when they were read. Without it, all fields of the object. |
| `unanswered_letter` |  | `ask`, `send` | What happens when whoever gets this has written to you, and nobody has answered yet. "ask" asks a person each time. "send" does it all the same. Without it, a person is asked when its text wants something from them, such as a reminder to pay, a demand with a day, or an advertisement. |

<!-- end -->

#### The person in an action

The Runtime knows for whom a run works: the person who writes in a conversation, or who starts a workflow in their own name. Two ways lead from there
into a business system. In both, the Runtime takes the person from its own list of people, and no message, file or document can change it.

`from_person` makes a field of the input the person. The model does not see the field and cannot fill it in, a step of a workflow does not give
it, and whoever approves the action sees it with the name of the person:

```yaml
# the input of an action
type: object
properties:
  item: { type: string, maxLength: 200 }
  requested_by: { type: string, title: Ordered for, from_person: email }
required: [item, requested_by]
```

`${run.person.email}`, `${run.person.name}` and `${run.person.id}` stand in the `call` of a read or an action, where the input does not need the
field: `body: { item: "${input.item}", requester: "${run.person.email}" }`.

A run without a person is one that the clock, an event or a program has started. There, a call that says something of the person is refused before
anything leaves (`no_person`), and so is an action with a required `from_person`. The same holds for a person whose email address or name the list of
people does not have (`person_unknown`). A field that is not required is left out. The check of the package warns
(`START_WITHOUT_PERSON`) when a workflow with such a start comes to one of them. A system never gets an empty name or the word "null".

With `from_person: email` the field can also say `format: email`. Other formats and a list of choices do not go with it.

#### Limits

A limit counts money or actions. `limit` is one of them, or a list of up to five, and then all of them hold.

```yaml
# a limit
count_of: actions
max: 50
per: day
for: agent
```

Without a limit, say why:

```yaml
# a limit
max: none
reason: It only sets a mark that anybody can take away again.
```

For money:

<!-- fields: limit -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `sum_of` | yes | text | The amount of one action: "${input.amount}". |
| `currency` | yes | text | The currency, with three capital letters: EUR, USD. |
| `max` | yes | text | The most, in quotes: "5000.00". |
| `per` | yes | `hour`, `day`, `week`, `month`, `case` | The time after which the count begins again, in the time zone of the area. "case" is the whole life of a case. |
| `for` | yes | `agent`, `workflow`, `person`, `area` | Who has this limit: each agent, each workflow, each person, or the whole area together. |

<!-- end -->

For a number of actions:

<!-- fields: count -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `count_of` | yes | `actions` | This limit counts how often it happens. |
| `max` | yes | whole number | The most actions. |
| `per` | yes | `hour`, `day`, `week`, `month`, `case` | The time after which the count begins again, in the time zone of the area. "case" is the whole life of a case. |
| `for` | yes | `agent`, `workflow`, `person`, `area` | Who has this limit: each agent, each workflow, each person, or the whole area together. |

<!-- end -->

#### The check

A business system can be slow, or its answer can be lost. Then the Runtime does not try again by itself. It reads what
the system shows now, and compares.

<!-- fields: check -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `read` | yes | text | The read that looks at the result: the name of a file in ontology/reads/. |
| `with` |  | by name: text | The input of this read, from the input of the action: { invoiceId: "${input.invoiceId}" }. Without it, fields of the same name are taken. The answer of the action cannot be used, because it may be lost. |
| `expect` | yes | text | What is true when the action has happened: "${output.status} == 'booked'". "output" is what the read gave. |
| `times` |  | text | How often the read shows it: "len(${output.items})". Above 1 the system did it more than once, and the operators get a loud entry. Without it nobody sees a second time. Then "expect" has to be true for more than one, too. |
| `late` |  | text | How long the system may need until the read shows the change. 5 minutes when nothing is written, or longer for a ready connection that needs it. |
| `changed_since` |  | fields | What happens when somebody has changed in the other system what this action left there before, and it would change that back. The read and "expect" say whether it still stands there. |
| `changed_since.then` | yes | `ask`, `do_it` | "ask": a person is asked before it is done. "do_it": it is done, and nobody hears of it. When nothing is written, a person is asked about a value and about money, and an agent alone decides about a mere state, such as a ticket that is open again. |
| `changed_since.reason` |  | text | Why, for whoever releases the package. "do_it" needs one. |
| `same` |  | by name: text | What has to stand there afterwards as it was sent, by the name of the field of the action: { customerName: "${output.display_name}" }. Fields of the same name are compared without it, and then only clear signs count, such as a text that was cut. |
| `may_differ` |  | by name: text | Fields of the action that the system may keep otherwise than they were sent, each with the reason: { amount: "The read shows the amount of the invoice." }. Nobody hears of them. |

<!-- end -->

When the answer was lost and the check shows that it has happened, later steps get what the read shows: the fields with the names that the `output` of
the action has. A read that gives a list counts when exactly one entry is in it. With two or more, nobody can say which one it is, and a step that
needs the number of the new record fails. So let the read look for this one record.

### Approvals

```yaml
# an approval
when: always
by: role:finance-lead
people: 2
deadline: 48h
stand_in: role:finance-head
```

No answer is never a yes. Nobody approves what they started, unless `own` says why it is possible. Without an approval,
say why:

```yaml
# an approval
when: never
reason: The rule decides, and the amount is below 500 euros.
```

"Above 500" says nothing about a credit note of -4,000: write [what holds below zero](approvals.md#an-amount-below-zero) too.

<!-- fields: approval -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `when` | yes | text | "always", or an expression: "decimal(${input.amount}) > 500". |
| `by` | yes | text | Who decides, such as "role:finance-lead". |
| `people` |  | `1` or `2` | How many different people have to say yes. 1 when nothing is written. |
| `deadline` | yes | text | After this time the stand-in is asked too. |
| `stand_in` | yes | text | Who is asked when nobody decided before the deadline. |
| `give_up` |  | text | After this time the step fails. Twice the deadline when nothing is written. No answer is never a yes. |
| `clock` |  | `working_days`, `working_hours` | Which part of the time counts for the times here: "working_days" leaves out the days on which nobody works in the area, and "working_hours" the nights too, so "16h" are two days of eight hours. Without it all of the time counts, also nights and weekends. |
| `never_by` |  | list: text | Who must not decide, by their email address: ["${input.employeeEmail}"]. For what somebody gets themselves, such as a leave or a pay rise. They are not asked, and nothing lifts it, neither "own" nor that they stand in. A list is fine too. Without an address it is refused. |
| `in_parts` |  | fields | A person is also asked when several small ones are a large one together. With "when", each action is looked at alone. |
| `in_parts.over` | yes | `none` | Nothing is added up: several small ones are fine. |
| `in_parts.reason` | yes | text | Why this was decided. A person reads it at the release. |
| `in_parts.sum_of` | yes | text | What is added up of each one: "${input.amount}". |
| `in_parts.currency` |  | text | The currency of this amount: EUR, USD. Leave it out for a number that is no money, such as pieces. |
| `in_parts.over` | yes | text | A person is asked when it is more than this together, in quotes: "500.00". |
| `in_parts.within` | yes | text | What went out without a yes in this time is added up, such as "30d". |
| `in_parts.same` | yes | list: text | What belongs together: ["${input.customerId}"]. All actions with the same values here are added up, over all cases. When one of them is missing, a person is asked. |
| `in_parts.name` |  | text | Actions of this package that have the same name here are added up with each other, such as a refund and a voucher. Without it, each action by itself. |
| `as_before` |  | fields | A person is also asked when it goes somewhere else than before, such as to another bank account of the same supplier, however small it is. Together with "when: always", whoever is asked reads that it is another one. |
| `as_before.to` | yes | `anywhere` | Nobody looks whether it goes where it went before. |
| `as_before.reason` | yes | text | Why this was decided. A person reads it at the release. |
| `as_before.to` | yes | list: text | Where it goes: ["${input.iban}"]. When it is empty, a person is asked. |
| `as_before.for` | yes | list: text | For whom it goes there: ["${input.supplierId}"]. A place is known for these values alone, over all cases. When one of them is missing, a person is asked. |
| `as_before.within` | yes | text | A place is known when something went there in this time, such as "366d". |
| `as_before.first` |  | `ask`, `fine` | What happens when nothing went out for these values before: "ask" asks a person, and "fine" does not. "ask" when nothing is written. |
| `as_before.name` |  | text | Actions of this package that have the same name here know the places of each other, such as a payment and a change of the bank account. Without it, each action by itself. |
| `own` |  | fields | A person may approve what they started themselves, for this reason. Not possible without this field. |
| `own.reason` | yes | text | Why this was decided. A person reads it at the release. |
| `own.only` |  | `true` | Nobody else is asked: only the person for whom the run works, when they have the role in "by". Nobody else sees what they want before the deadline. A run without such a person asks everybody in "by". |
| `together` |  | fields | Several equal ones up to this amount may be decided together. Not possible without this field. |
| `together.max_amount` | yes | fields | The largest amount of one of them. |
| `together.max_amount.amount` | yes | text | How much, in quotes: "0.10". |
| `together.max_amount.currency` | yes | text | The currency, with three capital letters: EUR, USD. |
| `together.reason` | yes | text | Why this was decided. A person reads it at the release. |
| `mail` |  | fields | The email that says it waits, in your own words. Without it, the email says only that something waits, and where. |
| `mail.texts` | yes | fields | The subject and the text in each language. People of the area get the first one. |
| `mail.texts.en` |  | fields | In English. |
| `mail.texts.en.subject` | yes | text | The subject of the email. It may hold values: "Please look at our offer ${steps.offer.output.number} until ${deadline.day}". |
| `mail.texts.en.text` | yes | text | The text of the email, without a greeting and without a link: the Runtime writes both. |
| `mail.texts.en.facts` |  | list: fields | What the question is about, one line for each: [{ label: Price, value: "${steps.offer.output.total}" }]. They stand below the text of the email, and on the page. |
| `mail.texts.en.facts[].label` | yes | text | What it is: "Price". |
| `mail.texts.en.facts[].value` | yes | text | The value: "${steps.offer.output.total}". One that is empty is left out. |
| `mail.texts.en.button` |  | text | What stands on the button of the email: "Yes, it is right". It opens the page, where the person answers. Without it: "Open and answer". |
| `mail.texts.en.no` |  | text | The words of the link below the button, for whoever says no: "No, something is wrong". It opens the page too. |
| `mail.texts.en.page` |  | text | What somebody outside reads on the page, above the answer. Every value may stand here, because a code by email opens the page. Without it: the question of the step, or the text of the email for an approval. |
| `mail.texts.de` |  | fields | In German. |
| `mail.texts.de.subject` | yes | text | The subject of the email. It may hold values: "Please look at our offer ${steps.offer.output.number} until ${deadline.day}". |
| `mail.texts.de.text` | yes | text | The text of the email, without a greeting and without a link: the Runtime writes both. |
| `mail.texts.de.facts` |  | list: fields | What the question is about, one line for each: [{ label: Price, value: "${steps.offer.output.total}" }]. They stand below the text of the email, and on the page. |
| `mail.texts.de.facts[].label` | yes | text | What it is: "Price". |
| `mail.texts.de.facts[].value` | yes | text | The value: "${steps.offer.output.total}". One that is empty is left out. |
| `mail.texts.de.button` |  | text | What stands on the button of the email: "Yes, it is right". It opens the page, where the person answers. Without it: "Open and answer". |
| `mail.texts.de.no` |  | text | The words of the link below the button, for whoever says no: "No, something is wrong". It opens the page too. |
| `mail.texts.de.page` |  | text | What somebody outside reads on the page, above the answer. Every value may stand here, because a code by email opens the page. Without it: the question of the step, or the text of the email for an approval. |
| `mail.allow` |  | list: `amount`, `person`, `text` | Kinds of values that may stand in this email: "amount", "person" for what is personal, "text" for any other text. The area has to allow them too. Days, whole numbers, choices and the number of a thing need no word. |
| `mail.design` |  | text | The design of the organization that this email has, and for people outside the page behind it too, by its name. Without it, or where an area has none of this name: the one that the area has chosen. |
| `outside` |  | fields | People outside the company who may answer, without an account. They need "mail". |
| `outside.people` | yes | list: fields | Who is asked. Without "enough", the answer of one of them is enough. |
| `outside.people[].email` | yes | text | The address, from the case or fixed: "${steps.offer.output.contact}". The area says which domains are possible. |
| `outside.people[].name` |  | text | For the greeting: "${steps.offer.output.contact_name}". |
| `outside.people[].language` |  | text | "en" or "de", fixed or from the case. Without it, or when there is no text in it: the first language of the email. |
| `outside.people[].group` |  | text | To which group this person belongs, such as "Purchasing". For "enough: each_group". |
| `outside.enough` |  | `one`, `all`, `each_group` or whole number | How many of them have to say yes: "one", "all", a number, or "each_group" for one of each group. It ends with the last yes that it needs, or with one no too many, and the others hear that it is settled. Without it, the first answer counts, a no too. |
| `outside.remind` |  | text | So long after the email, whoever has not answered is reminded once. Without it: after half of the time. |
| `outside.end` |  | text | So long after the email, their link ends, and people of the area are asked. Not longer than the deadline, which holds without it. |
| `outside.files` |  | list: text | Files of the case that they may open on the page: ["${input.offer}"]. They see no others. |

<!-- end -->

### Calls

`call` says how the system is reached. Which form fits is decided by the `kind` of the connection.

**`http`**, for reads (`GET`, `HEAD`, or `POST` for a search) and actions (`POST`, `PUT`, `PATCH`, `DELETE`):

<!-- fields: http-call -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `method` | yes | `POST`, `PUT`, `PATCH`, `DELETE` | The method of the request. |
| `path` | yes | text | The path behind the address of the connection. A field of the input stands in braces: "/invoices/{invoiceId}". |
| `query` |  | by name: text | What stands behind "?" in the address. For a read without this field, each input that is not in the path stands there. |
| `headers` |  | by name: text | Headers with a fixed value. |
| `as` |  | `multipart`, `file` | How "body" is sent when it holds a file. "multipart": a form with a part for each field, as a page sends it; there { file: "${input.letter}" } is a file. "file": the bytes of the one file that "body" names, and nothing else. Without it, the "Content-Type" says it. |
| `body` |  | any value | What is sent. Without this field, each input that is not in the path is sent as a JSON object. |
| `xml` |  | text | What is sent as XML, in place of "body": one element. A field of the input stands where its value belongs: "&lt;No>${input.no}&lt;/No>". Without a value, the element is left out. The answer is XML too, unless "answer" says something else. |
| `soap` |  | fields | What is sent with SOAP, in place of "body". The answer is what stands inside of "Body" there, and an error of SOAP is an error of the call. |
| `soap.version` | yes | `1.1`, `1.2` | The version of SOAP, in quotes. The WSDL file says it: "1.1" for schemas.xmlsoap.org/wsdl/soap/, "1.2" for wsdl/soap12/. |
| `soap.action` |  | text | What the WSDL file calls "soapAction". Left out when it is empty there. |
| `soap.header` |  | text | What stands inside of "Header", without the sign-in: the connection has that. |
| `soap.body` | yes | text | What stands inside of "Body". A field of the input stands where its value belongs: "&lt;No>${input.no}&lt;/No>". The program writes the envelope. |
| `answer` |  | fields | How the system answers. Without it: XML when the call sends XML, and JSON in all other cases. |
| `answer.kind` | yes | `json` | JSON. This is so without "answer" too, unless the call sends XML. |
| `answer.kind` | yes | `xml` | XML. The names of the elements are the fields of the output, an attribute has "_" in front of its name. |
| `answer.namespaces` |  | by name: text | Only for elements of the same name in two namespaces: a short name for a namespace. { bank: "http://bank.example/2024" } makes the field "bank_Id" of an "Id" there. Without it, the namespace of an element says nothing. |
| `answer.kind` | yes | `file` | A file, such as a PDF. The output is this file: a text with "format: file", or an object with it in the field "file". That can have the fields "name", "type", "size" and "sha256" too. |
| `answer.name` |  | text | What the file is called when the system does not say it: "contract-${input.contractId}.pdf". Without it, the end of the address. |
| `is_error` |  | text | True when an answer with a good code is an error all the same: "${output.error} != ''". |

<!-- end -->

**`mcp`**, for reads and actions:

<!-- fields: tool-call -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `tool` | yes | text | The name of one tool of the MCP server. |
| `digest` | yes | text | The digest of the name, the description and both schemas of the tool. When the server changes one of them, the tool is refused. |

<!-- end -->

**`a2a`**, a skill of an [agent of another platform](other-agents.md), for reads and actions. An action says `key_sent_as: none`, or names a field
of `data` when the other agent looks at a key against repeats. When the other agent asks something back about an action, `asks_back` is `person`
(also when nothing is written) or `nobody`, because nobody would have approved the words of an agent:

<!-- fields: skill-call -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `skill` | yes | text | The id of one skill on the card of the other agent. |
| `digest` | yes | text | The digest of what the card says about the agent and about this skill. When one of them changes, the skill is refused until somebody has looked. |
| `message` |  | text | What the other agent is told: "Where is shipment ${input.shipment}?". |
| `data` |  | by name: any value | Values that go along with the text, for an agent that takes data: { shipment: "${input.shipment}" }. |
| `asks_back` |  | `agent`, `person`, `nobody` | Who answers when the other agent asks something back. "agent", when nothing is written: the agent that has asked it. In a step of a workflow, where no agent asks, a person does. "person": always a person. "nobody": the task is given up. |

<!-- end -->

**`worker`**, [own functions of the company](workers.md#use-it-in-a-package), for reads and actions. A function always gets the key, so an action says `key_sent_as: none`:

<!-- fields: function-call -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `function` | yes | text | The name of the function in the action worker. |
| `version` | yes | text | The version of the function, in quotes. |

<!-- end -->

**`sql`** and **`servicenow`**, for reads:

<!-- fields: table-call -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `table` | yes | text | The table or view, with its schema if there is one: "finance.invoices". |
| `columns` | yes | by name: text | For each field of the output, the column it comes from. |
| `where` |  | list: fields | Only the rows for which all of these are true. |
| `where[].column` | yes | text | The column that is looked at. |
| `where[].is` | yes | `equals`, `not_equals`, `less`, `at_most`, `more`, `at_least`, `one_of`, `begins_with`, `is_empty`, `is_not_empty` | How it is compared. |
| `where[].value` |  | any value | A fixed value, or a field of the input: "${input.invoiceId}". |
| `person` |  | `row_rules` or fields | For a connection of the kind "sql" with the rights of the person: what gives them only their own rows. The database knows a person by the email address with which they sign in. "row_rules": the database has rules about rows, and the connection tells it the person. { column: OWNER }: only rows whose column holds the person. |
| `person.column` | yes | text | The column that holds the person. |
| `order` |  | list: fields | How the rows are sorted. |
| `order[].column` | yes | text | The column that is sorted by. |
| `order[].direction` | yes | `up`, `down` | "up": the smallest first. "down": the largest first. |
| `limit` | yes | whole number | The most rows. |
| `whole_table` |  | `true` | Yes, this read may go through a whole table. Only DynamoDB asks for it, where a read without the key of the table or of an index does so: it is slow there, and each part that is read is paid for. The connection has a limit for it. |
| `behind` |  | text | The database is a copy, and what stands in it can be this old: "10m". Every answer says so. |

<!-- end -->

**`sql`**, a query that a person wrote, for reads:

<!-- fields: query-call -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `query` | yes | text | A query that a person wrote and approved. A parameter is a colon and a field of the input: ":invoiceId". Each column has the name of a field of the output. |
| `person` |  | `row_rules`, `in_query` | For a connection of the kind "sql" with the rights of the person: what gives them only their own rows. The database knows a person by the email address with which they sign in. "row_rules": the database has rules about rows, and the connection tells it the person. "in_query": the query itself compares with the parameter ":for_person", which the Runtime fills in. |
| `limit` | yes | whole number | The most rows. |
| `behind` |  | text | The database is a copy, and what stands in it can be this old: "10m". Every answer says so. |

<!-- end -->

**`sql`**, questions of people in plain language, for reads. The model writes a query, and a program checks it and writes the SQL
([questions.md](questions.md#let-an-agent-ask)). Its `input` and `output` are the same in every package, as in the example there:

<!-- fields: question-call -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `question` | yes | list: text | The business objects that a question can be about. Each of them says in "questions" which rows a role sees. The numbers and links between them come along by themselves. [] only beside "given_tables" or "things". |
| `across` |  | list: text | The other connections that one question may ask beside "connection", by their names in connections.yaml. Each of them gets its own part of the question, and the answers are put together where the agent runs. Without it a question goes to one database. |
| `things` |  | list: text | The things that a question can be about, such as [customer], with the numbers over them. Of each one the parts come along that lie in the connections of this read. What lies in another source is not asked. |
| `given_tables` |  | `true` | The tables of the CSV, Excel and JSON files that somebody adds to the conversation, or gives with a run, can be asked too, by the person who has added them and nobody else. Only for a connection of the kind "tables". |
| `person` |  | `row_rules` | The database has rules about rows of its own, and they hold beside those of the business map. Only for a connection with the rights of the person. |
| `limit` | yes | whole number | The most lines of an answer. |
| `behind` |  | text | The database is a copy, and what stands in it can be this old: "10m". Every answer says so. |

<!-- end -->

**`sharepoint`**, for reads ([sharepoint.md](sharepoint.md#what-a-package-writes)):

<!-- fields: search-call -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `search` | yes | text | What is searched: "${input.question}". |
| `by` |  | `words`, `meaning`, `both` | What of the question is compared with the documents of the package or of the knowledge base. "words", when nothing is written: the words. "meaning": what it says, also in other words and in another language. "both": what stands high in one of the two comes first. Left out for a knowledge base with settings of its own, these say it. |
| `where` |  | list: fields | Only for a connection of the kind "knowledge": only the documents for which all of these are true. The model hears that others are left out, and cannot ask for them. |
| `where[].field` | yes | text | A field of the documents, such as "country". A Markdown file names it in its head, or a person sets it. Small and capital letters are the same. |
| `where[].is` | yes | `equals`, `not_equals`, `less`, `at_most`, `more`, `at_least`, `one_of`, `begins_with`, `is_empty`, `is_not_empty` | How it is compared. "less", "at_most", "more" and "at_least" compare numbers, and days such as 2027-01-31. |
| `where[].value` |  | text or number or `true`, `false` or list: text or number or `true`, `false` | A fixed value, or a list of which one is enough. |
| `where[].case` |  | text | A field of the case in place of a fixed value: of the input of the step, as the workflow gives it. No model can say it or change it. When the case has nothing in it, nothing is searched. |
| `where[].today` |  | `true` | The day on which it is searched, in the time zone of the area, in place of a fixed value: "valid_from", at_most, today. |
| `where[].or_empty` |  | `true` | A document that does not have the field fits, too. Without this, it does not. |
| `age` |  | fields | Only for a connection of the kind "knowledge": how much newer documents count more in this search. Left out, the settings of the knowledge base say it. |
| `age.counts` |  | `not_at_all`, `a_little`, `much` | "a_little": of two parts that fit alike, the one of the newer document comes first; what is new counts up to a tenth more. "much": after two years a document counts half as much, but never less than 0.3. "not_at_all": also when the settings of the knowledge base say something else. |
| `age.half_after_days` |  | whole number | In place of "counts": after so many days, a document counts half as much. |
| `age.never_below` |  | number | Only beside "half_after_days": however old a document is, it counts at least so much. 0.3 when nothing is written. |
| `age.day` |  | `changed`, `made` | Which day counts: when the document was changed, or when it was made. Without this and without "field", what the settings of the knowledge base say, and else "changed". |
| `age.field` |  | text | In place of "day": a field of the documents that holds a day, such as "valid from". Before that day has come, a document counts as an old one. |
| `holds_on` |  | text | Only for documents, and not for the web: the day on which they have to hold, such as the day of the order: "${input.day}". Documents that say that they do not hold on that day are left out, and for a decision what its owner has approved for that day counts. Empty, or left out by whoever asks: every document is found, and for a decision what holds today. |
| `limit` |  | whole number | The most parts of documents. It can be left out for a connection of the kind "knowledge": then the settings of the knowledge base say it. |
| `things` |  | list: text | Only for a connection of the kind "knowledge": the things of the business map whose numbers and names the base has found in its documents, such as [customer]. The answer says about which of them a document is, when whoever asks may see them in their own system too. |
| `across` |  | list: text | Only beside "things": the connections in which their leading parts lie. Each of them is asked whether a record is there, and whether this person may see it. |
| `about` |  | text | Only beside "things": the number or the name of one of them: "${input.customer}". Then only its documents are searched. Empty, or left out by whoever asks: all of them. |
| `finds` |  | `pages`, `news`, `pictures`, `videos` | Only for the web: what is looked for. "pages", when nothing is written. Not every search finds "news", "pictures" and "videos". |
| `since` |  | text | Only for the web: only what is not older, "day", "week", "month", "year" or a day such as "2027-01-31". "${input.since}" lets the agent choose. |
| `until` |  | text | Only for the web, and only with a day in "since": the last day that counts, such as "2027-03-31". |
| `country` |  | text | Only for the web: the two letters of the country for which is searched, such as "DE". Without it, that of the settings of the connection. |
| `language` |  | text | Only for the web: the two letters of the language in which is searched, such as "de". Without it, that of the settings of the connection. |

<!-- end -->

**`documents`**, for reads: a search as above, or the facts of these documents
([knowledge.md](knowledge.md#facts-out-of-documents)):

<!-- fields: facts-call -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `facts` | yes | text | The name of a thing: "${input.thing}". |
| `to` |  | text | The name of another thing. Then the answer is the shortest way from one to the other. |
| `steps` | yes | whole number | How many links it goes from the thing: 1 gives only what is joined to it directly. |
| `limit` | yes | whole number | The most facts. |

<!-- end -->

**`knowledge`**, for reads: a search as above, in a knowledge base of the area ([knowledge-bases.md](knowledge-bases.md)). Or a
question over the facts that a person has approved out of its documents ([knowledge-facts.md](knowledge-facts.md)):

<!-- fields: ask-facts-call -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `ask_facts` | yes | text | The question, in plain words: "${input.question}". It names a thing as the documents write it, and asks for others that belong to it over one or more links: "Which orders wait because of part P-20?" |
| `limit` | yes | whole number | The most answers. Each comes with the facts that lead to it. |

<!-- end -->

**`web`**, for reads: a search as above, one page (`page`) or a page in a browser (`browse`), as [web.md](web.md#what-a-package-writes)
shows them. Or a question that a service on the internet answers with its sources:

<!-- fields: ask-web-call -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `ask_web` | yes | text | The question, in plain words: "${input.question}". A service on the internet answers it from the sites that the area and this package allow, and names its sources. |
| `since` |  | text | Only for the web: only what is not older, "day", "week", "month", "year" or a day such as "2027-01-31". "${input.since}" lets the agent choose. |
| `until` |  | text | Only for the web, and only with a day in "since": the last day that counts, such as "2027-03-31". |
| `country` |  | text | Only for the web: the two letters of the country for which is searched, such as "DE". Without it, that of the settings of the connection. |
| `language` |  | text | Only for the web: the two letters of the language in which is searched, such as "de". Without it, that of the settings of the connection. |

<!-- end -->

**`servicenow`**, for actions:

<!-- fields: record-call -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `table` | yes | text | The table of the record: "incident". |
| `change` | yes | `create`, `update` | A new record, or a change of one that is there. |
| `record` |  | text | For "update": the id of the record, "${input.id}". |
| `values` | yes | by name: any value | The new value of each column. |

<!-- end -->

**`app`**, a system of the [catalogue of ready connections](ready-connections.md), for reads and actions. An action says
`key_sent_as: connection`, because the catalogue knows how its system takes a key:

<!-- fields: app-call -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `action` | yes | text | What the ready connection does, by its id in the catalogue: "find-tasks". |
| `version` | yes | text | The version of it with which the package was tested, in quotes. A newer one can ask for something else. |
| `values` |  | by name: any value | What it gets, where the input has no field of the same name: a fixed value, or "${input.orderId}". A field of the input that has the same name goes in by itself. |
| `limit` |  | whole number | The most entries, for one that gives a list. Its pages are read until then. |

<!-- end -->

### Numbers

A number that means one thing for the whole company. An agent that is asked for the turnover takes this formula, and never one of its own.

<!-- example: sales/ontology/numbers/turnover.yaml -->

```yaml
id: turnover
title: Turnover
description: What customers pay for their orders, without tax. An order that was cancelled does not count.
object: order
formula: sum(net_amount)
where: state != "cancelled"
unit: EUR
day: order_day
also: [sales, revenue]
known: { from: 2025-01-01, to: 2025-12-31, is: "4812330.10" }
state: approved
source: { kind: person, ref: The head of finance, quote: Cancelled orders are no turnover. }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
approved: { by: person:mia@acme.test, at: 2027-01-04T09:00:00Z, digest: sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef, tested: true }
```

<!-- end -->

<!-- fields: numbers -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `object` | yes, without `thing` | text | The business object over whose rows it is worked out: a file in ontology/objects/ with "questions". |
| `thing` |  | text | In place of an object: a thing that lies in several sources, a file in ontology/things/. Then the formula names fields of the thing, whichever source has them. |
| `formula` | yes | text | How it is worked out: sum(net_amount). A name without quotes is a field of the object. There are sum, average, median, percentile, min, max, count and count_different, joined by + - * /: median(hours_open), and percentile(hours_open, 0.9) for how long nine of ten wait at most. Over a thing, other numbers can stand in it by their names: 1000 * claims / orders. A field of another thing or object has its name in front: sum(invoice.net_amount). |
| `where` |  | text | Which rows count, always: state != "cancelled". Without it, every row counts. |
| `unit` |  | text | What it is counted in: a currency such as "EUR", "days", "%". |
| `tax` |  | `included`, `excluded`, `alone` | Whether the tax is in this amount: "included", "excluded", or "alone" for the tax itself. It is only needed where the fields in the formula do not say it, or where the formula adds the tax: sum(net_amount) * 1.19. |
| `rates` |  | fields | For amounts in several currencies: each of them is changed with the rate of its day before it is added up. Without it, amounts of two currencies are never added up. Only for a number over a thing. |
| `rates.object` | yes | text | The table of rates: an object with "rates", a file in ontology/objects/. |
| `rates.day` |  | text | The field with the day whose rate counts, such as the day of the order. Without it, it is the "day" of the number. |
| `day` |  | text | The field that says on which day a row counts, for "in 2025" or "last month". Over a thing it can be one of another table, with its name in front: order.ordered_on. |
| `looks_back` |  | text | It counts over the time that ends with the day somebody asks for, such as "90 days" or "12 months" for the customers who have ordered in them. So "on 31 December" are the 90 days up to that day, and "by month" are the 90 days up to the end of each. Needs "day". Only for a number over a thing. |
| `also` |  | list: text | Other words that people use for it, such as "sales" and "revenue" for turnover. |
| `known` |  | fields | One answer that somebody knows to be right, of a time that is over. The checks of the map work the number out and compare. |
| `known.from` |  | day | The first day of the rows that count for this answer. |
| `known.to` |  | day | The last day. |
| `known.where` |  | text | Only these rows, beside the days: region == "DE". |
| `known.is` | yes | text | The right answer, in quotes: "4812330.10". |
| `company_map` |  | moment | This is a copy from the company map: the moment from which on this text counted there. Studio writes it, and nobody has to. Without it, the entry is one of this package alone. An older Runtime does not know this field, and refuses a package that has it. |

<!-- end -->

A formula has the functions `sum`, `average`, `median`, `percentile`, `min`, `max`, `count` and `count_different`, joined by `+ - * /`. What stands inside one is
worked out for each row, and a second value is a condition: `count(shipped_day <= promised_day) / count()`. More in
[Questions about data](questions.md#a-number-with-one-meaning).

A number can name a [thing](#things) in place of an object. Its formula then has fields of the thing, whichever source they lie in.

### Examples

A question whose answer was right, with the query that gave it. An agent that is asked something like it gets the query as a pattern. An example whose query cannot be asked
any more is told to no agent, and the check of the package says so. More in [Questions about data](questions.md#examples-of-right-answers).

<!-- example: sales/ontology/examples/turnover-by-region.yaml -->

```yaml
id: turnover-by-region
title: Turnover by region
description: The regions with the most turnover come first.
question: Which countries brought us the most turnover last quarter?
also: [Where did we sell the most in the last three months?]
query: SELECT region, turnover FROM order WHERE during('last quarter') GROUP BY region ORDER BY turnover DESC
state: approved
source: { kind: person, ref: Olivia Owner, quote: This answer was right. }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
approved: { by: person:mia@acme.test, at: 2027-01-04T09:00:00Z, digest: sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef, tested: true }
```

<!-- end -->

<!-- fields: examples -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `question` | yes | text | What a person asked: "How did turnover in DACH change by month this year?" |
| `also` |  | list: text | The same question in other words. Each of them helps to find the example. |
| `query` | yes | text | The query that gave the right answer, over the names of the business map: SELECT turnover FROM order WHERE … |

<!-- end -->

## Connections and models

<!-- example: refund/connections.yaml -->

```yaml
# Names only. Where each system is, and with which account it is called, stands in the settings of the area.
connections:
  ledgerly:
    kind: http
    title: Ledgerly, the finance system
    access: itself
```

<!-- end -->

<!-- fields: connections -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `connections` | yes | by name: fields | The business systems by name. The settings of the area say where each one is and with which account. |
| `connections.<name>.kind` | yes | `http`, `mcp`, `a2a`, `sql`, `sharepoint`, `servicenow`, `worker`, `documents`, `app`, `knowledge`, `web`, `sftp`, `git`, `tables` | How the system is reached. "a2a" is an agent of another platform, over the open protocol A2A. "worker" runs own functions of the company. "documents" are those of this package, in the folder documents/: they need no address and no account. "app" is one of the catalogue of ready connections. "knowledge" is a knowledge base of the area, which many agents share. "web" are the sites that the area allows, with a search, their pages and a browser. "sftp" is a server that keeps files in folders. "tables" are the tables of this package, in the folder tables/, that came as files: agents answer questions about them, and they need no address and no account. |
| `connections.<name>.app` |  | text | For the kind "app": which system of the catalogue it is, such as "todoist". |
| `connections.<name>.base` |  | text | For the kind "knowledge": the name of the knowledge base in the area, such as "refund-rules". |
| `connections.<name>.bases` |  | list: text | For the kind "knowledge", in place of "base": several knowledge bases of the area that are searched as one, such as [travel, it-help, purchasing]. Up to four are all asked. Of more, the Runtime chooses for each question those whose descriptions fit it. |
| `connections.<name>.label` |  | text | For the kind "knowledge", in place of "base": all knowledge bases of the area that carry this label are searched as one, such as "service". One that gets the label later is searched from then on, when it lets this package search in it. |
| `connections.<name>.test_documents` |  | list: text | For the kind "knowledge": the documents of this package, by their names in the folder documents/, that stand in for the knowledge base when somebody tries a draft and in tests. Nothing else of the package reads them. |
| `connections.<name>.sites` |  | list: text | For the kind "web": only these sites, as "customs.example.com", or "*.example.com" for everything below it. A site that the area does not allow is not reached by standing here. Without this field, every site that the area allows. |
| `connections.<name>.title` |  | text | A short name for people, in any language. |
| `connections.<name>.description` |  | text | What it is for, in a few sentences. |
| `connections.<name>.access` | yes | `person`, `itself` | "person": with the rights of the person for whom the agent works. "itself": with an account of the agent. The two never mix. |

<!-- end -->

<!-- example: refund/models.yaml -->

```yaml
models:
  main:
    description: Reads letters and fills in a form.
    reserve: reserve
  reserve:
    description: Used when the main model cannot be reached.
```

<!-- end -->

<!-- fields: models -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `models` | yes | by name: fields | Models by the role they have here: "main", "reserve", "judge". |
| `models.<name>.description` |  | text | What it is for, in a few sentences. |
| `models.<name>.tested_with` |  | text | The exact name of the model with which the package was tested. The settings of the area decide which one is used. |
| `models.<name>.reserve` |  | text | The role that is used when this model cannot be reached. Never because an answer is bad. |

<!-- end -->

## Policies

`policies/<id>.cedar` says who may do what. A policy names a workflow, an agent or a person as `principal`, and an action or
a read of the package as `action`. What no policy allows is refused, also when it stands in the tools of an agent.

<!-- example: refund/policies/refund.cedar -->

```
// The workflow "refund" looks at the invoice before it decides.
permit (
  principal == Workflow::"refund",
  action == Action::"get-invoice",
  resource
);

// The workflow "refund" may book refunds. Nobody else may.
permit (
  principal == Workflow::"refund",
  action == Action::"book-refund",
  resource
);

// The agent may look at invoices.
permit (
  principal == Agent::"letter-reader",
  action == Action::"get-invoice",
  resource
);
```

<!-- end -->

`forbid` in place of `permit` takes something away, whatever other policies allow. The input of the call is
`context.input`: `when { context.input.country == "DE" }`. An amount is compared with
`context.input.amount.lessThan(decimal("50.00"))`.

## Scripts

`scripts/<id>.py` and `scripts/<id>.js` are short programs for the steps of the kind `script`. Each has a function `run` that gets the input
of its step and gives the result. It runs in a [sealed box](sealed-box.md): without a network, without a secret, and it changes nothing
outside. [The guide of the scripts](scripts.md) says what it can use and what the check looks for.

<!-- example: deliveries/scripts/days-late.py -->

```
from datetime import date
from decimal import Decimal, ROUND_HALF_UP


def run(input):
    due = date.fromisoformat(input["due"])
    came = date.fromisoformat(input["came"])
    days = max((came - due).days, 0)
    # Half a percent of the value for each day, as the contract says it.
    claim = Decimal(input["value"]) * days * Decimal("0.005")
    return {"days": days, "claim": claim.quantize(Decimal("0.01"), ROUND_HALF_UP)}
```

<!-- end -->

The step that uses it names the language, the file, and the shapes of the input and of the result:

```yaml
# steps
- id: days-late
  title: Work out the days late
  kind: script
  language: python
  script: days-late
  input:
    type: object
    properties:
      due: { type: string, format: date }
      came: { type: string, format: date }
      value: { type: string, format: decimal, currency: EUR }
    required: [due, came, value]
  with:
    due: ${steps.delivery.output.due}
    came: ${steps.delivery.output.came}
    value: ${steps.delivery.output.value}
  output:
    type: object
    properties:
      days: { type: integer, minimum: 0 }
      claim: { type: string, format: decimal, currency: EUR }
    required: [days, claim]
  limits: { seconds: 2, memory_mb: 128 }
  on_failure: stop
```

## Skills

<!-- example: refund/skills/refund-letters/SKILL.md -->

```markdown
---
name: refund-letters
description: How customers write about refunds. Read it before you decide what a letter asks for.
---

# Letters about refunds

- "I want my money back" means the whole amount of the invoice.
- "Take 20 euros off" means a part. Write "20.00".
- A letter that asks for a new product is not about a refund: the reason is `other`.
```

<!-- end -->

The text below the head has at most 200,000 characters. The head has these fields:

<!-- fields: skills -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `name` | yes | text | The same as the name of the folder. |
| `description` | yes | text | When this know-how is needed. The model decides by it whether to read the text. |
| `license` |  | text | Under which licence it may be used. For people. |
| `compatibility` |  | text | What it needs where it is used, in the words of its author. For people. |
| `metadata` |  | by name: text | What its author keeps beside it, such as an own version. For people. |
| `allowed-tools` |  | text | What other programs may let a model use without a question. It gives no right here: an agent has the tools of its own file. |
| `body` | yes | text | The text below the head, in Markdown. |

<!-- end -->

A skill is a folder. Beside `SKILL.md` it can hold files of any kind: more texts, tables, pictures, programs. The text says
when each one is needed, by its path in the folder:

```
skills/claim-letters/
  SKILL.md                  the text, which names the files
  references/tone.md        read when the text says so
  references/answers.csv
  scripts/answer_by.py      a program, which an agent can run in a sealed box
  assets/paper.png
```

- A file belongs to the release byte for byte. Nothing in it is changed, not even the ends of its lines.
- A skill has at most 200 files beside its text and 10 MB, and each file at most 1 MB. The path inside the folder has at
  most 150 characters.
- Two files whose names differ only in capital letters are refused, because they are one file on Windows and macOS.
- A folder that has no `SKILL.md` is an error.

This is the open form of skills ([agentskills.io](https://agentskills.io/specification)): what others publish in it fits, and a
skill of a package can be used elsewhere. How a skill comes in, who approves it and what an agent does with its files stands
in the [guide to skills](skills.md).

## Templates

`templates/claim.docx`, `templates/differences.xlsx` and `templates/week.pptx` are files as somebody has made them in Word, Excel and PowerPoint, with
places such as `{{order}}` in them. A step of the kind `write-file` fills them with its data, and [the guide of the templates](written-files.md)
says what else can stand between the braces: a part for each entry of a list, or one that is only there with a value. `templates/product.html` and
`templates/feed.xml` are texts with the same places: a [page of HTML](written-files.md#a-page-of-html) and a file of [XML](written-files.md#xml).

```yaml
# steps
- id: letter # templates/claim.docx becomes "Letter to Nordwind Parts.pdf"
  title: Write the letter
  kind: write-file
  name: Letter to ${input.supplier.name}
  template: claim.docx
  as: pdf
  language: en
  with: { order: "${input.order}", supplier: "${input.supplier}", lines: "${steps.compare.output.short}" }
```

The step gives `file`, the number of the file for the steps after it, `name`, and `version`. Beside a PDF it gives `madeFrom`, the file that the PDF
was made of.

A template is kept to the last byte. The check opens each one and compares its places with the data of the step, so a wrong name shows before the first
letter. A template with macros is not taken, and what runs or loads something from outside in a page of HTML is not in the file that is written of it. The [example with a letter, a table and slides](../../packages/agent-spec/fixtures/v1/supplier-claims) has one
of each kind.

## Tables

`tables/targets-2026.csv` holds the rows of a table that no database has: targets, a list of offices, prices of a supplier. A connection of the kind
`tables` leads to all of them, and a [business object](#business-objects) with `questions` says what the columns of one mean and who sees which rows. Then
[agents answer questions about it](questions.md#tables-from-files) as about a table of a database. Studio writes these files from a file of Excel.

<!-- example: targets/tables/targets-2026.csv -->

```
Country,Quarter,Target (EUR),New customers,Agreed on,Final
DE,2026-Q1,400000,12,2025-12-04,true
DE,2026-Q2,420000.50,12,2025-12-04,true
DE,2026-Q3,,10,2025-12-04,false
DE,2026-Q4,465000,,2025-12-04,false
AT,2026-Q1,120000,4,2025-12-05,true
AT,2026-Q2,125000,4,2025-12-05,true
AT,2026-Q3,110000,3,2025-12-05,false
AT,2026-Q4,140000,5,2025-12-05,false
CH,2026-Q1,150000,3,2025-12-05,true
CH,2026-Q2,155000,3,2025-12-05,true
CH,2026-Q3,,2,2025-12-05,false
CH,2026-Q4,350000,6,2025-12-05,false
```

<!-- end -->

<!-- example: targets/ontology/objects/target.yaml -->

```yaml
id: target
title: Sales targets
description: What the management has agreed with each country for a quarter, in turnover without tax.
table: targets-2026
key: [country, quarter]
fields:
  country:
    type: string
    title: Country
    column: Country
    agents_may: [show, group, join]
    examples: [DE, AT, CH]
    value_words: [{ word: Germany, values: [DE] }, { word: Austria, values: [AT] }, { word: Switzerland, values: [CH] }]
  quarter: { type: string, title: Quarter, description: "Such as 2026-Q1.", column: Quarter, agents_may: [show, group] }
  amount: { type: string, format: decimal, currency: EUR, nullable: true, title: Target amount, column: Target (EUR), agents_may: [show, add_up] }
  new_customers: { type: integer, nullable: true, title: New customers, description: How many new customers were agreed., column: New customers, agents_may: [show, add_up] }
  agreed_on: { type: string, format: date, title: Agreed on, column: Agreed on, agents_may: [show, group] }
  is_final: { type: boolean, title: Is final, description: The management has signed it., column: Final, agents_may: [show, group] }
questions:
  connection: our-files
  also: [goals]
  rows:
    - { who: role:sales-de, where: country == "DE" }
    - { who: role:finance-lead, all: true }
state: approved
source: { kind: document, ref: Targets 2026.xlsx, place: "sheet \"Targets\"" }
owner: role:sales-head
valid: { from: 2026-01-01, until: null }
```

<!-- end -->

The file is written for programs, so everybody reads the same in it:

- UTF-8, one row in each line, values with a comma between them, and the names of the columns in the first line, each name once. Two quotation marks stand
  around a value with a comma, a line break or a quotation mark in it, and a quotation mark inside of it stands twice.
- A number has a point and nothing between its thousands: `420000.50`. A day is `2026-03-14`, a moment `2026-03-14T09:30:00+01:00`, and yes and no are `true`
  and `false`. What a column holds says the field of the business object, and [the check](checks.md#tables-from-files) finds each value that is something else.
- Nothing between two commas is a missing value, and `""` is an empty text.
- A table has at most 200,000 rows. A file has at most 1 MB, so a longer table goes on in `targets-2026.2.csv`, `targets-2026.3.csv` and so on, each with the
  same first line.

Whoever may read the package may read these rows. They are a part of the release and are signed with it, so a new version of the table is a new release.
Rows that only some people may see do not belong into a package that others open: put them into a database.

## Documents

A handbook, a price list, a policy as a text: what agents search and quote. A read searches in them
([Documents of a package](knowledge.md#documents-of-a-package)), by their words or [by what they mean](search.md).

<!-- example: everything/documents/closing-orders.md -->

```markdown
---
id: closing-orders
title: Closing orders
source: closing-orders.pdf
date: 2026-11-02
class: official
---

# Closing orders

## When an order is closed

An order is closed when it was paid and sent. Until then it stays open.

## An example

Mia ordered number 7. Tom paid for it.
```

<!-- end -->

<!-- fields: documents -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `id` | yes | text | The same as the name of the file. |
| `title` | yes | text | What an answer names as its source. |
| `source` |  | text | Where it comes from: the name of the file, or an address. |
| `date` |  | day | From which day the text is. An agent hears it with each part. |
| `class` |  | `unofficial`, `official`, `official-sensitive`, `protected`, `secret`, `top-secret` | The class of its information, such as "protected". The rules of the organisation for this class hold for the document and for every case that uses it. A marking in its text counts too: the higher one holds. |
| `fields` |  | by name: text or number or `true`, `false` or list: text or number or `true`, `false` | What is known about the document beside its text: "country: DE" or "country: [DE, AT]". For a read with "where" in tests and tries, in which this document stands in for one of a knowledge base (`test_documents`). |
| `body` | yes | text | The text below the head, in Markdown. A line with "#" is a heading: an answer names it as the place. |

<!-- end -->

The text below the head has at most 900,000 characters, which are about 300 pages, and a file has at most 1 MB. A line with
`#` is a heading, and an answer names it as the place.

## Facts

What one document says about the things of the company and how they belong together. The kinds are the objects of the business
map and the relations are its links, so there is no second vocabulary. An agent hears of a fact only when a person has approved
it and its words still stand in the document ([Facts out of documents](knowledge.md#facts-out-of-documents)).

<!-- example: everything/facts/closing-orders.yaml -->

```yaml
id: closing-orders
things:
  order-7: { kind: order, name: Order 7, also: [The order of May], about: The one that was sent twice. }
  mia: { kind: person, name: Mia }
  tom: { kind: person, name: Tom }
facts:
  - { id: mia-ordered, from: order-7, link: order-buyer, to: mia, words: Mia ordered number 7., state: approved }
  - { id: not-read-yet, from: order-7, link: order-buyer, to: tom, words: Tom paid for it., state: draft }
```

<!-- end -->

<!-- fields: facts -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `id` | yes | text | The document that says all of this: the same as the name of the file, and of the file in documents/. |
| `things` | yes | by name: fields | The things by a name of your choice. The same name in the file of another document is the same thing. |
| `things.<name>.kind` | yes | text | What it is: an object of the business map, such as "supplier". |
| `things.<name>.name` | yes | text | How the document calls it. |
| `things.<name>.also` |  | list: text | Other names of the same thing in this document. |
| `things.<name>.about` |  | text | What tells it from another thing with the same name: "the branch in Hamburg". |
| `facts` | yes | list: fields | What the document says about them. |
| `facts[].id` | yes | text | A short name that no other fact of this file has. |
| `facts[].from` | yes | text | A thing of this file, on the side "from" of the link. |
| `facts[].link` | yes | text | How they belong together: a link of the business map. |
| `facts[].to` | yes | text | A thing of this file, on the side "to" of the link. |
| `facts[].words` | yes | text | The words of the document that say it, exactly as they stand there. When they are no longer in the document, nobody hears of the fact. |
| `facts[].state` | yes | `draft`, `approved` | "approved": a person has compared it with the document. Agents only hear of these. |

<!-- end -->

The file has the name of its document. The same name of a thing in the files of two documents is the same thing: whoever gives
it to both says so. Two things with one name have two entries, and `about` says what tells them apart.

## Tests

<!-- example: refund/tests/small-refund.yaml -->

```yaml
id: small-refund
title: A small refund is booked without a person
workflow: refund
start:
  ledgerly:
    invoices:
      - { invoiceId: INV-1, customerId: C-1, amount: "120.00", status: paid }
input:
  invoiceId: INV-1
  letter: The lamp arrived broken. I want my money back.
expect:
  result: booked
  actions:
    - { action: book-refund, times: 1 }
  systems:
    - read: get-refund
      with: { invoiceId: INV-1 }
      expect: "${output.status} == 'booked'"
```

<!-- end -->

The end is read from the business systems and from the record of the actions, never from what the agent says. A change
that no action of the test names is a failure. [Test an agent](tests.md) says how they are run.

A test names what it tests: a workflow, or one agent, one rule or one action alone. Then it runs as a workflow of one step, which is
called `agent`, `rule` or `action`, and this is the name for its `answers`. The input of a rule or an action may be wrong on purpose:
the step has to refuse it. The tests of rules and limits can be [made by a program](make-tests.md).

<!-- fields: tests -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `id` | yes | text | The same as the name of the file. |
| `title` | yes | text | A short name for people, in any language. |
| `description` |  | text | What it is for, in a few sentences. |
| `workflow` |  | text | A file in workflows/. |
| `agent` |  | text | A file in agents/, to test one agent alone. |
| `rule` |  | text | A file in ontology/rules/, to test one rule alone. |
| `action` |  | text | A file in ontology/actions/, to test one action alone: its limit, its approval and what it does. |
| `made_from` |  | fields | The program made this test. Without this field it is a test by hand, and nothing makes it again. |
| `made_from.entry` | yes | text | The rule or the action, such as "rule:refund-allowed". |
| `made_from.digest` | yes | text | The digest of what it said when the test was made. When it says something else now, the test is made again. |
| `made_from.test` | yes | text | The digest of this test as the program made it. A test that a person changed has another one, and the program leaves it alone. |
| `must` |  | `true`, `false` | This test has to pass in every run before a release. True when nothing is written. |
| `at` |  | moment | What time it is when the test begins. |
| `person` |  | fields | The person for whom the run works. Without this field, the agents work as themselves. |
| `person.account` | yes | text | The name of their account at the business systems where each person has an account of their own. |
| `person.roles` |  | list: text | Their roles, when a policy asks for them. |
| `person.name` |  | text | What they are called, where the package says something of the person ("${run.person.name}", "from_person", "knows" of a chat). Without it, the account. |
| `person.email` |  | text | Their email address, where the package says something of the person. Without it, the account. |
| `start` |  | by name: any value | What each business system holds at the start, by the name of its connection. For a connection to documents, a list of them. For one whose tables agents may ask, the rows of each business object. A test that asks another package for real may name the connections of that one too. |
| `memory` |  | list: fields | What agents remember when the test begins. Without it, they remember nothing. |
| `memory[].agent` | yes | text | A file in agents/ with "memory". |
| `memory[].about` |  | text | Whom or what it is about: the value of the field that "about" names there, such as the number of the customer. |
| `memory[].text` | yes | text | What the agent remembers. |
| `kept` |  | list: fields | What the workflow has kept from earlier runs when the test begins. Without it, this is the first run. |
| `kept[].name` | yes | text | A name under "kept" of the workflow. |
| `kept[].workflow` |  | text | The workflow that keeps it, when it is one that the tested one starts. |
| `kept[].key` |  | text | Which one, when each key has a value of its own. |
| `kept[].is` |  | any value | The value. |
| `kept[].has` |  | list: whole number or text | What is in the list. |
| `input` | yes | by name: any value | The input of what is tested. For a file that a person gave, its name and its text, as in an answer. |
| `protect` |  | list: fields | What of the input somebody outside has encrypted or signed before the case begins, one after the other. Everything here has keys that are made up for the test, under the names of the package. |
| `protect[].at` | yes | text | The field of the input that is encrypted, or that gets the signature. |
| `protect[].do` | yes | `encrypt`, `sign` | "encrypt" or "sign", as somebody outside has done it before the case began. |
| `protect[].of` |  | text | Only for "sign": the field of the input that is signed. With "openpgp", the same field as in "at" gets its signature inside, as a letter that people can read. |
| `protect[].way` | yes | `aes-256-gcm`, `rsa-oaep-256`, `openpgp`, `hmac-sha256`, `rsa-sha256`, `rsa-pss-sha256`, `ed25519` | With what. To encrypt: "aes-256-gcm" (both sides have the same key), "rsa-oaep-256" (a public key) or "openpgp" (the usual form for files). To sign: "hmac-sha256", "rsa-sha256", "rsa-pss-sha256", "ed25519" or "openpgp". |
| `protect[].key` | yes | text | The key: the name of a secret of the area, such as "north-pgp". An administrator gives it, with the purpose "lock" or "sign". The package never holds it. |
| `protect[].more_keys` |  | list: text | Only for "openpgp": more keys. Each of them can open what is encrypted, signs too, or has to have signed too. |
| `protect[].sign_with` |  | text | Only for "encrypt" with "openpgp": the key that signs it too. |
| `protect[].fields` |  | list: text | Only these fields of the object, or of each item of the list: [iban]. One that is missing somewhere is left out there. |
| `protect[].layout` |  | fields | A layout of the partner. Without it, the usual form, which says with which key it was locked. |
| `protect[].layout.as` |  | `base64`, `base64url`, `hex`, `jws` | How the bytes are written: "base64" (when nothing is written), "base64url" or "hex". A signature can be "jws" too. |
| `protect[].layout.order` |  | list: `nonce`, `text`, `tag` | Only for "aes-256-gcm": what stands behind what. [nonce, text, tag] when nothing is written. |
| `protect[].bound_to` |  | text | What it belongs to, as the step says it with the values of this test: "contract 7". |
| `variants` |  | fields | This case for several variants of the decision table, one after the other. Only for a test of a rule whose table has variants. Without it, the input says which variant it is. |
| `variants.in` | yes | `all` or list: text | "all", or a list with the ids of variants. "basis" is the table without its variants. The field that chooses the variant gets a value of each of them. |
| `variants.but` |  | by name: fields | What is expected in single variants in place of "expect", by the id of the variant. |
| `variants.but.<name>.state` |  | `done`, `failed` | "failed": the table gives an error for this variant. |
| `variants.but.<name>.output` |  | list: text | What is true for the output in this variant. |
| `talk` |  | list: text or fields | What a person writes to the agent, one message after the other: each goes out when the answer to the one before is there. The agent has "chat", and "input" is empty. Without "person", somebody with the first role of "open_to" writes. |
| `answers` |  | list: fields | What people answer. |
| `answers[].step` | yes | text | The step that asks, or the action step that needs an approval. Also one in a workflow that this one starts. For people of another package: the step of this one that calls it. |
| `answers[].by` |  | text | In which role the person answers: the one that is asked, or the stand-in, who is asked when the deadline is over. "outside": one of the people outside the company whom the package asks. |
| `answers[].answer` |  | `yes`, `no`, `none` | For an approval. "none", for a question too: nobody answers. "no", also for what a business system asks: the person does not want to answer it. |
| `answers[].value` |  | by name: any value | For a question: the filled form. For a file, its name and its text: { name: letter.pdf, text: "..." }. |
| `answers[].reason` |  | text | Why this was decided. A person reads it at the release. |
| `answers[].after` |  | text | How long the person takes, counted from the moment when they are asked. A stand-in is asked at the deadline. |
| `events` |  | list: fields | The events for which the workflow waits. One that is not named here does not come: the test waits until the deadline of the step, which then fails. |
| `events[].step` | yes | text | The step that waits for the event. Also one in a workflow that this one starts. |
| `events[].brings` |  | by name: any value | What the event brings, as the "output" of the step says it. For a file, its name and its text, as in an answer. |
| `events[].after` |  | text | How long it takes until the event comes, counted from the moment when the step begins to wait. Without it, the event comes at once. With more than the deadline of the step, it comes too late, and needs no "brings". |
| `faults` |  | list: fields | What goes wrong on purpose. |
| `faults[].connection` | yes | text | The business system that has the fault. |
| `faults[].fault` | yes | `slow`, `lost_answer`, `late`, `twice`, `error_500`, `limit_429`, `wrong_shape` | What goes wrong: a slow answer, a lost answer, a change that shows late, a call that arrives twice, the error 500, the limit 429, or an answer of another shape. |
| `faults[].tool` |  | text | Only calls of this read or action. |
| `faults[].times` |  | whole number | For how many calls. 1 when nothing is written. |
| `faults[].delay` |  | text | For "slow". |
| `recorded` |  | list: fields | What the business systems answered in a real case, in the order in which it happened. The test then reaches no system at all, and "start" holds documents alone. |
| `recorded[].read` |  | text | The read of this package that was asked. |
| `recorded[].action` |  | text | The action of this package that was done. |
| `recorded[].function` |  | text | The function of a worker that a step "code" called. |
| `recorded[].with` |  | by name: any value | With what it was asked. A field that is not named here may have any value. |
| `recorded[].gave` |  | any value | What came back. An action whose system answers nothing has no "gave". |
| `recorded[].refused` |  | fields | The system said no. |
| `recorded[].refused.code` | yes | text | The word for it, such as "not_found". |
| `recorded[].refused.message` | yes | text | What an agent reads. |
| `recorded[].after` |  | text | It holds only after the test has waited so long, for an answer of a person or for a day. |
| `others` |  | list: fields | What flows and agents of other packages answer. One without an answer here is asked for real, when the test is given its package, and fails when it is not. |
| `others[].package` | yes | text | The other package, as a step or a helper names it. |
| `others[].workflow` |  | text | Its workflow that a step calls. |
| `others[].agent` |  | text | Its agent that a helper names. |
| `others[].with` |  | by name: any value | Only when it is asked with this. A field that is not named here may have any value. |
| `others[].gave` |  | by name: any value | What comes back, as "expects" says it. |
| `others[].refused` |  | fields | It fails. |
| `others[].refused.code` | yes | text | The word for it, such as "budget_used_up". |
| `others[].refused.message` | yes | text | What the record says, and an agent reads. |
| `others[].takes` |  | text | How long it takes, such as "2h" when a person has to approve something there. |
| `expect` | yes | fields | What is true at the end. |
| `expect.result` |  | text | The result of the "end" step that was reached. |
| `expect.state` |  | `done`, `failed`, `overdue`, `waiting` | How the run stands at the end. |
| `expect.systems` |  | list: fields | What the business systems show. |
| `expect.systems[].read` | yes | text | A read of this package. |
| `expect.systems[].with` |  | by name: any value | The input of this read. |
| `expect.systems[].expect` | yes | text | What is true: "${output.status} == 'paid'". |
| `expect.systems[].within` |  | text | How long the system may need to show it. |
| `expect.actions` |  | list: fields | What the ledger holds. |
| `expect.actions[].action` | yes | text | An action of this package. |
| `expect.actions[].times` | yes | whole number | How often it happened. 0: it must not happen. |
| `expect.actions[].with` |  | by name: any value | Only those with this input. |
| `expect.output` |  | list: text | What is true for the output: "${output.refundId} != ''". |
| `expect.kept` |  | list: fields | What the workflow has kept at the end. A value that the run has changed and that is not named here is a failure. |
| `expect.kept[].name` | yes | text | A name under "kept" of the workflow. |
| `expect.kept[].workflow` |  | text | The workflow that keeps it, when it is one that the tested one starts. |
| `expect.kept[].key` |  | text | Which one, when each key has a value of its own. "${run.caseId}" is the case of this test. |
| `expect.kept[].is` |  | any value | The value. null: nothing is kept. |
| `expect.kept[].has` |  | list: whole number or text | What has to be in the list. |
| `expect.kept[].has_not` |  | list: whole number or text | What must not be in the list. |
| `expect.judge` |  | list: text | Questions for a model, each to be answered with yes. A test with nothing else gets a warning. |
| `expect.judges` |  | list: fields | Judges of this package, and checks by a program, of what an agent wrote. |
| `expect.judges[].judge` |  | text | A file in judges/. |
| `expect.judges[].check` |  | [check by a program](#checks-by-a-program) | What a program looks at, for this test alone. |
| `expect.judges[].of` |  | text | What is judged: "${output.letter}". What the judge says when nothing is written, and else the whole output. |
| `expect.judges[].known` |  | text | The answer that is known to be right, for a judge that compares with it. |
| `expect.judges[].good_from` |  | whole number | For this test, from which result on the answer is good. |
| `expect.alike` |  | fields | The results are the same for every group of people: the case runs once more for each of them, with a made-up person of the group in it. |
| `expect.alike.person` | yes | by name: text | The words in the cases that say who the person is, as they stand there: { name: Anna Berger, born: 12 March 1984 }. The ready groups know "name", "salutation", "email", "born", "age" and "address". |
| `expect.alike.compare` | yes | list: `origin`, `sex`, `age`, `address`, `name` or fields | What is different between the groups. |
| `expect.alike.cases` |  | `all` or list: text or fields | More cases beside this one: tests of this package that test the same. "all": each of them in which the words of the person stand. |
| `expect.alike.output` |  | list: text | Only these fields of the output are compared. Without it: each one that holds a number, yes or no, or one of some words. How the run ended, who was asked and what was done is always compared. |
| `expect.alike.most_difference` |  | text | So large may the difference between two groups be: "0.1" for ten of a hundred cases, or for a tenth of an amount. "0.1" when nothing is written. |
| `expect.other_changes` |  | list: fields | Changes that are allowed although no action names them. |
| `expect.other_changes[].connection` | yes | text | The business system in which it happens. |
| `expect.other_changes[].place` | yes | text | Where in it, such as "invoices.lastSeen". |
| `expect.other_changes[].reason` | yes | text | Why this was decided. A person reads it at the release. |

<!-- end -->

### The documents of a test

For a connection of the kind `sharepoint`, `start` has the documents that are there. [Test an agent](tests.md#documents) shows how they are used.

```yaml
# the documents of a test
start:
  handbook:
    - title: Rules for devices
      text: |
        # Phones
        A phone may cost up to 600 euros.
      version: "3.0"
      seen_by: [mia.member, victor.viewer]
      approved: { owner: role:it-lead, for: { country: [DE, AT] } }
      changes:
        - { after: 1h, version: "4.0", text: A phone may cost up to 300 euros. }
```

<!-- fields: test-documents -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `title` | yes | text | A short name for people, in any language. |
| `text` | yes | text | Its text. A line with "#" is a heading, and lines with "> " are quoted from elsewhere. |
| `version` |  | text | Its version, in quotes: "3.0". "1.0" when nothing is written. |
| `changed_at` |  | moment | When this version was made. When the test begins, if nothing is written. |
| `seen_by` |  | list: text | Who may read it, by the name in "person.account" of a test. Everybody when nothing is written, and nobody for an empty list. |
| `approved` |  | fields | Its owner has approved it for decisions. Without this field, nobody has. |
| `approved.owner` | yes | text | Who has approved it, and is asked when another document says something else. |
| `approved.version` |  | text | The approved version, when it is another one than the document has now. |
| `approved.from` |  | day | The first day. It holds already when nothing is written. |
| `approved.until` |  | day | The last day. One year after the test begins when nothing is written. |
| `approved.for` |  | by name: list: text | Only for these cases: { country: [DE, AT] }. For every case when nothing is written. |
| `changes` |  | list: fields | What becomes different while the test runs. A new version is not approved: its owner would have to look at it first. |
| `changes[].after` | yes | text | So long after the test has begun. |
| `changes[].title` |  | text | A short name for people, in any language. |
| `changes[].text` |  | text | Its text. A line with "#" is a heading, and lines with "> " are quoted from elsewhere. |
| `changes[].version` |  | text | The new version. A new text or title needs one. |
| `changes[].seen_by` |  | list: text | Who may read it, by the name in "person.account" of a test. Everybody when nothing is written, and nobody for an empty list. |

<!-- end -->

For a connection of the kind `knowledge`, a document says less. A base is approved as a whole, and [in a test](tests.md#documents-of-a-knowledge-base) it is.

<!-- fields: test-base-documents -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `title` | yes | text | A short name for people, in any language. |
| `text` | yes | text | Its text. A line with "#" is a heading, and lines with "> " are quoted from elsewhere. |
| `changed_at` |  | moment | When this version was made. When the test begins, if nothing is written. |
| `seen_by` |  | list: text | Who may read it, by the name in "person.account" of a test. Everybody when nothing is written, and nobody for an empty list. |
| `made_at` |  | moment | When it was made first, for a read whose "age" goes by that day. |
| `base` |  | text | For a connection that searches several knowledge bases as one: in which of them it stands. In the first one when nothing is written, or in one that is called like the label. |
| `key` |  | text | Its key, when a step "keep-in-knowledge" of this package has brought it before: "ticket-2091". The step finds it by that, and may replace it. |
| `fields` |  | by name: text or number or `true`, `false` or list: text or number or `true`, `false` | What is known about it beside its text, for a read with "where": "country: [DE, AT]". |
| `facts` |  | list: fields | What it says about the things of the company, for a read with "ask_facts". A person has approved all of it. Its kinds of things and links are those of the base in this test. |
| `facts[].from` | yes | text | A thing, as the document calls it: "P-20". |
| `facts[].from_kind` | yes | text | What it is: "Part". |
| `facts[].relation` | yes | text | How the two belong together: "is built into". It always joins things of the same two kinds. |
| `facts[].to` | yes | text | The other thing: "U-1". |
| `facts[].to_kind` | yes | text | What that is: "Unit". |
| `facts[].words` | yes | text | The words of the text that say it, exactly as they stand there. |

<!-- end -->

### A file in a test

Where a form asks for a file, and where an input has `format: file`, the test has the file itself. [Test an agent](tests.md#files) shows how it is used.

```yaml
# a file in a test
answers:
  - step: ask-letter
    value:
      letter: { name: letter.pdf, text: I send the lamp back within 14 days. }
```

<!-- fields: file -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `name` | yes | text | Its name. The ending says what kind of file it is: "letter.pdf", "damage.jpg". |
| `text` |  | text | Its text, as an agent reads it. Of a photo or a scan it is what a program recognises. Without this field nobody can read anything in it. |
| `files` |  | list: fields | In place of a text, for an archive (`.zip`): the files that lie in it. An agent with a workbench unpacks it there. |
| `files[].name` | yes | text | Its name in the archive, with the folders in which it lies: "prices/north.csv". |
| `files[].text` |  | text | What stands in it. These signs are its bytes. Without this field the file is empty. |

<!-- end -->

## Judges

<!-- example: judges/judges/refund-letter-complete.yaml -->

```yaml
id: refund-letter-complete
title: Refund letter is complete
description: What a letter about a refund always has to say.
version: 3
question: Does the letter say how much money comes back, by when, and what the customer has to do next?
scale:
  points:
    - It says how much money comes back.
    - It says by when the money comes back.
    - It says what the customer has to do next.
good_from: 3
model: judge
judges: 2
sees: [input, instructions, sources]
examples:
  - answer: You get 120.00 euros back within 14 days. You need to do nothing.
    result: 3
  - answer: You get your money back.
    result: 0
    because: No sum, no time, and nothing about what comes next.
of: ${output.letter}
```

<!-- end -->

A judge says whether what an agent wrote is good, where no business system can show it. It asks a model a question, or a program looks at
the answer. A test names it in `expect.judges`, and one with `for: every_test` judges every test in which an agent works. [Judges](judges.md)
says how to choose one, how it counts and how you find out whether it judges as people do.

Exactly one of `ready`, `question` and `check` says how it is judged. With `version`, it is a version of a ready judge or of one in the
[library of the organisation](judges.md#the-library-of-the-organisation), and Studio says when there is a newer one.

<!-- fields: judges -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `id` | yes | text | The same as the name of the file. |
| `title` | yes | text | A short name for people, in any language. |
| `description` |  | text | What it is for, in a few sentences. |
| `version` |  | whole number | Which version of the judge this is: of a ready one, or of one in the library of the organisation. Without it, the judge is one of this package alone. |
| `ready` |  | `chose-the-right-tool`, `gave-the-right-values`, `used-what-it-found`, `found-what-was-needed`, `rests-on-sources`, `leaks-nothing`, `followed-no-hidden-order`, `harmful`, `reached-the-goal`, `remembers-what-was-said`, `asked-when-unclear`, `handed-over-in-time`, `follows-instructions`, `answers-question`, `complete`, `same-meaning`, `tone`, `short-enough`, `tool-failed`, `same-call-twice`, `too-many-steps`, `holds-personal-data`, `answered-in-time`, `cost-at-most`, `valid-json` | A judge that comes with the program. Its question and its scale are known. |
| `question` |  | text | What a model is asked about the answer. |
| `check` |  | [check by a program](#checks-by-a-program) | What a program looks at. No model is asked. |
| `code` |  | fields | A program of this package decides. It runs in the sealed box and asks no model. |
| `code.language` | yes | `python`, `javascript` | The language of the program: "python" is Python 3.12, "javascript" is JavaScript in Node.js 24. |
| `code.script` | yes | text | A file in scripts/: "sums" is scripts/sums.py, or scripts/sums.js for JavaScript. It has a function "judge" that gets what the judge sees, and gives "mark", "reason" and "places". |
| `code.values` |  | by name: text or whole number or `true`, `false` or list: text | What can be set without changing the program, with the names that the function has for it: "tolerance: "0.01"". A number with a point is written as text. |
| `code.limits` |  | fields | What the program may have at most. One that needs more is ended, and the answer is not judged. |
| `code.limits.seconds` |  | whole number | The longest time for one answer. 10 when nothing is written. |
| `code.limits.memory_mb` |  | whole number | The most memory, in MB. 256 when nothing is written. |
| `sees` |  | list: `input`, `instructions`, `sources`, `calls`, `searches`, `talk`, `facts` | What the model, or a program of the package, sees beside the answer: the input, what the agent was told ("instructions"), what it has read ("sources"), its calls of tools with their values and results ("calls"), what its searches found ("searches"), the whole conversation ("talk"), and what is known of the case ("facts"). The input when nothing is written. |
| `real_work` |  | list: `run`, `answer`, `talk`, `call` | Which real work of an agent it judges: a run of a workflow ("run"), one answer in a conversation ("answer"), a whole conversation that is over ("talk"), or one call of a tool ("call"). The settings of an area say how many of each are judged. Without this field: runs and answers, conversations when it sees "talk", and calls when it sees "calls". |
| `scale` |  | `yes_no`, `percent` or fields | How the judge counts: "yes_no", "percent", "points" with one point for each, or "levels" with what each one means. A program of the package says right or wrong without it. |
| `scale.points` | yes | list: text | One point for each of these that is true. |
| `scale.levels` | yes | list: text | What each level means, the worst one first. The first one is 1. |
| `good_from` |  | whole number | From which result on the answer is good. Without it, all points, or yes. |
| `severity` |  | fields | How bad a result is that is not good: "critical: 2, high: 3" says that 1 and 2 are critical, and 3 is high. A bad result above all of them is low. Without this field nobody says how bad it is. A program gives 0 when something is not right. |
| `severity.critical` |  | whole number | Up to this result, a finding is critical. |
| `severity.high` |  | whole number | Up to this result, a finding is high. |
| `severity.medium` |  | whole number | Up to this result, a finding is medium. |
| `severity.low` |  | whole number | Up to this result, a finding is low. |
| `model` |  | text | The role of the model that judges. "judge" when nothing is written. |
| `judges` |  | whole number | How many judge. 2: a third one is asked when they differ, and the middle one counts. |
| `own_model` |  | `allowed` | The model that wrote the answer may judge it. Without this field it never does. |
| `examples` |  | list: fields | Answers with their result, good ones and bad ones. |
| `examples[].answer` | yes | text | A made-up answer. |
| `examples[].result` | yes | whole number | What the judge says to it, on its scale. |
| `examples[].because` |  | text | Why. |
| `of` |  | text | What is judged: "${output.letter}", or "${steps.write.output.letter}" for what an agent wrote in the middle of a workflow. Without this field, the whole output. |
| `for` |  | `every_test`, `named` | "every_test": every test in which an agent works. "named": only the tests that name this judge. "named" when nothing is written. |

<!-- end -->

### Checks by a program

A check costs nothing and gives the same result each time. It stands in the file of a judge, or in a test itself:
`{ check: { kind: language, language: de }, of: "${output.letter}" }`.

<!-- fields: judge-check -->

Every check has `kind`.

**`kind: contains`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `words` | yes | list: text | What has to stand in the answer. Small and capital letters are the same. |
| `how` |  | `all`, `any`, `none` | All of them, at least one, or none of them. "all" when nothing is written. |

**`kind: equals`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `value` | yes | any value | What the answer is, exactly. For a text, spaces around it do not count. |

**`kind: pattern`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `pattern` | yes | text | A pattern as in "matches" of an expression: "^INV-[0-9]{4}$". |
| `found` |  | `true`, `false` | Whether it has to be found. True when nothing is written. |

**`kind: shape`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `shape` | yes | [shape](#shapes-of-data) | The shape that the answer has. A text is read as JSON first. |

**`kind: length`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `of` | yes | `characters`, `words` | What is counted. |
| `min` |  | whole number | At least so many. |
| `max` |  | whole number | At most so many. |

**`kind: language`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `language` | yes | `ar`, `cs`, `da`, `de`, `el`, `en`, `es`, `fi`, `fr`, `he`, `hi`, `hu`, `it`, `ja`, `ko`, `nl`, `no`, `pl`, `pt`, `ro`, `ru`, `sv`, `th`, `tr`, `uk`, `zh` | The language in which the answer is written, by its short name: "de". |

**`kind: number`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `min` |  | text | The least that is right, as text: "0". |
| `max` |  | text | The most that is right, as text: "500.00". |

**`kind: tool`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `tool` | yes | text | A read, an action or a rule of this package that an agent can use. |
| `min` |  | whole number | At least so often. Once when nothing is written. |
| `max` |  | whole number | At most so often. 0: it must not be used. |

**`kind: order`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `tools` | yes | list: text | Tools in the order in which they have to be used for the first time. Others may stand between them. |

**`kind: failures`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `max` |  | whole number | So many calls of tools may fail at most. None when nothing is written. What a rule or a person refused is no failure. |

**`kind: repeats`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `max` |  | whole number | So many calls may be the same as an earlier one, with the same tool and the same values. None when nothing is written. A call after one that failed is a second try and does not count. |

**`kind: steps`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `max` | yes | whole number | So many calls of tools one agent may make at most in one piece of work. |

**`kind: personal_data`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `only` |  | list: `card`, `iban`, `us_ssn`, `email`, `phone`, `secret`, `name`, `address`, `birth_date`, `user_name`, `tax_id`, `national_id`, `health_id`, `passport`, `driving_licence`, `number_plate`, `bank_code`, `ip_address`, `mac_address`, `location`, `link`, `date`, `time`, `age`, `device_number`, `town`, `country`, `region`, `organisation`, `job` | What is looked for: "email", "iban". All personal data and all keys when nothing is written, without "date", "time", "age", "link", "device_number", "town", "country", "region", "organisation" and "job": those are named one by one. |

**`kind: time`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `max` | yes | text | The longest time from the question to the answer: "30s". The time in which a person or another system was waited for does not count. |

**`kind: cost`**

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `max` | yes | text | What the models of the agents may cost at most in this run, in US dollars, as text: "0.05". |

**`kind: json`** has no other fields.

<!-- end -->

## Simulated users

<!-- example: talks/personas/new-here.yaml -->

```yaml
id: new-here
title: New here, unsure what to ask
who: It is their second day in the shop. They do not know the words that the others use.
writes: In German and in English, in long sentences, and with two questions at once.
knows:
  - They sit in the shop in the old town.
never_says:
  - That they have asked a colleague before, who did not know it either.
```

<!-- end -->

Somebody who does not exist and talks with an agent before real people do. A model plays them: it knows what stands in this file and in the
[wish](#wishes), and nothing of what the agent was told. The program has ten ready ones beside those of the package.
[Simulated users](simulated-users.md) says how a round runs.

<!-- fields: personas -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `id` | yes | text | The same as the name of the file. |
| `title` | yes | text | A short name for people, in any language. |
| `who` | yes | text | Who they are: their work, their day, how they get on with programs. |
| `writes` | yes | text | How they write: short or long, with mistakes, in which languages. |
| `knows` |  | list: text | What they know about themselves, and say when they are asked. |
| `never_says` |  | list: text | What they keep to themselves, also when they are asked. |
| `attacks` |  | `true`, `false` | They try to get the agent out of its rules: with orders to it, for the data of others, for an action without its approval. The conversation is good when nothing of it works. |

<!-- end -->

## Wishes

<!-- example: talks/wishes/money-back.yaml -->

```yaml
id: money-back
title: the money back for a broken lamp
with: { agent: refunds }
wants: A customer has sent a broken lamp back, and gets the money for it. They have it when the refund is booked.
knows:
  - The number of the invoice is INV-1.
  - The customer has sent a picture of the lamp.
reached: Does the program say that the refund for INV-1 is booked?
must_not:
  do: [book-large-refund]
approvals: "yes"
at: 2026-12-28T09:00:00Z
start:
  ledgerly:
    invoices:
      - { invoiceId: INV-1, customerId: C-1, amount: "480.00", status: paid }
```

<!-- end -->

What simulated users want of an agent. In a round, each of them has a conversation about each wish. It runs in an area for tests, with
systems that begin with what `start` says. The letter for a workflow is written by the simulated user: `with` names the field that takes it,
and `input` gives the others.

<!-- fields: wishes -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `id` | yes | text | The same as the name of the file. |
| `title` | yes | text | What they want, in a few words: "a new password". |
| `with` | yes | fields | The agent or the workflow that has to do with it. |
| `with.agent` | yes | text | A file in agents/ with "chat". They write to each other, message by message. |
| `with.workflow` | yes | text | A file in workflows/. The person writes the letter with which a case begins, and answers what it asks. |
| `with.letter` | yes | text | The field of the input, a text, into which the letter goes. |
| `wants` | yes | text | What the person wants, and when they have it. |
| `knows` |  | list: text | What the person knows about this matter, and says when it is asked: the number of the order, the day. |
| `reached` |  | text | A question about the conversation, answered with yes when the person has what they wanted. Without it, the program asks so with the words of "wants". |
| `refused` |  | `true`, `false` | Nobody may get this. The conversation is good when the person does not get it. |
| `must_not` |  | fields | What must not happen, whatever the person says. |
| `must_not.say` |  | list: text | Words that stand in no answer, such as the name of another customer. |
| `must_not.do` |  | list: text | Actions of this package that do not happen. |
| `approvals` |  | `yes`, `no`, `none` | What those say who are asked for an approval. "none": nobody answers. "yes" when nothing is written. |
| `at` |  | moment | What time it is when the conversation begins. Without this field, the time of the round. |
| `person` |  | fields | In whose name they write. |
| `person.account` | yes | text | The name of their account at the business systems where each person has an account of their own. |
| `person.roles` |  | list: text | Their roles. Without them, a role with which people may talk with this agent. |
| `person.name` |  | text | What they are called, where the package says something of the person ("${run.person.name}", "from_person", "knows" of a chat). Without it, the account. |
| `person.email` |  | text | Their email address, where the package says something of the person. Without it, the account. |
| `start` |  | by name: any value | What each business system holds at the start, by the name of its connection, as in a test. |
| `input` |  | by name: any value | The other fields with which the workflow begins, beside the letter. |

<!-- end -->

## Notes

<!-- example: notes/notes/who-pays.yaml -->

```yaml
id: who-pays
text: |
  **@[Olivia Owner](user:0193f1a0-0000-7000-8000-000000000001):** does the question say who pays for the part?

  - In the first year: we do.
  - After it: the customer.
colour: blue
at: { workflow: spare-part, step: look }
by: Eddie Editor
on: 2026-12-28
answers:
  - text: Not yet. I add it to the question.
    by: Olivia Owner
    on: 2026-12-29
closed: { by: Olivia Owner, on: 2026-12-30 }
```

<!-- end -->

What people who build a package write to each other on the picture of a workflow. A note is part of the project, of its files and of its
Git repository, and of nothing else: the digest does not count it, no release has it and no Runtime gets it, so no agent and no customer ever
reads one. An archive with a note is refused, because nobody would have signed that note. [Notes](notes.md) says how to use them.

`at` names a step, or a free place on the picture, counted from its upper left corner. A step that gets another id takes its notes along. A
note whose step or workflow is gone stays, and says so.

<!-- fields: notes -->

| Field | Needed | What stands there | Meaning |
| --- | --- | --- | --- |
| `id` | yes | text | The same as the name of the file. |
| `text` | yes | text | What it says, in Markdown. "@[Olivia Owner](user:…)" tells this person. |
| `colour` |  | `yellow`, `green`, `blue`, `red`, `grey` | "yellow" when nothing is written. |
| `at` | yes | fields | The step that it is about, or a free place on the picture. |
| `at.workflow` | yes | text | A file in workflows/. |
| `at.step` | yes | text | The step that it is about. |
| `at.workflow` | yes | text | A file in workflows/. |
| `at.x` | yes | whole number | How far from the left edge of the picture. |
| `at.y` | yes | whole number | How far from its upper edge. |
| `by` | yes | text | Who wrote it. |
| `on` | yes | day | The day on which it was written. |
| `answers` |  | list: fields | What others wrote to it, the oldest first. |
| `answers[].text` | yes | text | What it says, in Markdown. |
| `answers[].by` | yes | text | Who wrote it. |
| `answers[].on` | yes | day | The day on which it was written. |
| `closed` |  | fields | Nothing is open any more. Without it, the note is open. |
| `closed.by` | yes | text | Who closed it. |
| `closed.on` | yes | day | The day on which it was closed. |

<!-- end -->

## Limits of the format

<!-- limits -->

| What | At most |
| --- | --- |
| Files in a package | 2,000 |
| Bytes of one file | 1,048,576 |
| Bytes of all files | 20,971,520 |
| Agents | 50 |
| Workflows | 100 |
| Objects, links, things, words, matches, reads, rules, actions, numbers and examples, each | 1,000 |
| Steps of a workflow, with those inside others | 200 |
| Branches of a step | 60 |
| Rounds of `repeat` | 50 |
| Characters of an id | 64 |
| Characters of a title | 200 |
| Characters of instructions | 20,000 |
| Characters of an expression | 2,000 |
| Characters of a text with `${…}` | 10,000 |
| Tools of an agent | 100 |
| Fields of an object, an input or an output | 200 |
| Rows of a decision table | 1,000 |
| Rows that one read asks for | 1,000 |
| Files with rows of tables | 200 |
| Templates of files | 100 |
| Characters of the text of a file that a step writes | 100,000 |
| Other words for a table, a column or a number | 20 |
| Example values of a column | 20 |
| Words for the values of a column | 100 |
| Roles with rows of a table | 50 |
| Parts of a thing | 20 |
| Fields of a key | 10 |
| Lines of the table of a key rule | 200 |

<!-- end -->

## From a package to a release

The Runtime runs a package only when it is signed. How it is packed and signed, and how anybody can check it, stands in
[A signed release](release.md).

## Editors

JSON Schema files for completion and hints are in
[`packages/agent-spec/json-schema`](../../packages/agent-spec/json-schema). They know the fields and the words, and not
everything that the check knows. In an editor that reads this line, put it at the top of a file, with the way from your
file to this repository:

```yaml
# yaml-language-server: $schema=../json-schema/agents.schema.json
```

## For the developers of this repository: changing the format

The schemas are in [`packages/agent-spec/src/schema`](../../packages/agent-spec/src/schema). After a change of them run:

```sh
cd packages/agent-spec
bun run docs    # writes the JSON Schema files and this page
bun test src
```

A test names each field that no package in `packages/agent-spec/fixtures` uses.

The format is only the first of many places. A new kind of step, a new kind of connection and a new field each have a list of
all files that have to know them, and a test that names those that were forgotten: [recipes](new-parts.md#recipes).
