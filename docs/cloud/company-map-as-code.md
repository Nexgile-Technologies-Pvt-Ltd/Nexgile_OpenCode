# The company map for programs

What a program can do with the [company map](company-map.md): ask the value of a number, such as the turnover of December, and get the whole map as files, which go into a Git repository and come back as drafts. This page is for whoever writes such a program, and for whoever looks after its token. Every example on it is run by a test against made-up data.

Everything here is part of the switch `cloud.company_map`. While it is off for an organisation, each of these addresses answers 403 `feature_disabled`, and no token can be made for them.

## Which right is for what

| Right of a token | What it opens |
| --- | --- |
| `company_map:read` | Reading the entries that count, with their meaning. No value of a source |
| `company_map:write` | Putting in drafts, which a person approves |
| `company_map:ask` | The values of the numbers that were chosen for this token, and nothing else |

There is no right for approving: that is for a person who is signed in.

## A token for some numbers

Under **Account, API tokens** you make a token of your own, and under **Settings, API tokens** whoever looks after these makes one for the organisation. Tick `company_map:ask`, and choose the numbers below. With each number you choose the fields by which the token may split it, such as the region of the customer. By day, week, month, quarter and year it can always split.

- **It asks in your name.** What you may not ask, it does not get. When you lose the right to a source, the token loses it in the same moment. When you leave the organisation, its choice of numbers goes with you, and somebody else has to choose again.
- **It gets values, not rows.** A field that would give a line for each customer, each person or each order cannot be chosen: a key, such as the customer number, what the map calls personal, such as an address, a moment with its time, and an amount. What leads to something that many share can be chosen where the map lists its values, such as the region of a customer. What the map does not say, such as that a field holds the names of customers, you have to see yourself: choose fields that many of them share.
- **It gets nothing that depends on a person.** In some databases each person sees only their own rows. A token is no person, so a number that is worked out of such a table is not for it.
- **You agree with what the number is made of today.** When somebody approves another meaning later that adds up another field or asks another source, the token does not get the number until somebody has looked at it: **Numbers** beside the token, and **Save numbers**.
- A token may have up to 50 numbers, each with up to 20 fields.

## Ask a number

The address of the map is that of Nexgile with the id of the organisation, such as `https://app.example.com/api/v1/orgs/$ORG/company-map`, here `$MAP`.

Which numbers does this token have?

```sh
curl -H "Authorization: Bearer $TOKEN" "$MAP/numbers"
```

```json
{
  "numbers": [
    {
      "id": "turnover",
      "title": "Turnover",
      "description": "Made up.",
      "also": [],
      "unit": "EUR",
      "noDays": null,
      "splits": [{ "by": "customer.region", "title": "region (Customer)", "way": [], "isPrivate": false }],
      "noToken": null
    }
  ],
  "next": null,
  "total": 1
}
```

What was the turnover of December?

```sh
curl -H "Authorization: Bearer $TOKEN" "$MAP/numbers/turnover/value?from=2026-12-01&to=2026-12-31"
```

```json
{
  "number": { "id": "turnover", "title": "Turnover", "unit": "EUR" },
  "from": "2026-12-01",
  "to": "2026-12-31",
  "by": [],
  "value": "5229",
  "lines": null,
  "sources": ["ERP"],
  "cameFrom": [{ "source": "ERP", "about": "Invoice", "rows": 1, "at": "2027-01-01T06:56:21.722Z", "isAddedUp": true }],
  "missing": [],
  "notCounted": [],
  "notes": [],
  "version": { "at": "2027-01-01T06:56:21.729Z", "number": null },
  "askedAt": "2027-01-01T06:56:21.722Z"
}
```

And of each month of the last quarter?

```sh
curl -H "Authorization: Bearer $TOKEN" "$MAP/numbers/turnover/value?from=2026-10-01&to=2026-12-31&by=month"
```

```json
{
  "number": { "id": "turnover", "title": "Turnover", "unit": "EUR" },
  "from": "2026-10-01",
  "to": "2026-12-31",
  "by": ["month"],
  "value": null,
  "lines": [
    { "of": ["2026-10"], "value": "5215" },
    { "of": ["2026-11"], "value": "5222" },
    { "of": ["2026-12"], "value": "5229" }
  ],
  "sources": ["ERP"],
  "cameFrom": [{ "source": "ERP", "about": "Invoice", "rows": 3, "at": "2027-01-01T06:56:21.722Z", "isAddedUp": true }],
  "missing": [],
  "notCounted": [],
  "notes": [],
  "version": { "at": "2027-01-01T06:56:21.729Z", "number": null },
  "askedAt": "2027-01-01T06:56:21.722Z"
}
```

