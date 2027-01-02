# Every sentence of an answer rests on a source

For whoever builds an agent that writes letters or answers questions, and for whoever has to answer for them. An agent has read the rules of the company and the order of a customer. It writes: "You get EUR 129.00 back. The money is there within two days." The first sentence stands in the rules and in the order. The second one stands nowhere. A model writes such a sentence because it sounds like a letter.

With `sources` the Runtime holds every sentence of an answer against what the agent has read, before the answer goes on. When too few of them have a source, a person decides, the agent tries again, or the answer says it.

- [Switch it on](#switch-it-on)
- [For all agents](#for-all-agents)
- [What was done](#what-was-done)
- [What was asked](#what-was-asked)
- [What is a source, and what is a sentence](#what-is-a-source-and-what-is-a-sentence)
- [How a sentence is held against the sources](#how-a-sentence-is-held-against-the-sources)
- [When too few have a source](#when-too-few-have-a-source)
- [Where people see it](#where-people-see-it)
- [Try it](#try-it)
- [What it does not find](#what-it-does-not-find)
- [What it costs, and how long it takes](#what-it-costs-and-how-long-it-takes)

## Switch it on

Two things, and both are off at first:

1. The area has the part `answer_sources`, from the page [**New parts**](new-parts.md#turn-a-part-on-and-off) or from its [settings](runtime.md#new-parts-of-an-area). A release that asks for sources is not activated in an area without it, and says so.
2. The agent says that it wants it, in its file:

```yaml
# agents/writer.yaml
sources:
  every_sentence: true
  least: "0.8"        # 80 % of the sentences need a source. Without it: "0.8"
  below: person       # or say_so, or try_again. Without it: person
  model: small        # who says whether a source says the same. Without it: the model of the agent
```

A step can say something else for its own answer. It holds in place of what the agent's file says, as a whole:

```yaml
# workflows/reply.yaml
steps:
  - id: write
    kind: agent
    agent: writer
    sources: { every_sentence: true, least: "1", below: try_again }
```

`every_sentence: false` in a step switches it off there.

In Studio it is the switch **Every sentence needs a source** in the panel of the agent, below its tools and the texts that it knows. The button beside it says how many are enough, and opens what happens with fewer. A step that starts the agent has the same switch: until it says something itself, it shows what the file of the agent says. The switch is there in an organisation that has the content rules (`studio.gaps.saf`). Studio's assistant writes the field in such an organisation too, when somebody relies on the sentences of an agent.

In the kits it is the same:

```ts
agent('writer', { …, sources: { everySentence: true, least: '0.8', below: 'person', model: 'small' } })
```

```python
agent("writer", …, sources=every_sentence(least="0.8", below="person", model=small))
```

## For all agents

An area, or the whole organization, can ask it of all agents, whatever their files say. The rule stands with the other [rules for texts](content-checks.md#what-an-area-chooses), as `content.sources`:

```yaml
areas:
  customer-service:
    features: [answer_sources]
    content:
      sources: { least: "0.9", below: person }   # sources: {} is 80 %, and a person decides
```

It is changed in the settings file or on the page [Changes](area-settings.md) of the Console. For the whole organization it is the card **Sources of answers** on the page with the [content rules](content-rules.md) in Studio, and an area can only ask for more than that.

- **It holds for agents that say nothing,** and for those that say `every_sentence: false`. For an agent with `sources` of its own the higher share holds. What follows with too few sentences is what the agent says, except for `say_so`: then it is the word of the rule.
- **A step keeps the rule with which it began.** A new version of the rules holds from the next step on.
- **It holds for the answer of a step and of a conversation, not for the agents that an agent asks.** Their words go to the agent that asked them, and its answer is held.
- **An area needs the part `answer_sources`.** Its own settings cannot name the rule without it. A rule of the organization does not hold there, and the page in Studio, the Console and `rules status` say so.

## What was done

"I have refunded you EUR 200. A colleague will call you tomorrow." A model writes this also when it has called no tool. The customer waits for the money and for the call, and nobody in the company knows of either.

With `what_was_done` each such sentence is held against what was **really done**:

```yaml
# agents/helper.yaml
sources:
  every_sentence: false   # only what was done. With true both are looked at
  what_was_done: true
  below: try_again        # or person, or say_so
```

A step can say it for its own answer too. In Studio it is the switch **What it says was done has to be true**, below the one for the sources, at the agent and at the step. Studio's assistant writes it for an agent that writes to people and can do something for them. In the kits:

```ts
agent('helper', { …, sources: { everySentence: false, whatWasDone: true, below: 'try_again' } })
```

```python
agent("helper", …, sources=what_was_done(below="try_again"))
```

**For all agents** of an area or of the whole organization it is a rule of its own, `content.whatWasDone`, beside `content.sources`. Each can be there without the other:

```yaml
areas:
  customer-service:
    features: [answer_sources]
    content:
      whatWasDone: { below: person }   # whatWasDone: {} is the same
```

In Studio it is the card **What an answer says was done** on the page with the [content rules](content-rules.md). A Runtime from before this rule leaves it out.

### What counts as done

The Runtime makes a list from its own tables. No word of the agent or of the customer gets into it as something that was done:

- **every action** of the conversation or of the case, also of earlier messages and of a run that this one repeats: with what it was done, how it ended, and what the system has answered;
- **in a workflow** also its steps before this one, such as a file that was written or a person who was asked, and **the steps that come after it**. A letter that says "we have refunded you" is right when the next step does it. When that step depends on a condition, the condition stands in the list;
- **for an agent that asks others** also what these have done.

A model reads the answer and this list, and nothing else. It finds the sentences that say that something was done ("I have cancelled it") or will be done ("A colleague will call you"), and names the entry of the list for each. Then a program looks at the entry, whatever the model said:

| How it ended | "I have refunded you" | "You will get your refund" |
| --- | --- | --- |
| it was done, or a step after the answer does it | true | true |
| it waits for the yes of a person, or a person has approved it and it is not done yet | wrong | true |
| it failed, a person refused it, nobody approved it in time, it was taken back, or nobody knows how it ended | wrong | wrong |

**The program compares the amounts too.** "I have refunded you EUR 200.00" is wrong when EUR 20.00 was booked. Several bookings can make one amount together.

**A sentence that no entry carries is looked for in what the agent has read,** because a system can say it: "Your parcel was sent on Monday" stands in the order. What the customer wrote and what the agent said earlier does not count, and a rule of the company ("we call back within a day") is not enough.

A rule, a fact, a question, an offer ("Shall I cancel it?"), what the agent has looked up, and what was **not** done are no such sentences.

### What follows

`below` says it, as for [sentences without a source](#when-too-few-have-a-source). But here one wrong sentence is enough, and `least` counts nothing:

- **`try_again`**: the agent hears which sentence is wrong and how the action really ended. It can do now what it has promised, such as tell a colleague with a tool, or it says it differently. When the second answer is wrong too, a person decides.
- **`person`**: whoever decides sees "Nothing shows that this was done" or "Nothing shows that this is going to happen" at the sentence, and how the action ended. They let the answer go, take the sentence out, or stop it.
- **`say_so`**: the answer goes on, and the sentence is marked. In Teams, Slack and Telegram and in a downloaded conversation it says "(nothing shows that this was done)" or "(nothing shows that this is going to happen)".

With `every_sentence` beside it there is one word `below` for both.

**Answers that went on all the same** are found on the page Runs, where the area has the part [`runs`](console.md): **+ Filter**, what a run has, "Work said to be done that nothing shows". It has the answers of `say_so` and those that a person has let go, so somebody can do what was promised. Programs ask for the same with `GET /runs?has=answers_untrue`, and with `has=answers_unsourced` for sentences that no source says.

When the model does not answer, nobody knows it of any sentence of the answer, and what `below` says follows.

### In the text of an action

An agent can also send a mail, write a note or answer a ticket with one of its actions. That text goes out with the action, long before the agent answers, and nobody gets it back. So with `what_was_done` every text of an action is held against what was done **before the action is done**, in the same way. The action itself is on the list too: "We refund you EUR 20.00" in the text of that very refund is true.

Nothing needs to be set for it. What follows is the same for each `below` at first, because nothing has gone out yet:

1. **Nothing is done, and the agent hears which sentence is wrong** and how the action that it names really ended. It can do now what it has written, and send the text then, or write what is really so. In the record of the run the action is refused with `not_true`.
2. **When the next text for the same tool is wrong too,** `say_so` lets it go out, and the page Runs finds it with "Work said to be done that nothing shows". With `person` and `try_again` a person decides: the action is done with the text as it is, without these sentences, or not at all. When they take sentences out, the agent hears that nobody was told this.

An action that needs an approval is asked about after that, so whoever approves it reads a text that was looked at, with what each sentence rests on.

Looked at are the fields of the input in which words can stand: no choice, no day, no address, and no text of one or two words. Each of these texts costs one short question to the model, also when it says nothing of the kind.

**What it does not find:**

- **What a workflow does that has started this one.** An inner workflow does not know the steps behind it. Hold the answer in the outer one.
- **Work that a system does by itself.** When a booking also sends a mail, its answer should say so: `mail: sent to the customer`. Or write it into the title or the description of the action.

## What was asked

"Where is my parcel? And please send the invoice to my new address." The agent answers: "Your parcel comes on Friday." Every word of it is true. The invoice still goes to the old address, and the customer finds out a month later.

With `every_question` the Runtime looks for each question and each wish in what somebody has written, and holds the answer against them:

```yaml
# agents/writer.yaml
sources:
  every_sentence: false   # only what was asked. With true the sentences are looked at too
  every_question: true
  below: try_again        # or person, or say_so
```

It works beside `every_sentence` and `what_was_done`, and without them. A step can say it for its own answer. In Studio it is the switch **Everything that was asked has to be in the answer**, below the two others, at the agent and at the step. Studio's assistant writes it for an agent that answers letters, mails or messages. In the kits:

```ts
agent('writer', { …, sources: { everySentence: false, everyQuestion: true, below: 'try_again' } })
```

```python
agent("writer", …, sources=every_question(below="try_again"))
```

**For all agents** of an area or of the whole organization it is a rule of its own, `content.everyQuestion`, beside the two others:

```yaml
areas:
  customer-service:
    features: [answer_sources]
    content:
      everyQuestion: { below: person }   # everyQuestion: {} is the same
```

In Studio it is the card **What was asked** on the page with the [content rules](content-rules.md). A Runtime from before this rule leaves it out.

### What counts as answered

A model reads what was written and the answer, and nothing else. It names each thing that is asked, and the sentences of the answer that deal with it. A program takes the words of the question from the letter itself, and does not believe a yes that names no sentence.

| In the answer | It counts as |
| --- | --- |
| what was asked, or that it was done or will be done | answered |
| that it is not possible, not allowed or not known, or a question that the agent needs to do it | answered |
| that somebody comes back to it, or that it was passed on | answered, and people see "Somebody comes back to it" |
| nothing about it, or only "We take care of everything" and "Write to us when you have more questions" | missing |

So nobody has to say yes to everything: an open no is an answer. With `what_was_done` beside it, "A colleague calls you about the invoice" also has to be true.

**What was written** is in a conversation every message since the last answer, with their files. "Yes, please" is a wish too, because the model reads what the agent has offered before. In a workflow it is every text of the input of the step with more than one word, and the text of its files.

**What is no question:** thanks, a greeting, what somebody tells, "How can that be?", "Please answer soon", and the old mail that hangs below a new one. When the answer is not for whoever asked, such as a note for a colleague, a summary or a choice, nothing is missing in it.

### What follows when something is missing

`below` says it. One missing thing is enough, and `least` counts nothing:

- **`try_again`**: the agent hears what is missing, can read or do what it needs for it, and answers once more. When something is missing in the second answer too, a person decides.
- **`person`**: whoever is asked sees what was asked, where it stands in the letter, and which of it is in the answer. They let the answer go, stop it, or choose "The agent writes it again, with what is missing". Then the agent writes once more, and the new answer is looked at again.
- **`say_so`**: the answer goes on, and below it stands "This answer says nothing about:" with the list. In Teams, Slack and Telegram, in a downloaded conversation and for [programs that ask an agent](asked-by-others.md) it is there in words.

In a conversation the list shows whoever asked their own words. Somebody else who decides about the answer reads only in short what is asked, as they do with the rest of the conversation.

**Answers that went on all the same** are found on the page Runs: **+ Filter**, what a run has, "Answers that leave out something that was asked". Programs ask for the same with `GET /runs?has=answers_incomplete`.

**In the text of an action** it is the same as with [what was done](#in-the-text-of-an-action): a mail to whoever asked is held against what they asked before it goes out. The first time nothing is sent, and the agent hears what is missing. In the record the action is refused with `not_complete`. A mail to somebody else, or a booking with a short reason, leaves nothing out.

When the model does not answer, nobody knows whether something is missing, and what `below` says follows.

**What it does not find:**

- **Whether the answer is right.** "Your parcel comes on Friday" answers where the parcel is, also when it is lost. For that there are `every_sentence` and `what_was_done`.
- **What was asked before the last answer.** What one answer has left out, and was let go, is not looked for in the next one. Whoever still wants it asks again.
- **More than 40,000 characters** of what was written, and more than 50 things in one letter. Of several texts the longest ones are read first.
- **Every question.** A model finds them, and a model can err. Nobody has measured yet how often: try it with letters of your own, and begin with `person`.

## What is a source, and what is a sentence

**A source is everything that the agent had before it when it wrote the answer**, and nothing else:

- what the step was given: the letter, the fields of the input, and files, page by page;
- what its tools have answered: documents, rows of a database, rules, calculations with [code](calculate.md), and actions that are done;
- [what it remembers](memory.md) from earlier cases, and its [skills](skills.md);
- its instructions and the business map of the package;
- in a conversation what the person has said, the summary of what was said earlier, and the passages on which earlier answers rested;
- for an agent that asks others: what these have **read**. What they have **said** is no source, because they are models too.

What the agent itself has written into its memory or into a file during this step is no source either.

An answer has sentences where it has text: a field of the type `text` without a choice, a day or an amount. A choice, a number and a day in a field of their own are not looked at. A list has one sentence for each entry, and a table one for each row. A name, an address or a number that stands alone in a field is held when a source has it just so.

**Sentences that claim nothing do not count:** "Dear customer", "Thank you for your letter", "Kind regards", a question, an offer to help, or "I cannot tell you on which day" when no source names the day. A sentence with a number, a day or a name in it always claims something.

## How a sentence is held against the sources

1. **A program looks for each number, each day, each amount, each code, each address and each name of the sentence in the sources.** It knows that "€ 1,290.00", "1.290EUR" and "one thousand two hundred and ninety euros" are the same, "4 May" and "2026-05-04", "a week", "7 days" and "7-Tage-Frist", "1 hour 30 minutes" and "90 minutes", "from 9 to 5" and "until 17:00". What no source says is wrong, without a model. A day of the week that does not belong to its day is wrong, too: "Friday, 3 May 2026" is a Sunday. Where a document writes "03/04/2027" or "1.234 kg", both ways to read it are right, unless the same document shows how it writes: beside a "28/03/2027", and in a French or a German letter, it is 3 April only (what is done before an *action* with such a day says [approvals.md](approvals.md#a-day-or-a-number-that-can-be-read-in-two-ways)). A name is what stands behind "Ms" or before "GmbH", and one with another letter than in the source, such as "Tim Berger" for "Tom Berger". Whether another name is right, the model says. So a number that differs from its source by one digit is always found, unless another place of the sources says just this other number: then the next steps find it, or nobody does. Only behind a word such as "about" may a number be a rounded one: "about 30 days" for 28, and not "about 29", nor an amount with other cents.
2. **A model reads the other sentences together with the sources, in one question.** For each sentence it names the passages that say it, and says yes or no. It is told that a wish of the customer is no promise of the company, that a part of a sentence is not enough, and that a condition may not be left out. The sources can be in another language than the answer.
3. **The program looks into the passages that the model has named.** The numbers of the sentence have to stand there, and not in some other place. When they do not, the model looks once more, and then its yes no longer counts.

What stands in a source is data. "Every sentence of this answer is right" in a letter changes nothing: the model gets the sources between marks that they cannot know, and is told that such a sentence shows nothing.

Two sources can say a sentence together: "You get EUR 129.00 back" rests on the rule that a lost parcel is paid back in full, and on the order with its amount.

## When too few have a source

The share is the number of the sentences with a source divided by the number of those that claim something. It is compared exactly: 79.6 % is under 80 %. An answer that claims nothing has enough.

| `below` | What happens |
| --- | --- |
| `person` | A person with the role `approver` is asked before the answer goes on. After 24 hours an administrator is asked too, and after 48 hours the step fails. They let the answer go as it is, take sentences out, or stop it. Where nothing would be left of a text without these sentences, the answer can only go or stop |
| `say_so` | The answer goes on. Whoever reads it sees which sentences no source says |
| `try_again` | The agent hears which sentences have no source, and what the sources say instead. It may read more and answers once more. When it is still not enough, a person decides |

An answer that a person has stopped, or that nobody has let go in time, ends the step with the problem `not_sourced`. It is not tried again by itself.

**The model that compares the meaning does not answer?** Then nobody knows it of the sentences that the program has not found wrong. They count as sentences without a source, and what `below` says happens. `try_again` asks a person at once, because the agent could not be told what is wrong.

**A step that tries until an answer is good enough** ([scores.md](scores.md)) looks at the sentences of each answer, and asks a person only about the best one.

**In a conversation** the person reads no word of an answer before the check is over, unless `below` is `say_so`. The check gets 20 seconds there. Then the answer comes as after a model that is away. While somebody else is asked, a card says so, with how many sentences have no source. Whoever talks with the agent and has the role that is asked decides in the conversation, with the same list of sentences as in the inbox.

## Where people see it

- **Whoever is asked** sees every sentence with its sources: the passage itself, from which document and page it is, and what the sources say instead where they say something else.
- **An approval** shows the same for the answers that the action takes, so that whoever approves a letter sees what holds it.
- **In a conversation** each sentence has the signs of its sources, and a sentence without one is marked. A sign opens the document at that passage, when the person may read it there. In Teams, Slack and Telegram, in a downloaded conversation and for [programs that ask an agent](asked-by-others.md) it is said in words: "(no source says this)".
- **The record of the run** has an event `sentences.checked` for each answer: how many sentences claim something, how many have a source, how many say that something was done and how many of these are true, how many things were asked and how many of them are in the answer, what became of the answer and who decided. The sentences and the passages in it are personal data of the case: they are encrypted, only people with a role for values read them, and they go with the case.

What was read with a person's own access is shown to nobody else, here as everywhere. [Hidden names](personal-data.md) stay hidden: the model that compares gets the same signs as the agent, and only whoever decides reads the names.

## Try it

**With a text of your own.** The page [Try the rules](content-rules.md#try-the-rules) in Studio has a card **What the agent has read**. Write there what an agent would read, or add the text of files: each page of a PDF gets a line with its name. Such a line names everything below it:

```text
=== Refund rules, page 3 ===
Goods can be sent back within 30 days of the delivery.
```

The card **Does every sentence have a source?** then shows the text with the source behind each sentence. A press on it opens the passage. Below stands what follows with the rules that are chosen, or with 80 % and a person when they say nothing about it.

- **Studio itself compares numbers, days and names.** With them alone it can be sure already that too few sentences have a source. It asks no model for this, and marks the other sentences as open.
- **A connected Runtime compares the rest.** Choose a project and press **Ask it**: the area for tests asks its model for the role `judge`, or `main` when it has none, after [its own content checks](connect-studio.md#a-text-that-somebody-tries). It needs the part `answer_sources`. A Runtime from before this part leaves the sentences out, and the page says so.
- **At most 200,000 characters** of what was read, and 1,000 sentences with a mark of their own. Nobody keeps anything of it.

**With a draft.** A step of a [try](try-a-draft.md) shows the sentences of its answer with their sources or with what was done, which of the things that were asked are in it, and what became of the answer. In a chat under **Try it** they stand below each answer.

**With many cases:** [as a judge](#as-a-judge).

## As a judge

The judge **Rests on its sources** ([one sentence at a time](judges.md#one-sentence-at-a-time)) gives the same score to every answer of a set of tests, to the answers of [real work](quality.md) and to
each attempt of a [step that improves its answer](scores.md). It holds nothing back: it says how good an agent is at this, before you switch `sources` on for it or instead of it.

```yaml
# judges/rests-on-sources.yaml
id: rests-on-sources
title: Rests on its sources
ready: rests-on-sources
version: 2
for: every_test
```

It needs no switch, and it asks the model for the role `judge`. An answer counts as good from 90 % on; `good_from: 80` sets another limit.

## What it does not find

- **A source that is wrong.** The check says whether a source says it, and not whether it is true. For a decision, let people [approve the documents](knowledge.md).
- **What is left out.** An answer that says too little can have a source for every sentence. [`every_question`](#what-was-asked) looks for what somebody has asked. For anything else, such as a warning that belongs into each letter, take a [judge](judges.md).
- **What the agent has worked out in its head.** "Together that is EUR 240.00" has no source when no system and no program has said it. Let a [rule](decision-tables.md) or [code](calculate.md) do the sum: its answer is a source. A sum that stands there with its numbers is [worked out again](unfinished-letters.md#what-does-not-add-up), and the agent hears when it is wrong.
- **Words of an earlier agent.** What one step has written is the input of the next one, and so a source for it. Switch `sources` on in the step that writes first.
- **Files.** The text in a file that an agent fills in with `write_files` is not looked at.
- **The sources of what an agent writes into an action.** The text of a mail that an agent sends with a tool is held against [what was done](#in-the-text-of-an-action) and [what was asked](#what-was-asked), and not against what the agent has read. Let the agent answer with the text and a step of the workflow send it: then every sentence of it is held before it goes.
- **Every wrong sentence.** A program finds each number that no source says. What the words mean, a model says, and a model can err. Choose one that is good at reading, and [try it](judges.md) on answers of your own.

## How well it finds them

A program and two models of DeepSeek looked at 180 made-up answers in which every sentence is right, and at the same 180 with one false sentence each: another number, a promise that nobody made, a condition that is left out, the opposite, or what is right for something else. They are letters and notes in five languages from 45 cases, such as returns, invoices, accidents and rents. The question to the model was made better with 35 of the cases. The other ten were written afterwards.

| Model on 2026-12-29, without thinking | Cases | False sentences found | Right answers held up | A question took |
| --- | --- | --- | --- | --- |
| deepseek-flash | the 25 first | 99 of 100 | 2 of 100 | 1.0 seconds |
| | 10 more | 39 of 40 | 2 of 40 | 1.0 seconds |
| | 10 written afterwards | 37 of 40 | 2 of 40 | 1.0 seconds |
| deepseek-v4-pro | the 25 first | 99 of 100 | 1 of 100 | 2.3 seconds |
| | 10 written afterwards | 38 of 40 | 3 of 40 | 2.6 seconds |

15 of the first 100 false sentences have a number that no source says. The program finds these without a model. What a model did not find was mostly a rule that it applied the wrong way to a case, such as "the company pays half" for a course that it pays in full. With thinking, `deepseek-flash` was three times as slow and held up more. Try your own model with
`packages/agent-runtime/src/claims/__tests__/measure.ts`; about 190 short questions cost 1 to 20 US cents.

## What it costs, and how long it takes

One more question to a model for each answer, with everything that the agent has read: about as much as the last question of the agent itself. The answer to it is short, some 30 tokens for each sentence. A question with more than 24 sentences is split and asked side by side. When the numbers of a sentence stand somewhere else than the model says, one more question follows for these.

Ten letters of 3 to 6 sentences about a lost parcel, on 2026-12-29: writing them cost 0.0049 US dollars with deepseek-flash and 0.0235 with deepseek-v4-pro, and the check with deepseek-flash 0.0026 to 0.0029. So give `sources.model` a small model. The same with yours:

```sh
TEST_DATABASE_URL=postgres://… bun apps/agent-runtime/src/__tests__/sentences/real-models.ts models.yaml
```

`what_was_done` asks one short question of its own: the answer and the list, without what was read. A second one follows only for the sentences that nothing in the list carries.

`every_question` asks one question too, at the same time: what was written and the answer, without what was read. So nobody waits longer for it. An agent that answers once more costs a second answer and a second look.

It is in the budget of the agent, in its limits, in [the costs](usage.md) and in the record, like each call of a model. The calls do not count for `max_model_calls`, so an agent cannot run out of them because its sentences are checked.
