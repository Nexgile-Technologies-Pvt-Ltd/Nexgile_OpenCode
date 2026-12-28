# Reshape data

Between two systems there is always something to join, to add up or to write in another way: the lines of an order and the prices of another system, a sum for each plant, a day as the partner writes it. None of this needs an agent, and no model takes part. The same data always gives the same result.

There are two ways:

- **A function** in any [expression](expressions.md), for one small thing: `when: working_days_between(${input.asked}, today()) > 3`.
- **A step of the kind `data`**, for everything else. It has several results, each with a name, so that nobody writes one line of 300 characters and everybody can read in the record what came out.

## A step that reshapes data

This step puts the lines of an order and a price book together. It is part of the example package [`orders`](../../packages/agent-spec/fixtures/v1/orders).

```yaml
- id: together
  title: Put lines and prices together
  kind: data
  after: [order, prices]
  results:
    # Every line of the order, with its price when the price book has one.
    all: 'merge(${steps.order.output.lines}, ${steps.prices.output}, "part = number", "left")'
    marked:
      each: ${steps.together.output.all}
      fields: { has_price: "not is_missing(${item.price})" }
      only: true
    without_price: 'len(where(${steps.together.output.marked}, "has_price", "==", false))'
    lines:
      each: 'where(${steps.together.output.all}, "price")'
      fields:
        total: ${item.quantity} * ${item.price}
        delivery: format_date(${item.delivery}, "dd.MM.yyyy HH:mm", "Europe/Berlin")
    plants: 'group_sum(${steps.together.output.lines}, "plant, currency", "quantity, total")'
    remarks:
      value: parse_json(${steps.order.output.remarks})
      schema:
        type: object
        properties:
          gift: { type: boolean }
          discount: { type: string, format: decimal }
        required: [gift]
  on_failure: stop
```

A later step uses a result by its name: `${steps.together.output.plants}`. So does another result of the same step, in whatever order they stand in the file. Results that need each other in a circle are a mistake that the check finds.

Each result has one of three forms:

| Form | Gives |
| --- | --- |
| `plants: "group_sum(…)"` | The value of one expression |
| `lines: { each: "…", fields: { total: "…" } }` | A list with the items of `each`. Each item keeps its fields and gets those of `fields`; `${item}` is the item and `${index}` its place, from 0. With `only: true` it has the fields of `fields` and no others |
| `remarks: { value: "…", schema: { … } }` | A value whose shape nobody knows before, such as that of a text in JSON. `schema` says which shape it has to have: a value of another shape fails the step, and fields that are not named are left out |