- `from` and `to` are the first and the last day, by the clock of the source. Without both you get everything that the source has.
- `by` is one unit of time, one or more of the fields of the number, or both: `by=month,customer.region`. At most three. The fields can lie in another source: the region stands in the CRM, and the turnover in the ERP.
- One field can be reached on two ways: a claim names an order, whose sales office lies in a region, and a customer, who belongs to a region as well. The map takes the shortest way, and `way` in the list of numbers names the tables on it
  (`"way": ["Order", "Sales office"]`). When there is another one, `notes` says so, because its lines can differ. To mean the other one, split by a field that lies on it, such as `customer.region` in the place of `region.name`.
- `value` is a text, so that no program rounds it: a sum has all its digits. What was divided is rounded, money to two digits after the point and anything else to four. When the number is split, the values stand in `lines`, and `of` says what each line is for.
- `notes` says what did not match, such as customers of the ERP that the CRM does not know. Their part is not lost: it stands in a line of its own whose `of` is `null`, so the lines still add up to the whole. It also says what people call the codes
  of a system: `Channel: 10 is web, 20 is shop.` `of` holds the value as the system writes it.
- `cameFrom` says for each source what it was asked about, how many rows came back, and when. With `isAddedUp` the source has added up by itself, so the rows are fewer than those that it counted. `behind` stands there when a source is a copy: so many seconds it may be behind, or `"unknown"`.
- `missing` counts what found no partner in another source, such as `{ "kind": "empty", "of": "Invoice", "in": "ERP", "partner": "Customer", "partnerIn": "CRM", "rows": 1202, "without": 2, "keys": 1, "level": "below" }`: `without` of `rows` rows, with `keys` different numbers of a customer. Show it beside the value when `level` is `beside`. `notCounted` says where nobody could count it, and why.
- `version` says with which version of the map it was worked out. Its number is there for people who may ask every source.
- The source is asked at this moment. Nothing of the answer is kept.

A person can ask the same addresses in the browser, for every number that they may ask, and then also split by a customer number.

## When there is no value

The answer names a reason in `error.details.reason`, beside a sentence for people. A program can tell them apart by it:

| Status | `reason` | What it means, and what to do |
| --- | --- | --- |
| 403 | `not_chosen` | The number, or this split, was not chosen for the token. The answer is the same whether the number exists |
| 403 | `nobody` | Whoever chose the numbers may not ask any more. Somebody else has to choose them |
| 403 | `private_split` | Each line would stand for one thing or one person. Split by something that many share |
| 404 | `not_there` | The number does not count now, because nobody approved it or somebody stopped it, or whoever chose it may not ask its source |
| 409 | `grew` | It is made of something else than when it was chosen. Look at it, and choose it again |
| 409 | `changed` | Somebody approved something while the source was asked. Ask again |
| 409 | `closed` | The source does not give this: a column was hidden, or each person sees their own rows there |
| 409 | `no_partner` | More rows of one source have nothing in the other than the company map allows, 20 % when nobody changed it. The value would look right and be wrong. The message says how many |
| 422 | `too_many_lines`, `limit` | More than the source gives at once. Take fewer days, or a larger unit of time. You never get a list that was cut in silence |
| 503 | `away` | The source did not answer. Ask again later |

A mistake in the question, such as a day that does not exist or a field that the number does not have, is 400 and names the field.

```sh
curl -H "Authorization: Bearer $TOKEN" "$MAP/numbers/complaints/value"
```

```json
{
  "error": {
    "code": "forbidden",
    "message": "This token may not ask for this number. Whoever looks after the token chooses them, with Numbers beside the token.",
    "requestId": "01a2d009-0c8f-7718-81a0-d6562b5c959f",
    "details": { "reason": "not_chosen" }
  }
}
```

## The map as files

Every entry of the map has a file of its own, with the folders and the fields of a [package](../agents/package-format.md). Only `state` and `approved` are not in it, because that is for people in the map:

