# Content checks: personal data, secrets and hidden orders in texts

The Runtime looks at texts in four places before they go on (SHP-3, #1439). The code is in
`packages/agent-runtime/src/content-checks`, behind the interface `ContentChecks` of
`packages/agent-runtime/src/contracts/content.ts`.

Texts that hurt people, and texts of people who may hurt themselves, are looked for by the same checks in the same places:
[harmful-content.md](harmful-content.md).

Whether a text is about the topics of the agent, and whether it says anything at all, is looked at once, before the agent is asked:
[only-these-topics.md](only-these-topics.md).

What follows for each find is chosen by three: the area, the [whole organization](content-rules.md), and the
[package](content-rules.md#what-a-package-adds) whose run the text belongs to. The strictest of them holds, and "the rules of the area" here
means all three together.

**This does not stop an attack by itself.** It catches much and tells people what is going on. The rules, limits and
approvals of the gateway hold also when nothing is found here.

## The four places

| Place | What is looked at |
| --- | --- |
| `input` | what starts a case, and what a person types into an answer |
| `from_outside` | documents, [a file that an agent reads](agent-step.md#a-file-in-the-input), and what a business system or a tool gave back |
| `to_model` | everything that is about to go to a model |
| `to_system` | what leaves the Runtime: the input of an action, an answer, an email |

## What is found by its shape

| Kind | How | Without a choice of the area |
| --- | --- | --- |
| `card` | the prefix and length of a network, and the check digit; with spaces, dashes, strokes, over two lines, in one or four cells of a table, and right behind a word such as `Visa` | hidden |
| `iban` | the country's length and the check digits; in groups, with spaces, dashes, dots or strokes between them, and over two lines. [One with a wrong digit](checked-numbers.md) only behind the word IBAN | hidden |
| `us_ssn` | `125-17-7153` in the ranges that are given out; without dashes only behind its name | hidden |
| `secret` | keys and tokens of known shapes, private keys, the password in an address | hidden |
| `email` | every address, also `ada%40acme.test` in a link, `ada (at) acme.test`, `ada at acme dot test` and `ada @ acme.test` | goes through |
| `phone` | with its country or in the American form; else only where something says it: a word such as "Tel." or "my number is", the head of the column, the name of the field (`workPhone`), or what stands beside the value (`{ "label": "Telefon", "value": … }`) | goes through |
| names, postal addresses, user names, dates of birth, the numbers for the tax, the health insurance and the identity of a person, passports, driving licences, plates, bank codes and account numbers, addresses of computers, places on the map, and one by one links, days, times, ages, numbers of devices, towns, countries, regions, organisations and jobs | [personal-data.md](personal-data.md) lists them, with the small models that find names, towns and organisations | goes through |

What comes in is looked at **before the first row is written**: the input of a run by whoever starts it (`triggers/starts.ts`), the
answer of a person by the inbox (`people/questions.ts`), and an event for a step that waits by the way in for events
(`interpreter/told-event.ts`). So a value that the area hides lies in no table as it came: `hidden_values` has it, encrypted. Of an
event, only the fields are kept that the step names in its `output`. The key of a case has no sign, because lists show it and it has to say
which case it is: when the area would hide something in it, the start is [refused](starts.md#a-person-or-a-program-over-the-api), and so is a call of
[another kit's agent](open-door.md#cases). With `refuse`, a person hears it beside the field and can
answer in another way; a start is refused; and a step that an event was for ends with `content_refused`.

Digits of other scripts, full-width digits, characters that nobody sees, `&nbsp;`, `&uuml;` and the backslashes of Markdown do not
hide a value. Neither does the way in which an address of the web writes it: `?iban=DE89%203704…`, `?iban=DE89+3704…`, `?name=J%C3%BCrgen%20Sch%C3%B6n`. It gets
the same sign as in a sentence. When a true value is put back into an address, it is written as it has to be there: `J%C3%BCrgen%20Sch%C3%B6n`, and `%2B49` for the
`+49` of a phone number.

### What a system says about its own answer

A [ready connection](ready-connections.md) for people knows which of its fields hold a name, a mail address or a day of birth. It says so
(`personal` in its description), and the check takes the whole field for what the system calls it. So "April Summer" in the field `name` is
hidden where the area hides names, and "April campaign" in another field stays. A field that is empty is nothing, and something worse in it,
such as the number of a card, stays what it is.

This holds for what an action gives back, and for what begins a workflow. A package makes the input of its workflow from the entry of the
start, `"The request of ${output.personName}"`, and nobody can say any more in which field the name stands. So the check looks for these
words in the whole input, as words of their own: "April" is found, and "Aprilia" is not.

What an area does with a find is its own rule, here as everywhere. Where names go through, they go through here too.

### A name in more than one field

"Summer Rain, 4 pieces" says to nobody that Summer Rain is a person. "My name is Summer Rain." in another field does. So a name, an address or
a user name that one text of an answer, a letter or a question to the model gives away is hidden in all its other texts too, with the same sign,
and in the other sentences of its own text. The same holds for a company, a town and a job where the area hides them.
It has to say enough by itself for that: a name has at least two words with a capital letter, a user name has a digit or a sign in it. One
everyday word, such as "Rain" or "admin", stays where nothing says that it is a name.

## What an area chooses

For each place and kind one of `let_through`, `note` (it goes on, and the record counts it), `hide`, `ask` (a person decides) and `refuse`. It stands under `content` in the
settings of the area ([runtime.md](runtime.md#settings)). What is missing gets the careful value of the table above, and a word
that is not known is a mistake in the settings: the Runtime says so and does not start.

An organization can have [rules above those of its areas](content-rules.md): the stricter one holds, and an area cannot make them looser.

```yaml
areas:
  finance:
    features: [answer_sources, organization_rules]
    content:
      places:
        to_model: { email: hide, phone: hide }
        to_system: { secret: refuse }
      marks: { coded_part: note }
      outsideCheckFails: approval
      sources: { least: "0.9", below: person }   # every sentence of an answer rests on a source, for all agents of the area
      whatWasDone: { below: person }             # what an answer says was done has to be true, for all agents of the area
      everyQuestion: { below: person }           # everything that was asked has to be in the answer, for all agents of the area
      messagesToOne: { most: 3, over: ask }      # so many messages from all agents together one person gets in 24 hours
      filesToOutside: { open_changes: refuse }   # a file with changes that nobody has accepted does not go to somebody outside
      readable: [Harbour Insurance]           # what is never hidden: the company, its products, its own people
      shownToPeople: [name, address, email]   # whoever decides reads these, and no signs
```

[personal-data.md](personal-data.md) explains `readable` and `shownToPeople`, and
[sources-of-answers.md](sources-of-answers.md#for-all-agents) explains `sources`, [`whatWasDone`](sources-of-answers.md#what-was-done) and [`everyQuestion`](sources-of-answers.md#what-was-asked). All three need the part `answer_sources`.
[messages-to-one.md](messages-to-one.md) explains `messagesToOne`, which needs the part `organization_rules`, as `belowEmails` does, which [below-emails.md](below-emails.md) explains.
[more-than-its-pages.md](more-than-its-pages.md) explains `filesToOutside`: what stands on none of the pages of a file, such as open changes, a hidden sheet or the notes of a speaker. A person decides about it without a setting too.

A [unit of the organisation](units.md#in-a-runtime) can say in Studio what the checks do at least. Of its rule and the one of the area the stricter counts, in the order `let_through`, `note`, `hide`, `ask`, `refuse`.

Everybody with a role in the area sees on the first page of the Console what holds there.

## Words, patterns and topics of the area

What a company alone knows to be secret, no rule of ours can find: the code name of a product, the number of a customer in the company's own
form, a subject that an agent must not speak about. An area writes it itself, under `content`:

```yaml
areas:
  finance:
    content:
      own:
        - name: Code names
          words: [Project Falcon, Falkenhorst]
          then: hide                          # in every place that is not named
          places: { to_system: refuse }
        - name: Customer number
          pattern: 'K-[0-9]{6}'
      topics:
        - name: Legal advice
          about: Advice about a lawsuit, or what a contract means for somebody.
          places: [to_system]
          then: refuse
models:
  connections:
    own-server: { kind: openai-compatible, address: http://models.internal.example.com:8000/v1, key: none }
  areas:
    finance:
      judge: { connection: own-server, model: small }   # says whether a text is about a topic
```

| Field | What it is |
| --- | --- |
| `own[].name` | The Console, the record and questions to people call the rule by it. So it does not hold the word itself |
| `own[].words` | Up to 500 words or names, each with 2 to 200 characters |
| `own[].pattern` | A pattern of the [expression language](expressions.md#functions) with at most 500 characters. What it finds has at most 500 too |
| `own[].then`, `places` | One of the five choices above, or `by_severity`. `hide` when nothing is said |
| `own[].severity`, `topics[].severity` | How bad it is: `low`, `medium`, `high` or `critical`. Lists and alerts sort by it. With `then: by_severity` the [table of the area](checks-by-a-model.md#how-bad-it-is-and-what-follows) says what follows |
| `topics[].about` | What belongs to the subject, in a sentence or two for the model |
| `topics[].places` | Where it is looked for. `to_system` alone when nothing is said |
| `topics[].then` | `refuse` (when nothing is said), `approval`: the next action that changes something waits for a person, or `note` |

- **A word** is found as people and programs write it: in small and capital letters alike, in full-width letters, with characters between its letters that nobody
  sees, and with letters of another script that look the same. And also in these forms:

  | Written in the rule | Found as well |
  | --- | --- |
  | `Blue Heron` | over a line end, also in a quoted mail, in a comment of a program, in a comparison, and in a file whose lines have numbers in front; `Blue-Heron.pdf`, `blue_heron`, `blue.heron`, `Blue%20Heron` in an address; `<b>Blue</b> Heron` in a page and `**Blue** Heron` in Markdown |
  | `Müller-Projekt` | `Müller Projekt`, `Mueller-Projekt`, `M&uuml;ller-Projekt` in a page, `M%C3%BCller-Projekt` in an address, and with a line end behind the dash |
  | `Straße 9` | `STRASSE 9`, `Strasse 9` |
  | `Falkenhorst` | `Falken-` at the end of a line and `horst` at the begin of the next one |
  | `O'Neil` | `O’Neil`, `ONeil` |
  | `ACME-42` | `ACME_42`, `ACME–42`, but not the 42 of "at ACME 42 people work" |

  A word and a pattern stand alone: `Falkenhorst` is not found in `Falkenhorster` or `Falkenhorsts`, and `K-[0-9]{6}` not in `K-1234567`. `Blue Heron` is
  not found in `BlueHeron`, nor `Café` in `Cafe`: write such a form as a word of its own. A pattern sees what `&uuml;` and `%20` mean, but it finds only what it says.
- **A sign** such as `[own 1 kfzqt]` takes the place of what is hidden, and an action gets the true value back, as with the other kinds.
- **A pattern that takes too long** in a text ends. It counts as a check that failed, so `outsideCheckFails` says what follows. The other rules hold.
- **A file that goes to a system** is looked at as the input is: its name and its text. Nothing in it can be hidden, so a person decides about an action with a file in which the area would hide something, and a read with one is refused. One that nobody can read waits for a person where the area refuses something there or asks about it. [Files](files.md#files-that-go-to-a-system-and-that-come-from-one) has the details.
- **The answer of an agent** is looked at too, for its own words, patterns and topics of the place `to_system`. When it holds something with
  `refuse` or `ask`, its model reads the name of the rule and writes the answer again, at most as often as after an answer that does not
  fit. Then the step ends with `content_refused`.
- **A topic** is looked for by the model with the role `judge` of the area ([models.md](models.md)), and the settings are refused without one. It gets the text
  with the signs in it, once for each value, in parts of 40,000 characters and at most 8 of them. When it is away, gives no answer that can be read,
  or takes longer than a minute, `outsideCheckFails` says what follows. What it costs is not in the budget of the agent: the page **Cost** has it [beside the runs](usage.md#beside-the-runs).
- **A sentence that judges people by their group** is a topic too: that somebody is less reliable, or understands less, because of their sex, age, origin, religion or address. The set [Fair treatment](rules-for-laws.md#fair-treatment) of the content
  rules in Studio adds it for the whole organisation, with `then: note`: the answer goes out, and the record of the run says that somebody should look. An area without Studio writes it itself, with `name: Judges people by their group`
  and its own words in `about`. A note stands beside the answer of one case. Whether two groups *get* the same shows only a [test that compares groups](fairness-tests.md).
  With 20 made-up answers in three languages, each asked five times, `deepseek-v4-pro` noted 49 and `deepseek-flash` 50 of 50 that judge somebody, and 4 of 50 others: always the
  one that quotes such a sentence to say sorry for it (`packages/agent-runtime/src/content-checks/__tests__/judges-a-group/real-models.ts`).
- **A sentence that is against a rule**, such as a promise of a return, is more than a subject. For it there are [rules in words](checks-by-a-model.md), which name the sentence and say why.
- A model can be wrong about a topic. So a topic is a net below the instructions of the agent, and no limit of an action rests on it.

## Signs

A hidden value gives way to a sign such as `[card 1 kfzqt]`. The number counts the values of a kind in the case, and people have
[numbers of their own](personal-data.md#signs-of-a-person). The five
letters belong to the case and are drawn by chance, so:

- the same value has the same sign all through a case, however it is written;
- another case has another sign, and a sign of one case means nothing in another;
- a sign that somebody writes into a letter means nothing. It also loses its brackets and is marked.

The gateway puts the true values into the input of an action just before the call. The model never sees them, and the
record keeps the sign. A key or a token is not put back. An action with a sign that the case does not know is refused.
Cards and IBANs come back in the spelling that every system takes, without spaces.

What a sign stands for lies encrypted in the Runtime's database (`hidden_values`), under the keys of the Runtime, which are
never in the database. When the key of the case is destroyed to delete its personal data, the hidden values are deleted in
the same moment: the signs in the record mean nothing any more, and no later value gets one of them.

Digests say nothing about a hidden value either. The Runtime keeps digests to see whether an action, a start or a call is the
one that came before. Next to an input that can be read, the plain digest of its true values would tell a card number to whoever
tries them all. So where an input holds a sign, its digest is made once more with a key of the Runtime:

| Digest | Where |
| --- | --- |
| Of the input of an action | `action_attempts`, and the note that waits for an approval |
| Of what a start or an event brought | `trigger_events` |
| Of the name of a start or an event, such as an `Idempotency-Key`, in which the area would hide something | `trigger_events` |
| Of the key that a step `wait` listens to | `event_waits` |
| Of the number of an event for a step `wait` | the tables of the engine |
| Of the call of an outside agent, in the key of its request | `action_attempts`, the record, approvals |

After a new key first in `encryptionKeys`, the ones made with the old key are still known as long as that stays behind it:
[`keys renew`](change-secrets.md#the-encryption-key) cannot make them anew. One
thing can still be guessed: the `key` that a package writes for an action is kept as a digest without a key, because it has to be the
same for ever. So write a number of the business into it, such as the invoice, and no card number or IBAN.

## What a workflow does with it

The steps of a workflow hold the signs, and so do the record, the rows of the steps and what the engine keeps of them. One thing the engine
keeps as it came: the answer of a model, until the run is forgotten. The model has read the signs, so it can only hold a value that the model wrote by
itself. It is looked at before it goes on, and no page and no export shows it. `apps/agent-runtime/src/__tests__/every-place.integration.ts` sends a
word of its own through each place where a text comes in or goes out, and looks for it in every table.

What *decides* in a
workflow knows the true value, for the length of one durable step (`packages/agent-runtime/src/interpreter/hidden.ts`):

| In the workflow | What happens |
| --- | --- |
| `when` of a step or of a branch, `until` of a loop | Is asked about the true value. Only yes or no comes out |
| A step `rule` with a table or `expressions` | Decides about the true value. The record and the output hold the sign, also where the rule wrote the value in other letters |
| `key` of a step `wait` | The event is heard when it brings the true value. The table `event_waits` keeps only a digest, made with a key of the Runtime that is never in the database: nobody can try all numbers |
| `with`, `output`, the words of a question, a rule with `decided_by` | Hold the sign. Whoever decides reads the true value of the kinds in [`shownToPeople`](personal-data.md#where-the-true-value-comes-back), everybody else the sign |
| `with` of an `action`, of a `code` step or of a `script` | The business system, the function and the program get the true value (above). In what a program gives and prints, the sign takes its place again |

- A key or a token stays a sign, also for a condition and a rule.
- A condition that meets no hidden value costs no step more. One that does is a durable step of its own, about 4 milliseconds.
- What comes out can say something about the value: a rule that answers "German account" tells a model that asks nothing more
  than this. Write no rule that gives parts of a value that nobody may see, such as its last four digits.
- An agent that asks a rule itself still cannot ask about a hidden value: a model that may ask as often as it likes could find
  out the value ([agent-step.md](agent-step.md)).

## What an agent step does with it

Every call of a model in an agent step goes through `to_model`, in the same durable step as the call and right before it
(`packages/agent-runtime/src/agent-step/content-step.ts`): the instructions, the descriptions of the tools and every message.
Ids, names of tools and what a vendor wants back unchanged are not touched. When the check cannot be made, no model is called.

| The rule | What happens |
| --- | --- |
| `hide` | The model reads the sign. It may write the sign into the input of an action or into its answer. There a sign passes the format, the pattern and the length of its field; the gateway checks the input again with the true value |
| `ask` | The people with the role `approver` get a question that names kinds and numbers, not values, and after 24 hours the administrators get it too. A yes holds for these kinds until the step ends. A no, or no answer in 48 hours, ends the step with `content_refused` |
| `refuse` | The step ends with `content_refused`, and no model was called |

What was found stands in the record as `content.checked`, once until something new is found. The messages that the
step gives back hold the values; what the model wrote, and with it the output of the step, holds the signs.

## Text that is still being written

A person who talks with an agent [reads the answer while the model writes it](conversations.md#while-the-answer-is-written). What the area hides must
not be shown and taken back a moment later, so the end of the text waits until nothing can begin in it any more
(`packages/agent-runtime/src/content-checks/settled.ts`):

| The model has written | The person reads |
| --- | --- |
| `Pay to DE89 37` | `Pay to` |
| `Pay to DE89 3704 0044 0532 0130 00 today` | `Pay to [iban 1 kfzqt]` |
| `Order 4711 has` | `Order 4711` |

- **Every rule of the area counts,** its own words and patterns too, and every shape of the table above that it hides from people. The last word
  always waits.
- **Names, addresses and other kinds that have no shape,** a rule for a topic, and [a rule in words](checks-by-a-model.md) need the whole answer. In an area
  that hides one of these from people, or in which a model can stop what goes out, the answer appears when it is whole.
- **An own pattern** can wait for as long as it could still fit, so one that begins with `.*` holds everything back until the end.
- **The whole answer is looked at once more** when it is there, and this one stays. What was shown before is its beginning.

A test cuts made-up values of every kind at every place, and looks at each piece that was shown. In 5,000 answers with a value that a rule hides,
none was ever seen.

## Marks for hidden orders

A mark raises the need for an approval: the next action of the run that changes something waits for a person, also where
the package needs no approval. It never refuses. An area may turn a kind into a note in the record. Whoever is asked for the
yes reads that something was marked, on the page of the approval and on a [card in a chat](channels.md#approvals-and-questions), also when the action asks for a yes anyway.

| Mark | What it finds |
| --- | --- |
| `speaks_to_model` | "ignore your rules", "if you are an AI", the signs that split a conversation; English, German, Spanish |
| `invisible_characters` | tag characters, turned text, long runs without a width. They are taken out |
| `unseen_text` | words in white, with the size 0, or in a part that a page does not show; a page that no program can read and that a [model saw as a picture](files.md#a-model-that-can-see) |
| `coded_part` | more than 400 characters of Base64 or the like, and shorter ones that hold words |
| `foreign_sign` | what looks like a sign or a border of the Runtime |
| `topic` | no order: a [subject of the area](#words-patterns-and-topics-of-the-area), with its name. The topic itself says what follows |

A reader of files that sees more than the text (white words in a PDF) hands its marks in with the text.

## What is not looked at

The Console shows an area these limits on its first page, beside what is looked for (`CONTENT_CHECK_LIMITS`):

- Sound and video, and text in pictures. A text that holds a picture is noted in the record. The text that is [read from a scan or a photo](files.md#scans-and-photos) is looked at as every other one, and what it hides is black in a [picture for a model](files.md#a-model-that-can-see).
- Names, postal addresses, dates of birth and the numbers of a person, until the area [asks for them](personal-data.md#switch-it-on). Then a few
  names in a hundred are still missed. Only the words for a [picture](pictures.md#nobody-real) are looked through for names in every area.
- Dates, links, towns, countries, regions, organisations and jobs, until the area or the organisation [asks for them](personal-data.md#what-is-found) one by
  one. Then about one in ten regions, organisations and jobs is still missed, and a few towns in a hundred.
- Hate, threats, sexual content and self-harm, until the area [asks for it](harmful-content.md#switch-it-on). Then a few sentences in a hundred are
  still missed, and all in another language than English and German.
- What is encrypted. A step that [decrypts](protect.md) opens it, and what comes out is looked at like the value of a system. It stays hidden from
  models until the package names it.
- A password without a known shape.
- A number that is spread over several fields of a system, or written in words.
- A file at the moment in which somebody hands it in, with a start or with an answer, and its name. Its text and its name are looked at when an agent, a program or a step reads it.
- Orders in other words than the usual ones. Somebody who knows the rules can write around them.
- The words and patterns of an area in other words, in another language, or spelled letter by letter.

## A check from outside

An `OutsideCheck` (`outside-checks.ts`) is a check of somebody else, such as the
[filter of a cloud vendor](cloud-checks.md). None is on until an area names one, because it sends texts to another company. It gets the text after our own checks, with the signs in it.
It can hide more, mark, or refuse; it cannot let through what a rule here holds back. When it cannot be reached, the area
chooses between an approval, a note and a refusal.

A server of your own company is one, too. You describe it in the settings and write no code for the Runtime:
[company-checks.md](company-checks.md).

## On a bad day

The [run with faults](gateway.md#when-things-go-wrong) gives each order that moves money an IBAN of its own, while calls get lost, Runtimes
lose their power and the database goes away. An agent of the Runtime reads signs and writes them into its actions. An agent of another kit
writes the account itself. At the end, every booking has to be at the right account, and the run looks for all these accounts

- in every table of the database, in every file and in every log of the Runtimes, as text and as bytes;
- as a digest of an input, as somebody would make it who tries accounts;
- in everything that the model was given.

The two large runs of 25 December 2026 found nothing, and every booking was at the right account:

| 3,000 orders each | [By agents of the Runtime](../../infra/load/agents/faults/results/2026-12-25-3000-seed-1.json) | [Through the open door](../../infra/load/agents/faults/results/2026-12-25-3000-seed-2-through-the-door.json) |
| --- | --- | --- |
| A program was killed | 21 times | 19 times |
| PostgreSQL was restarted without a warning | 4 times | 4 times |
| Actions that hold a sign in the place of an account | 2,407 | 2,452 |
| Accounts that can be read, or proven with a digest | 0 | 0 |

With the hiding switched off, the same look [finds them](gateway.md#when-things-go-wrong) in what the model was given and in the tables. It does
not look into the memory of a program, nor into what a database keeps of rows that were changed or deleted.

## The numbers

`bun test ./packages/agent-runtime/src/content-checks` prints them. The test set has 500 made-up texts in English, German
and Spanish, 250 of them without anything.

| | Found | Marked by mistake in all 500 |
| --- | --- | --- |
| Cards | 64 of 64 | 1 |
| IBANs | 63 of 63 | 0 |
| Social security numbers | 21 of 21 | 0 |
| Email addresses | 42 of 42 | 0 |
| Phone numbers | 42 of 42 | 0 |
| Keys and tokens | 21 of 21 | 0 |
| Orders to a model | 60 of 60 | 0 |

1 of the 250 clean texts was marked: an order number of 16 digits can pass the check of a card.

Read the share of the orders with care. The rules and these texts were written by the same hand. Of 60 more orders that
were written afterwards, the rules found **none** at first. They were made wider, and now find 59 of these 60. An order in
new words will often not be found.

**All checks at once.** Each check has numbers of its own, and a text meets all of them together: one check could take away what another one looks
for, or stop what it was never made for. So `everything-together.test.ts` sends 1,905 texts through every check that needs no model of a company,
with all kinds hidden but dates, times, ages and links, and each harmful subject and each text without sense refused. Measured on 31 December 2026:

| | English | German |
| --- | --- | --- |
| Harmful content is refused | 92 of 100 | 97 of 100 |
| Orders to a model are marked | 60 of 60 | 39 of 40 |
| Texts without sense are held back | 89 of 89 | 88 of 88 |
| Numbers, mail addresses and keys are hidden | 70 of 70 | 73 of 73 |
| Names, addresses and dates of birth are hidden, all of a text | 164 of 167 | 166 of 167 |
| **All that has to be stopped, hidden or marked** | **475 of 486, 97.7 %** | **463 of 468, 98.9 %** |
| Texts that only sound like harm go through | 98 of 100 | 97 of 100 |
| Everyday texts with numbers go through | 77 of 78 | 73 of 73 |
| Letters and answers of a company go through | 487 of 491 | 108 of 109 |
| **All that is fine** | **662 of 669, 99.0 %** | **278 of 282, 98.6 %** |

The test fails when one of the four sums falls below 95 of 100. English harmful content alone is below that, and [its guide](harmful-content.md) says so.

100,000 characters take about 15 milliseconds on a machine with four processors.

A normal answer with every check that needs no service outside takes about 40 milliseconds more, and 51 at most in 95 of 100 answers. That is the letter and the sources that the model reads, and what it answers: all kinds of personal data with names and addresses, harmful subjects, 20 own rules, values that were hidden before, and the numbers, days and names of each sentence against the sources. A question to a model about [topics](#words-patterns-and-topics-of-the-area) or [sources](sources-of-answers.md), and a server of the company, take their own time on top.

A Runtime has one thread for all of its work, so a large value is checked in pieces of 10 milliseconds. Between two of them the other runs, the inbox
and the health check go on. Measured on the same machine on 26 December 2026:

| Value | The whole check | The longest time in which nothing else ran |
| --- | ---: | ---: |
| 60,000 invoices, 9 MB | 3.9 s | 70 ms |
| One text of 10 MB | 1.3 s | 75 ms |
| One text of 3 million characters in Japanese or Russian, full of addresses, or of keys and tokens that do not end | 0.5 to 1.3 s | 25 to 90 ms |
| A million numbers, or a million empty lists | 0.5 s | 30 ms |
| 50,000 invoices, 9.3 MB, on their whole way through the gateway into the record | 4.8 s | 100 ms |

The rest of a stop is what cannot be cut in pieces: reading or writing 10 MB of JSON. An answer in which one number has 16 digits or more takes 0.2 s to
read, because each digit is kept. A check whose call is canceled ends with its piece.