A result that is one reference and nothing else is left out when there is no value. Everywhere else a missing value [fails the step](expressions.md#a-value-that-is-missing).

### When it fails

A step `data` changes nothing outside, so it has no `retry`: the same data would fail in the same way. Its message names the result, the place in it and the item, such as `results.lines.fields.total: At item 3 of 40: …`. What happens then says `on_failure`, as for every step ([what a step does when it fails](interpreter.md#when-a-step-fails)).

A text that is no JSON, a day that does not exist and a number that is written in another way are failures with their place. They never give an empty value or another day.

### In Studio

In the picture of a workflow, **Add a step** offers **Data**. Its card says in short what the step does, such as `merge by “part” · group by plant · dates in Berlin time`.

The side page of the step shows each result in words, and below it what comes out of it with the values of the last [try](try-a-draft.md) of this workflow: the first five entries of a list and how many there are, or the reason why nothing comes out. Nothing is started for this, and nothing is kept. Without a try the results have their words only.

**Add a result** has a form for what is needed most:

| Form | What is chosen | What it writes |
| --- | --- | --- |
| **Put two lists together** | Two lists, the fields that are the same in both, and what stays without a partner | `merge(…)` |
| **Sums for each group** | A list, the fields that make a group, and the fields that are added up | `group_sum(…)` |
| **Write days in another way** | A list, its field with the day, how it is written and by the clock of which place | `each` with `format_date(…)` |

The form offers only lists and fields that are known at this place, and shows what comes out before anything is changed. **Change** opens the same form for a result that somebody wrote by hand in this way. Everything else is written under **Write results by hand**, and there a result also gets another name.

A signature with a key of the area is not shown: only a run knows the key. Values that were too long for the try to keep are not shown either, and the page says of which step they are.

The kind **Data** and these forms are part of the new parts of Studio in the group `flw` ([how they are switched on](new-parts.md)). A package that has such a step works without the switch, and Studio shows the step in its general form.

### In the kits

```ts
const together = w.data('together', (data) => {
  // every line of the order, with its price when the price book has one
  const all = data.result('all', order.output.lines.mergedWith(prices.output, 'part = number', 'left'))
  const marked = data.each('marked', all, (line) => ({ has_price: not(isMissing(line.price)) }), { only: true })
  const without_price = data.result('without_price', marked.where('has_price', '==', false).length())
  const lines = data.each('lines', all.where('price'), (line) => ({
    total: line.quantity.times(line.price),
    delivery: line.delivery.written('dd.MM.yyyy HH:mm', { zone: 'Europe/Berlin' }),
  }))
  const plants = data.result('plants', lines.sumsBy('plant, currency', 'quantity, total'))
  const remarks = data.result('remarks', order.output.remarks.asJson(), { gift: 'boolean', discount: optional('decimal') })
  return { lines, plants, without_price, remarks }
}, { title: 'Put lines and prices together', after: [order, prices], onFailure: 'stop' })
```

```python
together = w.data("together", title="Put lines and prices together", after=[order, prices], on_failure="stop")
# every line of the order, with its price when the price book has one
everything = together.result("all", merge(order.output.lines, prices.output, "part = number", "left"))
marked = together.each("marked", everything, {"has_price": none_of(is_missing(together.item.price))}, only=True)
together.result("without_price", length(where(marked, "has_price", "==", False)))
lines = together.each("lines", where(everything, "price"), {
    "total": together.item.quantity * together.item.price,
    "delivery": format_date(together.item.delivery, "dd.MM.yyyy HH:mm", "Europe/Berlin"),
})  # fmt: skip
together.result("plants", group_sum(lines, "plant, currency", "quantity, total"))
together.result(
    "remarks", parse_json(order.output.remarks), holds=data.object({"gift": data.boolean(), "discount": data.decimal(optional=True)})
)
```

## Every function with an example

The examples use this input of a workflow:

<!-- input -->
```yaml
lines:
  - { part: P-10, plant: Kiel, pieces: 4 }
  - { part: P-20, plant: Ulm, pieces: 1 }
  - { part: P-10, plant: Ulm, pieces: 6 }
prices:
  - { number: P-10, price: "12.50" }
  - { number: P-30, price: "3.00" }
orders:
  - { id: A-1, days: ["2027-01-04"] }
  - { id: A-2, days: ["2027-01-05", "2027-01-06"] }
address: { street: Dock 4, city: Kiel }
signed: "2028-02-29"
ready: "2027-01-04T23:30:00Z"
holidays: ["2027-01-01", "2027-01-06"]
text: Müller & Söhne
file: "Part number;Price\nP-10;1.234,50\nP-20;3,00\n"
json: '{ "gift": true, "discount": 2.50 }'
written: "05.01.2027 08:30"
amount: "1234.50"
```

`today()` is 2027-01-04, a Monday, and the time zone of the workflow is Europe/Berlin.

### Lists

| Expression | Result |
| --- | --- |
| `merge(${input.lines}, ${input.prices}, "part = number", "left")` | `[{ "part": "P-10", "plant": "Kiel", "pieces": 4, "price": "12.50" }, { "part": "P-20", "plant": "Ulm", "pieces": 1 }, { "part": "P-10", "plant": "Ulm", "pieces": 6, "price": "12.50" }]` |
| `merge(${input.lines}, ${input.prices}, "part = number", "both")` | `[{ "part": "P-10", "plant": "Kiel", "pieces": 4, "price": "12.50" }, { "part": "P-10", "plant": "Ulm", "pieces": 6, "price": "12.50" }]` |
| `merge(${input.lines}, ${input.prices}, "part = number")` | `[{ "part": "P-10", "plant": "Kiel", "pieces": 4, "price": "12.50" }, { "part": "P-20", "plant": "Ulm", "pieces": 1 }, { "part": "P-10", "plant": "Ulm", "pieces": 6, "price": "12.50" }, { "part": "P-30", "price": "3.00" }]` |
| `group(${input.lines}, "plant")` | `[{ "plant": "Kiel", "items": [{ "part": "P-10", "plant": "Kiel", "pieces": 4 }] }, { "plant": "Ulm", "items": [{ "part": "P-20", "plant": "Ulm", "pieces": 1 }, { "part": "P-10", "plant": "Ulm", "pieces": 6 }] }]` |
| `group_sum(${input.lines}, "part", "pieces")` | `[{ "part": "P-10", "pieces": 10 }, { "part": "P-20", "pieces": 1 }]` |
| `chunk(${input.holidays}, 1)` | `[["2027-01-01"], ["2027-01-06"]]` |
| `flatten(${input.orders}, "days")` | `["2027-01-04", "2027-01-05", "2027-01-06"]` |
| `keys(${input.address})` | `["city", "street"]` |
| `values(${input.address})` | `["Kiel", "Dock 4"]` |

- **A key that stands twice** in a list gives each pair once: two lines with the same part both get its price, and two prices for one part make two items of one line. When a price book has a part twice by mistake, write `unique(…, "number")` around it.
- **A name that both lists have** and that is no key is there twice: the field of the second list gets a number, such as `price_2`. Nothing is lost.
- **An item without the key** has no partner in `merge`. `group` and `group_sum` fail there, because nobody knows where it belongs. Take those that have it first: `group(where(${input.lines}, "plant"), "plant")`.
- **Amounts** keep all their digits. When each item names its own currency, this field belongs to the keys: `group_sum(${input.lines}, "plant, currency", "total")`. The check says so.

`where`, `sort`, `first`, `unique`, `pick`, `sum` and `join` are on [the page about expressions](expressions.md#lists).

### Days and times

| Expression | Result |
| --- | --- |
| `date_add(${input.signed}, 1, "years")` | `"2029-02-28"` |
| `date_add(today(), 3, "working_days", ${input.holidays})` | `"2027-01-08"` |
| `date_add(today(), -2, "weeks")` | `"2026-12-21"` |
| `working_days_between(2027-01-04, 2027-01-11, ${input.holidays})` | `4` |
| `month_start(today())` | `"2027-01-01"` |
| `month_end(${input.signed})` | `"2028-02-29"` |
| `format_date(today(), "EEEE, d. MMMM yyyy", "de")` | `"Montag, 4. Januar 2027"` |
| `format_date(${input.ready}, "dd.MM.yyyy HH:mm", "Europe/Berlin")` | `"05.01.2027 00:30"` |
| `format_date(2027-01-01, "YYYY-'W'ww")` | `"2026-W53"` |
| `parse_date(${input.written}, "dd.MM.yyyy HH:mm", "Europe/Berlin")` | `"2027-01-05T08:30:00+01:00"` |

- **29 February** plus a year is 28 February: where a month is shorter, it is its last day.
- **The hour that exists twice** in autumn is read as the first of the two. An hour that does not exist in spring is a failure. A text with its distance to UTC, `XXX` in the pattern, is always clear.
- **Working days** are Monday to Friday. Which days are holidays only you know: give them as a list, from a read or from the input.

The letters of a pattern are those that most programs use:

| Letters | Stand for |
| --- | --- |
| `yyyy`, `yy` | The year, `2027` or `27` |
| `MM`, `M`, `MMM`, `MMMM` | The month, `01`, `1`, `Jan`, `January` |
| `dd`, `d` | The day, `04`, `4` |
| `EEE`, `EEEE` | The day of the week, `Mon`, `Monday` |
| `HH`, `H`, `mm`, `ss`, `SSS` | Hour from 00 to 23, minute, second, thousandths of a second |
| `XXX` | The distance to UTC, `+01:00` |
| `YYYY` and `ww` | The year and the week by ISO 8601. 1 January 2027 is in week 53 of 2026, so the two belong together. Only for writing |
| `'…'` | A text that stays as it is |

A pattern that nearly everybody gets wrong once, such as `DD` for the day or `mm` for the month, is a mistake that the check explains. The languages are `en`, `de`, `de-AT`, `de-CH`, `fr`, `es`, `it`, `nl`, `pl`, `pt`, `cs`, `hu`, `ro`, `da`, `sv`, `nb`, `fi` and `tr`.

### Texts for other programs

| Expression | Result |
| --- | --- |
| `hash(${input.text})` | `"6d9a29bd773775c8784ca0822200046084fe06df3cbf09cf46f0264c5a257b77"` |
| `base64_encode(${input.text})` | `"TcO8bGxlciAmIFPDtmhuZQ=="` |
| `base64_decode("TcO8bGxlcg==")` | `"Müller"` |
| `url_encode(${input.text})` | `"M%C3%BCller%20%26%20S%C3%B6hne"` |
| `url_decode("Dock%204")` | `"Dock 4"` |
| `parse_json(${input.json})` | `{ "gift": true, "discount": "2.50" }` |
| `parse_csv(${input.file}, "part = Part number, price = Price: decimal", ";", "de")` | `[{ "part": "P-10", "price": "1234.50" }, { "part": "P-20", "price": "3.00" }]` |
| `to_csv(${input.prices}, "number = Part, price = Price", ";", "de")` | `"Part;Price\r\nP-10;12,50\r\nP-30;3,00\r\n"` |
| `format_number(${input.amount}, "de")` | `"1.234,50"` |
| `format_number(${input.amount}, "en", 0)` | `"1,235"` |
| `parse_number("1.234,50", "de")` | `"1234.50"` |

- **JSON and CSV** come from somebody else. So write down what they have to hold: `schema` beside `value` for JSON, and the columns with their types for CSV. A `?` behind the type says that a cell may be empty: `price = Price: decimal?`.
- **A number with digits after the point** becomes a text such as `"2.50"`, as amounts are everywhere in a package.
- **A table for a spreadsheet:** write a language, such as `"de"`. Its numbers are then written as people there write them, and a text that begins like a formula, such as `=1+1`, gets an apostrophe in front, because the program would do what it says. Without a language the table is for another program, and each text stays as it is.
- **A text that was opened**, by `parse_json`, `parse_csv`, `base64_decode` or `url_decode`, was never looked at by the [content checks](content-checks.md) of the area. So only a step `data` may use these four: there the area looks at what came out before anybody else gets it. The check says so in every other place.

## Sign a text for a partner

Some partners want proof that a message comes from you: a number out of the text and a key that only you and they know. `hash` with a name gives it, as HMAC with SHA-256:

```yaml
- id: signed
  title: Sign the order
  kind: data
  results:
    signature: hash(${steps.supplier-list.output.table}, "partner")
```

The package has only the name. The key itself stands in the settings of the area, in one of the [places for secrets](secrets.md#where-a-secret-can-lie):

```yaml
areas:
  finance:
    hashKeys:
      partner: { file: /run/secrets/partner-key }
```

- **Make a key** with `openssl rand -base64 32`. It needs at least 24 bytes: a shorter one could be found out by trying, and the step fails with `hash_key`. A key in the form `whsec_…` counts as the bytes behind it, as partners with [signed events](starts.md#with-a-signature) use it.
- **A changed key** works at once, without a restart and without a new release.
- **The key never leaves the Runtime.** It stands in no result, record, log or error message, and no function gives it back. A name that this area does not have is a failure, also when another area has it.
- **`"base64"`** as the third value gives the signature in base64 instead of hexadecimal digits.
- **Tests and tries** never use the real key. There, the key is the text `test:` and its name, `test:partner`, so that a test can say what it expects.
- **A plain `hash`** without a key hides nothing: who knows all possible texts, such as customer numbers, finds out by trying which one it was. Take a key for that too.

## What an area hides stays hidden

- When the [content checks](content-checks.md) of the area hide something in the texts of a run, its sign stands in the results of this step too, also in a merged list and in a text that was opened. A sum over hidden amounts is a new number, and nothing hides it.
- Something that writes a value in another form, in which nobody would find it again, such as `base64_encode` or `format_number`, fails when the value is hidden. `hash` with a key of the area works, because nobody can read the text out of it.
- What was read [with the rights of one person](person-access.md) stays with those who may see it, also in what this step makes of it.

## Limits

| | At most |
| --- | --- |
| Results of one step | 50 |
| Fields of `each` | 100 |
| Items of a list that a function or a result gives | 100,000 |
| All results of a step together | 20 million characters, as [every value of a run](interpreter.md#how-much-a-run-may-hold) |
| Text that a function opens or writes | 5 million characters |
| Depth of a text in JSON | 100 values inside each other |
| Work of one expression | 10 million small pieces, such as an item that is looked at. More is a failure |

Every function goes through its list once or a fixed number of times. None can run without end. A list of 10,000 lines with 10,000 prices is put together in less than 0.1 seconds.

## For who runs the Runtime

- The step needs nothing that has to be installed or switched on: a package with it runs as soon as it is released.
- It takes its time from the process of the Runtime. It works in short turns and lets other runs go on between them. [Stop](stops.md) ends it there.
- When the process is killed in the middle, another one calculates the step again. It had changed nothing, so nothing happens twice.
- `hash_key_missing` and `hash_key_short` in the log of a start say which key is not there or too short. All settings of `hashKeys` are in [the list of settings](runtime.md).