```
company-map.yaml                    the format, and to which area each entry belongs
ontology/objects/invoice.yaml
ontology/numbers/turnover.yaml      also links/, reads/, rules/, actions/, examples/, things/ and words/
ontology/matches/client.yaml        only here: which records of two lists are the same one
```

```yaml
id: turnover
title: Turnover
description: What we sent out in invoices, with tax.
object: invoice
formula: sum(amount)
unit: EUR
day: sent_on
source: { kind: person, ref: Finance }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
```

In the files stands **what was approved**, as far as whoever asks may see it. Drafts are not in them, and neither is who approved what and when. The same map gives the same bytes each time, so a commit shows what changed and nothing else.

### Out

```sh
mkdir -p map
curl -fsS -H "Authorization: Bearer $TOKEN" "$MAP/files?as=tar.gz" | tar xz -C map
```

Without `as=tar.gz` you get a zip. The token needs `company_map:read`.

### In

Change a file in an editor, for example the `description` of `turnover.yaml` above, and ask first what your files would do. This changes nothing. The token needs `company_map:write`.

```sh
tar cz -C map . > map.tar.gz
curl -sS -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/gzip" --data-binary @map.tar.gz "$MAP/files/compare"
```

```json
{
  "seen": "sha256:…",
  "files": 2,
  "counts": { "new": 0, "changed": 1, "same": 1, "waits": 0, "older": 0, "refused": 0, "out": 0, "areas": 0, "missing": 0 },
  "entries": [
    {
      "kind": "number",
      "id": "turnover",
      "title": "Turnover",
      "file": "ontology/numbers/turnover.yaml",
      "becomes": "changed",
      "beside": true,
      "changes": [
        { "path": ["description"], "before": "What we sent out in invoices, with tax.", "after": "What we sent out in invoices, without tax." }
      ]
    }
  ],
  "mistakesTotal": 0,
  "mistakes": [],
  "othersTotal": 0,
  "others": [],
  "saysState": 0
}
```

Then bring them in, with the value of `seen` from that answer:

```sh
curl -sS -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/gzip" --data-binary @map.tar.gz "$MAP/files?seen=$SEEN"
```

```json
{ "counts": { "new": 0, "changed": 1, "same": 1, "waits": 0, "older": 0, "refused": 0, "out": 0, "areas": 0, "missing": 0 } }
```

**Nothing counts yet.** The change waits in the map until a person approves it, and until then agents answer with what was approved before. That is so whatever a file says: `state: approved` in a file is not taken, and `saysState` says how many files tried.

| `becomes` | What the file does |
| --- | --- |
| `new` | The map has no such entry. It comes in as a draft |
| `changed` | The entry says something else. With `beside: true` the change waits beside it, and a person takes it or turns it down. That is so for every token, and for a person when somebody else is writing on that entry. Otherwise it is your draft now |
| `same` | Nothing. These are only counted |
| `waits` | The same change came in before, and waits |
| `older` | The map said exactly this before, and says something newer now. Nobody brought the file up to date, so it is left |
| `refused` | Somebody rejected exactly this, or turned it down. It is left |
| `out` | The entry was taken out of the map. Only a person brings it back, on the page |

- `&again=true` brings in the `older` and the `refused` ones as well, for somebody who means it.
- **The same files twice** change nothing the second time, whether the first answer arrived or not.
- **Somebody wrote in the map since you compared:** 409 with `details.reason` `changed`, and nothing came in. Compare again. What was written on other entries does not matter.
- **One mistake, and nothing comes in.** `compare` names all of them, up to 200, with the file, the line and the field: a name that is not in the map, a field that the table does not have, a formula that nobody can work out. `seen` is then `null`.
- **A file that is not there takes nothing out.** `missing` counts the entries of the map without a file. To take an entry out, use its page.
- **An area** comes from the head `company-map.yaml`. Nobody has to approve it, and only a person moves an entry: for a token the areas of entries that are there already are left as they are.
- A file says all of its entry. What you leave out is gone from the entry when somebody approves the change.
- Windows line ends, a byte order mark, `.yml`, comments and your own order of the fields are all fine. Names for parts (`&a`, `*a`) are not.
- In the zip or tar.gz the map may lie in a folder, such as in the copy of a repository that a Git host gives, with other files beside it: `others` lists them, and they are left alone. Links in it are not followed, and a name that leads out of its folder is a mistake.

