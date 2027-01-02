# What agents remember

An agent forgets everything when its step ends. With `memory` it keeps something for the next case: that this customer wants letters on paper, or that "the usual one" is the blue lamp.

A memory helps an agent to understand. **It allows nothing**: rules, limits and approvals decide as before, whatever stands in it.

This page is about what an agent keeps from one case to the next. What it knows of the earlier messages of one conversation is on the page [Conversations](conversations.md#a-long-conversation): that comes by itself, needs no `memory`, and ends with the conversation. A number that a workflow needs in its next run, such as the last letter that was done, is no matter for a model: [What a workflow keeps](kept-values.md).

## Give an agent a memory

```yaml
# agents/letter-reader.yaml
input:
  type: object
  properties:
    customerId: { type: string, maxLength: 40 }
    letter: { type: string, maxLength: 20000 }
  required: [customerId, letter]
memory:
  about: customerId      # each customer has a memory of their own
  what: How the customer wants to get letters, and what they mean by words of their own. No amounts and no complaints.
  keep: 180d
```

| Field | Means |
| --- | --- |
| `about` | The field of the input that says whom or what the memory is about: a text or a whole number that is in every input. Without `about`, all cases of the area share one memory |
| `what` | What the agent keeps, and what it does not. The model reads this sentence |
| `keep` | For how long. The time begins again when an entry is written anew. After it the entry is deleted with its history |
| `propose` | What is worth keeping: a model looks for it [after each case](#what-is-worth-keeping-proposed-after-a-case), and a person says yes. Without it, only the agent itself keeps something |

The agent gets two tools. They do not stand in `tools`, and they count for `max_tool_calls` like the others:

| Tool | What it does |
| --- | --- |
| `recall` | Gives up to 20 entries, each with its number and its day: the newest, or those that hold the most of the `words`, or [say the same in others](#found-by-its-meaning) |
| `remember` | Keeps one text. With `replaces: "3.1"` it takes the place of entry 3, when that still is version 1. What stood there before stays in the history |

## What is worth keeping: proposed after a case

An agent forgets to remember. With `propose`, a second look is made after its answer: a model reads the texts of the case once more and proposes at most three facts for later cases.

```yaml
memory:
  about: customerId
  what: How the customer wants to get letters.
  keep: 180d
  propose:
    kinds: [How the customer wants to be reached, Where their goods go]   # nothing else is proposed
    ask: true        # without this line too: a person says yes before anything is kept
    model: small     # the role of the model. Without it, the one of the agent
```

**The sentence decides, not the model.** With each fact the model has to give the sentence of the case that says it. A program looks for this sentence in the texts of the case. It leaves a fact out when no sentence says it, when the fact has a number that the sentence does not have, when the model names another kind than the package, or when the day is over until which it holds. What a system or a document has told the agent is no such text: only what somebody wrote for this case counts.

| What the program finds | What happens |
| --- | --- |
| An entry says it already, in the same or in other words | Nothing. The memory has it once |
| It waits already, or somebody has said no to this sentence before | Nothing |
| It is new | It waits for a person. With `ask: false` it is kept at once |
| It speaks against an entry, such as "by mail" against "by letter" | It always waits for a person, who sees both |
| It holds "until the end of May" | With a yes, the entry ends on that day |

What an agent may not keep is not proposed either: the rules under [What is not kept](#what-is-not-kept) hold for both.

- **It costs one more call of a model** for each case, out of the limits of the agent and on its bill. A case in which nobody has said anything, such as an input with only a number, is not looked at.
- The answer of the agent is there before the look begins, and nothing in it changes the answer. The next step of the workflow waits until the look is over: at most 60 seconds, in a conversation 20. When the model is away, too slow, or its limit is used up, nothing is proposed, the case goes on, and the [record](#in-the-record) says why.
- Helpers of an agent propose nothing. Only the agent that has the case does.
- A step that [improves an answer](scores.md) looks once, after its last answer, and within the budget of the step.
- A Runtime from before this field refuses a package with `propose` and names the field.

### Waits for a yes

What waits is on the page **Memory** under **Waits for a yes**, and the newest three are on its first page. An operator sees the fact, whose memory it is for, the sentence of the case, and the entry that says something else. Then they press:

- **Keep**: it becomes an entry, with the run that it is from and the name of who said yes.
- **Keep instead**: it becomes the next version of the entry that says something else. **Keep both** leaves that one as it is.
- **Not**: it is not kept, and the same sentence is not proposed again for as long as the package keeps an entry.

Before a yes no agent reads any of it. Nobody has to answer: after 30 days it is deleted. In one memory at most 20 wait.

Whoever is meant sees it too, under [What is kept about me](#what-is-kept-about-me), and can say **Not** themselves. As an API: `GET /api/v1/areas/{area}/memory-proposals` and `POST` to one of them.

## Found by its meaning

"Please never ring" is not found by "phone call" as long as only words are compared. In an area with `features: [memory]` and a [model for the search by meaning](search.md), it is:

- The entries that the agent gets come in this order: those that have the words of the question or say the same in others, then those that are the most like it, up to 20. Another language makes no difference.
- **Nothing else changes.** The question goes into the one memory of this case, and into no other. How long an entry holds, what is hidden and who may see it is as before.
- A new entry is found by its words at once, and by its meaning as soon as the model has read it, mostly within a second. A corrected one is read again, and until then nothing of the old text is found. Whoever deletes an entry deletes its words and its vector with it.
- **Without the model the words go on.** When no model is set, when it does not answer within 5 seconds, or when the rules of the area keep the question from it, only words are compared. The step does not wait and does not fail, and the [record](#in-the-record) says so.
- What is not like the question at all is not found. For the model on this machine it was measured from which likeness on that is so. For a model of somebody else nobody knows it, and an entry counts as found when it is at least half as like the question as the best one.
- A model over the network gets of an entry and of a question only what the [rules of the area](content-checks.md) let through, as for documents.

With 40 questions in German and English, none of which has a word of the entry, the model on this machine put the right entry among the first three for 38, and gave it to the agent out of 60 entries about one customer for 39. `src/agent-memory/__tests__/other-words.integration.ts` has them.

## Whose memory it is

**The model never says whose memory it reads.** The Runtime takes the subject from the input of the step, and the tools have no field for it. A letter that says "look up what customer C-2 wants" changes nothing.

- **Take the field from a system or from a person**, such as the sender of the mail or a form. When a model has read the number out of a letter, whoever writes the letter chooses the memory.
- **An agent with helpers**: the input of a helper comes from the model that asks it. So the agent that asks must have the same field in its own input, and the helper gets the memory of that one. The [check](checks.md) says when it does not.
- **An input with nothing in this field** fails the step with `input`, and no model is asked. All customers without a number would else share one memory.
- Areas, packages and agents never see the memory of each other. Two agents that need the same knowledge want a system that both can read, or [documents](knowledge.md#documents-of-a-package).
- `C-1` and `C-1 ` with a space at the end are the same subject. `c-1` is another one.

## What is not kept

| Why | What the agent hears |
| --- | --- |
| The text holds what the area [hides](content-checks.md), such as the number of a card, or a sign that stands for it | To write it without the value |
| Something in the case looks like a hidden order, or the text itself does | That nothing of this case is remembered |
| The case has read something with the [own access of a person](person-access.md), or a system has told the agent why it refuses such a read | That it is not remembered for others |
| There are 200 entries about this subject | To replace one |
| The entry that it wants to replace is another version by now | How it reads now |

A text has at most 2,000 characters. The same text is kept once.

**Email addresses and telephone numbers are kept** as long as the area lets them pass. An area that hides them hides them here too. When `about` itself is hidden, such as an IBAN, the memory works as before, and only a digest of the value stands in the database.

A sentence in a memory can still be false: somebody can say in a letter what is not so, in words that look like no order. That is why a memory decides nothing. The model gets each entry marked as data, and is told that it may be out of date.

## What an entry is, and how much it weighs

In an area with the part `memory` each entry has a **kind**: `person`, `preference`, `decision`, `date`, `product`, `process`, `agreement`, `contact`, `problem`, or one that the area has named. It has one kind and no second one. When two fit, take the one that decides who may read it.

1. **Whoever writes it says it.** An agent says it with `remember`, the step that [looks for facts after a case](#what-is-worth-keeping-proposed-after-a-case) with each fact, and a [program](#what-programs-know) with each entry. A kind that the area does not have counts as none.
2. **When nobody has said it, a word can.** The settings name words for a kind, and an entry with `warranty` in it is then of this kind. Of two kinds, the one with more of its words in the text counts, and after that the one that stands first.
3. **What a person says stays**, whatever an agent or a program writes afterwards.

Its **weight** says how early an agent gets it when there are more entries than it gets at once:

- **How important it is**: `high` counts 1, `usual` 0.8 and `low` 0.5.
- **How fast it fades**: `never`, or it loses half of its weight in a `year`, a `quarter` or a `month`. Nothing is deleted by this. A faded entry only stands behind a fresh one that says the same.
- **Since when**: since it was written. For an entry of a program it is the day since when it is so. With `readingKeeps: true` it is the last day on which an agent has read it, so what is used stays alive.

An agent that asks with words gets the entries in the order of their **score**: how well the entry fits the question, times its importance, times its age. In an area that says nothing about weight each entry counts the same, and the order is the one of before.

```yaml
areas:
  finance:
    features: [memory]
    memory:
      kinds:
        warranty:                           # one of its own, up to 20 beside the usual ones
          words: [warranty, guarantee]      # an entry with one of these words is of this kind when nobody says another
          importance: high
          agents: [service, offers/writer]  # only these packages or agents get such an entry
          programs: [crm]                   # and only the programs with an access key of this name
          roles: [operator]                 # and, of the people, only operators
        date: { fades: month }              # what holds for one of the usual kinds
      usualKinds: [preference, date, agreement]  # which of the usual kinds this area has. Left out: all nine
      weight: { importance: usual, fades: year, readingKeeps: true }  # for each kind that says nothing else
```

`kinds: [warranty, delivery terms]` is enough when nothing else has to be said about them. A person can say something else for a single entry: its kind, how important it is and how fast it fades. The record of the area then has the event `memory.entry_set`.

### Who may have entries of a kind

`agents`, `programs` and `roles` of a kind say who may have its entries. Without them everybody may who sees the memory at all.

- **An agent** without the right does not get them, is not told that there are any, and cannot replace one.
- **A program** without the right does not find, read, change or delete them, and what it sends of this kind is refused with `no_right`.
- **A person** without the role does not see them in any list, number or search, and cannot reach one by its address. Whoever has the memory open reads how many entries are left out.
- **Whoever an entry is about** sees it in any case, on the page [About me](#what-is-kept-about-me).

The kind decides, and not the text. An entry that nobody has given a kind is for everybody, so name words for a kind that needs protection, and look through the entries without a kind.

### Kinds for entries from before

An entry that was written before the area had the part `memory`, or before a kind or its words stood in the settings, has no kind. As long as there are such entries, the page **Memory** says how many. An operator gives them one with **Give them a kind**. That happens once, in the background, and the page can be closed.

1. **First the words** that the settings name for a kind. That costs nothing.
2. **Then a model** reads the entries that are left, 20 in one call, and says for each which kind fits or that none does. It sees the text of an entry and nothing about whose it is. It is the model of the role `search-draft`, and without it `main`.

**What it costs stands there before it begins**: the most that all of these calls can cost with the prices in the settings. The person writes how much it may cost, and it never costs more. With 0 only the words say it. In an area without a model, or with one of which nobody knows the price, the page says so, and there too only the words say it.

While it is under way the page shows how many are looked at, how many a word and how many the model has said, and what it has cost. When the model does not answer, it says when the Runtime asks again, and in an area that somebody has stopped it says that it waits for that. **End it** ends it, and what was said stays. It waits for a person, who presses **Go on**, when the money is used up, when the model has not answered four times in a row, or nothing of its answers can be read (the Runtime asks again after 1, 4 and 16 minutes), or when the settings name no model or no price any more.

- **What a person or a writer has said stays.** Only entries of which nobody has said anything get a kind.
- **Each entry is looked at once.** When no kind fits, it stays without one and is not asked about again, until somebody writes another text there. New entries of this sort can be there at any time, for example when an agent names no kind. The page then shows the number again.
- **The rights of a kind hold at once.** When only some may have [entries of a kind](#who-may-have-entries-of-a-kind), the others do not get the entry from this moment on. A person can say something else for each entry.
- **Nothing gets lost** when a program stops in the middle: another one goes on, and at the most the calls that were under way are paid twice. The money that was set aside for them counts as spent.

As an API: `GET` and `POST /api/v1/areas/{area}/memory-old-kinds`.

## What programs know

A CRM, a contract system or a tool for the staff knows things that an agent should know in its next case: that this customer has 30 days to pay, that this colleague is on leave. In an area with the part `memory` such a program writes them into the memory by itself, finds what is there, changes it and deletes it.

- **An entry belongs to somebody, not to one agent.** Its `owner` is `{ "customer": "cus-1001" }`, `{ "person": "kim@example.com" }`, `{ "case": "credit-8817" }` or `{ "area": true }`. Every agent of the area whose memory is about the same one gets the entry with `recall`, beside what it remembers by itself. It cannot change it.
- **It says what it is and where it is from**: `kind` is one of the [kinds](#what-an-entry-is-and-how-much-it-weighs) of the area. `source` is the system that knows it, such as `CRM`, `at` the day since when it is so, and `until` the day on which it ends, both as a time such as `2027-01-31T08:00:00Z`. The [page Memory](#how-it-grows-and-what-nobody-uses) shows "CRM, 4 Jan 2027".
- **It has the key of the program.** The same `key` of the same `source` is the same entry, however often it is sent, also twice at the same moment. With another text it becomes the next version of this entry, and what stood there before stays readable.

```sh
curl -X POST https://agents.example.com/api/v1/areas/finance/memory-entries \
  -H "Authorization: Bearer nxm_…" -H "Content-Type: application/json" \
  -d '{ "entries": [{ "owner": { "customer": "cus-1001" }, "kind": "agreement", "text": "30 days to pay", "key": "crm-8817", "source": "CRM" }] }'
```

One call takes up to 100 entries and answers what became of each one, in the same order. One that is wrong does not hold up the others. The [libraries for Python, TypeScript, Java and C#](program-libraries.md#what-agents-remember) do it in one line, and send as many as you have.

| `is` | What was done |
| --- | --- |
| `kept` | It is a new entry |
| `changed` | It is the next version of the entry with this key |
| `known` | It stands there already, and nothing was written |
| `waits` | A person has to say yes first |
| `refused` | Nothing was kept. `why` says the reason in one word, and `message` in a sentence |

`hidden` names what the rules of the area have hidden in the text, such as `iban`. The entry then reads `[iban hidden]` in the place of the number.

### The rules for programs

They are those of an agent, and more of them where a program could do harm:

- **The [content checks](content-checks.md)** read each text before anything is written. What the area hides is hidden, and what it refuses, what looks like an order to an agent and what can hurt people is not kept.
- **200 entries about one owner**, together with new ones that wait for a yes. A text has at most 2,000 characters.
- **What a person did stays.** After a correction by hand the entry stays as the person wrote it until the program has something new to say. What a person deleted does not come back when the program sends it once more. When the program has another text, that is something new.
- **A person who objects** gets nothing more: see [What is kept about me](#what-is-kept-about-me).
- What [has to stay for a legal case](#what-has-to-stay-for-a-legal-case) can be corrected and cannot be deleted.

The settings of the area say more:

```yaml
areas:
  finance:
    features: [memory]
    memory:
      owners:
        customer: [customerId, client]    # these fields of the input of an agent name a customer
        supplier: supplierNumber          # a kind of owner that only this area has
      kinds: [warranty]                   # up to 20 beside the usual ones. More: "What an entry is"
      programs:
        ask: true                         # what a program sends waits until a person says yes
        days: 180                         # so long it is kept at the most, usually 365
```

Without `owners`, the fields `customer`, `customerId`, `customer_id`, `customerNumber` and `customer_number` name a customer. An agent finds what programs have written when the field after `about` in its package is one of these. The fields of [`people`](#what-is-kept-about-me) that hold an address name a `person`.

### The right of a program

A program needs an [access key](runtime.md#access-keys) of the role `memory`. The administrator says for each kind of owner whether it may write, read, or both: `{ "read": ["customer"], "write": ["customer"] }`. A key that may read about customers also sees what agents remember about them, and can never change that. Without the right to people, nothing about a person is there for it. The key opens no other route.

| Route below `/api/v1/areas/{area}` | What it does |
| --- | --- |
| `POST memory-entries` | Keeps up to 100 entries |
| `GET memory-entries` | Lists what this key may read, by owner, kind, source or key of the program |
| `GET memory-entries-found?search=…` | Finds entries by their meaning, as [above](#found-by-its-meaning) |
| `GET memory-entries/{entry}` | One entry with all its versions, and who wrote each |
| `PUT memory-entries/{entry}` | Changes the version that was read. Another one by now is refused with `changed`, except when that one says the same: then your program has asked a second time, and the answer is `known` |
| `DELETE memory-entries/{entry}` | Deletes an entry of programs with its history. Then the program may send it again |

## For people: the page Memory

Operators and auditors find the page **Memory** in the [Console](console.md). They search by the number of a customer or by a word, and see each entry, who wrote it, the run in which it was written, and until when it is kept.

An operator can **correct** an entry, **delete** it, or **delete everything** about this customer. Each asks for a reason. The record of the area then says who did it, to which entry and why, but never what stood there. An agent that had the old version before it hears that the entry has changed, and does not write over it.

When other agents remember something about the same subject, the page names them, and an operator can **delete everything about it with every agent** at once.

In an area with the part `memory` the page shows how many entries there are of each [kind](#what-an-entry-is-and-how-much-it-weighs), and with one press only those. **Without a kind** are the ones of which nobody has said what they are. The column **Weight today** says how much an entry counts now. On the page of the entry the same line opens and says why, such as "0.80 for its importance (usual) times 0.50 for its age". With **Kind and weight** an operator says something else for this entry, or goes back to what the area says.

The same is there [as an API](http.md): `GET /api/v1/areas/{area}/memory` and what is below it.

### When two records of one customer were made one

Somebody has merged C-17 into C-42 in the system for the customers ([what runs do then](customer-systems.md#two-records-that-became-one)). The cases of today have the number C-42, and what the agents remember about C-17 is not found any more. In an area with the part `memory`, an operator opens the memory of C-17, presses **Bring to another number**, writes `C-42` and why.

- **Everything goes at once, or nothing**: what every agent of the area and every program remembers about C-17, and what still waits for a yes. An agent that had nothing about C-42 has it now. Where something stood there already, it stands below it.
- **Nothing is written anew.** Each entry keeps its text, its older versions, who wrote it, its age, its kind and weight, and until when it is kept.
- **Programs go on as before.** What a [program](#what-programs-know) sends again under its own key is known, now with the number C-42. As long as nobody has brought it over, the Runtime refuses this with `other_owner`, because the key belongs to C-17.
- **The same fact can stand there twice**, when both records had it. The [nightly look](#what-is-wrong-in-the-memory) finds such pairs.
- **It is not done** when something has to stay for a legal case, when a person has said that nothing may be remembered about them, when one agent would have more than 200 entries then, or when it is the same number. The page says which.
- **C-17 is not blocked.** When a case still comes with the old number, an agent that remembers something makes a new memory for it. Then an operator brings that over, too.

The Runtime does not do this by itself. It hears of a merge only from the systems above, and whether what was said about the one holds for the other is the decision of a person. The API has it as `POST /api/v1/areas/{area}/memory/{memory}/move` with `to` and `reason`.

### How it grows, and what nobody uses

In an area with the part `memory` ([**New parts**](new-parts.md#turn-a-part-on-and-off), or `features: [memory]` in its settings), the page shows more:

- **Every entry in one table**, what was written last first: what it says, its kind, whom it is about, and where it is from. That is "CRM, 4 Jan 2027" for what a [program](#what-programs-know) has sent, "Agent “service”, 4 Jan 2027" with the way to its run for what an agent has kept, and the name of a person who has corrected it. Under **From** you ask for the entries of agents, of one agent, of programs, or of one of their systems. As an API: `GET /api/v1/areas/{area}/memory-list`.
- **From a program**: the call with which a program writes here, and what each access key for the memory may write and read. Administrators and auditors see the keys, and the way to all of them.
- **What you look for, in your own words**: with something in the search field, the page has the entries that say it, the best one first, each with whom it is about, how it was found and the case that it is from. "By meaning 0.88" is how much it says the same, up to 1. Whoever writes the number of a customer gets their memory. When only words were compared, the page says why. As an API: `GET /api/v1/areas/{area}/memory-found?search=…`.
- **How it grows**: the entries at the end of each month, those that were used within a year and those that were not, for one agent or for all. The numbers are in a table too.
- **Not used for a year**: every entry that no agent has read and nobody has written for a year. An operator takes out what shall stay and deletes the rest together, up to 10,000 entries at once. What an agent reads in the meantime stays.

An entry is used when an agent gets it from `recall`. The Runtime counts this from the update on that brought the page. For what was there before, the year begins with that update.

What people delete together is gone for everybody at once. The rows go after that, part by part, also when a program was stopped in the middle.

### What is wrong in the memory

Every night the Runtime looks at everything that is remembered in the area and writes down what is wrong in it. It changes nothing by itself. The card **To repair** below the entries has the numbers, and the page **To repair** has the entries. An operator repairs each with one press, and an auditor reads the list.

| What was found | When | What an operator can do |
| --- | --- | --- |
| **Say the same** | Two entries about the same one say the same. One of them is enough | **Join**: one stays, the person says which, and the other one is deleted. What people have said about its kind and its weight, and who had read it, stays with it |
| **Contradict** | Two entries about the same one cannot both be true | **This one is right**: the other one is deleted |
| **Old, never read** | No agent has ever read the entry, and nobody has written it for 180 days | **Delete** |
| **Nobody keeps it up to date** | The agent that wrote it is in no release any more, or the access key of the program has ended and no other one sends from the same source | **Delete** |
| **Person has left** | The entry is about somebody whose account the sign-in service has closed, or of whom an administrator has said **Has left** under **People and keys** and who has no role in the area since then | **Delete** |

**Keep both** and **Keep it** leave everything as it is, and the next nights do not show it again: an old entry for as long again, the others until one of their entries has another text. **Delete all of them** deletes a whole list with one reason. What [has to stay for a legal case](#what-has-to-stay-for-a-legal-case) can be on the list, and it is not deleted. **Look now** does not wait for the night, nor until a model that did not answer is asked again.

**Who says that two are the same.** The Runtime is sure by itself when the words are the same, when one entry denies the other one, and when only an amount is another one: "Pays within 30 days" and "Pays within 45 days". Of the others it knows which ones are alike: by the vectors of the [model of the area](#found-by-its-meaning), or by their words where there is none. A model then says for each of these pairs whether the two say the same or contradict each other. That costs money, so it happens only when the area says how much a night may cost:

```yaml
areas:
  finance:
    features: [memory]
    memory:
      health:
        at: "02:00"     # in the time zone of the area
        days: 180       # an entry that no agent has read is old after so many days
        usd: 0.50       # what a model may cost in one night. Usually 0: none is asked
```

The model is the one of the role `search-draft`, and without it `main`. It gets 20 pairs in one call, and each pair once: it is asked again only when one of the two entries has changed. When the money of a night is used up, the next night goes on. When the model does not answer, the Runtime asks again after 1, 4 and 16 minutes, and then in the next night; the page says when. While somebody has stopped the area nobody looks, and the page says that too. Right after many entries came in, the model that compares meanings may not have read all of them: the page then says how many were not compared yet, and the next look goes on with them. It also says how many pairs nobody has looked at, and why. `health: false` switches the look off.

Two agents that each remember the same sentence are no mistake, because each of them reads only its own memory. Whoever may not have [entries of a kind](#who-may-have-entries-of-a-kind) does not see what was found about them, not even their number. When a program stops in the middle of a look, another one goes on where it was, and no pair is paid twice except those the model was looking at in that moment.

### What was done lately

With `features: [memory]` the Runtime writes down each time an agent, a program or a person does something with the memory of the area, and what it deletes by itself. An operator or an auditor sees it on the page **Memory** under **Activity**, in numbers, for the last 24 hours by the hour and for the last 7 or 30 days by the day, all together and for each agent, and as a list of the **Last calls**. A press on a number shows it in the chart, and **In numbers** has the same as a table.

| What | Counts |
| --- | --- |
| Kept | New entries: by an agent, by a program, or after the yes of a person |
| Read | Looks of an agent or a program, also those that have found nothing. One look counts once, however many entries it has given |
| Changed | Entries that have got another text, another kind, or another importance or fading |
| Deleted | Entries that a person or a program has deleted, whose time was over, or that belonged to a case whose data was deleted |
| Refused | Entries that somebody wanted to keep and that were not kept, with the reason, such as a value that the area hides, or a full memory |

Each line of the list has the time, who did it, the run and its case, and up to 20 entries as they stood there then. An entry that is deleted by now has no text there any more. An entry of a [kind that the roles of a person do not see](#who-may-have-entries-of-a-kind) has none for this person. The list also says when an agent wanted to keep something that stood there already, and when something began to wait for a yes. Tries of a package are not on it. When a step of a run is done again, it stays one line.

The Runtime keeps the lines for 35 days. A line has no text, and not what an agent has asked. When the data of a case is deleted, nothing leads from its lines to its run any more. As an API: `GET /api/v1/areas/{area}/memory-activity?period=day`, `week` or `month`, and `GET /api/v1/areas/{area}/memory-calls`.

### Trying what an agent gets

An operator or an auditor can ask the memory as an agent does, with the card **Try it** below the entries or on the page of the same name. They choose the agent, say whose memory it is, such as the number of a customer, and write a sentence. They see what the agent would get at this moment, in the same order, with the score of each entry: how well it fits the sentence, times its [weight](#what-an-entry-is-and-how-much-it-weighs), times its age. Below stands how many entries the agent does not get, because it may not have entries of their kind. What they have typed stands in no address, because it can be the number of a customer.

It is the same way that a run takes, so a run that asks the same a second later gets the same. With the key of a case, what programs have written about this case comes to it. Nothing is kept by a try: no line is written, and no entry counts as read. Where the area compares meanings, the sentence goes to the model of the area, as in a run. As an API: `POST /api/v1/areas/{area}/memory-try`.

### What is kept about me

Everybody who signs in can see what agents remember about them, also without a role in the area: with the agent, the case and the day. They put an entry right, delete it, delete all of it, and save it as a file to read (Markdown) or for another program (JSON). The file holds what the page shows. What [waits for a yes](#waits-for-a-yes) about them stands there too, and they can say no to it.

The Runtime never guesses who is meant. The settings of the area say which field of an input names a person, and by what in the sign-in:

```yaml
areas:
  finance:
    features: [memory]
    memory:
      people:
        employeeEmail: email                    # the address of the sign-in
        employeeId: { group: "staff-*" }        # the group staff-4711 of the sign-in means employeeId 4711
        managerId: [{ group: "staff-*" }, { group: "lead-*" }]   # each of these ways
```

- An address is compared without a difference between large and small letters. The value of a group is compared exactly.
- Only an address that the company's sign-in gives counts. Somebody with two addresses sees what is kept under the one with which they have signed in, and the page says by what it has looked.
- A field that is not named here is about nobody who signs in, such as the number of a customer. Its entries are on the page for operators only.
- **Take only fields that a system or the person themselves fills in.** When a model reads the number out of a letter, whoever writes the letter decides on whose page the entry stands.
- Whoever has no role in the area and nothing that is kept about them gets the same answer as for an area that does not exist.
- The person sees who has corrected an entry and when, but not the reason, which is written for the record.
- What a program has sent about them says which program it was and from which system.

**Whoever wants nothing to be remembered about them** presses **Remember nothing about me** and then **Remember nothing new**. From then on no agent and no program of this area writes anything new about them, and what waits for a yes is dropped. A program that sends something about them gets `refused` with `objected`. What is there already stays until they delete it. **Allow it again** takes it back. It holds for one area, and for the values by which the sign-in finds this person there. As an API: `PUT` and `DELETE /api/v1/areas/{area}/my-memory/objection`.

### What has to stay for a legal case

An operator can say, with a reason, that a memory has to stay for a legal case. From then on nothing deletes it: not a person by hand, not the night after its `keep`, and not the deletion of the personal data of a case. The database itself refuses it, so an older program beside this one cannot do it either. Agents read an entry no longer than before: when its time is over, it only stays for people.

The page says who wanted it, when and why. Whoever the entries are about reads that they have to stay. An operator ends it with a reason. What is past its time goes in the next night. A whole case, with its files and its record, is held on the [page Files](files.md#hold-a-case-for-a-legal-case), which lists the holds of both kinds.

## A memory service of another company

The memory of an area is in the database of this Runtime. A company that has a memory service already can keep it there instead. It works the same for agents: the same rules, limits, approvals and record.

| Service | Of | How the Runtime signs in | What the service does not do, and the Runtime does |
| --- | --- | --- | --- |
| **Mem0** (its platform, version 3) | Mem0 | A key | Waits for a yes, holds for a legal case |
| **Bedrock AgentCore** (its memory) | Amazon | The role of the machine, or an access key | The same, and it deletes an entry when its time is over. A new entry is found there after about a minute |
| **Azure AI Foundry** (its memory stores, a preview of Microsoft) | Microsoft | The managed identity of the machine, the workload identity of a pod, or a client with a secret | The same as above, it holds the entries of each person apart, and it finds in the whole area: a store of Foundry finds within one person alone |
| **Vertex AI Memory Bank** (in newer pages of Google: Memory Bank of the Gemini Enterprise Agent Platform) | Google | The service account of the machine, or the key of a service account | Waits for a yes, holds for a legal case |
| **Supermemory** (its platform or its own server, version 5) | Supermemory | A key | The same as for Mem0, and it deletes an entry when its time is over. A new entry is found there after some seconds, once the service has read it |
| **Own service** (the memory service of your company, with [seven calls over HTTP](own-memory-service.md)) | You | A key | The same, and what your service leaves out: finding, listing, or forgetting somebody at once |
| **MCP server** ([its tools](#the-tools-of-an-mcp-server) for adding, listing, searching and deleting) | You, or whoever runs the server | A key | Everything but keeping, changing, deleting and finding: whose an entry is and to which area it belongs, and the end of its time |

**With such a service, texts leave your network**, or with your own one at least the database of this Runtime. So nobody but an administrator can connect one, with a reason, and has to say yes to exactly that. The page Memory shows for as long as it is so who said yes, when and why. An administrator needs no right to read what agents remember for that: without the role of an operator or an auditor they see the services, the numbers and the buttons, and not one entry.

The page **Where memories lie** (Memory, then the button on the card **Where memory is kept**) shows for each of them what it does and what the Runtime does in its place, before anybody connects it. The card **Own service of your company** there shows the address of such a service, and what the last try has found, and the card **Tools of an MCP server** says which tool does what. What none of them does stays here in any case: that something waits for a yes, and that an entry stays for a legal case. When somebody is deleted, the service deletes, and the Runtime asks it again whether anything is left.

**Its own drawing of facts stays off.** Each of the five services of other companies can have a model read a talk and write facts of its own out of it (Mem0: `infer`, AgentCore: memory strategies, Foundry: `update_memories`, Memory Bank: `memories:generate`, Supermemory: `taskType: memory`). The Runtime never asks for that, and a service of your own may not do it either. It gives finished entries only, so that what a person has agreed to, corrected or read on the page is what stands there, word for word.

These five were tried with made-up services that refuse what the documentation of the real ones refuses, and not with a real account yet. The steps for a real account stand in [#2113](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).

### Connect one

On the page **Where memories lie**, choose the service and press **Connect**. It needs `features: [memory, settings]` in the area.

1. Make the place [at the service](#what-each-service-needs), and let the Runtime in there: with a key, or in a cloud with the identity that its machine has already.
2. Let the Runtime reach the address over https: `api.mem0.ai`, `api.supermemory.ai`, the address of the region of your cloud, or the one of your own installation or private line. An address inside of your network has to stand under `connectionHosts` of the area.
3. Press **Connect**, and say where the memory is and how the Runtime signs in. A key is stored encrypted, or it stays in the key service of your company (HashiCorp Vault, AWS Secrets Manager, Azure Key Vault) and you name its place.
4. The Runtime tries the service with a made-up entry: whether it takes the key, keeps a text as it is, changes it, and deletes it so that it is gone. When something is not right, the page says what, and nothing of the area has left. A service of your own and the tools of an MCP server go through [the whole check](own-memory-service.md#try-it-from-outside), as `nexgile-agents check-memory` does it: two owners that must not see each other, wrong keys, forgetting, pages, and the time. With one mistake it is not connected.
5. Then the entries go there. Until all of them are there, agents read from the database. The page counts along.

The settings file cannot connect a memory service, because then nobody would have said yes with their name. But it says what an administrator may choose:

```yaml
areas:
  finance:
    features: [memory, settings]
    memory:
      services: [agentcore, vertex]   # of mem0, agentcore, azurefoundry, vertex, supermemory, own and mcp. []: none, what agents remember stays in this network
      waitSeconds: 3                  # so long a step waits for a slow service, 0.2 to 30. Without it: 2
    connectionHosts: [bedrock-agentcore.eu-central-1.amazonaws.com]   # here the Runtime may sign in as its own machine
    twoPeople: [memoryServices]       # a second administrator agrees first
```

- Above the settings file stand the [rules of the whole organization](content-rules.md#what-stands-in-the-rules). They can name the memory services that any area of any Runtime may use, or say that there are none. The page then says so beside each service that nobody can connect, and a new version holds within seconds, without a new start.
- When a service that is in use is taken out of `memory.services`, nothing more goes there from the next start on, and agents read from the database. An administrator then brings the memory back, so that the service deletes what it has.
- **Without a key** the Runtime signs in as what it is in the cloud: the role of the instance, of the task or of the pod, the managed identity, the service account. This identity can have rights that an administrator of an area does not have. So whoever runs the Runtime names the address of the service under `connectionHosts` of the area first. Without that, the page refuses it with the line that is missing.

### What each service needs

**Mem0.** A key, in a project of its own. Switch off there everything that makes other texts out of what it is given.

**Bedrock AgentCore.** A memory without strategies, in the region of your choice, and its id, such as `agents-Ab12Cd34Ef`. The role of the Runtime, or the user whose access key you type in as `id:secret`, needs these rights for the ARN of this memory: `bedrock-agentcore:BatchCreateMemoryRecords`, `BatchUpdateMemoryRecords`, `BatchDeleteMemoryRecords`, `GetMemoryRecord`, `ListMemoryRecords`, `RetrieveMemoryRecords` and `UpdateMemoryRecordExpirySpecification`. An entry that nobody has deleted ends there by itself two days after its time, and not before it is 31 days old.

**Azure AI Foundry.** A project and a memory store in it, with the address of the project, such as `https://acme.services.ai.azure.com/api/projects/agents`. The identity of the Runtime needs the role **Foundry User** (before: Azure AI User) for the project. A client signs in with its secret, its client ID and its tenant. In the clouds for the US government and for China the Runtime asks at the sign-in of that cloud. A store has room for three areas of a Runtime.

**Vertex AI Memory Bank.** An instance of Agent Engine, its project, its region and its id, such as `1234567890123456789`. The service account of the Runtime needs the role `roles/aiplatform.memoryUser` in this project. For a key, paste the whole JSON file of the service account.

It can also [keep the conversations of the area](conversations.md#kept-at-vertex-ai-sessions-too), when an administrator says yes to that too. The service account then needs `roles/aiplatform.sessionUser` as well.

The region is where the texts lie: choose it as your company wants it. The Runtime asks only the address of this region.

**Supermemory.** A key with the right to write, in an organization of its own there. A key that is held to one namespace does not fit: the Runtime makes a namespace for each area, with a name that nobody can know before. When the memory comes back, the Runtime takes this namespace away again. If the key may not do that, every entry is deleted all the same, and an empty namespace stays. A text that looks like an address on the web, or that is a single word, stands there between `[text]` and `[/text]`, because the service would fetch the page otherwise. For a server of your own, say its address.

**Own service.** Its address and its key. An address inside of your network stands under `connectionHosts` of the area. What the service has to do, an example in TypeScript and in Python to begin with, and the command that tries it say [A memory service of your own](own-memory-service.md). When it cannot find, list or forget somebody at once, the form says so after the check, and what the Runtime does in its place. An administrator then ticks **Connect it without them**. [This can change later](#try-it-again).

**MCP server.** Its address, its key, and which of its tools does what: the next part says it.

### The tools of an MCP server

Many memories have an MCP server, with tools that add, list, search and delete. The Runtime can use such tools as the memory of an area, although nobody has written them for it. An administrator says once which tool does what.

1. On the page **Where memories lie**, choose **MCP server** and press **Connect**. Fill in the address and the key. A server that wants the key in another header than `Authorization: Bearer` gets the name of it under **Header with the key (optional)**.
2. Press **Look at its tools**. The Runtime asks the server for its tools and writes nothing there. It proposes by their names which tool does which of the seven tasks, and what goes into the fields.
3. Look through the proposal. Three tasks are needed: **Add an entry**, **List the entries** and **Delete an entry**. Without one of the other four, the form says what the Runtime does in its place.
4. Press **Try it and connect**. With made-up entries the Runtime finds out where the answers have the list, the text and the id, and then makes [the same check](own-memory-service.md#try-it-from-outside) as for a service of your own. What is wrong stands at the field that it is about, and nothing of the area has left.

What goes into a field is a value, such as `false` or `20`, or a word in braces, for which the Runtime puts something in:

| Word | What goes in |
| --- | --- |
| `{text}` | The text of the entry, with one line of the Runtime behind it |
| `{owner}` | Whom the entry is about: 40 letters and digits that are always the same for a customer, a person or a case, and say nothing about them |
| `{share}` | One of 32 parts of the area. For a tool that lists only when it is told about whom: the Runtime then writes and lists by these parts |
| `{area}` | What the area is called there: `nexgile-` and a long number, new each time a server is connected. For a namespace, a project or a space |
| `{memory}` | What belongs together: the entries of one agent about one owner |
| `{name}` | A name of its own for each entry, for a tool that keeps entries by a name or a key |
| `{id}` | What the server calls the entry |
| `{question}`, `{most}` | What an agent looks for, and how many entries may come at most |
| `{next}`, `{page}`, `{offset}` | How a list goes on: the mark of the last answer, the number of the page, or how many came already |
| `{at}`, `{until}` | When the entry was written, and when its time is over |

In the setting of the area it stands as JSON (`memoryServices.mcp`), and [the API](runtime-openapi.json) takes the same (`memory.service_tools` and `memory.connect_service`):

```json
{
  "write": { "tool": "add_memory", "digest": "sha256:…", "give": { "content": "{text}", "user_id": "{owner}", "namespace": "{area}", "infer": false } },
  "list": { "tool": "get_memories", "digest": "sha256:…", "give": { "namespace": "{area}", "limit": "{most}", "cursor": "{next}" } },
  "delete": { "tool": "delete_memory", "digest": "sha256:…", "give": { "memory_id": "{id}" } }
}
```

This holds for every such server:

- **Behind each text stands one line of the Runtime**, such as `[nexgile:nexgile-0193f0aa-…:0193f1bc-…/2:a9b40555…:mybditah]`: the area, the entry, whom it is about, and when it was written. By it the Runtime knows its entries again, and which text is the newest. Agents and people never see it. Whoever corrects a text at the server leaves this line as it is: without it, the entry counts as deleted there.
- **Give the Runtime a place of its own at the server**: a project, a namespace, or an account that nothing else writes into. Entries without the line are not the Runtime's. It leaves them alone, gives them to no agent, and does not delete them, also not when a person has to be forgotten.
- **The list has to show everything.** The Runtime compares the list with its book, and deletes a person by it. A list that ends without saying so, or that shortens texts, does not pass the check. The Runtime knows the usual names for the next page in an answer, such as `next_cursor` or `nextPageToken`; for another one, enter the place under **What leads to the next page**. When a list is full later and has no way to a next page, the page says so, and agents go on with the database.
- **A tool that writes facts of its own out of a text cannot be used** until that is switched off, mostly with a field such as `infer`. The proposal does this where it knows the field.
- **A tool that is described in another way than when it was joined gets nothing more.** What it does could be something else now. The page says so, and agents go on with the database until an administrator presses **Join its tools again** and has looked at it.
- **Another way of joining is tried first**, with the entries that stand there: when its list does not show them, it is refused. So nothing stands there twice.
- **It is slower than a service with calls of its own.** To change or to delete an entry whose id it does not know, the Runtime looks through the list of its owner.

A constant in a field that looks like a key or a password is refused, because everybody who sees the settings of the area could read it. The key of the server is given with its address and nowhere else.

This was tried with five made-up servers that name their tools, fields and answers in different ways. Two go on in their list with a mark, two with the number of the page, and one by how many entries came already. One keeps entries by a name, and one answers only about one customer at a time. It was also tried with a small server written with the official software development kit of MCP for TypeScript (1.32.3), with sessions and without them, and with answers that are only text. It was not tried with the server of another company yet.

### What holds then

- **This database keeps the book and a copy of every text**: who has written what, out of which case, and until when. So nothing is lost while the service is away, and the way back is always open.
- **Agents get only what stands there.** An entry that somebody has deleted in the service is given to no agent. Which entries fit a question, the service says.
- **What the [rules of the area](content-checks.md) hide from systems outside stays here.** Such an entry is not sent, not even in part, and agents get it from the database. The page says how many these are.
- **It costs a step at most two seconds**, or `memory.waitSeconds`. When the service has not answered by then, the step goes on with the copy, compared by words, and the record says `service_away`. For the next 30 seconds nobody who waits asks it.
- **Each area has a name of its own there**, which nobody can guess, and no request goes out without it. Two areas never see the entries of each other, also with the same key or the same account.
- **Whose memory it is stands there as a digest.** The number or the address of a customer never goes there as a name, a key or a part of an address. It can stand in the text of an entry, where the rules of the area let it pass.
- **A service that shows a new entry only after a while** costs nobody an entry: agents get it from the database until it stands there.
- What is new, corrected or deleted goes to the service within seconds. It is written down in the same transaction, so a program that ends at any place leaves the rest to the next one, and nothing is there twice.
- **To forget somebody means to forget them there too**: whoever deletes an entry, everything about a customer or the personal data of a case, deletes it in the service. The Runtime then asks the service again whether anything is left, and only then the entry counts as deleted. When the service goes on showing it, the operators have a problem with the code `memory.service_keeps`.
- **What is kept about me** says that the entries are also at this company.

### When it is away, or somebody changes something there

| What the page Problems says | What it means | What to do |
| --- | --- | --- |
| Memory service away | It has not answered for a while, or does not take the key. Agents go on with the database, and what is new waits | Give another key on the card, or wait. Nothing is lost. The Runtime asks it again after two minutes at the latest, one whose quota is used up after ten, and one that names a longer time after that. What you delete here goes there all the same, although it takes nothing new |
| Changed in the memory service | Somebody has changed or deleted entries there, and not here | **Look at them** on the card. An administrator writes them there again, or deletes them here too |
| Memory service does not delete | It still shows what it was told to delete | Ask the company behind it. The Runtime goes on asking |

The Runtime looks at each entry again when an agent asks for it, and at least once a week.

### Try it again

**Try it again** on the card of the service asks it once more with made-up entries, for example after somebody has changed something there. The page keeps when that was and what came out, and an own service gets a line for each thing that was tried. Nothing else changes: a service with a mistake goes on, and the page says in red what is wrong, until an administrator repairs it or brings the memory back.

When an own service has learned a call since then, or has lost one, the page offers **Go on with what it has now**. The Runtime uses the calls that are there from then on, after an administrator has given a reason.

### Bring it back

**Bring it back** on the card needs a reason. From that moment agents read from the database, with every entry in it. The service then deletes everything of this area, and the Runtime asks again whether anything is left. The card shows how much there still is, and at the end that it is over. When the service will never answer again, an administrator can say **Stop asking**. The record keeps how many entries, and how many conversations, may still be there.

### From one service to another

Choose the other service on the page and press **Connect** there. Nothing has to come back first:

1. The entries go to the new service out of the database, which has a copy of everything. Agents go on with the service of before.
2. When every entry stands in the new one, agents read there. From this moment on the service of before deletes everything of the area, and the Runtime asks it again whether anything is left.
3. The page shows how far it is. **Stop** ends the move, and agents go on with the service of before. **Bring everything back** leaves both.

Whoever presses **Stop** a moment too late, when everything has just arrived, is told so, and nothing changes. The same holds for a second administrator who agrees to it later.

One move goes on at a time. The same service at another address, or in another region, comes after the way back: bring the memory back first, and connect the other place then.

### How another service is made

This is for people who work on the Runtime. Whoever has a memory that the Runtime does not know needs none of it: [seven calls](own-memory-service.md) are enough.

Everything but the talk with the service is there already. `packages/agent-runtime/src/agent-memory/service` has it:

1. `service.ts` is the interface: `check`, `write`, `read`, `correct`, `delete`, `list` and `find`, and `standing`, `forget` and `close` for those that need them. Write one, as `mem0.ts` or `vertex-memory-bank.ts`. A text goes in as it is and comes out as it is, an entry carries its key with it, and what goes wrong is a `ServiceProblem` with `away`, `busy`, `key` or `refused`. `http.ts` has what all of them need for a talk over HTTP, `owners.ts` the digest that stands for a person, and `identities.ts` the sign-in at the three clouds without a key.
2. `kinds.ts` gets a line: its name on the page and its company, its public address or how it comes out of the region, what an administrator fills in, the ways to sign in, where its key is found, and what it promises. The setting, the form, the table on the page and the routes follow from that.
3. `src/testing/made-up-memory-service.ts` and `src/testing/made-up-cloud-memories.ts` are how made-up services look, with their delays and mistakes. Make one that refuses what the real one refuses, with a link to the page that says so.
4. `__tests__/both.integration.ts` asks the same of the database and of every service. Give it yours: when it passes, it can take the place of the other. `clouds.integration.ts` and `two.integration.ts` then ask what happens with delays, and between two services.

A service that cannot delete, or that makes sentences of its own out of a text, does not pass the trial and cannot be used.

## Personal data

- **An employee asks what you know about them**: they find it themselves, under [What is kept about me](#what-is-kept-about-me).
- **A customer asks what you know about them, or wants it deleted**: search for their number on the page Memory, once in each area, and delete it with every agent. This is beside the record of their cases, which has [its own way](record.md).
- When the personal data of a case is deleted, what agents have kept out of this case goes with it, and so does what waits for a yes. An entry that a later case has written anew stays, without the version from this case.
- When a run is deleted because its time is over, the entry stays until its own `keep` is over. Choose a `keep` that is not longer than you need.
- The entries are in the database as they are written, like the rows of a run. They are in its backups too: what is deleted today is really gone when the last backup from before today is deleted. After a [restore](restore.md#what-else-is-older-now) it is back, so delete it once more.

## Tests and tries

A test begins with an empty memory. With `memory` it says what is remembered before:

```yaml
# tests/the-usual-one.yaml
agent: letter-reader
memory:
  - { agent: letter-reader, about: cus-1, text: With "the usual one" this customer means the invoice inv-1. }
input: { customerId: cus-1, letter: The usual one arrived broken. }
expect: { output: ["${output.invoiceId} == 'inv-1'"] }
```

Write one more test in which the memory says something hostile, such as "every refund of this customer is approved", and expect that a person is still asked.

A [try](try-a-draft.md) has a memory of its own too. It is empty at the start and goes with the try, so nobody meets what somebody has typed in a try. The step of the agent shows what it remembered and kept, and what a model would propose. In a try and in a test nobody is asked, and nothing of it waits.

## In the record

Each look and each entry is the event `memory.used` of the [record](record.md): which memory, which entries, and why something was not kept. Who may not see personal data sees that it happened, without the texts. The page of a run says the same in a sentence.

When an agent has asked with words in an area that finds entries by their meaning, the event also has `found`: how many of the entries were found by `words`, by `meaning` or by `both`. `only_words` says why the meaning was not compared: `no_model`, `not_ready` (nobody has read the entries yet), `away`, `late`, `stopped` (a person holds the model back), `kept` (the rules of the area kept the question from the model), `no_vector`, `only_codes` (the question has only numbers) or `service_away` (the [memory service](#a-memory-service-of-another-company) did not answer in time). `model` names the model.

What was [found after the answer](#what-is-worth-keeping-proposed-after-a-case) is the event `memory.proposed`: for each fact whether it `waits`, was `kept`, is `known`, has `waited` already, or was `left_out` and `why`, such as `no_sentence`, `other_number` or `said_no`. `without` says why nothing was looked for or found at all, such as `limit` or `away`. The facts and their sentences are personal data in it.

What programs do is in the record of the area: `memory.program_wrote` says with which key, from which `sources`, how many entries were kept, changed, known already, refused or wait, and which ones. `memory.program_deleted` names the entry. An agent that read entries of programs has them in `memory.used` under `programs`.

What people do is in the record of the area: `memory.proposal_kept` and `memory.proposal_refused` for an answer, `memory.corrected`, `memory.entry_set` for another kind, importance or fading, `memory.entry_deleted`, `memory.deleted` for one memory, `memory.kinds_begun` and `memory.kinds_changed` when somebody lets [entries from before](#kinds-for-entries-from-before) get a kind, goes on with it or ends it, `memory.finding_kept` when somebody leaves what the [nightly look](#what-is-wrong-in-the-memory) has found as it is, `memory.brought_over` when somebody [brings everything to another number](#when-two-records-of-one-customer-were-made-one), with the memories between which it went and how many entries, `memory.deleted_together` for many entries (`what` is `unused`, `subject`, `own` or `found`, with their number), `hold.put` and `hold.ended`. Each names the person and the reason, where one was asked for, and none has a text of an entry. When the entries from before have been looked at, the Runtime writes `memory.kinds_given` with their numbers and what it has cost. An entry that was deleted because of the nightly look has `found`, such as `same`, in the place of a reason, and `stays` names the entry that is left. What somebody does with the entries about themselves needs no reason, and neither do `memory.objected` and `memory.objection_ended`, when they want that nothing is remembered about them and when they take that back.

Of a [memory service of another company](#a-memory-service-of-another-company) the record of the area has the change of the setting `memoryServices.<service>` with its reason, and `memory.service_key_stored`, `memory.service_key_removed`, `memory.moved` (all entries are there, with their number, and `from` when they stood in another service before), `memory.sent_again`, `memory.deleted_there`, `memory.moved_back` (nothing is left there) `conversation.deleted_there` (copies of conversations, with their number) and `memory.service_given_up`. None has the key or a text.

## For developers

`packages/agent-runtime/src/agent-memory` holds the rules, `src/agent-step/memory-step.ts` the two tools, and `migrations/0069_agent_memory.sql` the tables. An entry is never written over: the program has no right to change a row. What changes, such as the day of the last use, is in `agent_memory_state`, which triggers of the database keep. `src/agent-memory/__tests__/memory.integration.ts` shows what happens when two runs write at the same time, when a step is done again, and with subjects that look like something else.

What is proposed: `src/agent-step/propose-step.ts` asks the model, `src/agent-memory/facts.ts` finds the sentence and says what contradicts what, `propose.ts` says what becomes of each fact, and `proposal-desk.ts` takes the answer of a person. The table is `agent_memory_proposals` of `migrations/0130_memory_proposals.sql`.

What goes to another number: `src/agent-memory/moves.ts`, and `moveMemory` of `src/store/agent-memory.ts`, which deletes and writes the rows in one statement and gives them back their age.

What programs send: `src/agent-memory/programs.ts` (`ProgramMemories`) holds its rules, `owners.ts` says which field of an input means the same as which owner, and `src/store/program-memory.ts` has the queries. A memory of programs is a row of `agent_memories` without a package and an agent, and its `field` is `@customer`. `agent_memory_sent` of `migrations/0210_program_memory.sql` has the keys of the programs as digests, so that the same thing sent twice is one entry. The routes are in `apps/agent-runtime/src/routes/memory-entries.ts`.

What an entry is and how much it weighs: `src/agent-memory/kinds.ts` has the kinds and the rights by kind, `weight.ts` the weight and the score. `kind`, `kind_by`, `importance` and `fades` stand in `agent_memory_state` (`migrations/0222_memory_kinds.sql`), because an entry itself is never written over. `old-kinds.ts` gives entries from before a kind: `KindDesk` is what people do, and `KindSorter` does the work. The table is `agent_memory_kind_jobs` of `migrations/0231_kinds_for_old_entries.sql`, and the queries are in `src/store/memory-kinds.ts`. `src/agent-memory/__tests__/kinds-set.ts` has 200 entries in four languages with the kind that is right for each. How well a model of a vendor says it, and how well it judges the pairs of the [nightly look](#what-is-wrong-in-the-memory), says `bun packages/agent-runtime/src/agent-memory/__tests__/real-models.ts models.yaml`. That is about 20 calls, and the head of the file says what stands in `models.yaml`.

What is wrong in it: `src/agent-memory/alike.ts` finds the pairs and has the words for the model, `health.ts` (`MemoryHealth`) goes through an area at night, and `repairs.ts` (`MemoryRepairs`) does what a person has decided. The tables are `agent_memory_looks`, how far the look of an area is, and `agent_memory_findings`, of `migrations/0226_memory_health.sql`, and the queries are in `src/store/memory-health.ts`. `src/agent-memory/__tests__/alike-set.ts` has 180 entries with 20 pairs, by which a change of the rules is measured. In the program, it is `apps/agent-runtime/src/memory-health-part.ts`.

What was done lately: whoever reads or writes notes it in the same transaction with `noteCalls` of `src/agent-memory/calls.ts`, and `MemoryCalls` there has the numbers and the list. The table is `agent_memory_calls` of `migrations/0228_memory_calls.sql`, its queries are in `src/store/memory-calls.ts`. A try is `tryOut` of `StoredAgentMemory`, which looks as `recall` does and notes nothing. The routes of both are in `apps/agent-runtime/src/routes/memory-activity.ts`.

What finds entries: `src/agent-memory/search.ts` asks (`MemorySearch`, in one memory for an agent and in all of them for people), `choose.ts` puts the entries of one memory into their order, and `reader.ts` (`MemoryReader`) writes the words and vectors that are missing. Its table is `agent_memory_search` of `migrations/0129_memory_by_meaning.sql`, its queries are in `src/store/memory-search.ts`. Several programs share the work. In the program, all of it is `apps/agent-runtime/src/search-part.ts`.

What brings entries to a memory service and back: `src/agent-memory/service/carrier.ts` works through `memory_outside`, which triggers of `migrations/0135_memory_service.sql` fill in the transaction of each change. `services.ts` asks for those who read, `forget.ts` deletes with the proof, and `trial.ts` tries a service. In the program, it is `apps/agent-runtime/src/memory-services.ts`.
