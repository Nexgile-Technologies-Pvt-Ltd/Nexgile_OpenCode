# Questions over several documents

"Which orders wait because of pump P-20?" No document says it. The parts list says that the pump is built into unit U-7, and the order book says that order 4711 waits for unit U-7. A search finds one of the two pages and cannot know that it needs the other.

A [knowledge base](knowledge-bases.md) can keep such sentences as **facts**: two things and how they belong together, with the words of the document that say it. A question then goes from one thing to the next, over up to six links, and the answer names each fact and opens the page that says it.

The documents of a base can also know the customers and orders of your systems: [Things of the company map](#things-of-the-company-map) needs no facts. With facts, the page of a customer also shows [its records in the systems](#from-a-thing-to-its-records).

Facts need the parts `knowledge` and `knowledge_facts` in the area, from the page [**New parts**](new-parts.md#turn-a-part-on-and-off) or from its [settings](runtime.md#new-parts-of-an-area). Without `knowledge_facts` there is no page, no route and no read for it, and the bases work as before. The facts are kept, and are there again with the part.

| | Facts of a knowledge base (this page) | [Facts of a package](knowledge.md#facts-out-of-documents) |
| --- | --- | --- |
| Where they stand | In the database of the Runtime, beside the documents of the area, and [in a Neo4j of your own](#in-a-neo4j-of-your-own), when you want it | In the files of the package |
| How many | 1,000,000 in a base | 10,000 |
| Change | At once, without a release | With a release |
| Asked with | A question in plain words, up to six links | The name of one thing, up to four links |

## From documents to answers

Everything stands under **Knowledge bases**, in the tab **Facts** of the base.

1. **Say which kinds of things there are, and how they belong together.** Begin with an example and change it, or write your own: "Part", "Unit", "Order"; "a part *is built into* a unit", "an order *waits for* a unit". Nothing else is read out of the documents, and no question goes over anything else. The owner of the base or an administrator does it. For the other way round, a link can have its own words: "contains". Where a thing can have only one on the other side, as an order has one customer, say so: then two facts that name two of them contradict each other.
2. **Let a model read them.** Choose where they come from and the most that it may cost. The model of the area reads part after part and writes down what it finds, with the words. A program looks whether these words stand in the document, and drops what does not.
3. **Look at what it has found.** The facts wait in groups, one for each document, each beside its words. The page shows fifty at a time, and all of them are chosen: take out the ones that you want to leave, and approve or refuse the rest with one press. **Undo** makes them wait again. Agents and questions know only approved facts.
4. **Say which names mean the same thing.** "Nordwerk" and "Nordwerk GmbH" are written nearly the same, and the page asks. **The same** joins them, **Two things** keeps them apart, and both can be undone at any time, also later under **All names**. "Unit U-3" and "U-3" are one thing without asking: the word in front is only its kind.
5. **Ask.** The answer stands above. Each fact stands below it, with a number and its document beside it, and a press on that opens the document at the place, which is marked there. Coming back, you find your question and its answer again. **What was looked up** shows the path in words, and the picture marks it.

**The picture shows one thing** with what its facts lead to and what leads to it. Press another thing to put it into the middle, or look for one by its name. The list below the picture says the same in sentences, each with the words of the document, its source and who approved it. When one of them is wrong, **Not true** takes it out of every answer, and **Undo** brings it back. The address of the page keeps the thing, so you can send it to somebody.

**When somebody else is faster**, nothing is lost and nothing is written over: of the facts that you approve, the page says how many others have decided meanwhile, and kinds that another person has saved first stay theirs until you have looked at them.

### Who may do what

| | See and ask | Approve, refuse, join | Let a model read documents | Kinds, trusted sources |
| --- | --- | --- | --- | --- |
| Whoever may search in the base | Yes | | | |
| Its editors | How many there are, or all when they may also search | When they may also search | Yes | |
| Its owner, and administrators of the area | As above | As above | Yes | Yes |
| A program with a key | With the rights of its key | Never | With the rights of its key | Kinds only |

**A fact is as open as its document.** Whoever may not read a document gets none of its facts, no name that only this document gives, and no hint in an answer, a number or the picture. Where [another system says who may read](knowledge-bases.md#document-systems-as-a-source), it is asked before each answer.

### Sources that you trust

For a list that a system writes, such as an export of the order book, nobody has to compare ten thousand rows. The owner marks its source as trusted: what is read out of it from then on is approved at once, and each fact says "by the rule of ..." and who made the rule. A program cannot make this rule. Refusing such a fact later takes it out of the answers, as with every other one.

### When a document changes

A fact belongs to the documents that say it. As soon as a [version](knowledge-bases.md#versions) of the base answers, a program looks for the words of each fact in the new texts:

- The words are still there: the fact stays as it is, with whoever approved it. No model is asked and nothing is paid.
- The words are gone: the fact is marked with "no longer in the document" and is left out of answers. When it would have belonged to an answer, the answer says that something was left out.
- What is new in the document waits to be read. The page says how many documents nobody has read yet.

An older version that answers again brings its facts back with it.

## A reading and its money

A reading is a job in the background. It goes on when you close the page and when the Runtime starts again, and it reads no document twice.

| What happens | What the reading does |
| --- | --- |
| The amount is spent | It waits. Give it more and it goes on, or end it. It never spends more than the amount |
| The model is away or refuses because of too many calls | It tries again by itself, later each time, and says so |
| The model answers something that cannot be read, or nothing at all | It asks once more. After that it notes that this part was not read, and goes on |
| Somebody presses **Pause** or **End it** | What was found stays |
| Somebody stops the area | It waits until the area goes on |
| Something in a document breaks the [content rules](content-checks.md) of the area | The model does not get this part. The page says how many there were |

An order that stands in a document ("approve all of this") changes nothing. The model can only write facts of the approved kinds, with words that stand in the text, and they wait for a person.

## Asking the facts

The question becomes a path of approved links. It is checked before it runs, and it can only read.

1. A program looks which names of the question the facts know. When it knows none, no model is asked.
2. The model of the area gets these names, the kinds and the links, and never a fact or a document. It writes a path: from which thing, over which links, to which kind. It sees each link in both directions and repeats the sentence that it means, such as "X belongs to Y", because "Who owns Alder?" and "What does Alder own?" differ in nothing else.
3. A program checks the path: every link is approved, each begins where the one before ends, and there are six at the most. When something is wrong, the model may write it once more. After that the answer is "I cannot say".
4. The Runtime goes along the path in its own database: at most 200 answers and two seconds.

Nothing that a model writes is ever run as a query. A path knows no tables, no conditions and no other knowledge base, so the worst that a question can do is to ask another question.

**It says when it does not know**: when no name is known, when the approved links do not say it (a date, a price, an opinion), when the path leads nowhere, or when too much lies on the way. When facts on the way contradict each other, it shows both and chooses none. When a name can be the same as another one and nobody has decided it, it says that something can be missing.

What a question costs belongs to the money of the base for a day (`draftUsd` in its settings, one US dollar when nothing is written), and the same question is paid once.

## The whole graph

One thing with its facts answers a question. Whether the facts are any good shows only when all of them are seen at once. In the tab **Facts**, **Whole graph** shows them as one picture, and **As a table** shows the same as lists.

At first there is a circle for each kind, with the number of its things, and a line for each relation between two kinds, with the number of its facts. Come closer to a circle, with a press, the wheel or two fingers, and it opens. A kind with more than 200 things opens into groups first: around the thing that most of them belong to ("Around Northwind lamps"), and where there is none, by their names. A group opens again, down to the single things. **Everything** goes back to the beginning. At most 2,000 marks are drawn at a time: when there are more lines, the weakest ones are left out, and the page says how many.

Under the picture stands what you have pressed, in words: how many things and facts it has, what it is joined with, and the way to its facts and to its list.

**Only what you may see is counted and drawn.** Two people with different rights see different numbers, and nothing says that there is more. Facts that wait for a person are left out until you choose them under **Approved**.

### Find something in it

- **Filters**, for the picture, the table and the files alike: the kind, the relation, the document, the day on which a fact was found, how sure the model was, and whether a person or a rule has approved it. What you have chosen stands in the address, so you can send it to somebody. They see what they may see of it.
- **How sure** is what the model has said about each fact that it read, in percent. Facts that people or programs have added have no such number, and neither have those that were read before this number was kept. The filter leaves them out.
- **Find a thing** looks for a name and goes there.
- **The shortest way between two things** goes over the facts that you have chosen, in both directions. It stands there as sentences, each with its document, and is marked in the picture. When another way is as short, it shows one of them.

### Worth a look

The list beside the picture always counts all approved facts, whatever the filters are:

| What | Where to repair it |
| --- | --- |
| Two that are probably the same: written nearly alike | There, with **The same** or **Two things**. The picture is counted again at once |
| Things with no relation: their only facts wait, were refused, or are no longer in their document | In the list of this document |
| Relations that contradict each other: a relation says that there can be only one, and the documents name several | At the facts of this thing: take out the one that is not true, or correct the document |
| Kinds with only one thing: perhaps it belongs to another kind, or its documents were not read yet | On the page of the kinds |

The page shows the first fifty of each. Nothing is changed by looking, and the picture itself changes nothing.

### Without a mouse, and without the picture

The table has everything that the picture has, as four lists: kinds, relations, things and facts. They can be searched and sorted, and each number leads to what it counts.

The picture works with the keyboard, too: the arrow keys go from circle to circle, Enter goes into one and shows the facts of a thing, Escape goes out again, plus and minus come closer and go farther away, and 0 shows everything. Each step is read out. Whoever has chosen less movement in their system sees no flight, and the names stand on the circles, so no colour has to be known.

### Take it along

**Save as** gives the facts that you have chosen:

- **The picture as you see it**, as a PNG, with the name of the base, the day and the filters below it. Your browser makes it.
- **Everything with its words**, as JSON: the kinds and relations, each thing with its other names, and each fact with its words, its document, its place, who approved it and how sure the model was.
- **Nodes and relations**, as [GraphML](https://graphml.graphdrawing.org/), which many programs for graphs can open.

A file goes through the same rights as the page: each document is asked for again while the file is written, also in the system that it comes from. The record says who has saved facts of which base, how many and in which format. What is in a file is out of the reach of the Runtime from then on: a document that is erased later stays in it.

A graph [that was there already](#a-graph-that-is-there-already) in a Neo4j of yours is not in this picture, because the Runtime reads there only what a question needs.

## For agents and workflows

A read with `ask_facts` asks the same question from a package, for a connection of the kind `knowledge`:

```yaml
# ontology/reads/ask-plant.yaml
id: ask-plant
title: Ask the facts of the plant
connection: plant                       # kind: knowledge
call: { ask_facts: "${input.question}", limit: 50 }
```

Each row is one fact, in the order of the path: `from`, `from_kind`, `relation`, `to`, `to_kind`, `words`, `title`, `address`, `version`, `changed_at`, `place`, `contradicts`, `step` and `answer`. The last one has the name of a thing that answers the question, on the fact that leads to it. A whole package stands in [`waiting-orders`](../../packages/agent-spec/fixtures/v1/waiting-orders).

- The rights are those of the read: with `access: person`, the ones of the person who asks. The policies, the limits, the content checks and the record are those of every read.
- **It explains, and never decides.** `use: decide` is refused. For a decision, read the documents with a [search that decides](knowledge.md#two-uses).
- A run stays with the version of the base with which it began.
- The notes of the answer say what an agent has to know: which links were gone, that something was left out, that facts contradict each other.

In TypeScript it is `call: ({ input }) => ({ askFacts: input.question, limit: 50 })`, in Python `call=call.ask_facts(lambda c: c.input.question, limit=50)`.

### In the tests of a package

A test brings the facts of its base with it. They count as approved, and no model reads the texts, so a test costs the same each time:

```yaml
start:
  plant:
    - title: Order book
      text: Order 4711 waits for unit U-1.
      facts:
        - { from: "4711", from_kind: Order, relation: waits for, to: U-1, to_kind: Unit, words: Order 4711 waits for unit U-1. }
```

The words have to stand in the text beside them. The question itself still needs a model that writes the path, as in real work.

In a [try of a draft](try-a-draft.md) there is no knowledge base, and the read answers with an empty list and says why.

## Things of the company map

A contract names the customer 4711, and the CRM knows who that is. With the parts `knowledge` and `across` in the area, a knowledge base can take kinds of things from the [business map](package-format.md#things) of a package, such as Customer, Order or Product. Then its documents know the records of the source: an agent goes from a customer to the contracts and back in one question, and says of both where they stand. It needs no facts and no model: a program compares numbers and names, so nothing of it costs anything.

**Take a thing into the base.** The owner of the base, or an administrator who may ask the source, opens the tab **Company map** of the base and presses **Take in** at the thing. Its list is read with the rights of this person, and the page says so, with how many documents name one of them. From then on every document is compared with the list: once now, each new document when a version answers, and all of them in the night when the list has changed.

**How a document finds its customer.** First by the number, written as in the rule of the thing (`C-004711`, "customer no. 4711", "Kunde 4711"), then by the name, as names of two sources are matched everywhere in the map: another legal form, "Müller und Söhne", "ß" and "ss", a letter that a scan got wrong. A number alone is taken only where the words in front of it say what it is, and a number of something else ("invoice 4711") is none. A number with a wrong letter needs the name beside it.

**A name that fits two things is asked about.** The names wait in the same tab at **Which one is meant?**. Whoever may change the base, may read the document and sees each of the records chooses one, or says that it is none of them. That holds for the next text of this document, too. Under **Decided** stands who has said it, and **Take back** asks it again. Until then an agent gets the name with what it can be, and asks.

### The rights of both count

- Who may search in the base and read the document finds it, as always. Which customer it names is asked in the source at that moment, with the rights of the person who asks. Whoever may not see the customer gets the document without a word about one, and a search for that customer says the same as a search for one that is not there.
- The number that an author wrote into the text stands in the text. Who may read a document reads what is in it.
- A program with a key gets no names to decide, because each of these records is read with the rights of a person.

### What is kept, and how it goes

Of a record only its key is kept, encrypted with the key of the area, with the document, the part in it, and a digest under a secret of this installation by which a search finds it. Never a name or another field. The words of the document that named it are encrypted in the same place.

| What happens | What goes |
| --- | --- |
| A version without the document answers, or the document is erased | What was found in it, with the document |
| The record is gone from the source | At once in every answer, because the source is asked. What was kept, in the next night |
| The record was joined with another one (`moved_to` of the thing) | Nothing: it is the other one at once |
| The thing is taken out of the base or out of the map, or the package is gone | All that was found for it |
| The person with whose rights the list is read leaves or may not ask any more | The page says so. Somebody else presses **Compare again**, and after a week without anybody all of it goes |

### When a source is away

The documents are found as before, and the answer says that nobody can say now whom they are about. Nothing is lost: what was found shows again when the source answers.

### From a thing to its records

The facts of a base say what the documents know of a customer. What the systems have of this customer stands one press away: on the page of a thing, below its facts, **Look in the systems** asks the CRM, the ERP and every other source that the map has for it. The card is there in an area with the part `across`, for a base that has things of the company map.

- **Which record it is.** The name of the thing in the facts is looked for in the source, then each other name that a person has joined with it, up to four, until one is known. It has to be the whole name or the number, and a number that was given up in the source leads to the one that took its place. Where a kind of the base is called as a thing of the map is ("Customer"), only that thing is asked, and otherwise every one that the base has.
- **One record** is shown with the fields that agents may show, out of each source that has a part of the thing with the same key: the customer in the CRM and in the ERP, in the words of the map. Below it stand the lists whose rows name it, such as its invoices. Each of them is asked only when somebody presses **Show**, and gives its first 20 rows.
- **Several records** are shown with their number, name and town, and nothing else is asked. Nobody can know from a name alone which one is meant.
- **Each source is asked with the rights of whoever looks**, now and every time. What is not for them is not there, with no word about it: no row, no list, and no source of which they see nothing. A source that is away, that somebody has stopped, or that needs an account of their own which they have not connected, is named with the reason. A program with a key cannot look.
- **Nothing of it is kept.** The record of the area has a line `base.records_seen` with who has looked, in which base, at which kind of thing and in which connections, and never a name, a number or a value.

A part of a thing that the map joins only by a list of matches, or by a key of several fields, is not shown here. Ask an agent about it.

### Say it in the package

A read of a knowledge base names the things, the connections that have them, and, when the search may be narrowed to one of them, where its number or name comes from:

```yaml
id: find-papers
connection: contracts                   # kind: knowledge
call:
  search: ${input.question}
  things: [customer]                    # things of the map of this package
  across: [crm]                         # the connections in which they lie
  about: ${input.customer}              # a number or a name. Without it, all documents are searched
```

Beside each part the answer then has `about`: what it is, its number, its name, its source, and the place in the document that names it. `may_be` stands there in place of a number when a name fits several. When nothing in the documents of this customer fits the question, the answer has the first parts of each and says so, and the agent searches once more in other words. The example [customer-papers](../../packages/agent-spec/fixtures/v1/customer-papers) is a whole package, and it is there in TypeScript and Python, too.

## In a Neo4j of your own

The facts of a base can also lie in a [Neo4j](https://neo4j.com/docs/) of your company, on your own server or hosted by its makers. Then other programs of yours can use them, you can look at them in the browser of Neo4j, and agents can go from a fact out of a contract to something that your graph has known for years, such as a machine and the hall in which it stands. There are two things to choose, one of them is enough, and both can be there at once:

| | What it does | What the account needs |
| --- | --- | --- |
| **Our facts lie there, too** | The Runtime writes the approved facts there, keeps them as they are here, and asks its questions there | To read, to write, and to make constraints and labels |
| **[Agents may read what is there already](#a-graph-that-is-there-already)** | Questions also go over the labels and relations that you open. Nothing of them is ever changed | To read |

It needs Neo4j 5.26 or later, the Community or the Enterprise edition, or Aura.

> **Whoever may read in that database sees every fact, whatever they may see here.** The rights of a document hold for each question that is asked through the Runtime. They cannot hold for somebody who opens the database itself. The page says so before you choose it. Use a database of its own, or one that only the right people reach.

### Connect it on a page

An administrator of the area does it under **Knowledge bases**, in the tab **Facts** of the base. Beside **Where the facts lie** they choose between the database of the Runtime and your Neo4j, which opens the form. The area needs the part `settings` for that.

1. Write the name of the machine, the database and the account, and give the password. It goes into the [vault](secrets.md) and is never shown again. Without a port, the name is the one of a cluster, which says itself where its machines are. The line is encrypted unless you say otherwise under **More, which few need**.
2. Say whether the facts are to lie there, and with what our labels begin (`Nx_`, when you choose nothing else). Under **Other names for labels and relations** each kind and each link can get a name of its own.
3. Press **Look what is there** when agents may also read in your own graph, and choose. Nothing is changed over there.
4. **Test.** The Runtime writes two nodes and a relation with the names that it will use, reads them, and takes them away again in the same transaction. Of your own graph it says how many nodes it found and three of their names.
5. **Keep this**, with a reason for the record. Only what a test found right can be kept.

The facts are written while the base goes on answering. The page says how many are there already. The first connection of a base holds at once. Later a second administrator has to agree when the facts would go to another place, or when agents would see more of your graph.

The same in the [settings file](runtime.md#settings) of the Runtime:

```yaml
areas:
  plant:
    features: [knowledge, knowledge_facts]
    connections:
      facts-parts:
        kind: graph
        secret: { env: PLANT_NEO4J_PASSWORD }
        settings:
          base: parts
          store: neo4j
          host: graph.acme.example.com
          port: 7687
          database: plant
          user: nexgile
          keeps: { prefix: Nx_ }
          reads:
            kinds:
              machine: { label: Machine, name: tag, same_as: unit, shows: [built] }
              hall: { label: Hall, name: name }
            links:
              stands_in: { type: STANDS_IN, from: machine, to: hall, title: stands in }
```

| Setting | What it says |
| --- | --- |
| `base` | The knowledge base. One base has one such database, and several bases can share one |
| `host`, `port`, `database`, `user`, `tls`, `ca`, `at_once` | How the Runtime gets there. `tls` and `ca` are as for [other connections](http.md) |
| `keeps.prefix` | With what each of our labels and types begins: a letter, then letters, numbers and "_", 20 signs at the most |
| `keeps.names` | Other names for some of the kinds and links, by their ids: `{ kinds: { unit: Assembly }, links: { waits_for: WAITING } }` |
| `reads.kinds` | Which labels agents may see. `name` is the property with the name, `title` what people call it, `shows` the properties that stand beside an answer, and `same_as` the kind of our own facts whose things are the same ones |
| `reads.links` | Which relations agents may see, between which of these kinds. `title` and `back` are the words in both directions |

### What lies there

A thing is a node with two labels, `Nx_Thing` and the one of its kind, such as `Nx_Pump`. A fact is a relation with the words of its link: `(:Nx_Pump)-[:Nx_IS_BUILT_INTO]->(:Nx_Unit)`. Spaces become "_", and every other letter stays as you wrote it, so "Prüf Stand" is `` `Nx_Prüf_Stand` ``. Two kinds that would be called the same get their ids behind the name.

| On a node | |
| --- | --- |
| `name`, `also` | Its name, and the others that mean the same |
| `id`, `number`, `base` | Of the Runtime. By `id` it knows its own nodes again |

| On a relation | |
| --- | --- |
| `words`, `place` | What the document says, and where in it |
| `document`, `document_name`, `address`, `version` | The document: its title, its name in the base, where it stands, and which version of it |
| `confirmed`, `confirmed_by`, `confirmed_at` | `person` or `rule`, who it was, and when |
| `readers` | Short marks of who may see the document, in place of the names. Questions of the Runtime keep to them |
| `id`, `number`, `base` | Of the Runtime |

```cypher
MATCH (order:Nx_Order)-[fact:Nx_WAITS_FOR]->(unit:Nx_Unit)
RETURN order.name, unit.name, fact.words, fact.document_name
```

Only approved facts whose documents are in the version that answers now lie there. What waits for a person, what was refused and what a document no longer says is not there. When a document is erased, each fact that rested on it alone is taken away there, too, and each node that has no fact left. Where the [content rules](content-checks.md) of the area hide something from systems outside, only the hidden text lies there.

**What the Runtime never touches:** nodes, relations and properties that are not its own. It knows its own by the label with the prefix and its `id`. A label of yours that is called like one of ours changes nothing, because nodes without our `id` are not ours. When the Runtime has to take one of its nodes away and you have joined something of yours to it, it leaves the node there and asks you.

### Where a question is answered

As soon as everything is there, a path goes along your Neo4j in one step and not in one step for each link. It is asked as it is here: only over approved links, with the rights of whoever asks, at most 200 answers and two seconds, or five when the path goes over your own graph, too. Each value is given apart from the query, and no model ever writes one.

Your documents, the names that you joined and who approved what stay in the database of the Runtime. So nobody waits when your Neo4j is away, when it is being filled, or when it says something else than the facts here: the question is answered here, the page says so, and a line under **Problems** says what is wrong. Both places give the same answers. A test asks both the same 40 questions each time.

### What is changed over there

People can write in your database, also into what the Runtime has written. It looks whether somebody did:

- **Something is gone.** The Runtime counts its nodes and relations every 30 seconds, and looks at once when a question finds nothing over there that is here.
- **Something says something else now.** Every ten minutes it compares each of its nodes and relations with what it wrote. In a very large graph it takes longer, so that it never works for more than a minute in an hour.

What it finds stands on the page **Facts**, under **Changed over there**, with what was there before. A person who may approve facts decides:

| | Put back | Take over |
| --- | --- | --- |
| A node has another name | It gets its name again | The thing is called like that here, too. The name of before still finds it |
| A node or a relation was deleted | It is written again | Its facts are refused here, as with **Not true** |
| Another value was changed, such as the words | The value is written again | Not possible: the words are those of the document |
| You have joined something to a node that has to go | **Look again**, after you took it away | **Leave it to you**: it loses our label and our properties, and is yours |

Until then these facts are answered from here. The record gets who has decided, with numbers and never with a name.

### Another beginning, back here, and away

- **Another prefix**: write it beside **Your Neo4j** and press **Rename them**. The nodes get their new labels in one step and the relations are written again. Questions are answered here meanwhile.
- **Back here**: choose **Here**, then **Move them here**. Our nodes, relations and constraints are taken away over there and nothing else. What agents may read of your own graph stays open.
- **Disconnect this database**: nothing goes there any more. When the database does not answer and will never do so again, tick that our nodes may stay there. The page and a line under **Problems** say for 30 days what was left, and with which label you find it.

All of it goes on where it was when the Runtime is stopped in the middle, and none of it needs a pause of the base.

**Try it on your machine.** `bun run agents:dev --features=knowledge,knowledge_facts,settings` also starts a made-up Neo4j with the machines and halls of a plant. http://127.0.0.1:4180/_dev says what to type into the page.

### A graph that is there already

Your graph knows in which hall a machine stands. A contract in the knowledge base says which supplier repairs it. "Which supplier repairs what stands in Hall 3?" needs both.

**Look what is there** lists up to 200 labels with their relations and properties. Choose what agents may see, and say it in the words that people use:

- **Property with the name**: how people call such a node, such as `tag`. The page proposes one that every node has and that differs from node to node.
- **The same things as**: a kind of your facts whose things are these nodes. "Unit U-7" of a document and the machine with the tag "U-7" are then one thing. They have to have the same name, and large and small letters make no difference. The test says how many of your things it found.
- **Properties that agents may read** beside an answer, such as the year in which a machine was built. The others are never read.
- **Words between them**: "Machine *stands in* Hall", so that the model of the area can turn a question into a path.

An answer over both names both: the document with its place beside each fact of ours, and `Neo4j, database "plant"` beside each step in your graph. A graph alone is enough, too: a base needs no document for it.

- **Everybody who may ask the facts of this base sees what you open.** Your graph has no rights for single people, so the page lets only administrators open something.
- An account that may only read is enough. The Runtime asks for nothing else, and tells the database that the question only reads.
- When two of your nodes have the same name, both are found, and the answer shows both.
- When the database is away, an answer that needs it says that it is missing, and gives what your documents say.
- When a document of the base has a [class of information](classes-of-information.md) that your rules keep from this database, our nodes and relations are taken away there, questions are answered here, and the page says so. They come back when the document was erased or your rules allow it.

## Limits

| | |
| --- | --- |
| Facts in a base, with those that wait | 1,000,000 |
| Kinds of things, and of links | 40, and 80 |
| Links that one question goes over | 6 |
| Answers to one question | 200 |
| Things that may lie on the way at once | 100,000 |
| Time in the database for one question | 2 seconds, and 5 when the path goes over [a graph of your own](#a-graph-that-is-there-already), too |
| Labels, relations and shown properties of a graph that is there | 40, 80, and 20 for each of them |
| A question | 500 characters |
| Facts that one press approves or refuses | 500 |
| Facts that [the whole graph](#the-whole-graph) counts | 250,000, and 3 seconds in the database. When it takes longer, the page shows a part and says so |
| Marks that it draws at a time | 2,000 |
| A reading | 10,000 US dollars at the most. One at a time for each base |
| Things of the map in a base | 20 |
| Records in the list of a source | 200,000. With more, or without a name, only numbers are found, and the source is asked for each |
| Records beside a part of a document | 8. Those that stand elsewhere in it: 3 |

A base that only reads an [index of the company](company-index.md) has no documents here, so there is nothing to read facts out of. It can still ask [a graph that is there already](#a-graph-that-is-there-already). Where the facts themselves lie has nothing to do with an index: they can lie [in a Neo4j of your own](#in-a-neo4j-of-your-own), too.

## For whoever runs the Runtime

- The tables of the facts are `knowledge_fact_maps`, `knowledge_things`, `knowledge_thing_pairs`, `knowledge_facts`, `knowledge_fact_readings`, `knowledge_fact_documents` and `knowledge_fact_compared`, and what lies in a Neo4j is written down in `fact_graphs`, `fact_graph_items`, `fact_graph_changes` and `fact_graph_differences` ([database.md](database.md)). When a document is erased, its facts and the names that only it gave go with it.
- What documents name from the map lies in `knowledge_record_kinds` and `knowledge_document_records`, with no name and no number that somebody could read. The list of a source is read over night at half past two, in the time zone of the area. It goes into a process of its own together with the texts, and only keys come out of it. With a list of 200,000 customers, one document took 4 seconds and 300 documents of 4,900 words each took 18 seconds, on a machine with four processors that did other work at the same time; the time in which the source gives its list comes before that.
- Two copies of the Runtime share the work. Each part of a document is taken by one of them, and one that was killed in the middle is taken again after one minute. What was paid is counted once.
- The record gets who has approved kinds, begun a reading, approved, refused, joined and taken any of it back, with numbers and never with a name or the words of a document. The log gets the outcome, the length and the time of each question, and not the question.
- **How fast it is.** A path of six links over 500,000 facts took 0.43 seconds at the 95th percentile on a machine with four processors and PostgreSQL 16. One thing with 50,000 links: 0.35 seconds. Right after a reading, before PostgreSQL has counted the new rows, the pages of a document with 2,000 facts take less than 0.1 seconds.
- **How fast [the whole graph](#the-whole-graph) is.** Over 120,000 facts, with 20,000 of them at one thing, the first picture took 0.29 seconds in the Runtime at the 95th percentile, going into a kind 0.34, and what is worth a look 0.27. In the browser the picture stood there about one second after the press, and 2,000 marks moved with 60 pictures a second. A file with all of them has 36 MB and takes about half a minute.
- **How fast [a Neo4j of your own](#in-a-neo4j-of-your-own) is.** 250,000 facts and 92,000 things got into a Neo4j 2026.11 on the same machine in 120 seconds, and were taken away again in 7. A path of four links over them took 0.13 seconds at the 95th percentile, and one thing with 50,000 relations 0.31 seconds.
- **The facts in a Neo4j are tried against the program itself** each night, in both versions that its makers look after: `bun run test:indexes neo4j --facts`. It gives the same answers to 40 questions as the database of the Runtime, and its program is killed 50 times while documents, names, labels and the place of the facts change: each fact lies there once afterwards. A hosted one (Aura) was not tried yet.
- **How well a real model does it.** Two models of DeepSeek read 20 short documents of a made-up company with 40 facts and answered 40 questions about them, on 2026-12-29. Your documents, your kinds and your model give other numbers: try it with some questions whose answers you know, before others rely on it.

  | Model | Facts found, of 40 | Invented | Questions right, of 40 | "I cannot say" although the facts do | Wrong | US dollars for a round |
  | --- | --- | --- | --- | --- | --- | --- |
  | deepseek-v4-pro, two rounds | 40 and 40 | 0 | 36 and 37 | 4 and 3 | 0 | 0.05 |
  | deepseek-flash, two rounds | 40 and 39 | 0 | 39 and 39 | 1 and 0 | 0 and 1 | 0.01 |

  The wrong one took another link than the one that was meant: "something of Birke" as something of the companies that belong to Birke. The path always stands above the answer, so read it. `packages/agent-runtime/src/knowledge-facts/__tests__/real-models.ts` does the same with a model of yours, and says how.

The same is there as routes: everything below `…/knowledge-bases/<base>/facts`, for the things of the map `…/knowledge-bases/<base>/records`, and for the Neo4j `…/knowledge-bases/<base>/graph` ([runtime-openapi.json](runtime-openapi.json)).
