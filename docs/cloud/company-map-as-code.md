# The company map for programs

What a program can do with the [company map](company-map.md): ask the value of a number, such as the turnover of December. This page is for whoever writes such a program, and for whoever looks after its token. Every example on it is run by a test (`apps/platform-api/src/company-map/numbers/__tests__/guide.integration.ts`) against two made-up databases, an ERP and a CRM.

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
- **It gets values, not rows.** A field that would give a line for each customer, each person or each order cannot be chosen: a key, such as the customer number, what the map calls personal, such as an address, a moment with its time, and an amount. What the map does not say, such as that a field holds the names of customers, you have to see yourself: choose fields that many of them share.
- **It gets nothing that depends on a person.** In some databases each person sees only their own rows. A token is no person, so a number that is worked out of such a table is not for it.
- **You agree with what the number is made of today.** When somebody approves another meaning later that adds up another field or asks another source, the token does not get the number until somebody has looked at it: **Numbers** beside the token, and **Save numbers**.
- A token may have up to 50 numbers, each with up to 20 fields.

## Ask a number

The address of the map is `https://<your address>/api/v1/orgs/<organisation>/company-map`, here `$MAP`.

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
      "unit": "EUR",
      "noDays": null,
      "splits": [{ "by": "customer.region", "title": "region (Customer)", "isPrivate": false }],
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
  "notes": [],
  "version": { "at": "2027-01-01T06:56:21.729Z", "number": null },
  "askedAt": "2027-01-01T06:56:21.722Z"
}
```

- `from` and `to` are the first and the last day, by the clock of the source. Without both you get everything that the source has.
- `by` is one unit of time, one or more of the fields of the number, or both: `by=month,customer.region`. At most three. The fields can lie in another source: the region stands in the CRM, and the turnover in the ERP.
- `value` is a text, so that no program rounds it: a sum has all its digits. What was divided is rounded, money to two digits after the point and anything else to four. When the number is split, the values stand in `lines`, and `of` says what each line is for.
- `notes` says what did not match, such as customers of the ERP that the CRM does not know. Their part is not lost: it stands in a line of its own whose `of` is `null`, so the lines still add up to the whole.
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

## What is written down

- `api_token.numbers_chosen` in the [audit log](audit-log.md): who chose which numbers for which token, and which ones were taken out.
- `company_map.number_asked`: each question of a token, with the days, the split and the version, and the reason when it got nothing. Never the value.
- Each question to a database is `data.asked` as well, in the name of whoever chose the numbers.
- On the page of a number, **Who uses it** names the token, so that whoever changes the number knows who is waiting for it.

Limits: 60 values and 120 lists a minute for each token, besides the limits of each [database](data-connections.md).

## For developers

`apps/platform-api/src/company-map/numbers/`: `offers.ts` makes out of the map which numbers there are and the one statement for each, `chosen.ts` keeps what was chosen (`api_token_numbers`), `give.ts` asks and words the answer, `routes.ts` has the routes. The statement goes the same way as a question of an agent over several sources (`company-map/across/ask.ts`), with the same checks, rights, limits and the same record. `more-than-its-numbers.integration.ts` holds 25 ways to get more than was chosen; whoever finds another one adds it there.
