# Matching records that have no common number

"How many open cases have our ten largest customers?" The cases lie in the support system, the customers in the CRM, and the two have no number in common: Support knows a client only by name, address and phone. A **match** finds out which client is which customer. It compares the two lists, says for each record which one of the other list it is, how sure that is and why, and forgets what it has read.

It is a part of the company map, behind the switch `cloud.company_map`, which is off. This page is for the people who make a match, for those who run the platform, and for developers.

## A match is an entry of the map

Like a link or a number, a match is written by one person and approved by another. It says:

- **which two lists**: two [objects](package-format.md#business-objects) of the map. The records of the first one look for a partner, each record finds one at most, and several can find the same one;
- **what is compared**: name, street, postal code, town, country, phone, mail address, birthday, and a number that both have for some, such as the tax number. At least one of them has to say who it is: the name, the phone, the mail address or the number;
- **from where on a pair is sure**, when the usual borders do not fit.

```yaml
id: clients-of-support
title: Clients of Support with Customer
from:
  object: client
  changed: updated_at        # with it, each night asks only for what is new
to:
  object: customer
compare:
  - { as: name, from: [name], to: [company] }
  - { as: street, from: [street, house_number], to: [street] }   # several fields are read as one
  - { as: postalCode, from: [zip], to: [postal_code] }
  - { as: phone, from: [phone], to: [phone] }
state: draft
```

Each field that is compared has to say in its object that lists may be joined by it (`agents_may: [join]`). A field with `never`, or without a word about it, stops the match with a sentence that names it. An agent that drafts an object closes street, postal code, phone and mail address, so the page names the closed fields of both lists and opens them with one press (**Open these fields for comparing**). That is a change of the two objects like any other: somebody has to approve it, and only then the match can be made. A column that the connection hides stops it too.

Somebody can make the match and look at its numbers before it is approved. Questions use it only afterwards: a question over both lists then counts the cases of a client for the customer that the match found ([how](questions-across.md#the-plan)).

## What comes out

| | What it means |
| --- | --- |
| **Surely the same** | 0.92 and more. More than 99 of 100 of them are right, in lists whose truth is known |
| **Somebody should look** | Between 0.60 and 0.92. About 80 of 100 are right. No question counts them until a person has looked |
| **No partner** | Under 0.60. Nothing in the other list is like it |

Some pairs are never sure by themselves, however much agrees: a GmbH and an AG of one name, senior and junior, two birthdays, two tax numbers, two names without one word in common, and two names with nothing else to compare. Somebody looks at them. Somebody also looks when several records fit: they take from each other, so that even the best of them can stand below the border, and the page says that other records fit as well.

A number that the two lists never share is no reason to look: when somebody compares the customer number of the one list with the tax number of the other, they differ in every pair, and then the number says nothing at all.

Each pair says why: *Address and phone agree. One of the two names has more words.*

### How records are compared

First both sides are cleaned, so that the same thing is written in the same way: forms of companies (GmbH, S.A.R.L., Ltd, Sp. z o.o., Inc.), titles, "und" and "&", umlauts written as ue, streets that are cut short, country codes of phones. There are rules for Germany, France, the United Kingdom, Poland and the United States. Names in Greek, Arabic or Chinese letters are compared as they are. A number is one with another when only signs, zeros or letters in front differ: `C-004971`, `c4971` and `4971`. "unknown", "test" and a phone that hundreds of records have say nothing.

Then each field that agrees speaks for the pair and each one that differs against it. A rare name says more than a common one. "Filiale 17" is made of common words, and "17" stands once in each list: that says more the fewer words a list has twice, so somebody gets such a pair to look at also when nothing else can be compared. How much each field says is learned from the two lists themselves, without examples, each time anew. Neighbours are a case of their own: father and son, or two companies in one house, share an address and a phone for one reason, and that does not count three times. [ADR 0056](../adr/0056-matching-records.md) has the reasons and what was measured against what.

### How often it is right

Measured on 1 January 2027, always with made-up or published lists whose right pairs are known:

| Lists | Sure pairs that are right | Right pairs found, sure or to look at |
| --- | --- | --- |
| 4,000 and 4,000 customers of five countries, six different sets | 99.5 to 99.9 % | 97.6 to 98.3 % |
| The [made-up company](made-up-company.md): 10,320 clients of Support and 12,004 accounts of the CRM | 10,069 of 10,069 | 99.4 % |
| The same without the customer number that some clients have | 10,114 of 10,114 | 99.4 % |
| Its 5,200 accounts of Salesforce and the 12,004 of the CRM | 5,200 of 5,200 | 100 % |

Your own lists can be better or worse: many empty fields and many people of one name in one house leave more for somebody to look at. Look at some of the sure pairs before you approve a match.

## What is kept

**As long as nobody wants more: numbers.** How many records, how many sure pairs, how many to look at, how long it took, for 90 days. The records are read, compared in the [closed process](questions-across.md#what-holds-it-back), and forgotten. When a question needs the pairs, the match is made again for it, with the rights of whoever asks, for lists of up to 50,000 records. The two keys of each of these pairs then stay in the memory of the program for ten minutes, for further questions of the same person, and nothing of them is written down. Somebody else gets them only when the program has just read both lists for them too, with their own rights, and they are letter by letter the same: then it does not compare them once more. They are made anew before that when somebody changed the match or one of the two connections, when the facts by which this person gets their rows are others, or when somebody said of a doubtful pair what it is. Where each person asks with an account of their own, nothing stays.

**With "Keep pairs of this match": the two keys of each pair**, how sure it is and which fields agreed, encrypted with the key of the organisation. No name, no address, no phone. It is needed to look at pairs one by one, for larger lists (up to 200,000 records each), and for the nights. Whoever may approve in the map and may ask both sources can switch it on, and off again: then every pair is gone in that moment. The audit log tells who did either.

Kept pairs go by themselves when one of the two sources is taken out of the platform, when the person who switched it on is deleted or may not ask both sources any more, and when the match does not count in the map any more: in that minute, not only in the next night. The page says so, and somebody else can switch it on.

**Who sees it.** Pairs and numbers are for people who may ask both sources. Anybody else hears neither how many there are nor that somebody keeps them.

## Doubtful pairs: somebody looks

Where pairs are kept, whoever may approve in the map and may ask both sources can look at the doubtful ones. Two records stand beside each other, field by field, and what differs is marked. They say **The same**, **Two things** or **Later**, with a button or with the keys Y, N and S.

- **The records come from both sources at that moment**, with the rights and the limits of whoever looks, and nobody keeps them. In the list of questions stands that they were read, without the keys. When a source is away the page says so and shows nothing. A record that is gone is named as gone.
- **Of a phone and of a mail address only a part is shown**, "…4711" and "e…@example.com", and more of it only where the two would look alike although they differ.
- **An answer holds in every later match**, whatever the program finds, and for every question. It is written down with who gave it and when. "Two things" frees both records: the next night looks for another partner.
- **An answer that could not be stored waits on the page**, which says how many wait and sends them again. Whoever goes to another page then is asked first.
- **"Later" is no answer.** The pair waits, and the page says how many wait, until somebody asks for those that were put off.
- **Everybody who may look can take an answer back**, today or later, under "What people said".
- **When two people look at the same pair**, the first answer counts, and the second person hears who said what before they say something else.
- **What the program learns takes no pair away from under an answer.** The pairs that somebody has before them can still be decided, also where the program would take them for two things since the last lesson. When a whole match was made meanwhile and the two are no pair any more, whoever said **The same** hears that it does not hold.
- **When the records change** so that they speak clearly against an answer, the pair is asked once more. The answer holds until somebody says something else.

An agent, a program with a token and an automation can do none of this: it is for a person who is signed in.

### Which pair comes first

The one whose answer teaches the program the most: of a kind that many pairs have, and whose outcome is open. Every third one is a pair that the program is sure of, and after 60 answers every tenth one, because nobody would find its mistakes otherwise. The page counts them: *Measured on 46 pairs that people looked at: 15 of 15 sure pairs are right.*

### What the program learns

After each 20 answers the border between "surely" and "somebody should look" is worked out anew for these two lists, and how much each field says. The border stands where at most 3 of 1,000 sure pairs are expected to be wrong. A border that stands in the match itself, because somebody wrote it there and another person approved it, does not move. What people taught is kept in numbers with the pairs, and it is used for these two lists and no others.

Measured on 1 January 2027 with made-up lists of seven kinds (eight lists of each, and 44 of the last one, none of them used while this was built) and a made-up person who looks at 40 pairs and is wrong in one of a hundred:

| Lists | Sure pairs that are right, before | After 40 answers |
| --- | --- | --- |
| Companies and people of five countries | 99.79 % | 99.74 % |
| Companies alone | 99.76 % | 99.71 % |
| People alone | 99.67 % | 99.74 % |
| Small lists of 400 | 99.66 % | 99.70 % |
| One in four has a partner | 99.01 % | 99.37 % |
| One in thirteen has a partner | 96.82 % | 99.06 % |
| One in thirteen people has a partner | 94.62 % | 99.21 % |

These are all sure pairs of the lists together. A single list with few sure pairs can be at 97 %. Where the lists have little in common, more pairs have to be looked at afterwards: in the last row 157 for each list in place of 46. With a person who is wrong in two of a hundred the last row is the same.

### How long answers stay

As long as the pairs are kept. Whoever switches that off is asked first, with the number of answers that go. They stay when the person who gave them is deleted, without a name, and when the nights only wait because somebody lost a right. They go with each of the two sources. When the match is taken out of the map they are there again if it comes back within 90 days of its last run.

## Again each night

A match whose pairs are kept is made again between one and five in the morning, in the time zone of the organisation, with the rights of the person who switched it on. When that time went by, because the platform was away or the company map was switched off, it is made as soon as it can be, also by day.

| The lists | What is read |
| --- | --- |
| Nothing is new on either side | Nothing. Both sources are asked how many records there are and when the last one changed |
| Some are new in the first list and none in the second one | The new ones, and the whole second list, which they are compared with |
| Some are new in the second list: each can be a better partner for any record of the first one | Everything |
| A record is gone, an object does not say which field tells when a record was changed (`changed`), or a week went by | Everything |

The page shows how many were new, and how many pairs do not hold any more.

A source that is away is asked again after 5, 10, 20, 40 and 60 minutes, until the morning. The pairs of the night before stay.

## In a Runtime

An agent in a [Runtime](runtime.md) has to count the same way as Cowork. So a package can have matches too (`ontology/matches/`, [the format](package-format.md#matches)), and a project of Studio [takes them from the company map](from-company-map.md) with the thing that they belong to. A question over several sources uses them where its area has the part `across`.

The package holds the rule and never a pair, because a pair is two keys of customers, and a package goes to other people and into Git. So each question that needs a match reads both lists, with the identity of the agent and the rights of the person who asks, over the limits of both connections. The lists are compared in the closed process and forgotten. The two keys of each sure pair stay in the memory of the program for ten minutes, and count only for a question that has read the very same lists, letter by letter. So many people who ask at once wait for one comparison.

- **Each list has up to 50,000 records.** With more of them the answer is the one that the numbers alone give, and it says so. There are no kept pairs in a Runtime.
- **Who may not see one of the lists as a whole gets no pair**, and the answer says so. The same holds when the access to a source differs from person to person, when the source or its connection gives less than the whole list for one question, and when agents may not join by one of the fields that are compared (`agents_may`).
- **When a source is away, or the machine has no memory left, there is no answer.** Without the pairs it would be another number than a minute before and a minute later.
- **The record names the match and the two lists**, `m3` and `m4` beside the parts of the answer: which connection, how many records, how many bytes, how long. It holds no name, no address and no key.
- **What people said about doubtful pairs in Cowork stays there.** An answer names two customers. So where people have decided many pairs, or taught the match another border, Cowork can count a few records that a Runtime leaves out. Whoever wants the same border in both writes it into the match (`sure`).

It takes time: two lists of 10,000 and 12,000 records need about 5 seconds for the first question, and lists of 1,600 and 12,000 about 2. Every further question with the same lists needs none of it.

## When it finds nothing

Everything that can be known before is asked before the first record is read: whether both lists are there, how many records they have, what the limits of the connection allow, and whether the machine has the memory. Each of these has a sentence that says what to do:

| What | What helps |
| --- | --- |
| A list has more records than a match takes | Keep the pairs (200,000 in place of 50,000), or choose an object with fewer records |
| A connection gives few rows in one answer, so that a list would take more than 500 questions | More rows for this connection, under Settings, Databases |
| The person may not read so much in this database today | The same: fewer questions read less |
| A list changes again and again while it is read | A quieter time. A list in two states would miss records |
| A list has no key | The object of the map has to name the field that is different in each record |
| Two records of a list have the same key, or a record has none | They take no part, because nobody could say which of them was found. The other records keep their pairs. Give each record a key of its own in the source |
| It takes longer than three minutes | Fewer fields, or smaller lists |

Stop ends a match that is on its way. What it read is gone with it.

## For those who run the platform

- **Jobs.** `company_map.match_due` looks once a minute for what is due; `company_map.match` makes one match. At most an eighth of the places of a worker go to matches. A worker that was stopped loses nothing: another one takes its match after a minute, and what came out is written once, in one transaction. A match that ended its program five times is given up.
- **Memory.** The comparison runs in a process of its own: about 100 MB and 4.5 KB for each record, which is 500 MB for two lists of 50,000 and 1.9 GB for two of 200,000. When the container has no room for it, the match says so and reads nothing.
- **Time.** 4,000 and 4,000 records: 1 second. 50,000 and 50,000: 11 seconds. 200,000 and 200,000: 47 seconds, on 4 cores. Reading comes on top, and depends on the source.
- **The source** is asked as everywhere: with the account of the connection that may only read, the check of each statement, the limits and the record ([Databases for Cowork](../cloud/data-connections.md)). Each question of a match stands in the list of questions of its person. No statement holds a value of a record: lists are read from one key to the next, and the key goes beside the statement.
- **Tables.** `company_match_runs`, `company_match_keeps`, `company_match_pairs` and `company_match_answers` ([what each holds](../privacy/data-inventory.md)). The export of an organisation has the runs, that pairs are kept, and who said what about a doubtful one, without the keys; somebody's own export has the matches that they started and the answers that they gave.
- **Off.** With `cloud.company_map` off for an organisation, or its databases switched off, no match is made and no page shows one. Kept pairs stay encrypted where they are until the switch is on again or somebody forgets them.

## For developers

- The comparison is `@nexgile/data-across/match` (`packages/data-across/src/match`), a pure function of two lists, and runs in a closed process (`MATCH_PROCESS`). What surrounds it, from the map to the kept pairs, is `apps/platform-api/src/company-map/matches`.
- **Measure it** after each change, with made-up lists whose truth is known: `bun packages/data-across/bench/match/measure.ts`. A test holds it above 99 % of the sure pairs that are right and above 95 % of the true pairs that are found. `infra/dev/company/__tests__/matches.test.ts` holds the two matches of the [made-up company](made-up-company.md) to the same, against the pairs that only its maker knows.
- Somebody who wants the pairs for a question calls `pairsFor`: it gives the kept ones, or makes the match, or gives nothing to a person who may not ask both sources.
