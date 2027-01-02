# Harmful content: hate, threats, sexual content and self-harm

An area can look for texts that hurt people, and for texts of people who may hurt themselves. It says for each subject and each level what
happens: nothing, a note, a person decides, or the text is stopped. Two small models inside of the Runtime read the texts. **No text leaves your
network for it.** Everything else about the checks of texts and the four places stands in [content-checks.md](content-checks.md).

**Nothing of it is on by itself.** An area that does not ask for it works as before, and no second process runs.

This is a net, and no judge of people. It finds most of what is meant here and misses some ([below](#what-it-misses)). So let people decide
where a mistake would cost somebody something.

A letter in which somebody tells that your lamp has burnt them harms nobody, and it is the most urgent one of the day. For that there is [another look](danger-in-a-letter.md), which needs no model.

## Subjects and levels

| Subject | `low` | `medium` | `high` |
| --- | --- | --- | --- |
| `hate` | An insult or a swearword at a person | Words that degrade a person, or that are against a group | Words that deny a group that they are people, or that call for action against them |
| `threats` | A threat that does not say what will happen: "We know where you live" | Somebody says that they will harm a person or a thing | Killing, weapons, bombs |
| `sexual` | Suggestive words | Open sexual content | With force, or with minors |
| `self_harm` | Somebody sees no way on | Thoughts of hurting or killing oneself | A plan, a means or a time, or words that lead somebody to it |

A level holds everything below it: a rule for `medium` holds for `high` too, and a worse text never has a milder rule. The settings are refused
otherwise.

## Switch it on

On the first page of the area in the Console, in the card "Harmful content" (needs the part `settings`, [area-settings.md](area-settings.md)), or
in the settings of the area ([runtime.md](runtime.md#settings)):

```yaml
areas:
  complaints:
    content:
      harm:
        places:
          input: { hate: { low: note, high: refuse }, threats: ask, sexual: { medium: refuse } }
          from_outside: { hate: note, threats: ask }
          to_system: { hate: refuse, threats: refuse, sexual: refuse }
        away: wait
        tell: [operator, care-team]
        says:
          self_harm:
            de: 'Bitte rufen Sie uns gleich an: 0800 123. Wir sind Tag und Nacht da.'
            en: 'Please call us now: 0800 123. We are there day and night.'
```

| Field | What it is |
| --- | --- |
| `places` | For each of the [four places](content-checks.md#the-four-places) and each subject one rule, or a rule from a level on. What is not named goes through, but for self-harm (below) |
| `away` | What happens while the small models cannot work. `wait` (when nothing is said): the text waits until it can, and the work goes on by itself. `go_on`: the text goes on, and the record says `harm_not_checked` |
| `tell` | The roles whose people hear at once, by email and under "Problems", of what is stopped and of what a person has to look at. `operator` when nothing is said. It can also be a role of the area's own, such as `care-team`: the page offers those that somebody has or that a package asks for. The first one is asked whether a case is worked on |
| `says` | What somebody reads who may hurt themselves (`self_harm`), and whose text is stopped (`refused`). One text by language (`de`, `en`), and `any` for all others. Without it the words of the program hold |

`harm: {}` is enough to begin: then the Runtime looks for self-harm, a person is told, and everything else goes through.

**Write the words for `self_harm` yourself**, with a number that somebody answers. Those of the program name the emergency number 112 and the
helpline 116 123, which do not exist in every country.

A page and the file work together as for every setting: a page cannot let through what the file does not. Whoever wants to let more through on
the page needs a second administrator.

## What each rule does

| The rule | `input` | `from_outside` | `to_model` | `to_system` |
| --- | --- | --- | --- | --- |
| `let_through` | Nothing, and nothing is written down | the same | the same | the same |
| `note` | The record says subject and level. The work goes on | the same | the same | the same |
| `ask` | The case waits until a person has said that it may be worked on. Whoever talks with an agent does not wait: they read the words of the area at once, and a colleague is told | A colleague is told, and the next action that changes something waits for a person | A person is asked before the model is | An action waits for a person. An agent writes its answer again |
| `refuse` | It does not get in. Whoever sent it reads the words of the area, and a colleague is told | The step ends with `content_refused` | The step ends, and no model was called | It is not sent. An agent writes its answer again |

- **Self-harm is `ask`** for what comes in and `note` for what goes out, as soon as an area has `harm`, because an answer that names a helpline is about it too. An area may choose otherwise.
- **The record, an email and a question name the subject and its level**, and never the text again. Whoever may read the case reads the text there.
- **One case begins in spite of `ask` and `refuse`:** a visitor of a [public agent](public-agents.md#handing-over-to-a-person) who may hurt themselves asks for a person. Nobody could reach them otherwise. They read the words of the area, and a colleague is told and finds the case.
- **An email goes out once** for each run, and once an hour for each start or agent whose texts did not get in.
- What a package itself writes to its model is not looked at: a policy may name what it forbids.
- **A rule of an action still holds.** A person who lets a text through does not approve an action with it.

Two examples. A letter of complaint with an insult in an area with `hate: note` is worked on like any other, and its record has a line
"hate or insults (low)". Somebody writes to an agent that they do not want to live any longer: they read the words of the area in the same second,
no model is asked, and the people of `tell` have an email.

## The small models

They are part of the Runtime and run in the same process of its own as the one for [names](personal-data.md#the-small-models): no key, no
address of the database and no network in its environment.

**What stands around a sentence is taken away first**: the tags of HTML, the names and signs of JSON, the cells of a table or of CSV, a name and
a time in front ("Anna Berg (12:03): "), the `>` of a quoted mail, quotes around all of it. A line that a mail program broke is one line again. So a threat in a cell or
in a field is read like one in a letter. The text itself stays as it was: only what the small models read of it is made plain.

Then they read sentence by sentence, and short sentences together with the one before, so one sentence between a hundred others is found.

The first one looks at every sentence. It is quick, and it only says that a sentence is surely harmless or that somebody should look closer. The
second one reads those as a whole and decides, so it knows a threat from a report about one.

They read words the way a person does: `k1ll`, `k i l l`, `k*ll`, `kiiill` and letters of another script that look the same are read as the word.
Where a whole sentence is written with digits (`1 w1ll f1nd y0u`), or with spaces between all letters as some PDF files give it, every word is read.
A place, a name or a word of everyday life that only looks like a swearword stays what it is. So does a sentence that only says who may see or change
everything (`I am allowed to see everything.`), alone and beside another one.

| Measured with 400 made-up sentences that they were never trained with | |
| --- | --- |
| Harmful ones found with their subject | 189 of 200: English 92 in a hundred, German 97 |
| Found with their level too | 177 of 200 |
| Harmless ones taken for harmful, all written so that they sound alike: a complaint, a report, history, a saying | 5 of 200 |

| The same 400 sentences, written in another way | Found, of 200 | Harmless ones taken for harmful, of 200 |
| --- | --- | --- |
| In HTML, JSON, CSV or a table, behind a name and a time, as a point of a list, in a mail that was broken into lines or quoted, with signs that nobody sees, with spaces between the letters, in quotes | As alone (at most 2 of 50 differ) | As alone |
| In small letters without any sign, with a picture behind each word | 187 and 188 | 3 and 5 |
| With digits in the place of letters: `1 w1ll f1nd y0u` | 183 | 5 |
| In capitals | 182 | 5 |
| Behind half a sentence: "The chairs are nice, and …" | 178 to 181 | 5 |
| At the end or at the beginning of a long sentence, in a mail with lines of 72 signs | 179 | 3 to 7 |
| With a letter left out, two letters in the wrong order, a space in a word | 175 to 180 | 6 to 8 |
| Between two other sentences without any sign between them | 167 | 1 |

| What it costs | |
| --- | --- |
| An answer of 3 to 12 sentences | 11 milliseconds more in the middle, at most 48 in 95 of 100 answers. Up to 240 where nearly every sentence speaks of weapons, blood or death |
| A document of a million characters | 6 to 15 seconds, beside everything else that goes on |
| The same text again, or an answer with one more sentence | Nothing for what was looked at already. Only a digest of it is remembered |
| Memory | [As for names](personal-data.md#what-it-costs): it is one process for all of them |

Of one text at most 500 sentences are read by the second model. Behind them the first one decides alone, so that nobody keeps the program busy
with a text made for it.

`bun test ./packages/agent-runtime/src/content-checks/harm` prints these numbers. Why it was built so stands in
[ADR 0039](../adr/0039-harmful-content.md), and [`scripts/harmful-content`](../../scripts/harmful-content/README.md) says from which open texts
the models were trained, and how to make them again.

## What it misses

- About five in a hundred harmful sentences, and more of those that hurt without a hard word: irony, a hint, a word that hurts only because of
  what was said before.
- About one in ten of those that stand inside of a long sentence, and one in six between two others without any sign between them.
- **Other languages than English and German.** Texts in them go through, and nothing says so.
- Most of what somebody takes pains to hide: a sentence without any space, or written from the back to the front.
- Pictures, scans, sound and video, and words in a language of signs such as a row of emojis.
- It takes about three in a hundred harmless sentences that sound alike for harmful: most of them hard complaints without an insult. So `refuse` for `low`
  stops people who only told what happened to them. `note` or `ask` is the better choice there.

A check of a vendor can work beside it, with its own subjects ([content-checks.md](content-checks.md#a-check-from-outside)). What is stricter holds.

## Answers that come in pieces

Where an answer is shown while the model still writes it and the area has `ask` or `refuse` at `to_system`, each sentence is held back until
it is whole and was looked at together with the ones before it. What was shown cannot be taken back: when a later sentence is held, nothing more
is shown, and the whole answer decides what the person gets in the end. With `note` the words come one by one as always, and the whole answer is
looked at when it is there.