### On the page

Under **Map**, **Drafts**, the card **The map as files** does the same without a token. **Download the files** gives the zip to everybody who sees the map. Whoever may write finds **Bring in files of the map** beside it: choose the zip, or the folder of your repository as it lies on your computer. Of a folder only the files of the map leave the computer.

Before anything comes in, the page shows each entry that would change, with what it says now and what it would say, or each mistake with its file and line. What comes in waits as your drafts, and where somebody else is writing on an entry, beside theirs.

### Who sees and may do what

- You get the entries whose sources you may ask, the same ones as on the page. Of an entry that has a part which is not for you, such as a thing that lies in a second system too, you get your part, and you cannot change it with a file. The same is so for an entry that counts while somebody writes a change of it over a source that is not for you: your file of it stays the same entry, and only somebody who may ask all of its sources can change it.
- A document that you may not open is not in your file: where its name, its sentence or a description in its words would stand, the file says so. The map keeps them when you bring the file in, also when you changed something else in it.
- A source that you may not ask cannot be named in a file of yours: that is the same mistake as a source that does not exist.
- People stand in the files with an id, `person:0198…`. You may write an address instead, `person:mia@acme.test`. Both have to be somebody of the organisation.

**Into another organisation:** its sources need the same short names, and the people and their `person:` have to be replaced, best with a role such as `role:finance-lead`. Then the files come in as drafts, and after somebody approved them the files of both are the same.

Limits: a zip or tar.gz up to 32 MB with up to 64 MB in it, files up to 1 MB, 30 requests a minute for each token. A map of 10,000 entries takes a few seconds each way.

## A repository as the home of the map

The files of the map can lie in a repository of your organisation for good. Then both sides keep up with each other by themselves:

- **What somebody changes in the repository waits in the map** as a draft, or beside what counts, as with everything that a program brings. The map answers as before until a person approves it.
- **What people approve in the map goes into the repository** as a pull request. It counts already; the merge only brings the files up to date. Nexgile never merges it, and never writes on your branch.
- **Nobody overwrites anybody.** As long as a change of the repository waits for a decision, its entry is in no pull request. Say no to it, and the pull request puts the file back.

### Choose it

Under **Map**, **Drafts**, the card **A repository as the home of the map** has the button **Choose a repository**. Name the repository, the folder and the branch. Who may do it: somebody who may approve entries and may ask every source of the map. A token may not.

**Whoever may read the repository reads the whole map**, whatever sources they may ask here. So take a repository that only the right people see. And protect its branch, so that somebody looks at each change before it is merged: a commit says who wrote it, and nobody can prove that. That is why the map calls each change of the repository one of a program, and a person has to approve it.

The connection of the repository ([Git settings](git-hosts.md)) needs the right to write branches and pull requests. GitHub, GitLab, Azure DevOps and Bitbucket work.

