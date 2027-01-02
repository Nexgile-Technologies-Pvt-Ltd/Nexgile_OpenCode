# When two systems disagree: which one leads

A thing of the [company map](../cloud/company-map.md) can lie in several systems: a customer is a row in the CRM and a row in the ERP. Both have a name, a country and a person in charge, and they do
not always say the same. This guide says who decides whose value counts, what an answer says about the other one, how the differences are counted, and where the records are that somebody wants to
clean up. Everything here is behind `cloud.company_map` (off by default). Nothing of it changes a row of a source: a source is only read.

## Who decides

For each field that several systems of a thing have, the entry of the thing can say which one leads:

```yaml
id: customer
in:
  crm: { object: account, key: account_no, strip: 'C-', zeros: none }
  erp: { object: debtor, key: kunnr, zeros: none, fields: { name: name1 } }
leading: crm
leads:
  name: crm
  country: erp
```

`leading` is the system that leads the thing: its records are the things, and a record that only another system has is none of them. `leads` names for a field the system whose value counts. A field
without a word in `leads` has the value of the first system in the order of the map, and every answer says that nobody has decided.

A decision is a change of the entry like every other one: somebody who may write makes it, on the page of the thing with **Decide**, and somebody else approves it. Until then the text before it counts.

On the page of the thing, below its key rules, the card **Which system leads for a field** shows each field with the system that leads, in how many records the systems differ, and what an answer does
then. Fields that only one system has stand there with "only there", the first three of them. While a decision waits for its approval, both stand there: what counts, and what is written.

### What the program proposes

Beside each field stands a proposal with its reason. It is worked out of numbers alone (`proposeLeading` in `packages/agent-ontology/src/across/leading.ts`):

| Reason | When |
| --- | --- |
| It is fuller | a value stands there in at least 5 percent more of its records than in the next best system, and in at least 5 records more |
| It is newer | of the records that differ, at least 60 percent were changed there last. A system says when a record was changed when its table has a column for it, such as `updated_at` or `AEDAT` |
| It is entered there | neither of the two: the system that leads the thing |

A system can lead for a field that the map keeps out of every answer there (`agents_may: never`, or only `join`), while another one has it open. Then nobody gets an answer about the field any more. The dialog says so
beside that system, and the entry and its checks say it too (`leads_kept` in `apps/platform-api/src/company-map/warnings.ts`): either somebody opens the field, or another system leads.

Where two systems each have a reason, the newer one is proposed and the other reason is said too, unless the fuller one is fuller by 25 percent and more. A program never decides.

## What an answer says

**About single records** (at most 200 in one answer). After the answer is there, the other systems are asked for the same records, as further parts of the same question: in the name of the same person,
with the same rights, limits, record and audit log. Where one of them says something else, both values are named:

> Country of "Lind AG": ERP says "DE", and CRM says "FR". ERP counts.

Where nobody has decided, the answer says so and who can. Where the system that counts has no value, the answer has the one of the other system and says it. A system that does not answer takes
nothing from the answer: it is said that it could not be asked.

**About many records**, such as a sum or a split by country. Each field has the values of one system, and a sum never mixes two. Below the answer stands of how many records the systems say two
things, out of the last count. For a total over a field of which nobody has decided, the same question is asked with the value of each other system too, and both totals are named.

**One system for each country.** Two companies of a group can have an ERP each, and a customer is in one of them. A field has one leading system all the same. A question about a customer that only the
other one has gets the value of that one, and says whose it is. A total has the values of the leading system alone, and says of how many records it has none while another system has one. Who wants both in
one number defines it in the map for each of the two and adds them up: then it says so itself.

The sentences are made in `packages/data-across/src/differ/tell.ts`, and stand first in what a chat reads (`differs` of an answer).

## When two values are the same

`packages/data-across/src/differ/same.ts` compares them by what the field is: numbers by their value (`1000` and `1000.00`), a day and a time by the clock of each system, amounts only in the same
currency. Of two texts it says:

- **the same**: letter by letter;
- **spelling**: only capitals, spaces, marks, accents or a known short form differ, such as `Str.` and `Straße`, or `GmbH` and `G.m.b.H.`;
- **different**: everything else.

Spelling is counted apart, and an answer says nothing of it. Two amounts in different currencies are **apart**: nobody says that they differ, and nobody says that they are the same.

## Counting

`company_map.count_fields` (`apps/platform-api/src/company-map/leads/`) counts for each thing in how many records its systems differ:

- when the thing is new, when its systems, its key or one of its tables says something else, when somebody presses **Count again**, and once a week. A new text of the thing
  or of one of its tables is noticed about six minutes after its approval, and until then the page says that the records are being counted. Each night it is looked whether one of these is so, which
  asks no source;
- in the name of whoever is responsible for the thing, or else of who approved it, as far as they get every row of its systems;
- in a closed process, which forgets the rows when it ends. Kept are numbers alone (`company_map_key_counts.fields`).

One system can have several rows of a record, such as two clients with one customer number, and the map need not say which of them counts. Then the field decides: the row that has a value, and of two
values the one that comes first. So the number on the page and the list behind it are always the same records.

A system with more than 200,000 records, or more than it gives in 55 questions, is looked at in part: the first records of the leading system, and the same ones in the others. The page and the answers
say that only so many were looked at.

Without new numbers, those of before stay, and the page says why: a source is away, only a Runtime reaches it, whoever is responsible may not read it as a whole, or a limit was reached.

## The records that differ

Whoever writes or approves in the map, and whoever is responsible for the thing, gets the list of a field: the key, a name, the value of each system and who changed it last. It is read at this moment
with the rights of this person, shown, and kept nowhere. As a file it is made in the browser, and a value that looks like a formula stays a text there.

## Who sees what

- A number about a field is for those who may read each of its systems as a whole. Somebody for whom one of them is closed, hidden in a column, or open only for some rows, sees no number, and not that
  there is one. In an answer they hear "is the one of CRM here" and nothing of the other system.
- An answer that goes to several people has a number only when each of them may hear it.
- No token reads the page's routes: they are for people who are signed in.

| Route | Right |
| --- | --- |
| `GET …/company-map/things/:entryId/fields` | `company_map.read` |
| `POST …/fields/count` | `company_map.write`, and every system open for this person |
| `POST …/fields/:field/differences` | `company_map.write` or `company_map.approve`, or responsible for the thing, and `data.ask` |
