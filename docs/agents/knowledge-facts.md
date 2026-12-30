# Questions over several documents

"Which orders wait because of pump P-20?" No document says it. The parts list says that the pump is built into unit U-7, and the order book says that order 4711 waits for unit U-7. A search finds one of the two pages and cannot know that it needs the other.

A [knowledge base](knowledge-bases.md) can keep such sentences as **facts**: two things and how they belong together, with the words of the document that say it. A question then goes from one thing to the next, over up to six links, and the answer names each fact and opens the page that says it.

It needs the parts `knowledge` and `knowledge_facts` in the area, from the page [**New parts**](new-parts.md#turn-a-part-on-and-off) or from its [settings](runtime.md#new-parts-of-an-area). Without `knowledge_facts` there is no page, no route and no read for it, and the bases work as before. The facts are kept, and are there again with the part.

| | Facts of a knowledge base (this page) | [Facts of a package](knowledge.md#facts-out-of-documents) |
| --- | --- | --- |
| Where they stand | In the database of the Runtime, beside the documents of the area | In the files of the package |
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
| The model answers something that cannot be read | It asks once more. After that it notes that this part was not read, and goes on |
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

## Limits

| | |
| --- | --- |
| Facts in a base, with those that wait | 1,000,000 |
| Kinds of things, and of links | 40, and 80 |
| Links that one question goes over | 6 |
| Answers to one question | 200 |
| Things that may lie on the way at once | 100,000 |
| Time in the database for one question | 2 seconds |
| A question | 500 characters |
| Facts that one press approves or refuses | 500 |
| A reading | 10,000 US dollars at the most. One at a time for each base |

An index [outside of the Runtime](company-index.md) has no facts: they are read out of the documents that the Runtime keeps itself.

## For whoever runs the Runtime

- The tables are `knowledge_fact_maps`, `knowledge_things`, `knowledge_thing_pairs`, `knowledge_facts`, `knowledge_fact_readings`, `knowledge_fact_documents` and `knowledge_fact_compared` ([database.md](database.md)). When a document is erased, its facts and the names that only it gave go with it.
- Two copies of the Runtime share the work. Each part of a document is taken by one of them, and one that was killed in the middle is taken again after one minute. What was paid is counted once.
- The record gets who has approved kinds, begun a reading, approved, refused, joined and taken any of it back, with numbers and never with a name or the words of a document. The log gets the outcome, the length and the time of each question, and not the question.
- **How fast it is.** A path of six links over 500,000 facts took 0.43 seconds at the 95th percentile on a machine with four processors and PostgreSQL 16. One thing with 50,000 links: 0.35 seconds. Right after a reading, before PostgreSQL has counted the new rows, the pages of a document with 2,000 facts take less than 0.1 seconds.
- **How well a real model does it.** Two models of DeepSeek read 20 short documents of a made-up company with 40 facts and answered 40 questions about them, on 2026-12-29. Your documents, your kinds and your model give other numbers: try it with some questions whose answers you know, before others rely on it.

  | Model | Facts found, of 40 | Invented | Questions right, of 40 | "I cannot say" although the facts do | Wrong | US dollars for a round |
  | --- | --- | --- | --- | --- | --- | --- |
  | deepseek-v4-pro, two rounds | 40 and 40 | 0 | 36 and 37 | 4 and 3 | 0 | 0.05 |
  | deepseek-flash, two rounds | 40 and 39 | 0 | 39 and 39 | 1 and 0 | 0 and 1 | 0.01 |

  The wrong one took another link than the one that was meant: "something of Birke" as something of the companies that belong to Birke. The path always stands above the answer, so read it. `packages/agent-runtime/src/knowledge-facts/__tests__/real-models.ts` does the same with a model of yours, and says how.

The same is there as routes: everything below `…/knowledge-bases/<base>/facts` ([runtime-openapi.json](runtime-openapi.json)).
