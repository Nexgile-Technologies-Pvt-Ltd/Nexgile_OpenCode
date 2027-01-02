# Terms

One word for one thing (DSI-4). Sales says customer, Finance says client, and both may mean the same company, or not. A
project's list of terms says which word the team uses, what it means, which other words are fine, which are not to be
used, and what the code calls it. Documents get a hint, readers see what a word means, the agent writes with the agreed
words, and the export hands them to your coding agents.

These are the words of one project. What a word or a number means in the data of the whole company, such as which orders count as turnover, stands in [the company map](../cloud/company-map.md), and terms of a project can [come into it](../cloud/company-map-notes.md). A term whose meaning stands there shows the text of the map, and its meaning is changed there.

## The list

**Project settings > Terms** shows it to everyone who can see the project. A term has:

| Field | What it is for |
| --- | --- |
| Term | The word everyone writes, at most 100 characters |
| Language | English, German or French: which endings of the word are found, such as `customers` or `Kunden`. A new term starts in the language of the project ([checks.md](checks.md#languages)), or in that of its meaning when it comes from a document, the agent or the API without one. For a word of another language, English does no harm |
| Meaning | One or two sentences, at most 1,000 characters. Readers see it at the word |
| Words not to use | One per line or with commas, at most 20. Documents get a hint at them |
| Phrases that are fine | One per line, at most 20: they hold a word not to use and are right as they are, such as `HTTP client` |
| Other words for it | One per line or with commas, at most 20: they mean the same and may be used |
| Name in the code | Such as `Customer`, `KUNDNR` or `crm_customers`, several with commas, at most 200 characters. The agent's search of the code looks for it |
| Whom to ask | One of the project's members, whom the form offers |
| Agreed | Ticked: documents, readers, the agent and the export use it. Not ticked: a proposal, which nothing uses |

There are two lists. **The whole organisation** is the base of every project; the organisation's owners and admins
change it. **This project** shows the organisation's terms and the project's own; the project's Editors and above change
the project's own. **Define for this project** copies a term of the organisation into the project with your meaning; the
project then uses its own and the organisation's row says "Not used here". A list holds at most 500 terms, and a word
once per language, in any case. When somebody changed a term while you edited it, your text stays in the form and the
next Save replaces their change; when somebody deleted it, the next Save adds it again. The project's list shows what the
agent and other people add, change and delete in the project without a reload, except while you are editing a term. A
change of the organisation's list shows when the page is opened again.

## Collecting terms

- **Words your documents define**, under the list, reads the **Terminology** sections of the project's documents (also
  "Glossary", "Terms", and their German, French, Chinese and Japanese names, such as `术语`; a list or a table) and shows each word with every meaning and
  the documents that say it, those with more than one meaning first. **Use this meaning** puts one on the project's
  list, agreed. The documents stay as they are; one that says something else then has a hint.
- **Ask the agent to collect terms** puts the request in the agent's question box. The agent reads the documents, and
  what it finds arrives in the list as "Proposed by the agent" (`propose_terms`, [mcp.md](mcp.md#propose_terms)). Press
  **Agree**, change it first, or delete it. Until then nothing uses it. After each **Agree** the focus is on the next
  one that waits, so Enter goes through the list. Words that a document defines together ("OP / OPc") are a term each:
  nobody writes them so in a sentence, and a reader would never see their meaning.
- **Reverse engineering** proposes the names of code that is in another language than the documents, such as "customer number"
  with the name `KUNDNR` in the code ([reverse-engineering.md](reverse-engineering.md#code-in-another-language), LNG-4). They
  wait for **Agree** too.

## The hint in documents

While you write, a word that the list says not to use is underlined with dots, and the section **Checks** says "Client: this
project says customer." (`SPEC_TERM`, an info and never an error; [checks.md](checks.md)). It looks at whole words in
the endings of the term's language, and leaves alone:

- code, in blocks and in lines, front matter, comments and the addresses of links;
- quotations, in a quote block or between quotation marks;
- names: "Acme Client", "Client Services Ltd";
- the term's own phrases that are fine, and every word that another term of the list allows.

Chinese, Japanese and Thai put no space between their words, so there a word is found wherever its characters stand:
`客户` in `所有客户都可以领取`. Where the same characters are part of another word, such as `客户端`, put that word under
"Phrases that are fine". A title between `《` and `》` counts as a quotation.

**Replace** adds a suggestion with the agreed word in the same form (`Clients` becomes `Customers`), which somebody
accepts or rejects like any other ([suggestions.md](suggestions.md)). People who may suggest see it. A word that already
has such a suggestion says so.

A document's own Terminology section stays. Where it gives a word of the list another meaning, the word gets a hint too
(`SPEC_TERM_MEANING`). Skills are not checked: they are instructions to an agent.

## While reading

In **Viewing**, the terms with a meaning have a thin line under them. Point at one, or reach it with Tab, and a card
shows the agreed word, its meaning, the other words for it and the name in the code. Escape closes it. Tab stops at a
term once under each heading. **Terms**, beside the modes, turns the lines off and on, for you and in this browser.

## Words of the company map

While [the company map](../cloud/company-map.md) is switched on for the organisation, its words, things and numbers are marked in the documents of every project like the project's own terms, in Viewing, with a stronger
line. Nobody has to put them on a list. The card at the word says what it means, out of which sources it comes, who is responsible for it, and **Open in the map**. Each person sees what they may see of the map: an entry
that rests on a source which they may not ask is not marked for them, and nothing says that one is missing.

- The project goes first. A word that is on its own list, or on the organisation's, means there what the list says, and has no mark of the map.
- A word is found in the endings of its language, in German also with those of its adjective (`aktive Kunden` for "aktiver Kunde"), and in Chinese and Japanese wherever its characters stand. It is not found in code, in a
  link, in a quote and in a name: "Order Street" is no order.
- Where a number and a word have the same name, the mark is the number's.
- An entry that stops counting has no mark from then on, also in a document that was approved with it. The text of the document stays as it is.
- With the keyboard: Tab goes to the word, Enter into its card, Escape back to the word.

A guest of the project sees none of it until the project says so ([guests.md](guests.md#words-of-the-company-map)).

### The value of a number

The card of a number has **Ask for its value**, for whoever may ask databases. Only the press asks the sources, with the rights of that person, and for the last full month when the number has days: or for the last full day,
week, quarter or year, where the sentence says so ("above 1,000,000 EUR a year"). The card names these days. The value stays on the page until the card is closed. It is not written into the document, not kept, not sent to anybody else, and it is in no export, no shared link and no PDF.

Where the sentence says what the number should be, such as "returns paid on time SHALL stay above 95 %", the card says whether the value reaches it. Such a requirement stands under **What was measured** too
([measurements.md](measurements.md#targets-for-numbers-of-the-company-map)). Read are `above`, `at least`, `below`, `at most` and words like them in English, German and French, with `€50,000`, `12k`
and `1.5 million EUR`. What is not plain is no target, so that nobody reads "Reached" of something that the sentence does not say:

- a second number in the sentence, a range, or a unit that the number does not have;
- a condition: "WHEN open claims are more than 50 THEN THE SYSTEM SHALL warn", "customers whose revenue exceeds 5,000 EUR";
- something else than the whole number: "the revenue growth", "the revenue with key accounts", "open claims of a customer", "at most 3 per customer", "the average revenue";
- days that are not asked for here: "in 2027", "in the last 12 months". A target "a year" of a number that has no days cannot be compared, and the card says so.

For a part of a number, write its name as a number of its own into the map, such as "revenue with key accounts", and use that in the sentence.

### When a requirement says something else

The checks compare what a document says about a word of the map with what the map says ([checks.md](checks.md#what-is-checked)): "an active customer (an order in the last 12 months)" beside 90 days there is a warning, and a
word that the map says not to use is a hint. Only what a sentence says *about the word* counts. "Pay back an active customer within 5 days" says nothing about who is one.

A program sees other amounts, periods, net beside gross, and with beside without. The rest is for **Analyze requirements** of the agent, whose report has a group "Something else than in the company map". Of each finding the
program keeps only what holds: the entry has to be one that the agent was given, the words have to stand in the document and must not just repeat the map, and every number has to stand in the document or in the map. Each
reader of the report gets only what is about an entry that they may see.

`bun run map:contradictions` measures both with a made-up shop: 15 sentences that say something else than its map, and 15 that only look like it.

| Who looks | Found | Wrong | Measured |
| --- | --- | --- | --- |
| The program alone | 9 of 15 | 0 | 1 January 2027 |
| The agent, and both together (`deepseek-flash`, thinking as the product has it) | 15 of 15 in each of three runs | 0 | 1 January 2027 |
| Both together, the same model without thinking | 14 or 15 of 15 in seven of eight runs, 9 in one | 0 to 4 | 1 January 2027 |

### In the brief of a work item

An agent that builds a work item reads the brief of the item, and not the map. So while the map is on, the brief says right behind its criteria what its words mean: those of the item, and those of the documents of its
specification. "An active customer" in a criterion comes with the 90 days of the map, and nobody has to guess a period or to be asked for one. The project's own terms stand there too, and go first. Where a criterion
says something else than the map, the agent is asked to name both and not to settle it.

- A brief goes into a workspace that several people can open, and from there into code. So it has what every colleague may see of the map, whoever asked for the work, as `glossary.md` has: nothing that rests on a source
  which is open for some people alone, and no line that names a source.
- No value of a number is in it. Code and tests cannot show that a number is reached, so the agent leaves that to people: they see it under **What was measured**, and can
  [watch the number](../cloud/company-map-watched-numbers.md) on its page.
- Another AI tool gets these words with `get_work_item` when its sign-in has `company_map:read` and no administrator keeps other tools out of the map.

### Beside the company map

While the map is on, **Project settings > Terms** has a column **In the map**:

| It says | What it means | What you can do |
| --- | --- | --- |
| the same as Customer | Both say the same, or the term shows the map's text already | Open the entry |
| the map says 90 days | The two say something else | **Take the map's**: the term shows the map's text from then on, and its meaning is changed there |
| in the map: Customer | The map has the word, and a program cannot tell whether both mean the same | **Take the map's** |
| not there yet | No entry has this word | **Propose for the map**: a draft in your name, which somebody else approves. Everybody who may read the map sees the word then |
| waits for approval in the map | It was proposed | |

**Take the map's** needs the right to change the term, and **Propose for the map** also the right to write in the map. Nothing in the map changes by either of them without an approval there. A term of a private project is not
named there by its project.

The map says where it is used: **Who uses it** at an entry lists the documents of Specs with their requirements, for those who may open them.

## The agent

A draft, a refinement, a check and an update of a feature document get the agreed terms that occur in the text they work
on, in the documents beside it and in the features the spec changes: at most 50 terms and 12,000 characters, the most used first, and
never the whole list. The words stand in the prompt as data. In a chat, the agent reads the list with `list_terms`
([mcp.md](mcp.md#list_terms)), and so does a connected coding agent.

A term leads to the code (LNG-4): the agent's search of all repositories and the code that a design draft gets look for a
term's **Name in the code** too, when what they look for has the term, another word for it or a word not to use. So "customer
number" finds `KUNDNR`. Several names stand in the field with commas between them. A proposed term is not used.

## Change a word everywhere

The experts say "contract", and the rules that an agent read from an old system say "policy". On **What the old system does**
([old-systems.md](old-systems.md)), **Change the words and run again** puts one word in the place of another in all rules of the project, and
runs only what follows from it (OLD-6). Editors and above change words; everyone who reads the project sees what was changed.

**What to change.** Name the word, the word that is to stand there, and, if you like, what it means. Up to 20 words change at once, also two that
are exchanged for each other. There are two ways:

| Way | What happens |
| --- | --- |
| Only the word | Each rule keeps its sentence. The new word gets the form of the old one ("policies" becomes "contracts", "a policy" becomes "a contract"). A quick agent can read the sentences afterwards and puts the grammar in order, nothing else |
| Write the rules again | An agent writes each rule again with your words, or as you say that rules are to be written ("amounts in euros with two digits"). Another agent reads each beside its code, as in the step Check. It costs more |

**What it finds.** While you type, the page says how many rules use the word, how many need a person, how many names and test cases have it, and what
the agents may cost. A word is found in all its forms and in any case, and never inside another word: "policyholder" stays. Capitals alone
("iban", "IBAN") are no other word: a rule with other capitals counts as the same rule everywhere, so the page says that nothing would change. What stands in a
quotation, in code or in a name in braces stays too. A rule that says the new word already waits for a person: "a policy is a contract" would say
nothing any more.

**First ten, then all.** Ten rules are done first and shown beside the old ones. If they are right, have the rest made, for at most the amount that you
name. Nothing is in a document yet. When all words are there, the page shows those that wait for a person, with the reason: take the new words, write
your own, or leave the rule as it is. Then put them into the documents.

**What people said of a rule stays** as long as only the word is another one: its confirmation, the lines of code it rests on, what an agent
found when it read it beside the code and what the comparison with the handbook found. A rule that somebody confirmed gets its new words as a
suggestion, which a person accepts or rejects ([suggestions.md](suggestions.md)). A rule that was written again is another sentence: it is no longer
confirmed, and the steps Check and Compare look at it again.

**What follows.** Afterwards the page says how many names (the titles of features and the headings in them) and test cases have the old word. Each is
changed with a button of its own, or not at all. With **Also for what is written from now on**, the new word goes on the project's list of terms, with
the old one as a word not to use.

**What stays as it is.** Only words that are still what they were are changed. A rule that somebody edited meanwhile, a document that is approved, or
words on which a suggestion waits are left alone, and the page names them. Open an approved document for editing and press again to change the rest.

**Go back** brings the old words back, in the documents, the names, the test cases and the list of terms, except where somebody wrote something else
since. One change of a project is under way at a time. You can stop it at any moment; what is in the documents then can go on or go back.
A project keeps its last 50 changes.

The kill switch `specs.word_changes` ([kill-switches.md](../runbooks/kill-switches.md#specsword_changes)) turns this off. What was changed stays, and can
still be taken back.

## `glossary.md`

An export writes the agreed terms of the project, with the organisation's that it uses, to `glossary.md` in the
repository's steering folder ([repository.md](repository.md)): a table with the term, its meaning, the other words, the
words not to use and the name in the code. The first line says that the export wrote it. A `glossary.md` without that
line is somebody else's file: the export then says it was changed in the repository, as for any other file, and
overwrites nothing by itself. A project document called `glossary` keeps the path, and the terms are then not exported.
An import skips the file the export wrote.

While the company map is on, the file also has the words, the things and the numbers of the map that the project's documents use, and the links between them, each in a table of its own. Who reads a repository is not for
Nexgile to say, so the file has only what every colleague may see of the map. Nothing of a source that is open for some people alone is in it, no line that names a source, and no value of a number.

## Copying a project

**Copy project** offers **Terms** as a part: the project's own terms go into the copy, without the person to ask. The
organisation's apply to the copy anyway.

## Turning it off

The kill switch `specs.terms` ([kill-switches.md](../runbooks/kill-switches.md#specsterms)) turns off everything above
at once: the list still shows and cannot be changed, and no document, prompt, search of the code or export uses it. No term is
deleted.

What the company map adds goes by its own switch, `cloud.company_map`. While it is off, documents, checks, the list of terms, the agent and the export are as they were without a map.