- **Is the folder empty?** The first pull request brings every entry that somebody approved.
- **Are there files of the map already?** What they say and the map does not waits for a decision. Entries without a file come with the pull request.
- **More than 2,000 files that are new to the map?** Bring them in with [the files](#the-map-as-files) first, and approve them. After that the folder is known.

### What happens with what

| In the repository | In the map |
| --- | --- |
| A file is changed or new | It waits as a draft, or beside what counts |
| A file is gone | The entry waits for somebody who takes it out, and counts until then. A draft that only the repository wrote goes |
| A file of an entry that somebody took out is there again | Nothing. Only a person brings it back, and the next pull request takes the file away. Once the entry is back, what the file says waits beside it |
| The files have a mistake | Nothing of this commit comes in, and nothing goes there. The card shows each mistake with its file and line |
| All files are gone at once | Nothing. That looks like a mistake: the card says so, and goes on when they are back |
| `company-map.yaml` names another area | It counts for an entry that is new. Of the others the page decides, and the pull request says so |
| A remark, another order of the fields, or other ends of lines | Nothing, and a later pull request keeps them |

| In the map | In the repository |
| --- | --- |
| Somebody approves an entry | Its file is in the pull request |
| Somebody takes an entry out | Its file goes with the pull request |
| A draft | Nothing, until somebody approves it |
| An entry rests on a document that not everybody may open | The file says so in its place, as [for everybody who may not open it](#who-sees-and-may-do-what) |

There is **one pull request at a time**, on the branch `nexgile/company-map`. What is approved while it is open goes onto it as a further commit. When somebody else pushes to that branch, it is theirs: nothing more goes onto it, and the next approvals wait for the next pull request. When somebody closes it, the same one is not opened again. The card says that the two differ, and **Look now** opens another one.

Nexgile hears of a push from the host, and looks every 15 minutes besides. Something that was approved goes there after about three minutes, so that ten approvals in a row are one commit.

**Change** chooses another place, and **Stop** ends it. Files and entries stay where they are, and a pull request stays open.

One program at a time says what the code says: as long as the map has a home, [Terraform and the settings API](#the-map-in-terraform-and-one-entry-at-a-time) may read entries but not write them (409, `details.reason`: `home`). Bringing in a zip or a folder goes on working.

### When it does not go on

The card says why, and since when. `mistakes`, `folder_gone`, `no_branch`, `no_right`, `branch_protected` and the like need somebody. After that, a push or **Look now** goes on at once. When the host does not answer or wants a pause, it goes on by itself.

## The map in Terraform, and one entry at a time

Does your company keep its settings in [Terraform or OpenTofu](settings-as-code.md)? Then the map can stand there too: each file is a resource, `plan` shows what the files would change, and people approve in the map as always. With the folder `map` from [Out](#out):

```terraform
locals {
  map   = "${path.module}/map/ontology"
  kinds = { objects = "object", things = "thing", links = "link", reads = "read", rules = "rule", numbers = "number", matches = "match", words = "word", examples = "example", actions = "action" }
}

# what others name goes first, and goes away last
resource "nexgile_company_map_entry" "tables" {
  for_each = fileset(local.map, "objects/*.yaml")
  kind     = "object"
  content  = yamldecode(file("${local.map}/${each.value}"))
}

resource "nexgile_company_map_entry" "on_tables" {
  for_each   = fileset(local.map, "{things,links,reads,rules}/*.yaml")
  kind       = local.kinds[dirname(each.value)]
  content    = yamldecode(file("${local.map}/${each.value}"))
  depends_on = [nexgile_company_map_entry.tables]
}

resource "nexgile_company_map_entry" "numbers" {
  for_each   = fileset(local.map, "{numbers,matches}/*.yaml")
  kind       = local.kinds[dirname(each.value)]
  content    = yamldecode(file("${local.map}/${each.value}"))
  depends_on = [nexgile_company_map_entry.on_tables]
}

resource "nexgile_company_map_entry" "on_numbers" {
  for_each   = fileset(local.map, "{words,examples,actions}/*.yaml")
  kind       = local.kinds[dirname(each.value)]
  content    = yamldecode(file("${local.map}/${each.value}"))
  depends_on = [nexgile_company_map_entry.numbers]
}
```

The tools send ten entries at a time, and an entry that names one that is not there yet is refused. That is why there are four steps.

The first time the entries are in the map already. This takes them over (it needs Terraform or OpenTofu 1.7), and can go after the first `apply`:

```terraform
import {
  for_each = fileset(local.map, "objects/*.yaml")
  to       = nexgile_company_map_entry.tables[each.value]
  id       = "object-${trimsuffix(basename(each.value), ".yaml")}"
}

import {
  for_each = fileset(local.map, "{things,links,reads,rules}/*.yaml")
  to       = nexgile_company_map_entry.on_tables[each.value]
  id       = "${local.kinds[dirname(each.value)]}-${trimsuffix(basename(each.value), ".yaml")}"
}

import {
  for_each = fileset(local.map, "{numbers,matches}/*.yaml")
  to       = nexgile_company_map_entry.numbers[each.value]
  id       = "${local.kinds[dirname(each.value)]}-${trimsuffix(basename(each.value), ".yaml")}"
}

import {
  for_each = fileset(local.map, "{words,examples,actions}/*.yaml")
  to       = nexgile_company_map_entry.on_numbers[each.value]
  id       = "${local.kinds[dirname(each.value)]}-${trimsuffix(basename(each.value), ".yaml")}"
}
```

`plan` then says how many it imports, and that nothing changes.

**What `plan` shows.** The map remembers what your files said last:

- Your change waits for somebody, or somebody is still writing on the draft that came from your file: `plan` is empty. Nobody has decided yet, so there is nothing for you to do.
- Somebody approved your change: `plan` is empty.
- Somebody approved something else, later than your files: `plan` shows it as a difference. Take it over into your file, or `apply` proposes yours again.
- Somebody said no to your change: `plan` shows it again, and `apply` stops with that reason as long as the file says the same. Ask them, or write something else.

**When a file goes away,** `apply` takes out what nobody has approved. What was approved goes on counting, and its page says that your files do not have it any more: a person takes it out there, or keeps it. What a person wrote on a draft stays too. An entry that a person took out is not brought back by a file: `apply` says so.

Without Terraform a program does the same with one address for each entry. Say what the entry is, as often as you like:

```sh
curl -sS -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data @- "$MAP/files/entries/word/gross-margin" <<'JSON'
{
  "content": {
    "id": "gross-margin",
    "title": "Gross margin",
    "description": "What is left of the turnover after the cost of the goods.",
    "source": { "kind": "person", "ref": "Finance" },
    "owner": "role:finance-lead",
    "valid": { "from": "2026-01-01", "until": null }
  }
}
JSON
```

```json
{
  "kind": "word",
  "id": "gross-margin",
  "title": "Gross margin",
  "area": null,
  "file": "ontology/words/gross-margin.yaml",
  "state": "waits",
  "content": {
    "id": "gross-margin",
    "title": "Gross margin",
    "description": "What is left of the turnover after the cost of the goods.",
    "owner": "role:finance-lead",
    "source": { "kind": "person", "ref": "Finance" },
    "valid": { "from": "2026-01-01", "until": null }
  },
  "digest": "sha256:…",
  "saidAt": "2027-01-01T06:56:21.729Z"
}
```

| `state` | What the map says to the program |
| --- | --- |
| `approved` | This counts |
| `outdated` | This was approved, and something below it has changed since. A person looks at it again |
| `waits` | This is what the program said. It waits for a person |
| `in_work` | This is what the program said, and a person is writing on that draft now. What they write is not told |

Is it still like that, what is there at all, and it is not ours any more:

```sh
curl -sS -H "Authorization: Bearer $TOKEN" "$MAP/files/entries/word/gross-margin"
curl -sS -H "Authorization: Bearer $TOKEN" "$MAP/files/entries?limit=100"
curl -sS -X DELETE -H "Authorization: Bearer $TOKEN" "$MAP/files/entries/word/gross-margin"
```

The last one answers `{ "waits": true }` when the entry counts, and a person still has to say that it goes. When one is not taken, `error.details.reason` is `refused` (somebody said no to exactly this), `taken_out` (a person took the entry out) or `more` (there are parts in it that you may not see), each with 409. A mistake is 400 and names the field. A token writes 120 entries a minute at most, and reads 600 times. A token without `company_map:write` gets only what counts.

**Which way is the right one?** The whole map at once, as in [the files](#the-map-as-files), is one step: everything comes in or nothing. That is the way for a large map, and for a change that goes through many entries. Terraform sends one entry after the other, at most 120 a minute, asks for each one again at every `plan`, and when it stops in the middle the first ones are in: as drafts, so nothing counts because of it. Use it when the map is small, or for the few entries that belong to a team. With 10,000 entries in the map, reading all of them takes about two seconds and writing one of them a third of a second.

## What is written down

- `api_token.numbers_chosen` in the [audit log](audit-log.md): who chose which numbers for which token, and which ones were taken out.
- `company_map.number_asked`: each question of a token, with the days, the split and the version, and the reason when it got nothing. Never the value.
- Each question to a database is `data.asked` as well, in the name of whoever chose the numbers.
- `company_map.files_given`: who got the map as files, and how many entries. `company_map.drafts_put` with `from: files`: who brought some in, and what became of them.
- `company_map.home_chosen` and `company_map.home_left`: who chose a repository as the home of the map, or took it away. `company_map.home_read`: which commit came in, with how many files. `company_map.home_pull_request`: what went there, and how many entries.
- On the page of a number, **Who uses it** names the token, so that whoever changes the number knows who is waiting for it.

Limits: 60 values and 120 lists a minute for each token, besides the limits of each [database](data-connections.md).
