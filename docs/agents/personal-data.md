# Personal data: names, addresses, dates and the numbers of a person

An area can hide who a text is about before a model reads it. The model then works with signs such as `[person 1 kfzqt]`, and the letter, the
business system and the person who decides get the true values. This page says what is found, how to switch it on, and what is missed.
Everything else about the checks of texts, the four places and the signs stands in [content-checks.md](content-checks.md).

**Nothing of it is on by itself.** An area that does not ask for it works as before, and no second process runs.

## Switch it on

In the settings of the area ([runtime.md](runtime.md#settings)):

```yaml
areas:
  claims:
    content:
      places:
        input: { name: hide, address: hide, birth_date: hide, tax_id: hide, health_id: hide, passport: hide, phone: hide, email: hide }
        from_outside: { name: hide, address: hide, birth_date: hide, tax_id: hide, health_id: hide, passport: hide, phone: hide, email: hide }
        to_model: { name: hide, address: hide, birth_date: hide, tax_id: hide, health_id: hide, passport: hide, phone: hide, email: hide }
      readable:                       # what everybody may read
        - Harbour Insurance
        - Lantern Home Cover
        - Clara Schwarz               # works here
        - '@harbour.test'             # every mailbox of the company
      shownToPeople: [name, address, birth_date, health_id]
```

Each kind has its own choice for each place: `let_through`, `note`, `hide`, `ask` or `refuse`
([what they mean](content-checks.md#what-an-area-chooses)). A model reads what came in as `input`, what came `from_outside`, and at last
`to_model`. So hide a kind in all three: what is hidden on the way in stands in no table as it came.

The Console shows on the first page of the area what is looked for, in which texts, what happens with it, and the list of what stays readable.

### In Studio

For the whole organization, the page **Personal data that is found** (`/o/<organization>/studio/content-rules?view=personal`, behind the switch `studio.gaps.saf`) has each kind with an example and a switch of its own. The way there is on the card
**Personal data** of the [content rules](content-rules.md#in-studio), and what somebody chooses goes into the same draft.

- **A switch** hides the kind in everything that goes to a model (`to_model`). What comes in is kept as it came, so that people read it. **By place** opens the choice for each of the [four places](content-checks.md#what-an-area-chooses).
- **How a date and a link are hidden** stands beside their switch, as soon as they are hidden ([below](#how-a-hidden-date-or-link-looks)).
- **Try it** shows a text as a model reads it, with the rules of the draft. After each switch the text is looked at once more. Studio looks at it with the code of the Runtime and keeps nothing of it.
- **The service of your cloud beside ours** asks each service that finds personal data in the area for tests of a connected Runtime about a made-up text, and shows what both have found and what holds
  ([cloud-checks.md](cloud-checks.md#what-it-finds-beside-ours)).

## What is found

| Kind | What it is | How |
| --- | --- | --- |
| `name` | Names of people | By the small model |
| `address` | Postal addresses, also over several lines | By the small model |
| `user_name` | The name with which somebody signs in | By the small model, and in fields and columns with such a name |
| `birth_date` | Dates of birth | A date behind a word such as "born on", "Mein Geburtstag ist der" or "DOB", before "geboren", in a field or under a head that says so, or in brackets behind a name. Also `1980-05-04T00:00:00Z`, `19800504` and `04-May-80`. "Order of 4 May 1980" is none |
| `tax_id` | Tax numbers of DE, AT, FR, IT, PL, GB, IN, US, AU, NZ, PT, GR, HU, UA, MX and AR | Shape and check digit |
| `national_id` | Numbers of identity cards and of social insurance: DE, CH, FR, ES, NL, PL, GB, IE, IN, BE, SE, CN, BR, NO, DK, FI, IS, CZ and SK, RO, BG, HR, SI and its neighbours, EE and LT, GR, RU, TR, IL, AE, SA, ZA, CA, MX, CL, JP, KR, HK, TW, SG, MY, TH and ID | Shape and check digit, or a day that exists |
| `health_id` | Numbers of health insurance: DE, AT, ES, GB, IE, IN, US, AU, CA, NZ, GR, HU, the European card | Shape and check digit |
| `passport` | Passports, also the lines at their foot | Shape, beside a word such as "passport" |
| `driving_licence` | Driving licences | Shape, beside a word such as "licence" |
| `number_plate` | Plates of cars | Shape; most beside a word such as "car" |
| `bank_code` | BIC, bank codes, sort codes, routing numbers, IFSC, and account numbers that are no IBAN | Shape, beside their word: "Kontonummer", "bank account". "Account number" alone can be that of a customer and does not count |
| `ip_address`, `mac_address` | Addresses of computers and devices | Shape. `1.2.3.4` is a version until a word says that it is an address |
| `location` | A place on the map | Degrees, plus codes, three words behind `///` |

These come one by one, in an area with the part `organization_rules` ([runtime.md](runtime.md#new-parts-of-an-area)). They are personal data in one work and not in another: a day of delivery tells nothing about a person, and the day of
an operation does. So nobody looks for them until a rule names them, and no ready set of rules switches them on.

| Kind | What it is | How |
| --- | --- | --- |
| `date` | A day, a month or a span of days: `12 March 1984`, `12.3.84`, `2026-05-03`, `3 May`, `im Mai 2026`, `vom 3. bis 10. Mai`, `Tuesday 5 May` | Shape. A version, a chapter, a score, a price and "10.0.0.1" are none, nor is a year alone, "in three weeks" or "May" as a name or a verb |
| `time` | A time of day: `10:30`, `half past ten`, `14 Uhr`, `9 am` | Shape. "24 hours", a score and a ratio are none |
| `age` | How old somebody is: `42 years old`, `im Alter von 42 Jahren`, `aged 42`, `a 42-year-old`, `in her forties` | Shape, beside its word |
| `link` | A page of the web or the way to a file: `https://shop.example/u/kim`, `shop.example/u/kim`, `git://…` | Shape |
| `device_number` | The number of a phone or of its SIM card: IMEI, IMSI, ICCID | Shape and check digit, beside its word |
| `town`, `country`, `region` | `Essen`, `Austria`, `Yorkshire`, `Kanton Zug`, `the Black Forest` | By the second small model. The sentence decides: "I moved to Reading, but I like reading", "Paris Hilton lives in Paris". A name that can be a town and a region gets the kind that your rules ask for. The town in a postal address is a part of `address` |
| `organisation` | Firms, offices, schools, clubs, hospitals: `Northwind Lamps Ltd`, `Stadtwerke Hameln`, `Theater Laterne` | By the second small model |
| `job` | What somebody does for a living: `head of buying`, `Krankenpfleger`, `retired teacher` | By the second small model. "The customer", "a colleague" and "the seller" say nothing of the kind |

What the Runtime finds itself, a service of your own Azure account can add to: [Azure AI Language](cloud-checks.md#azure-ai-language). The stricter of the two holds.

An address in the network and a place on the map are the kinds `ip_address` and `location` of the first table.

- A number whose shape many others have, such as nine digits, counts only **beside a word that says what it is**: "tax number", "Reisepass",
  "NIR". The word may stand before it, in the head of its column, or in the name of its field.
- Where one number serves for the tax and for the person, as in the Netherlands (BSN), Switzerland (AHV), Spain (DNI) and Ireland (PPS), it is a `national_id`.
  An area that wants the numbers of a person hidden hides `tax_id`, `national_id` and `health_id` together.

## How a hidden date or link looks

A model that reads `[date 1 kfzqt]` cannot count the days between two of them, and one that reads `[link 1 kfzqt]` does not know that it is a page. `hiddenAs` says what is left:

```yaml
content:
  places:
    input: { date: hide, link: hide }
    from_outside: { date: hide, link: hide }
    to_model: { date: hide, link: hide }
  hiddenAs: { date: moved, link: person }
```

| | What a model reads | |
| --- | --- | --- |
| `date: whole` | `[date 1 kfzqt]` | When nothing is written |
| `date: year` | `[date 1 kfzqt 2026]` | The year, where the text says one |
| `date: moved` | `[date 1 kfzqt 19 April 2026]` | Another day, [moved with all others](#dates-that-are-moved) |
| `link: whole` | `[link 1 kfzqt]` | When nothing is written |
| `link: person` | `https://shop.example/u/[link 1 kfzqt]?page=2` | Only the part that names somebody goes: what stands behind `/u/`, `/users/`, `/in/`, `~` or `@`, and values such as `?mail=…`. A link without such a part stays |

When several rules hold for a text, the one that says least wins: `whole` before `year` before `moved`.

A package says the same with [`hidden_as`](package-format.md) under its `content_rules`, and a [policy for programs](checks-for-programs.md) under its `rules`.

### Dates that are moved

All days of a case move by the same number of weeks, 3 to 104, back in time. The number is drawn once for a case and is kept with its hidden values, encrypted like them.

> Ordered on 3 May 2026, delivered on 10 May 2026.
>
> Ordered on [date 1 kfzqt 20 April 2025], delivered on [date 2 kfzqt 27 April 2025].

- **The model counts right.** Seven days stay seven days, a Sunday stays a Sunday, and what came first still comes first. The same day has the same number in all its spellings: `[date 1.2 kfzqt 2025-04-20]`.
- **What the model works out comes back true.** It writes "14 days later" as `[date 0 kfzqt 11 May 2025]`, and the Runtime puts the true day in its place, in the form that the model used. Where a model forgets the sign and writes
  the day alone, it is understood too, as long as it lies near the days that the model has read. A day of history that it knows itself stays what it is, also
  when it has to write its answer again. A tool that takes a date gets `2026-05-24`.
- **People and systems read the true days**: in an approval, in a letter, in the call of a tool. The record keeps the sign, with the day that the model has read.
- **An answer is shown when it is whole**, and not word by word: only then every day in it is known.

What it does not do:

- **Holidays, seasons, legal deadlines, weeks with a number and quarters** belong to true days. A model that reads 25 December as 11 December says nothing about Christmas. Leave such things to a tool, a condition or a step `rule` of the workflow: they work
  with the true days. An agent that asks a rule itself cannot ask about a hidden day.
- **"in three weeks", "next Tuesday", "Q3" and a year alone** stay as they are. They say the same with moved days, except for the year.
- **`04/05/2026` is 4 May**, unless another day of the text says that the month stands first, such as `04/25/2026`.
- **What day it is today**, a model knows only from its texts. Where a workflow writes the day into them, it moves with the others. What a model believes by itself does not fit to days that were moved.
- With `notKept: [date]` no day comes back, so none is shown: a model reads `[date 1 kfzqt]`.
- Whoever knows one true day of a case and the moved one knows all others. Moving hides from the vendor of a model when something was. It does not make a text anonymous.

## In the answers of systems

A system says beside a value what it is, each in its own way. These are read, for all kinds:

| Where the word stands | Such as |
| --- | --- |
| The name of the field, and of the field around it | `{"HomePhone": "0431 1234567"}`, `{"phone": {"number": "…"}}`, `{"Geburtsdatum": {"date": {"start": "…"}}}` |
| Beside the value | `{"label": "Telefon", "value": "0431 1234567"}`, `{"system": "phone", "value": "…"}` |
| The first row, or a list of columns | `[["Nachname", "Telefon"], ["Klein", "0431 1234567"]]`, `{"columns": ["phone"], "rows": [["…"]]}` |
| The first cell of a row | `[["Nachname", "Klein"], ["Telefon", "0431 1234567"]]` |
| The head of a column in a text | Files of a sheet, tables with `|`, tabs, or two and more spaces between the columns |
| A web page | The head of a column, the cell before, a term before its value, the fields of a form |
| A text that a program wrote | JSON, XML and its attributes, YAML, settings, lines of a log, objects of a programming language, what a form sends (`name=Koch&tax_id=…`) |
| A link, and what a form sends | `?last_name=Klein&phone=0431%201234567`, `?name=J%C3%BCrgen+Sch%C3%B6n` |
| A message of a hospital (HL7 version 2) | The fields of the patient, the next of kin, who pays and who is insured |

A record is judged alike as fields and as a text: `{"name": "Koch"}` that a tool gives back, the same in a file, and the same that somebody pastes on the
page [Try the rules](content-rules.md#try-the-rules). Behind `created_by`, `author` or `Bearbeiter` a person or a user name is hidden, and `import` or `system` stays.

The names of fields stay as they are: `MailingPostalCode` is nobody. Where the names are those of people (`{"Petra Klein": 3}`), they are hidden.

## In a text out of a PDF or a mail

Such a text often has other spaces than the ones somebody typed. A value is found all the same, and is hidden with the spaces that it has:

| What the text has | Such as |
| --- | --- |
| Two to six spaces between words, as in a text that was set to the width of a page | `born  on  4   May  1980` |
| Letters that stand apart | `D E 8 9  3 7 0 4`, `P e t r a  K l e i n` |
| Letters in circles, wide letters, fixed spaces | `Ⓟⓔⓣⓡⓐ`, `Ｐｅｔｒａ` |
| Lines that end because the next word had no room, as in a mail (also a quoted one), a letter and the narrow columns of a leaflet | `Unsere Steuernummer` and in the next line `lautet 38/879/76655`; `WJ-973-` and `FS` |

What stands in one line of a table, a file with rows or a form is not read together with the next one: a figure that is whole at the end of its line stays alone, and digits in the cells of a row are no card number unless their word stands before them.

`bun test ./packages/agent-runtime/src/content-checks/__tests__/spaces.test.ts` writes 664 made-up values in nine such ways, and prints how many stay readable. The same values were printed by two programs into PDF files with wide, narrow, justified and spaced text: every number is found, and 3 to 13 names, addresses and keys stay readable in each file.

## The small models

Names, addresses and user names have no shape, nor have towns, countries, regions, organisations and jobs. Two small models of our own find them: one the first three kinds, the other one the rest. They are part of the Runtime, 2 and 3 MB large, and need no graphics
card. Each is asked only where an area has a rule for one of its kinds.

- **No text leaves the server for them.** They run in a process of their own beside the Runtime. This process gets no key and no address of the
  database, calls nobody, and writes nothing down.
- **They work together with rules and lists**: words such as "Mrs" and "sincerely", names that are frequent, words that are no names although
  somebody is called so, towns and regions of the world, organisations that encyclopedias write about, and jobs. A name of a list alone hides nothing: "Essen" is a meal, too.
- **They are made for German, English, French and Spanish.** They also find most names in Italian, Dutch, Polish and Portuguese texts, which
  nobody has measured. Names in Arabic, Chinese or other scripts are not found. The second one was measured in German and English alone.
- Whatever changes a model changes what is found. Its version belongs to the version of the Runtime, and `bun test personal-data` and `bun test places` print
  what they find.
- **Where both speak of the same words**, one of them holds: "Weber" in "Weber GmbH" is a part of the organisation, and in "Mr Weber" the person. "Anna Essen" stays a person.
- **A piece of an id is nobody.** In the id of a run, a commit or the digest of a file (a UUID, or at least seven digits and letters up to F that take turns) `22c` is no number of a house. Only a whole
  one is found, where a word says whose it is: `user: 01a2…`. In the keys of other systems, which use every letter, a find stays.

How they were chosen and made stands in [ADR 0038](../adr/0038-personal-data-by-meaning.md) and [ADR 0052](../adr/0052-towns-organisations-and-jobs-by-meaning.md).

### When they cannot run

The process needs 250 MB of free memory. Without it, or when a file is damaged, the kinds `name`, `address`, `user_name`, `town`, `country`, `region`, `organisation` and `job` are **not possible
here**. Then no text goes on without having been looked at:

| What | What happens |
| --- | --- |
| An area that asks for one of these kinds | Takes nothing in. A start, an event or an answer gets the answer 503 `names_not_possible`, and nobody loses what they typed |
| Its runs that are open | Wait, and go on by themselves as soon as the model is there again. No attempt is used up |
| All other areas | Go on |
| The Console | Says "Not possible here" beside these kinds |
| The log | Has `names_not_possible_here` with the areas and the reason |

When the process ends in the middle of a text, it is started again and the text is looked at from its beginning. What was not looked at does not go out.

## Signs of a person

The same person has the same sign in the whole case, so that the model understands who is who:

| In the text | The model reads |
| --- | --- |
| Petra Klein | `[person 1 kfzqt]` |
| Mrs Klein, a line later | `Mrs [person 1.2 kfzqt]` |
| P. Klein in a table | `[person 1.3 kfzqt]` |
| Jonas Weber | `[person 2 kfzqt]` |

The number behind the dot stands for another way to write the same name, so that each sign comes back as exactly the words that were there. When
two people of a case could be meant, such as mother and daughter Klein, the short name gets a number of its own. A first name and a family name in two
fields of a form count as two people.

A person who writes `[person 1]` into a letter gets no value: a sign has five letters that belong to the case, and brackets of others are taken away.

## Where the true value comes back

| Where | What stands there |
| --- | --- |
| The input of an action to a business system, and the text of a letter that it sends | The true value, put in just before the call. In an address of the web, it is written as addresses write it |
| The approval, and a question to a person | The true value for whoever may decide about it, and for whoever decided, of the kinds in `shownToPeople` |
| The same page for everybody else, the lists, the emails about it, the record | The sign |
| What a model reads | The sign |
| Conditions and rules of a workflow | [The true value](content-checks.md#what-a-workflow-does-with-it), and only yes, no or the answer of the rule comes out |

`shownToPeople` names the kinds that these people may read. Without it, they read all kinds of the table above, and signs for cards, IBANs, social security
numbers of the USA, email addresses, phone numbers and [what a step has decrypted](protect.md) (`opened`). A key or a token is never shown. Somebody who has to compare a letter with a passport cannot do
it with a sign, so think twice before you take a kind out.

**What a person writes beside a yes or a no**, and what they ask back, is looked at before it is kept, by the rules of the area for `input`. When something is
refused there, the person hears it beside the field and can write it in another way. The same holds for what they write about one run: why its step may run
again or why it is repeated, what they saw in a business system when nobody knew whether an action had happened, and why a run was not good.

When the key of a case is deleted, its signs mean nothing any more, here as everywhere.

## What everybody may read

`readable` keeps the company, its products and its own people readable, with up to 2,000 entries of up to 200 characters:

- An entry counts as a whole: with `Rose & Partner`, "Rose & Partner" stays, and "Petra Rose" is still a person.
- Small and capital letters, accents and more spaces make no difference.
- `@harbour.test` keeps every mailbox of this domain readable.
- Entries hold for names, addresses, user names, email addresses, phone numbers, towns, countries, regions, organisations and jobs. A tax number or a passport has no reason to stand there.
- An area that hides organisations writes its own names here first: with `Northwind Lamps`, "Northwind Lamps Ltd" stays readable too.

## How much is found

`bun test personal-data` prints these tables. The texts are made up: 1,000 letters, emails, notes and forms in four languages, with names that are words too (Koch,
Winter, Price, Lange), names in capitals, over two lines and in two cells, and with towns, companies, products and technical words that are no people.

| Language | Names | Addresses | Dates of birth | User names | Other words hidden by mistake |
| --- | ---: | ---: | ---: | ---: | ---: |
| German | 300 of 301 (99.7 %) | 75 of 75 | 34 of 34 | 20 of 20 | 2 of 3,882 (0.05 %) |
| English | 299 of 302 (99.0 %) | 74 of 74 | 35 of 35 | 20 of 20 | 9 of 3,834 (0.23 %) |
| French | 300 of 302 (99.3 %) | 74 of 74 | 35 of 35 | 20 of 20 | 10 of 3,753 (0.27 %) |
| Spanish | 300 of 302 (99.3 %) | 74 of 74 | 35 of 35 | 20 of 20 | 29 of 3,736 (0.78 %) |

The numbers of 34 kinds and countries, and 49 more of thirty further countries and of phones: 25 of 25 each, and none in the texts without them.

The kinds that you ask for one by one, in 100 made-up sentences each, and in 100 that only look like it (`bun test chosen`):

| | English | German | Taken for one by mistake |
| --- | ---: | ---: | ---: |
| `date` | 100 | 99 | 0 of 200 |
| `time` | 100 | 100 | 0 of 200 |
| `age` | 100 | 100 | 0 of 200 |
| `link` | 100 | 100 | 0 of 200 |

In 12,000 made-up business papers of others in English ([Nemotron-PII](https://huggingface.co/datasets/nvidia/Nemotron-PII), CC BY 4.0), 10,718 of 11,419 places that are marked there as a date were found, 3,738 of 4,501 times, 904 of 1,000 ages and 4,843 of 4,844
links. Most of the others are a year alone, "Q3 2024", "60 seconds" or an empty line for a date, which are none here.

Towns, countries, regions, organisations and jobs, one of each in every letter or note (`bun test places`). The middle columns are the 250 texts of each language that were read while the model was made. The last ones
are 101 more of each language. They were written before that, and these are the numbers of the first time that they were read:

| | English | German | Taken for one by mistake | New texts, English | New texts, German | By mistake |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `town` | 254 of 255 | 254 of 255 | 4 of 501 | 99 of 101 | 95 of 101 | 8 of 200 |
| `country` | 249 of 250 | 248 of 250 | 1 of 501 | 101 of 101 | 101 of 101 | 1 of 200 |
| `region` | 249 of 250 | 248 of 250 | 2 of 501 | 95 of 101 | 89 of 101 | 6 of 200 |
| `organisation` | 248 of 250 | 245 of 250 | 4 of 501 | 92 of 101 | 91 of 101 | 4 of 200 |
| `job` | 248 of 251 | 247 of 250 | 2 of 501 | 92 of 101 | 94 of 103 | 4 of 200 |

So count on about 91 of 100 regions, organisations and jobs in texts of your own, not on 98. An organisation of yours that has to be hidden always belongs into the [words of the area](content-checks.md#words-patterns-and-topics-of-the-area).

**Read this with care.** These texts were written by the same hand as the rules. In made-up letters, contracts and chats of others that the model was not trained
with, 1 to 7 of 100 names stayed readable, and in single sentences of an encyclopedia 5 to 16 ([all numbers](../adr/0038-personal-data-by-meaning.md#what-was-measured)).
So hiding names lowers what the vendor of a model learns about people. It does not take the place of a contract with that vendor, and nobody may promise a
person that their name is never read.

### A real model and the signs

Does a real model copy `[person 1 kfzqt]` as it stands, or does it make up a name? `apps/agent-runtime/src/__tests__/signs/real-models.ts` sends twenty made-up letters in English and German through the
real program: an agent answers them, a person says yes, and a made-up post office shows what went out. Two models of DeepSeek on 2026-12-29:

| Model | Letters with the right name, address and date of birth | Letters with a sign on them | True values that the model has read |
| --- | ---: | ---: | ---: |
| deepseek-v4-pro | 20 of 20 | 0 | 0 of 60 |
| deepseek-flash | 20 of 20 | 0 | 0 of 60 |

In other rounds up to 4 of 20 letters began with "Good morning" and named nobody. A model that changes a sign gets no letter out: the action is refused, and the model is told why. Try it with your own model:

```sh
TEST_DATABASE_URL=postgres://… bun apps/agent-runtime/src/__tests__/signs/real-models.ts models.yaml
```

## What it costs

| | |
| --- | --- |
| A page of 3,000 characters | 8 milliseconds more, 14 at most in 95 of 100 pages, on a machine with four processors. With a rule for towns, countries, regions, organisations or jobs 5 more, 6 at most in 95 of 100 pages |
| A document of a million characters | About 2 seconds, beside everything else that goes on |
| The same text again, such as the messages before in a long talk with a model | Nothing: what was found is remembered while the program runs, by a digest of the text |
| Memory | 130 MB for the process with the [models for harmful content](harmful-content.md), 25 MB more with towns and jobs, up to 245 MB with a very long document. It starts with the first text and ends after ten minutes without one |

## What is missed

- Some names, as the numbers above say. More often one that stands alone in a short sentence, is a word too, or is written small.
- Names in Arabic, Chinese, Japanese and other scripts.
- Some names, user names and addresses whose parts stand in two short lines (17 of 664 values stay readable in a quoted mail with 40 signs a line, 4 in the plain text).
- Who somebody is without a name: "the mayor of Hallstatt", "my neighbour with the red boat".
- About every tenth region, organisation and job, as the numbers above say: most often a firm whose name is made of plain words ("The Paper Boat", "Zum Alten Bahnhof"), and a job that is only spoken of ("the treasurer is against it").
- A town or a country that somebody is called like, now and then the other way round: "Florian und Regina heiraten" hides a town.
- Text in pictures and scans that no program [has read](files.md#scans-and-photos), and a name in which a word was read wrongly.
- A year alone, a quarter, a season and "the day after", with the kind `date`. How long something takes, with the kind `time`.
- Who "Kim (42)" is: a number behind a name is no age without its word.
- A number of a country that the table does not name, and one without its word: "0431 1234567" alone is not known as a phone number, nor "the year 1980" as a year of birth.
- A value whose word stands neither beside it nor over it: the second line of `insert into customers (last_name, phone) values ('Klein', '0431 1234567')`, or a row without its head.
- An address of an email with a gap before its sign ("ada @acme.test") or without an end ("ada@intranet").
- The reason that a colleague writes for a stop, a release, a setting or a change of what is remembered, and their note beside a page: it is kept as written, because a stop has to work also while
  nothing can be looked at. A model that hears of a stop gets the reason through the checks like every text, but everybody who may see the stop reads it, so write
  "this customer", not a name.
- Everything that an area has put on `let_through`, which is each of these kinds until somebody changes it.
