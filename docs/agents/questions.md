# Questions about data: what the tables mean

"What was our turnover in the south last quarter?" has one right answer, and a table with the columns `ctry_cd`, `net_amt` and `st` does not
know it. This page is about what a person says once, so that an agent can answer such questions and never guesses: which tables may be asked,
what their columns mean, which numbers have one meaning for the whole company, and which rows each person sees.

All of it stands in the [business map](business-map.md) of a package, has an owner, and is approved entry by entry like the rest of the map. The
example on this page is the package [`sales`](../../packages/agent-spec/fixtures/v1/sales).

**What nobody has said is not allowed.** A table without `questions` is never asked, a column without `agents_may` is never used, and a role that
is not named sees no row. A forgotten line makes an answer impossible, and never makes one too large.

## A table that may be asked

A [business object](package-format.md#business-objects) with the field `questions` is a table that agents may be asked about:

```yaml
id: order
title: Orders
table: sales.orders
key: [order_no]
questions:
  connection: warehouse           # a database in connections.yaml
  also: [sales orders]            # other words that people use for these rows
  time_zone: Europe/Berlin        # by which clock a day begins, for columns that hold a time. UTC without it
  rows:
    - { who: role:sales-de, where: region == "DE" }
    - { who: role:sales-person, where: "sales_person == ${person.email}" }
    - { who: role:finance-lead, all: true }
fields:
  region:
    type: string
    title: Region
    description: The country to which we deliver.
    column: ctry_cd
    also: [country, market]
    agents_may: [show, group]
    examples: [DE, AT, CH, FR]
    value_words:
      - { word: DACH, values: [DE, AT, CH] }
  net_amount: { type: string, format: decimal, currency: EUR, title: Net amount, column: net_amt, agents_may: [show, add_up] }
  bank_account: { type: string, title: Bank account, column: iban, personal: true, agents_may: never }
```

| `agents_may` | An answer may |
| --- | --- |
| `show` | show its values, and give the average of a number: a list price has one. A day also has one line for each month, quarter or weekday, unless the column is `personal` |
| `group` | have one line for each of its values: "by region" |
| `add_up` | add its values up. Only for numbers, and only when a sum means something: a list price has none. Without `show` beside it there are a sum and an average, and nobody sees a single value |
| `join` | bring this table and another one together by it, along a [link](package-format.md#links) of the map |
| `never` | nothing. No question ever touches it, in no form and under no other name |

- A column without `agents_may` is as good as `never`. The difference is for people: `never` is a decision, and nothing is a gap.
- `also` holds the words of the people who ask. `value_words` holds words for one or several values. One word for two columns, two tables, two
  numbers, or a number and a table or column is a [finding](checks.md#same_word), because whoever asks gets one of the two. Studio says it at the
  entry too, before anybody approves it.
- `examples` are for the model that puts a question together. Made-up ones are as good as real ones. A column with `personal: true` or `never` can
  have none, and a condition never compares it with a value that is written out: the package is read by more people than the table.
- A day that its source keeps as digits says so with [`written`](#days-that-are-kept-as-digits). Without it, nobody can ask such a column for a month.
- A number that its source does not keep in full, such as whole cents or thousands of euros, says so with [`kept_in`](#cents-and-thousands). Every answer then has the amount in full.
- An exchange rate that stands in the row of each invoice says with [`rate`](#the-rate-of-each-row) which way round it is. Amounts in several currencies can then be added up.
- An amount says with [`tax`](#with-the-tax-or-without-it) whether the tax is in it.
- Any other number says with [`unit` or `unit_field`](#several-units) in what it is counted.
- A table without a key is possible here: `key: []`. Its rows can be counted and added up, and nobody can name a single one.
- Two tables of the same name in two schemas are two objects with two ids, and need two titles.

### Days that are kept as digits

Many older systems, among them most ERP systems, keep a day as `20261104`: a whole number or a text of eight signs. For a database this is a number
like every other one. `written` says what it is, and the column counts as a day everywhere: a month, a quarter, "before March", the newest day, the
days between two columns.

```yaml
fields:
  invoice_day: { type: string, format: date, nullable: true, written: yyyymmdd, title: Invoice day, column: REDAT, agents_may: [show, group] }
```

| `written` | In the source stands | Columns |
| --- | --- | --- |
| `yyyymmdd` | `20261104` | whole numbers, amounts without a part behind the point, texts |
| `yyyy-mm-dd` | `2026-11-04` | texts |

- **What is no day there is an empty field.** Such systems write `0`, `00000000` or spaces for "not yet". These rows are in no month and count like
  a real day that is missing, and so does a 30 February.
- `99991231` is a day. Many systems write it for "without an end", and "until after today" finds it.
- An index of the company is used: a month asks for everything from `20261101` to `20261130`, and no row is changed first.
- A column that holds real days by now still works with `written`. A whole number with `yyyy-mm-dd` is an error that names the column.
- Another order, such as `04112026` or `041126`, cannot be said here. Let the database give a day, for example in a view.

[The draft](#draft-from-the-database) finds such columns by itself. In Studio and in the company map you say it in the form of the column, under
"Other words and examples".

### Amounts that are kept as texts

A table that is filled from a file often keeps everything as text, also `1.234,56` or `10721.52`. For the database, and so for the map, such a column holds words:

- **It cannot be added up or compared.** `sum(net_amount)` and `net_amount > 5000` are refused with a sentence that says why.
- **The first lines by it are refused too.** As texts, `9994.41` comes after `10721.52`, so `ORDER BY net_amount DESC LIMIT 1` would name a wrong invoice. This is told by the values: when the source has numbers of
  different lengths there, nobody can say which are the first ones. Codes of one length, such as `80331`, and words are sorted as before.
  When the question goes over several sources, the table with this column is asked, and Salesforce, ServiceNow, Dynamics and SAP are asked too. When a source does not say it within five seconds, the lines stand
  there as they came, and the answer says that nobody could look.
- **When all lines are there, they are put in order by what the numbers are worth**, such as the weeks 1, 2, 10 and 11.

Let the database give a number, for example in a view: in PostgreSQL `replace(replace(net_amount, '.', ''), ',', '.')::numeric`. Then take the view into the map in place of the table.

### Cents and thousands

A shop keeps `4711` for 47.11 euros, controlling keeps `12` for 12,000 euros, and a system in Tokyo keeps `350` for 3,500,000 yen. The digits are right, so nothing looks wrong, and whoever reads them
is wrong by the hundred or by the thousand. `kept_in` says it once, and everybody has the amount in full:

```yaml
fields:
  net_amount: { type: string, format: decimal, currency: EUR, kept_in: hundredths, title: Net amount, column: NETTO_CT, agents_may: [show, add_up] }
  plan: { type: string, format: decimal, currency: EUR, kept_in: thousands, title: Planned turnover, column: PLAN_TEUR, agents_may: [show, add_up] }
  paid: { type: string, format: decimal, currency_field: currency, kept_in: minor_units, title: Paid, agents_may: [show, add_up] }
```

| `kept_in` | In the source stands | It means |
| --- | --- | --- |
| `hundredths` | `4711` | 47.11, such as cents, Rappen or centavos |
| `minor_units` | `4711` | 47.11 euros, 4,711 yen and 4.711 dinars of Kuwait: whole coins of the smallest kind, as payment services keep them. The field needs its `currency`, or a `currency_field` of the same table |
| `thousands`, `millions`, `billions` | `12` | 12,000, 12,000,000 and 12,000,000,000 |
| `hundreds`, `ten_thousands`, `hundred_thousands`, `ten_millions`, `hundred_millions` | `12` | 1,200, 120,000 (万), 1,200,000 (lakh), 120,000,000 (crore) and 1,200,000,000 (億) |
| `thousandths`, `ten_thousandths`, `millionths` | `4711` | 4.711, 0.4711 and 0.004711 (micros) |

- **The field is what comes out.** So it is `type: string` with `format: decimal`, also where the column holds whole numbers.
- **Nobody divides any more.** `sum(net_amount)` is the turnover in euros. `sum(net_amount) / 100` is refused ([`made_twice`](checks.md#expressions-references-and-decision-tables)), in a question and in a number of the company, and the
  sentence says what to take out. Whoever really wants a hundredth of it writes `sum(net_amount) * 0.01`, and a share of it is written as ever: `sum(net_amount) * 19 / 100`, `100 * sum(cost) / sum(net_amount)`.
- **Limits are in full as well.** "More than 10,000 euros" is `net_amount > 10000`, in the rows that count, in a question and in the rows that a role sees. The source is asked for more than `1000000`, so an index of the company is used.
- Two systems of which one keeps cents and the other one euros are compared, joined and added up as they are.
- **What the source has stays as it is.** An agent that reads a row with a `read` gets `4711`, and an action writes what it is given. The agent is told with the object in what its source keeps the field.
- **A table from a file, and rows that you make up for a test,** hold what the source would hold as well: `4711` for 47.11.
- The smallest coins are those of ISO 4217. A payment service can do it another way for a currency or two, such as the crown of Iceland: look into its description, and take `hundredths` when it says so.
- Without `kept_in` everything is as before: [an amount in cents](#in-a-question) is found by its name, and the answer says `cents` behind it.
- **When you add it to a field that is used already,** take the division out of each number over it in the same change. Until then the check names each of them. Numbers with a limit, such as `net_ct > 10000`, need a look: nothing can
  tell whether 100 euros were meant.

[The draft](#draft-from-the-database) finds it in the names and the comments of the columns, and asks you. In Studio and in the company map you say it in the form of the column, under "Other words and examples".

### The rate of each row

An invoice in dollars has its exchange rate in its own row: the system that wrote it has changed the amount with exactly this rate, and so the turnover in euros is the one of the books. Only nobody sees which way round the
rate is. One system writes `0.92` beside an invoice in dollars, another one `1.087`, both call it "rate", and the wrong one of the two looks right. `rate` says it once:

```yaml
fields:
  currency: { type: string, title: Currency, agents_may: [show, group] }
  net_amount: { type: string, format: decimal, currency_field: currency, title: Net amount, agents_may: [show, add_up] }
  kurs: { type: string, format: decimal, rate: { from: currency, to: EUR }, title: Exchange rate, agents_may: [show] }              # 1 dollar is worth 0.92 euros
  factor: { type: string, format: decimal, rate: { from: EUR, to: currency }, title: Units for one euro, agents_may: [show] }        # 1 euro is worth 1.087 dollars
```

| `rate` | In the row of an invoice in dollars stands | The amount in euros |
| --- | --- | --- |
| `{ from: currency, to: EUR }` | `0.92` | `net_amount * kurs` |
| `{ from: EUR, to: currency }` | `1.087` | `net_amount / factor` |
| `{ from: currency, to: home_currency }` | `0.92`, into the currency of each company | `net_amount * to_home`, which is in the currency that `home_currency` names |

Each side is a currency such as `EUR`, or the field of the same table that names it in each row.

- **An amount with the rate of its row is in the other currency,** in a question, in a number of the company, in a chart and over several systems: `sum(net_amount * kurs)` is in EUR, and says so. Nobody has to write a unit.
- **The wrong way round is refused.** `sum(net_amount / kurs)` gets the answer that an amount in that currency is taken times it, with the formula that is right (`wrong_currency`). So does a rate that belongs to another currency.
- **Who adds up two currencies hears of it:** `sum(net_amount)` is refused as ever, and the sentence names the way out: "When all of them are meant, take net_amount * kurs, with the rate of each row: it is in EUR."
- **An invoice in the own currency has the rate 1,** whatever stands there: 0, 1 or nothing. A row without a currency counts as it stands when it has no rate either.
- **An invoice in another currency without a rate** (0 or nothing) is worth nobody knows what. It is left out. Ask says under its answer how many there are: '2 rows of "Invoice" in another currency have no exchange rate in
  "Exchange rate", so their amounts are left out here.' An agent gets its answer without this sentence.
- A rate is never added up. The average rate of one currency is one: `avg(kurs)` with `WHERE currency = 'USD'`.
- A condition takes it too, in a question and in the rows that a role sees: `net_amount * kurs > 10000`.
- With [a table of rates](#amounts-in-several-currencies) an amount is changed by the rate of a day instead. The rate of its row is the one of your books, so take it where there is one.
- Without `rate` everything is as before: nothing says in which currency `net_amount * kurs` is.

[The draft](#draft-from-the-database) finds such columns, looks in the rows which way round they are, and asks you. In Studio and in the company map you say it in the form of the column, under "Other words and examples".

### With the tax, or without it

A web shop keeps what people have paid, and the books keep the same order without the tax. Both are euros, and a sum of the two is a number that nobody has. `tax` says what an amount is:

```yaml
fields:
  paid: { type: string, format: decimal, currency: EUR, tax: included, title: Paid, agents_may: [show, add_up] }
  net_amount: { type: string, format: decimal, currency: EUR, tax: excluded, title: Net amount, agents_may: [show, add_up] }
  vat: { type: string, format: decimal, currency: EUR, tax: alone, title: VAT, agents_may: [show, add_up] }
```

| `tax` | The amount is |
| --- | --- |
| `included` | with the tax in it, such as what somebody has paid |
| `excluded` | without the tax. So is an amount on which there is none, such as a salary |
| `alone` | the tax itself |

| What is asked | What comes out |
| --- | --- |
| `sum(net_amount) + sum(vat)` | an amount with the tax in it |
| `sum(paid) - sum(vat)` | an amount without the tax |
| `sum(paid) - sum(net_amount)`, both of the same table | the tax |
| `sum(paid) + sum(net_amount)`, and `+`, `-`, `/` or a comparison of two such amounts of different tables | nothing. It is refused, and the sentence says which one has the tax in it, which one has not, and what there is of one kind |
| `sum(paid) + sum(shipping)`, when nobody has said it of `shipping` | the sum, and the answer says that it can be wrong by the tax |
| `100 * sum(paid) / sum(net_amount) over ()` | nothing, for the same reason. The average of the months, a sum that grows and the middle one are what their amounts are |
| `sum(net_amount) * 1.19` | the product. Nobody knows here whether 1.19 is a tax, so nothing is said about it. A number of the company says it with a `tax` of its own |

- Every answer says below its numbers which of them are without the tax and which have it in them. An agent reads it beside each column and each number before it writes a query.
- The same holds for [a number with one meaning](#a-number-with-one-meaning), over one source and over several. It takes `tax` from the fields in its formula. `tax` in its own file is for what they do not say.
  A file that says something else than its formula gives is an error ([`wrong_tax`](checks.md#expressions-references-and-decision-tables)).
- A thing of several sources can have an amount of one name in two of them, with the tax in one and without it in the other. Those are two amounts of one thing: nobody holds them against each
  other, and the check says it ([`FIELD_TWO_KINDS`](checks.md#things-in-several-sources)).
- Without `tax` everything is as before: nothing is refused, and no answer says anything about the tax.
- There is one tax here. How much it is, and that food has another rate than books, stands in no field of this kind. A gross amount is never worked out from a net one: take the column that has it.
- A profit before taxes is another matter. That tax is none of an amount that somebody pays.

[The draft](#draft-from-the-database) finds what the comments and the names of the columns say. In Studio and in the company map you say it in the form of the column, under "Other words and examples".

### Several units

200 boxes and 65 kilograms are no 265 of anything. Still the lines of an order, a stock and a delivery keep both in one column, with the unit in the column beside it, and a sum adds them up without a word. So a number says in
what it is counted:

```yaml
fields:
  quantity: { type: string, format: decimal, unit_field: uom, title: Quantity, agents_may: [show, add_up] }
  uom: { type: string, title: Unit, agents_may: [show, group] }
  weight: { type: string, format: decimal, unit: kg, title: Weight, agents_may: [show, add_up] }
```

| Field | It says |
| --- | --- |
| `unit` | the unit of every row, as the company writes it: `kg`, `pcs`, `Paletten` |
| `unit_field` | the field that names the unit of each row. It can stand in another table: `material.unit` for a stock, when a link leads to `material` |

An amount of money has neither: it is counted in its `currency`.

| What is asked | What comes out |
| --- | --- |
| `sum(quantity)`, and its average, its smallest and its largest | nothing. It is refused, and the sentence says how to ask: for one unit `WHERE uom = 'kg'`, and for all of them one line for each, `GROUP BY uom` |
| `sum(quantity) … WHERE uom = 'kg'` | the kilograms. The answer says that it has no other unit in it |
| `uom, sum(quantity) … GROUP BY uom` | one line for each unit |
| `sum(quantity * kg_of_one)` | the sum, because the column says how much one of them weighs. Nobody knows here in what the product is counted, so nothing is said about it |
| `sum(weight) + sum(quantity)`, when the second one is counted in pieces, and `-` or a comparison of the two | nothing. It is refused, and the sentence says which one is in what |
| `sum(weight) + sum(pallets)`, when nobody has said it of `pallets` | the sum, and the answer says that it can be wrong |
| the lines themselves, without the column with their unit | the lines. The answer says that each of them has a unit of its own, and where it stands |

- **Nothing is converted.** Grams and kilograms are two units, too. Whoever wants them as one divides: `sum(weight_g) / 1000`, and a number of the company then says with its own `unit` what came out.
- `kg`, `KG`, `KGM` and `Kilogramm` are one unit, and so are `ST`, `pcs`, `EA` and `C62`: the codes of orders and invoices, those of large systems and what people write. `mW` and `MW` are two. A word that only your company
  has is one unit only when it is written in one way.
- The same holds for [a number with one meaning](#a-number-with-one-meaning), over one source and over several. Over a table with several units it takes one of them in `where`: `uom == "kg"`. A file that says another unit than
  its formula gives is an error ([`wrong_unit`](checks.md#expressions-references-and-decision-tables)).
- A thing of several sources can have a quantity of one name in two of them. In one unit they are held against each other, also where each source writes it in its own way. In two, nobody compares them, and the answer says so. When
  one source has kilograms in every row and the other one pieces, the check says it ([`FIELD_TWO_KINDS`](checks.md#things-in-several-sources)).
- An agent reads the unit beside each column and each number before it writes a query.
- Without `unit` and `unit_field` everything is as before, and nothing is refused.
- Over several sources, `GROUP BY` the unit makes a line for each way in which the unit is written: `KG` of one source and `kg` of the other are two lines.

[The draft](#draft-from-the-database) finds the column beside a quantity and what the comments and the names say. In Studio and in the company map you say it in the form of the column, under "Other words and examples".

### Which rows a person sees

`rows` has one line for each role. `where` is a condition over the rows, `all: true` is every row. Who has several of these roles sees the rows of
all of them together. Everybody else sees nothing.

`${person.email}` and `${person.id}` stand for the person who asks. They come from the sign-in and never from the question.

## A number with one meaning

`ontology/numbers/<id>.yaml` says once how a number is worked out. An agent that is asked for the turnover, or for "sales", takes this formula, and
never one of its own.

```yaml
id: turnover
title: Turnover
description: What customers pay for their orders, without tax. An order that was cancelled does not count.
object: order
formula: sum(net_amount)
where: state != "cancelled"
unit: EUR
day: order_day
also: [sales, revenue]
known: { from: 2025-01-01, to: 2025-12-31, is: "4812330.10" }
```

| Field | What it says |
| --- | --- |
| `object` | the table over whose rows it goes. It has `questions` |
| `formula` | how it is worked out. What stands inside a function is worked out for each row |
| `where` | which rows count, always. A question can only take fewer of them |
| `unit` | what it is counted in. For money it is the currency of the column, because nothing is converted |
| `tax` | whether [the tax is in it](#with-the-tax-or-without-it), when the fields do not say it or the formula adds it |
| `day` | the column that says on which day a row counts, for "in 2025" or "last month" |
| `also` | other words for it |
| `known` | one answer that is known to be right, of a time that is over |

| Function | It gives |
| --- | --- |
| `sum(net_amount)` | all values added up. The column needs `add_up`. Of no row it is 0 |
| `average(net_amount)` | the sum divided by the number of rows that have a value. The column needs `show` or `add_up`: a list price has no sum, and it has an average. A key has neither |
| `median(hours)` | the value in the middle, for what is typical or usual: a few rows that lie for weeks make an average long, and do not change it |
| `percentile(hours, 0.9)` | the value that nine of ten stay below. The share lies between 0 and 1 and has at most six digits |
| `min(…)`, `max(…)` | the smallest and the largest number |
| `count()` | how many rows there are |
| `count(shipped_day <= promised_day)` | how many rows fit the condition |
| `count_different(customer)` | how many different values the column has |

- Inside a function there can be `+ - * /`, `days_between(…)`, `working_days_between(…)` and `minutes_between(…)`: `average(days_between(order_day, shipped_day))` says how long a delivery takes, and `average(working_days_between(order_day, shipped_day))` [how many working days](#how-many-working-days).
- **How long something took in hours** is `average(minutes_between(opened, closed)) / 60`, for two columns that hold a time. Each time counts without its seconds. An hour that is there twice in the night in which the clock changes counts twice, also when the two times come from two sources. A day without a time has no minutes, and is refused.
- A second value is a condition for this function alone: `sum(net_amount, region == "DE") / sum(net_amount)`. In `percentile` it stands behind the share: `percentile(hours, 0.9, region == "DE")`.
- **`median` and `percentile`** lie between two values where no row has the place itself: of 1, 2, 3 and 10 the median is 2.5. Rows without a value are left out, and of no row there is none. The columns need what those of an average need. Asked by month or by
  region, each group has its own one. It is never added up, and the median of a year is not the median of its months. It can also stand in a number over [several sources](#a-number-over-several-sources), and in the formula of another number: `median_wait / average_wait`.
- Functions are joined by `+ - * /`. Divided by zero is no answer, and never an error. By how many percent something has changed is no answer either when it was 0 or less before (`packages/agent-spec/src/asked/change.ts`).
- A column alone, such as `net_amount - 5`, is refused: it has another value in each row. So is a sum of a column that does not say `add_up`, and
  a number made of a column that is `never`.
- When the currency stands in a column of its own, one has to be chosen: `where: currency == "EUR"`.

**The known answer** is what finance has for a time that is over. The [checks of the map](map-checks.md) work the number out with the account that
reads, and compare, up to as many digits as the answer has. When somebody changes the formula, or the system changes what it books, this shows
on the page of the next [release](studio-releases.md#what-a-release-needs) and not in an answer. A number without a known answer is a [warning](checks.md#number_without_answer).

## A number over several sources

Turnover by the region of the CRM, claims for each 1,000 orders, freight cost out of the turnover: such a number names a
[thing](package-format.md#things) in place of an object, and its parts may lie in several sources. The switch of the
[company map](../cloud/company-map.md) says whether it is offered.

```yaml
id: claims-per-thousand
title: Claims for each 1,000 orders
thing: customer
formula: 1000 * claims / orders   # two other numbers of the map
```

```yaml
id: turnover
title: Turnover
thing: order
formula: sum(net_amount)
where: state != "cancelled" and customer.is_test != true   # the order stands in the ERP, and only the CRM knows the tests
unit: EUR
day: ordered_on
rates: { object: rate }                                     # an amount in dollars becomes euros with the rate of its day
```

- **Other numbers stand in the formula by their names**, with `_` in place of `-`, outside of the functions. A number of a number of a number is
  possible, up to 8 deep. A circle is refused.
- **A name inside a function is a field of the thing**, whichever source has it. Where the sources of a thing disagree, the one that the thing names under
  `leads` counts. A field of another thing or table has the name of this table in front, with `_` in place of `-`: `customer.country`, `order_line.pieces`.
- **Each sum is worked out at its own table, and only the results are put together.** `sum(net_amount) - sum(order_line.pieces * order_line.cost)` goes through the
  orders for the first sum and through their lines for the second. Nothing is joined before it is added up where one side has several, so an order with three
  lines never counts three times.
- **The one in the middle** goes the same way: `median(days_between(first_reply.sent_on, closed_on))` and `percentile(net_amount, 0.9)` go through the rows of one table, each of them once. No source is asked for its median, because none comes out of two of
  them: each says how often every value is there, and a program finds the place among all. Amounts in several currencies are changed first, each with the rate of its day. A database that can find the place by itself gives a few lines around it, so a
  million orders are no matter there. Where another source chooses the rows, or the amounts have several currencies, every different value has to come, and one question takes 50,000 of them, or fewer when the connection gives fewer rows. With more there is no number, and the answer says to ask for a shorter time.
- **`count()` counts things.** A claim with three letters is one claim, and a letter without the number of a claim is none. A sum and an average have what stands in such a row all the same, so that nothing is missing in them.
- **Who did something counts once.** `count_different(customer_no)` over the customer, with `where: order.state != "cancelled"` or with `day: order.ordered_on`, counts the customers
  with such an order: each of them once, however many orders there are, and also when a customer has an old and a new number. The same holds for `min` and `max`. A sum of a field
  of the customer is refused there, because it would count once for each order. A condition that somebody without any order fulfils too, such as `is_missing(order.order_no)` or
  `region == "North" or order.state == "open"`, is refused as well: over the orders nobody finds them. Who has none is the difference of two counts:
  `count_different(customer_no) - count_different(customer_no, not is_missing(order.order_no))`.
- **`where` holds for every number in the formula.** What it names has to be something that each of them leads to.
- **Each number has its own day.** "Claims for each 1,000 orders by month" takes the claims that were written and the orders that were placed in the same month.
  A month begins by a clock, so sources that hold times need the same `time_zone`. When one of them says another one, or none, there are no months, and the answer says which
  file to change.
- **Before a source begins there is no number, and not 0.** When the warehouse has parcels since January 2026, the share of the shipping cost in 2025 has none. Without a time the
  answer says since when each source counts.

**A number that looks back.** "Active customers" are those with an order in the last 90 days. That is a rule of the company, and not a time that somebody asks for, so it
stands in the number and not in the head of whoever asks:

```yaml
id: active-customers
title: Active customers
thing: order
formula: count_different(customer)
day: ordered_on
looks_back: 90 days                                         # or 4 weeks, 12 months, 2 quarters, 1 year
```

- **The days are set by the program, and no model works them out.** They end with the last day that somebody asks for, and with today when nobody names one or the time is not over yet.
  "Active customers in December" counts the 90 days up to December 31, and not the customers with an order in December.
- **By months, each line looks back from its own last day.** Each of them is a question of its own, so there are at most 12 lines.
- **The answer says it:** the time, and the days that were counted.
- It needs a `thing`, and a `day` by which it looks back. A number that is made of other numbers alone takes `looks_back` from them and has none itself. A known answer (`known`) names the last day (`to`).

### What it can be split by

The map says it, so no agent guesses: every field to which each row leads, over links that have one partner on the other side. An order leads to its customer
and to the region of this customer. It does not lead to a product, because it can have several lines, and would count once for each of them. Turnover by
product is refused with this reason. For turnover by product write a number over the lines, such as `sum(order_line.net_amount)`.
A number that is made of several can be split by what all of them lead to.

The shortest way counts. Of two that are equally short the one with fewer links is meant, because the parts of a thing are the same thing: money that was paid back for a return belongs to the
customer of the return, and not to the one of its order. When that says nothing either, the number has no such split, and the reason names both ways. A link that leads there directly decides it.

In the [company map](../cloud/company-map.md) the page of an approved number lists these fields under **Can be split by**, for whoever may ask its sources.

### In a question

It is written like every other number of the company, alone or beside others. Numbers of two tables can stand beside each other in the same way, such as the turnover of the ERP beside the
claims of Support, though neither of them is made of several sources:

```sql
SELECT region, claims_per_thousand, turnover FROM customer WHERE during('last quarter') GROUP BY region ORDER BY turnover DESC
SELECT date_trunc('month'), claims_per_thousand WHERE during('this year') GROUP BY 1
SELECT region, turnover FILTER (WHERE during('this year')) AS now, turnover FILTER (WHERE during('last year')) AS before, 100 * (now - before) / before AS growth
FROM customer GROUP BY region
```

- **`FROM` and `JOIN` only name the tables by whose columns it is split or chosen.** Each number brings its own rows, so nothing counts twice, whatever is named there. Without a split the query needs no table at all.
- **Days are written without a column**, because each sum has a day of its own: `date_trunc('month')` and `during('last quarter')`. `ordered_on` in their place is refused when one of the sums counts by another day.
- **A line without a name** holds what belongs to none of the others, such as the orders of a customer whom the CRM does not know. It stays in the answer, so the lines add up to the whole.
- **The largest or the smallest value of a field can stand beside it:** `SELECT name, overdue FROM customer GROUP BY name HAVING overdue > max(credit_limit)` finds who owes more than their limit. A line stands for one
  customer there, so the largest limit is their own. Where a line stands for many, as in `GROUP BY region`, it is the largest of all of them. The field holds a number, and not amounts in several currencies. It needs the same rights as
  in a question of its own, has no day, and is no number of the company: nothing in the answer calls it one. When the number has conditions of its own, they decide which lines there are, and nobody sees that in "2 customers". So the answer says so:
  `What is found here is decided by "Overdue", which counts only the rows with …`, and how to count others too.
- **What is refused, with the reason:** a sum of one's own beside it (`sum(x)` goes through the rows of one table), `SELECT DISTINCT`, groups by `CASE`, a split that would count something twice, and a question with more than 24 sums in all its numbers.
- **`EXISTS` chooses which rows count:** "turnover of the customers with an open complaint". Each of the sums needs a way to the customer.
- **Whoever a number counts, as a condition.** "Active customers with an open complaint" are counted with the condition of the number, because a number cannot stand in `WHERE`. The model reads this condition in the line of the number, and the
  refusal of `WHERE active_customers > 0` writes it out: `EXISTS (SELECT 1 FROM order counted WHERE … AND during(counted.ordered_on, 'last 90 days to date'))`. There is none for a share or a number over a choice between conditions.
- **A count of rows that the company counts too is the number of the company.** `count(*) FROM claim` is `claims`, when the number counts all of them, and `sum(turnover)` is `turnover`, also when its formula takes credit notes off or divides cents by 100. `date_trunc('quarter', turnover)` is the quarter of the day by which the turnover counts, and a name behind AS can be used further on in the same SELECT. The program changes all of them by itself, and only when the query then still fits.
- **The first and the last day of many rows** stand in `HAVING` with a day: `HAVING min(order_day) >= '2026-01-01'`, or `during(min(order_day), '2026')`, for who ordered for the first time in 2026. With `during(order_day, '2026')` in `WHERE` too, each group has this,
  so it is refused.
- **`EXISTS` stands in `WHERE`**, beside others with `AND`, and never in another one or in `HAVING`. Inside of it a column of a table outside has that table's name in front, also where both are rows of the same table.
  A condition that compares a column outside with one inside, such as the day of a claim with that of its order, is refused with the way that works: `JOIN` the table, and count each row once with `count(DISTINCT …)`.
- **"Nobody has one, or the key is empty"** is `NOT EXISTS` alone: `customer IS NULL OR NOT EXISTS (… = customer)` says the same, and the program reads it so.
- **A column is not compared with itself.** `c.ref = c.ref`, or the days between a day and itself, chooses nothing and counts nothing, so it is refused with the names of the two tables.
- **Columns of a link are written as they stand.** The link of the map says how the two are made alike, such as without the zeros in front, and `replace()`, `lpad()` or `||` around them are refused with that sentence.
- **A code in a question**, such as `L-20`, is looked for in the values and the sentences of the map, and the model reads which columns have such codes before it writes.
- **A word with two meanings, and the question says which one**: "the pieces that we sold", where a number is called "Pieces sold" and a column "Pieces". The model reads which one it is, and does not ask back.
- **`HAVING` needs `GROUP BY`.** Without groups it gives the number of everybody or nothing, and never that of "those with more than three". It is refused with a sentence that says how rows are chosen.
- **A time inside of `EXISTS` is not the time of the number beside it.** The answer says "Counted over all days" then. The same holds for a time that stands only behind a number in `ORDER BY` or `HAVING`: the largest customers of 2025, each beside what they bought in all years. And for one that stands only behind the number that is shown, when the same number chooses the lines, or puts them in order, by all days. A name that stands behind `AS` is what it names, in `HAVING` as in `ORDER BY`, also when a number of the company is called so. It also says when rows that are only looked for are more than most numbers of the company take, such as the cancelled orders of "customers with an order".
- **The answer says whom a question leaves out by something that they have:** "Not counted here: rows of "Customer" that have "Left us on"", for `left_on IS NULL` and `NOT is_closed`. So two answers that differ for this reason say why. It says nothing where most numbers of the company leave them out too, such as tests.
- **A customer number is not a customer.** Where the map says that one customer can have two numbers, `count(DISTINCT order.customer_no)` counts such a customer twice, and the answer says "Counted by" that field. Join the thing and count its own key: `count(DISTINCT customer.account_no)`.
- **Amounts of one currency are not all amounts.** `sum(net_amount)` with `WHERE currency = 'EUR'` leaves out every order in dollars, and the answer says "Only amounts in EUR count here". When a number of the company adds the same amounts up and changes them (`rates`), the sentence names it: take that one.
- **Names of another system for the same ones.** The CRM calls its regions "North" and "South", the list of sales offices calls them "Nord" and "Süd". An answer grouped by one of the two says where its names come from, and which column has others for the same ones. Take the column whose names the question uses.
- **A code that nobody explained.** `LOEKZ` is `X` for customers who were deleted, and the map does not say so. An answer that counts customers and looks at no such column says "Nobody has explained" it, with its title. Look at its values, and leave out what certainly does not belong to the question. Say it in the `description` of the column, such as "X: the customer was deleted", and every answer knows it. It is said of the rows inside of `EXISTS` too: whoever has an open job is found by a cancelled one as well.
- **Rows that are marked as deleted or as a test.** `deleted`, `is_test`, `duplicate` and "Storniert" are columns with yes or no whose name says what they mean, so nobody has to explain them. An answer that counts such rows along says `"Deleted" of "Invoice" is yes for 100 of these rows, and they count here too`. Write `WHERE NOT deleted`, or put it into the `where` of the number. Of `active` with no, and of "Archived" with yes, it says the same, because a customer who buys nothing any more can be meant or not. When all rows are meant, say so in the `description` of the number with the name of the column: "Every invoice, also the deleted ones". It is not said of `blocked` and `closed`, and not where another word turns the name round, as in `not_deleted` or `test_passed`.
- **An explanation that nobody looked at.** The map says of `state`: "void: entered by mistake, it does not count", and `count(*)` takes the void ones too, or a number of the company does that somebody approved before. The answer repeats what the map says and adds "Nothing here looks at that, and every row counts", with how many of these rows have each value. Write `WHERE state <> 'void'`, or put it into the `where` of the number. When all rows are meant, say so in the `description` of the number with the name of the column, such as "All jobs, whatever their state is". An explanation that takes no row away, such as "10: web, 20: shop", is never repeated, and neither is one of which most numbers of the table say it already.
- **An amount in cents.** `net_ct`, "Net in cents" and "what was billed, in cents" say that the source keeps whole cents, and 11,414,244 looks like eleven million euros. What a question makes of such a column has the unit `cents` until it is divided by 100, as in `sum(net_ct) / 100`, and the answer adds "“net” is an amount in cents" where no unit stands beside it. This holds for a number of the company as well: one over cents with the unit "EUR" is shown in cents, and its page says what is wrong. `visit_ct` is a count, because its name says nothing of money. A limit is held against the same cents: "more than 10,000 euros" as `net_ct > 10000` begins at 100 euros. Say in the map that [it is kept in cents](#cents-and-thousands), and none of this is needed any more: every answer has euros. Ask tells it to the model once, and when it stays so, the answer says "“Net in cents” is held against 10,000 cents here, and that is 100 in the currency itself".
- **What is taken off with `CASE`.** `sum(CASE WHEN kind = 'G' THEN -1 ELSE 1 END * net)` is how SQL usually takes credit notes off. It counts as `sum(net) - 2 * sum(net) FILTER (WHERE kind = 'G')`, which is the same also where `kind` is empty. `sum(net, kind = 'G')`, as the map writes the formulas of its numbers, is the sum with `FILTER` too. Several `WHEN` are possible when each holds the same column against another value, so that no row is in two of them.
- **A split that only the lines have.** "Turnover by product" is refused when the number goes over invoices, because an invoice has several products. The refusal names the table whose rows are parts of an invoice and have one product each (`invoice_line`, whose key begins with the number of the invoice), and writes the whole question with its amount, as far as the links go. The rules of the number are in it: which rows it leaves out, which ones it takes off, and the rate. It is the number itself then, and no sum beside it. All else stays as it was asked, so "the share of each product in percent", "by quarter" and "which product grew most" are handed over whole as well, with the number worked out of its lines wherever it stood. A question that goes by another day than the number does, or that brings a table in by another link than the number, would be another number: there the refusal only shows how the number is added up by its lines. Where the amount of a line is surely no part of the amount of the invoice (one is in cents, or has the tax in it), the rules stay out, and the refusal says that somebody has to look which rows the number leaves out.
- **A value that the question forgets.** The map says of `status`: "AN: an offer, no contract yet. ST: cancelled, the machine never went out", and `WHERE status <> 'AN'` keeps the cancelled ones. The answer repeats what the map says of `ST` and adds "Such rows count here too", with how many they are. Write `WHERE status NOT IN ('AN', 'ST')`. The other way round, `WHERE kind = 'R'` leaves out the credit notes, of which the map says "its amount is taken off": a sum then stands there with "Such rows are left out here, and nothing is taken off for them". Take them off, as in `sum(net) FILTER (WHERE kind = 'R') - sum(net) FILTER (WHERE kind = 'G')`. This is read from descriptions that name each value with a colon, a dash or an equals sign, or with "is" or "means", and it is silent about a value that the question names itself.
- **A day that says what is over.** The map explains that `disposed_on` is the day on which a machine was sold, and `count(*)` takes the sold ones too. An answer that names no time and does not look there says that this day "says which ones are gone or over, and they count here too". Write `WHERE disposed_on IS NULL` when those that are still there are meant.
- **An amount without a currency, beside a column that has one.** A system that keeps whole cents writes `12900` in `net_ct` and `CHF` in `currency`. A whole number has no currency in the map, so `sum(net_ct)` adds francs to euros. The answer says that the amount "is added up as it stands, whatever currency" that column names. The lines of an invoice have the currency of their invoice, and an answer that adds up lines says it of them too. Look which currencies there are, and change each amount with its rate inside of the sum, as in `sum(net_ct * rate)`, or take one currency. An answer with a line for each currency, or that takes an exchange rate, says nothing. Neither does one whose amounts are all in the same currency: the source is asked for that beside the question, and only when it gives no answer does the sentence stay. A question that takes one of them (`WHERE currency = 'EUR'`, also with the rate beside it) leaves the others out, and the answer says that too, when the source has more than one currency.
- **A kind that the question names.** "How many repairs?" counted over all jobs is wrong when a job can be an inspection too. In the map stands only a column "Kind". In Ask the source itself is asked what stands there ([Ask](../cloud/company-map-ask.md)). Say it in the map, with `value_words` or in the `description`, and every answer knows it.
- **Who has gone since is missing, also for the time before.** A number with `where: is_missing(customer.left_at)` counts only customers who are still there. With `WHERE during('2025')` it leaves out whoever ordered in 2025 and left in 2026, and the answer says so. To count everybody of that time, count them without this number.
- **A year that begins in October is known when a word of the map says so** ([a year that does not begin in January](#a-year-that-does-not-begin-in-january)). `during('this year')` alone is the year of the calendar.
- **A customer stands where its source says today.** When it moved from North to South in July, its orders of spring count for South too. For the region of that time the order needs a field of its own that keeps it.
- **Whoever may not ask one of the sources gets no number.** A part of it would look like the whole. The answer names the number and not the source. Somebody who sees only some rows of a source gets the number of these rows, and the answer says so.

### Amounts in several currencies

They are never added up as they are. Where each row has [its own rate](#the-rate-of-each-row), take it. Otherwise a table of rates of one of the sources changes them first. Its object says what it holds:

```yaml
id: rate
table: dbo.TCURR
fields:
  month: { type: string, format: date, agents_may: [show] }
  currency: { type: string, agents_may: [show] }
  euros: { type: string, format: decimal, agents_may: [show] }
rates: { currency: currency, since: month, rate: euros, into: EUR }
```

A rate holds from its day until the next one of the same currency. A table that has one for each month needs one for every month that is asked about, and a table with one for each day
may leave out ten days: otherwise a rate that somebody forgot to write would give a number that is nearly right. `rates: { object: rate, day: sent_on }` in the number takes another day than the one by which
it counts. An amount for whose day there is no rate gives no number, and the answer says which rate is missing. The check also finds an amount without a currency in the map,
when a field beside it holds EUR in one row and USD in the next.

The currency often stands in another table: a line of an order is in the currency of its order, and so is the money that goes back for a claim. Then its field says so, with the name
of a thing or an object in front, and `_` in place of `-`:

```yaml
id: order-line
fields:
  net_amount: { type: string, format: decimal, currency_field: order.currency, agents_may: [show, add_up] }
```

A number over a thing finds the order through the links of the map, and changes each line with the rate of its day. Each row has to lead to one order, and in one way. A question that adds these amounts up
itself has to join that table and take one currency, or group by it. Without this word nobody knows that the amounts are in two currencies, and they would be added up as they are.

**The largest ones.** A list is not refused, because nothing is added up in it. Still `ORDER BY net_amount DESC` puts 90,000 yen above 900 euros, and the first line is not the largest order. So the answer says that its lines are
in the order of the amount, whatever currency each of them is in, also when the amount itself is not shown. And when it shows the amounts without their currency, it says in which column the currency stands. To find the largest
ones, choose one currency in `WHERE`, or take a number of the company that changes all of them into one. The same holds for [quantities in several units](#several-units).

## A condition over rows

The conditions of `rows`, `where` and `known` are written in the [language of the expressions](expressions.md), with two differences: the name of a
column stands there as it is, without `${ }`, and only what every database can say is possible.

```
region == "DE" and state != "cancelled"
one_of(region, "DE", "AT", "CH")
is_missing(shipped_day) and promised_day < today()
days_between(order_day, shipped_day) > 14
```

- There are `one_of`, `is_missing`, `starts_with`, `contains`, `today`, `days_between`, `working_days_between`, `minutes_between`, comparisons, `and`, `or`, `not` and `+ - * /`.
- **An empty column fits no comparison**, except `!=`: a row without a state is not cancelled, so `state != "cancelled"` takes it.
- **A yes or no that is empty counts as no:** `not is_test` and `is_test == false` take its rows. In a number of several sources they also take what finds no partner in the source that says it.
- **A column that holds a time counts by its day**, by the clock of `time_zone`: `order_day >= 2027-01-01` begins at midnight in Berlin.
- **A time without a zone is read by the clock of its connection** (`time_zone` in the connection, [databases.md](databases.md)). Without one it is taken as UTC, and an answer that has days, months
  or minutes of such a column says so: an order that Berlin wrote down at 23:30 on 31 March is one of April then.
- **A day that a program keeps as the moment of its midnight stays this day**, also a birthday in the summer of 1980 and the end of a contract in the summer of 2045. Every change of a clock since 1916
  and in the next ten years is known. After that a time goes by its month. In the two months in which the clock changes it can be an hour later than it is, and it is on the right day.
- **A day that stands for "always" or for "none" is the same by every clock.** 31.12.9999 and 01.01.0001 are not moved by `time_zone`. `infinity` of PostgreSQL and each day after the
  year 9999 count as 31.12.9999, `-infinity` and each day before the year 1 as 01.01.0001. `0000-00-00` of MySQL and MariaDB is an empty column. An average of `days_between` takes 31.12.9999
  as a day in 7,972 years, so leave these rows out of it: `valid_until < 9999-12-31`.
- **Whether capitals count is said by the column.** `mail == "ada@acme.test"` also finds `Ada@Acme.test` where the company made the column so: with the usual orders of letters of MySQL, MariaDB and SQL
  Server, and with the type `citext` of PostgreSQL. Everywhere else it does not.
- **What is no number is an empty column.** `NaN` and `Infinity` of a column with floating point, which programs for analysis write where a value is missing, count in no sum and in no average, and are not
  the largest number.
- A column whose name is a word of the language, such as `not` or `in`, is written `${row.not}`.
- A name that the table does not have, a text that is compared with a number, and a value that the column can never have are errors, with the line
  and what to write.

## Let an agent ask

In Studio, **Let an agent ask** above **Tables and numbers** does it: [choose the agent and its tables](#let-an-agent-ask-in-studio). In the files, a read
whose `call` has `question` lets an agent ask the tables that it names. This is `ontology/reads/ask-figures.yaml` of the package
[`figures`](../../packages/agent-spec/fixtures/v1/figures):

```yaml
id: ask-figures
title: Ask about sales, deliveries, invoices and complaints
description: Works out figures of the company from its tables, and lists single orders, invoices and complaints.
connection: warehouse
call:
  question: [order, order-line, customer, product, invoice, complaint]   # business objects with "questions"
  limit: 1000                                                            # the most lines of one answer
input:
  type: object
  properties:
    query: { type: string, minLength: 1, maxLength: 10000 }
  required: [query]
output:
  type: object
  properties:
    columns:
      type: array
      items:
        type: object
        properties: { title: { type: string }, kind: { type: string }, unit: { type: string }, number: { type: string }, how: { type: string } }
        required: [title, kind]
    rows: { type: array, items: { type: array, items: { type: string, nullable: true } } }
    more: { type: boolean }
    facts: { type: array, items: { type: string } }
  required: [columns, rows]
state: approved
source: { kind: person, ref: finance-head }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
```

- `input` and `output` are the same in every package. Studio fills them in, and in code `askTables` ([TypeScript](kit-typescript.md)) and
  `ask_tables` ([Python](../../sdks/python/README.md)) do. `more` and `facts` can be left out.
- All tables are in the database of `connection`, at most 60 for one read. Links and numbers between them come along by themselves.
- Which rows a person sees is said by the tables, for every database in the same way, also when the connection has `access: itself`. Where the database
  has rules about rows of its own and the connection has `access: person`, `person: row_rules` adds them. Then both hold, and
  a question is refused when the database has none for this account. Without this line nothing is missing: the database still
  hears of the person, and the rows that count are those of the tables.
- An agent uses it as every other read: `tools: [read:ask-figures]`, with a [policy](policies.md) that allows it.

### What the model writes, and what is asked

The model writes one `SELECT` over the names of the map: `order` and not `trade.orders`, `net_amount` and not `net_amt`, and `turnover` as if it were a
column. A program reads it, holds every table, column, function and link of it against the map, puts in what always holds, and writes a query for
the database from what it has understood. **No word of the model reaches the database**, except a value, and a value is handed over beside the query.

```sql
select date_trunc('month', order_day) as month, turnover
from order
where region = 'DACH' and during('this year', 'last year')
group by 1 order by 1
```

| In a query | What it does |
| --- | --- |
| `turnover` | a number of the map with its formula and its condition. The query can only take fewer of its rows |
| `sum`, `avg`, `min`, `max`, `count`, `count(distinct …)` | over the rows. `sum` needs `add_up`, and `avg` needs `show` or `add_up` |
| `median(x)`, `percentile_cont(0.9) within group (order by x)` | the one in the middle, and what nine of ten lie below, [also of each group](#how-it-is-for-most-of-them) |
| `region = 'DACH'` | the values that this word stands for. A word that the column can never have is refused, and those that it can have are named |
| `during('last month')`, `during(shipped_day, 'this year', 'last year')` | the days that the program works out from today, in the time zone of the table. One or several times |
| `during(shipped_day, 'last 90 days')`, `during(shipped_day, 'last 90 days to date')` | the 90 whole days that end yesterday, and the 90 days that end with today |
| `date_trunc('month', order_day)`, also with day, week, quarter and year | a group for each month. A week begins on Monday |
| `weekday(…)`, `month(…)`, `quarter(…)`, `day(…)`, `year(…)` | a group for each of these numbers: all Mondays together, every January together. See [days of the week](#days-of-the-week-and-months-of-every-year) |
| `days_between(opened, closed)` | whole days |
| `working_days_between(opened, closed)` | without the weekends, and without the days on which your company does not work ([how many working days](#how-many-working-days)) |
| `count(*) / working_days()` | how much there is [per working day](#how-much-there-is-per-working-day) in the time of each line, such as each month |
| `hours_between(opened, closed)`, `minutes_between(opened, closed)` | of two columns with a time. An hour and a half is 1.5 |
| `case when … then 'small' else 'large' end` | groups of your own, with fixed texts |
| `join customer on order.customer = customer.customer_no` | along a link of the map, and no other way |
| `not customer.is_test` in a query for orders, without `join` | brings the customer along as with `left join`, when exactly one link leads there and an order has at most one customer |
| `contains(name, 'pump')`, `starts_with`, `like 'A%'`, `in (…)`, `between … and …`, `is null` | conditions |
| `group by`, `having`, `order by`, `limit`, `distinct` | as in SQL |

What always holds is put in by the program, and nobody can take it out: the rows that the person may see, for each table for itself, the condition of a number, and the limit.

What is refused, each time with a sentence that says what to write instead:

- everything but one `SELECT`: two of them, `union`, one inside of another but for [what is worked out of its lines](#out-of-the-lines-of-an-answer), and every word that changes something;
- a table, a column or a function that is not in the map, and a column that is `never`, also in a condition, in an order, through `*`, or under another name;
- a join that is no link of the map, and one by which a row would count several times in a sum. A price of the other table
  beside a value of the row, `sum(line.pieces * part.price)`, belongs to that row and is worked out, and so do the days between the two,
  `avg(days_between(order.day, parcel.arrived))`. A table with a row for each language, whose key is the number and the language, brings one row
  once the query takes one of them: `name.language = 'E'`;
- a sum of a column without `add_up`, and a sum over several currencies;
- a table of which the person sees no row;
- a number, a group or a condition of a value that the [database hides from the connection](databases.md#what-the-database-hides-from-the-login). Its sum would be a plain 0, and nobody would notice.

### Out of the lines of an answer

Some numbers are made of the lines of an answer, and not of the rows of a table: the share that each region has of everything, a sum that grows from month to month, the average month. The databases are
asked for the lines as for every other question, and a program works out the rest with exact numbers. So it is the same over one table, over several systems, and in every kind of database.

```sql
select region, turnover, 100 * turnover / sum(turnover) over () as share from order group by region
select date_trunc('month', order_day) as month, sum(turnover) over (order by month) as so_far from order group by 1
select avg(turnover) from (select date_trunc('month', order_day) as month, turnover from order group by 1)
select sum(share) from (select customer, 100 * turnover / sum(turnover) over () as share from order group by customer order by share desc limit 10)
select median(turnover) from (select date_trunc('month', order_day) as month, turnover from order group by 1)
select max(turnover) from (select order_no, turnover from order group by order_no)
select region, product, turnover from order group by region, product qualify rank() over (partition by region order by turnover desc) <= 3
select customer, 100 * turnover / sum(turnover) over () as share from order group by customer qualify share > 5
select region, place from (select region, rank() over (order by turnover desc) as place from order group by region) where region = 'South'
select 100 * sum(turnover) filter (where place <= 10) / sum(turnover) from (select customer, turnover, rank() over (order by turnover desc) as place from order group by customer)
```

| In a query | What it does |
| --- | --- |
| `sum(x) over ()`, also `avg`, `min`, `max`, `count` and `median` | beside each line what comes out of all of them |
| `… over (partition by region)` | out of the lines with the same region alone |
| `… over (order by month)` | out of the lines up to this one. Lines with the same month count together |
| `select avg(x) from (select …)`, or `with lines as (select …) select avg(x) from lines` | one number out of all lines. A `limit` inside takes the first ones of its order |
| `rank() over (order by x desc)`, also `dense_rank` and `row_number`, with `partition by` or without | the place of each line. Two with the same value share one, also with `row_number`, and a line without a value has none |
| `qualify …`, behind `having` | which lines stay, when all of them are there: the three best of each region, whoever has more than 5 % |
| `select a, b from (select …) where …` | the same, around the lines. A column is held against a number, or against a name as it stands there. At most three `select` stand around one |
| `sum(x) filter (where place <= 10)` around the lines | one number out of some of them, beside one out of all |
| `median(x)`, `percentile_cont(0.9) within group (order by x)` around the lines | the one in the middle of all lines, and what nine of ten lie below |

- **All lines, or none.** When there are more lines than the read lets through, there is no number: an average of a part would be a wrong one. The answer then says to take a shorter time or larger groups.
- **What may not be added up is not added up here either**: averages, the customers of two months, amounts in several currencies. Shares of all lines may be: together they are 100 %.
- **A month without an order has no line**, so it is in no average. The answer names the months that are missing.
- The answer says what its number is made of: "Worked out of 12 lines, one for each "month"."
- **The average of averages.** In `avg(orders_on_time)` over the months, a month with 10 orders counts as much as one with 10,000. For "an average month" that is right, and the rate of the whole year is another number. So the
  answer says that each line counts the same (`packages/agent-spec/src/asked/same-weight.ts`). Not of sums or of how many there are.
- **Who has the most.** With `limit 1`, one of three customers with the same number stands there by chance. Each source gives one line more than it was asked for. When that one has the same number as the last line of the
  answer, the answer says that others have it too (`packages/agent-spec/src/asked/shared-place.ts`).
- **Who has the fewest.** A customer without an order has no row among the orders, so no line either, and nobody has fewer. The answer says so for the smallest ones and for `having count(*) < 3`. Counted from the customers with
  a `left join` they are in it. `count(*)` over the customers beside `exists (an order)` is 1 for each of them, so it is refused with the way to count the orders (`packages/agent-spec/src/asked/fewest.ts`).
- **The largest order** is one number out of all orders, so the key of the order may stand inside also where it may only be shown. `select turnover from order order by turnover desc limit 1` would be the turnover of all orders
  together, so it is refused with the way to write it. In the cloud product one number can come out of up to 50,000 lines, in an agent out of as many as its read lets through.
- **A place among one line is refused.** `where region = 'South'` beside `rank()` would leave the South alone, and it would always come first. Its place is worked out among all regions, and the condition stands around them.
- Other functions over a window, such as `lag` and `ntile`, are refused. For a change, ask for both times in one line: `turnover filter (where during('this year'))`.

### How it is for most of them

"How long do our customers wait for an answer?" has 3.1 days as its average, and half of the customers had their answer after four hours: a few cases that lay for weeks make the average long for all. The one in the middle says how it is
for most of them, and a promise such as "nine of ten within two days" needs the value below which nine of ten lie.

```sql
select reason, avg(days_between(opened, closed)) as average, median(days_between(opened, closed)) as middle, count(*) as n from complaint group by reason
select date_trunc('month', opened) as month, percentile_cont(0.9) within group (order by hours_between(opened, closed)) as nine from complaint group by 1
select region, median(net_amount) as middle from order group by region having median(net_amount) > 500 order by middle desc
```

- **`median(x)`** is the one in the middle, or the average of the two in the middle. **`percentile_cont(0.9) within group (order by x)`** is what nine of ten lie below, with a place between two values, as the standard of SQL says it.
  **`percentile_disc(0.9)`** takes one of the values that are there, such as a whole number of days. `quantile(x, 0.9)` and `approx_percentile(x, 0.9)` are understood too, and the answer is the exact one.
- It stands wherever `avg` does: of each group, beside sums and counts, with `filter (where …)`, in `having` and in the order. It needs the same rights as `avg`. An empty value counts nowhere.
- **The same in every kind of database, and over several systems.** MySQL has no function for it, others have it under five names, and of two systems neither sees all rows. So each source is asked how often each value is there in each group, and a
  program finds the place among them with exact numbers (`packages/agent-spec/src/asked/value-counts.ts`). The record shows the question that the source got.
- **However many different values there are.** 5,000 orders have nearly 5,000 different amounts. The database finds the place among them by itself and gives back the lines around it alone, about four for each group: what is below the place comes together in
  one line with its counts and sums, and what is above it in another one (`packages/agent-ontology/src/questions/around-places.ts`). Of two systems the step that puts their rows together does the same.
- **One thing in a query.** The places of two things, such as `median(net_amount)` and `median(days_between(order_day, shipped_day))`, are found among all pairs of their values, and so is a median beside `count(distinct …)`, or beside the average
  of something that is divided. In the cloud product there may be 50,000 such pairs, in an agent as many as its read lets through. With more there is no number, and the answer says to ask for each median in a query of its own.
- MongoDB gives one step 100 MB of memory, and with some hundred thousand different values in one question it needs more. Then the answer says so, and a shorter time helps.
- Medians are never added up, and the median of all is not the median of the medians: ask for it without `group by`.
- `turnover` and the other numbers of the map are worked out over many rows already. The one in the middle of them needs one for each order: `select median(turnover) from (select order_no, turnover from order group by order_no)`.
- How many different customers there are can stand beside it. How many different times, such as `count(distinct opened)`, is a question of its own.

### Tables in between

"The best product group in each region" names the customer and the product, and the lines of the orders lead to both, over the order. Whoever names a table in front of a column need not join it:

```sql
select customer.region, product.group, sum(order_line.pieces) from order_line group by 1, 2
```

- The tables in between are brought along as with `left join`, so no row is lost and none counts twice. The answer names them.
- Only over the shortest way, and only where each row leads to at most one behind it. Where two ways are equally short, the map does not say which one is meant, and the answer asks for the `join`.
- A column without its table is never looked for in another one. Somebody who writes `created_on` for orders that have no such day would get the day on which their customers were created. The answer says where there is one: `customer.created_on`.

### Groups that lie in groups

"How much did we sell in Garden?" sounds like one condition. But Garden is a main group, the products hang at Chairs, Tables and Lamps, and these lie in Furniture, which lies in Garden. `product_group.title = 'Garden'` finds only
what was booked on Garden itself: nothing, or a small number that looks right. Departments, cost centres, accounts, warehouses, regions, and employees with their managers are kept in the same way: one table, in which each row names the larger one.

The map says it once, at the link of the table with itself:

```yaml
# ontology/links/group-in-group.yaml
id: group-in-group
title: The larger group
from: { object: product-group, fields: [parentId] }
to: { object: product-group, fields: [groupId] }
many: from
inside: true
```

From then on a question has two functions, whatever the kind of database:

```sql
select sum(net) from order_line where inside(product_group.title, 'Garden')
select level(product_group.title, 1), sum(net) from order_line group by 1
select level(product_group.title, 2), sum(net) from order_line where inside(product_group.title, 'Garden') group by 1
```

- **`inside(product_group.title, 'Garden')`** is true for Garden and for everything below it. `inside(product_group.title, 'Garden', 'Kitchen')` takes several, `not inside(…)` leaves them out with all that lies in them, and the column can be any of the group, such as its number.
- **`level(product_group.title, 1)`** is the main group in which a row lies, `level(…, 2)` the one below it. A row that lies higher than the level that was asked stands there as itself, so the lines always add up to the whole.
- **Each row counts once.** A group lies in no more than one other, so nothing is added up twice. Two groups of the same name stay two lines.
- **What a person may not see stays away.** The rows of the table of groups have their rule, as in every question.
- **Ten levels** are looked at, the one of the row with them. Where something lies deeper, or a group lies in itself over others, the answer says how many.
- Over [several sources](../cloud/company-map-ask.md) it works too, and in a [number with one meaning](#a-number-with-one-meaning): the groups can lie in the ERP and the orders in the shop.

**Who asks for one group hears of the others.** When a question asks for `product_group.title = 'Garden'`, the answer says beside its number: "Below "Garden" of "Product group" lie 5 others, such as "Furniture", "Tools" and "Chairs", and what belongs to them does not
count here." When it has one line for each group, it says that each line is one group alone. The model hears it with the function that takes them all, and can ask again. A person reads it in their own language.

`inside` needs a link of an object to itself with `many: from` and without `when`, and there is one such link for an object: with two, [the check](checks.md#inside_twice) says so, and the functions are refused. It is not for everything that points to its own table.
The invoice that another one cancels and the customer into which one was merged are links, and nobody adds up by them. Rows that lie in each other across two sources are not supported. A Runtime from before refuses a package with this field, and names it.

### Days of the week, and months of every year

"On which day of the week do we sell the most?" puts all Mondays together, and "which month is the strongest, over all years?" every December:

```sql
select weekday(order_day), turnover from order group by 1 order by 1
select month(order_day), sum(net_amount) from order group by 1
select turnover from order where weekday(order_day) in (6, 7)
select weekday(), turnover where during('2026') group by 1
```

- **Monday is 1 and Sunday is 7**, in every kind of database. They count differently among themselves: in one of them Sunday is 0, in another one 1. So `dow` and `dayofweek` are refused in a condition, with the number to write.
- **People read names**: a list, a chart and a sentence say "Monday" and "January" in the language of the reader, and a program gets the number.
- **A number of the company** has days of its own, so the function stands without a column: `weekday()`, `month()`, `quarter()`, `day()`.
- A comparison with the time before, such as growth against the month before, has no meaning for all Januaries together and is refused.
- `to_char(order_day, 'Day')`, `dayname(order_day)` and `monthname(order_day)` are understood as the same groups.

### A year that does not begin in January

"Turnover in fiscal year 2026" is a question about other days when the company counts from October to September. Say it once, in a word of the map, and every question, every agent and every source goes by it:

```yaml
# ontology/words/fiscal-year.yaml
id: fiscal-year
title: Fiscal year
description: The twelve months by which we count, from the first of October to the end of September.
also: [business year, FY]
business_year: { begins_in: 10, called_after: end }
```

`begins_in` is the month, and the year begins on its first day. `called_after` says what people mean by "fiscal year 2026": the one that ends in 2026 (`end`) or the one that begins in it (`start`). In the company map it is the question **Is this your business year?** in the form of a word.

| In a query | With `begins_in: 10` and `called_after: end`, asked on 30 December 2026 |
| --- | --- |
| `during('this business year')` | 2026-10-01 to 2027-09-30 |
| `during('last business year')`, `during('business year 2026')`, `during('business year 2025/26')`, `during('FY26')` | 2025-10-01 to 2026-09-30 |
| `during('this business year to date')`, `during('last business year to date')` | from the first of October to today, and the same days a year before |
| `during('last business quarter')`, `during('last business year q4')` | 2026-07-01 to 2026-09-30 |
| `during('last 3 business years')` | 2023-10-01 to 2026-09-30 |

`fiscal` and `financial` mean the same as `business` there. Without one of them, `this year` and `last quarter` are those of the calendar.

- **Nobody guesses.** Where no word says when the year begins, `during('this business year')` is refused, and the agent asks the person from when to when it goes. It never takes the calendar for it without a word about that. The same holds when two approved words say different things, and the check of the map [warns of that](checks.md#two_business_years).
- **"Business year 2026" without `called_after` can be two years.** It is refused with the days of both, and `business year 2025/26` is always clear.
- **The answer names the days.** They stand in its facts (`"last business year" is 2025-10-01 to 2026-09-30`), and the record of the question names the word on which they rest, with its version.
- **Lines for each business year** are columns: `turnover FILTER (WHERE during('this business year'))`. `date_trunc('year', …)` splits by the years of the calendar, and the answer says so beside the number. `date_trunc('quarter', …)` and `date_trunc('month', …)` are right, and the answer says which quarter of the business year `2025-Q4` is.
- **When the business year begins in February**, its quarters are not those of the calendar. An answer about `last quarter` then says which days the quarter of the business year would have.
- **In Ask**, a question about a business year in one of many languages that the model counted by the calendar goes back to it once. When it stays with the calendar, the number says so beside it.
- **What it cannot say:** a year that begins in the middle of a month, years of 52 or 53 weeks, and a year that was changed once. Write the days of such a year: `during('2025-09-29 to 2026-09-27')`.
- **An older Runtime** does not know the field and refuses a package that has it.

This was tried with a program that works the days out on its own, for each month in which a year can begin, and with questions over two real databases. No real model was asked.

### How many working days

"How many working days until we answer?" is a question that `days_between` answers wrong: from Friday to Monday it gives 3. `working_days_between(ordered_on, shipped_on)` gives 1, in a query, in the formula and the condition of a number, and in the rows that a role sees.

Which days those are, a word of the map says once:

```yaml
# ontology/words/working-day.yaml
id: working-day
title: Working day
description: A day on which our warehouse in Berlin sends goods out.
also: [business day]
working_days: { week: [mon, tue, wed, thu, fri], holidays: de-be, days_off: [2026-12-24, 2026-12-31] }
```

`week` are the days of the week on which people work, Monday to Friday without it. `holidays` is the place whose public holidays are left out, one of those that [schedules](schedules.md#public-holidays) know: `at`, `de-be`, `fr-met`. `days_off` are more days on which the company is closed. In the company map it is the question **Does it say which days are working days?** in the form of a word.

| From | To | `days_between` | `working_days_between` without such a word | With the word above |
| --- | --- | --- | --- | --- |
| Friday 2026-12-18 | Monday 2026-12-21 | 3 | 1 | 1 |
| Monday 2026-12-21 | Friday 2026-12-18 | -3 | -1 | -1 |
| Saturday 2026-12-19 | Sunday 2026-12-20 | 1 | 0 | 0 |
| Wednesday 2026-12-23 | Monday 2027-01-04 | 12 | 8 | 4 |

- **The first day does not count, and the last one does**, as with `days_between`. What is ordered and shipped on one day took 0 days.
- **Without such a word, Monday to Friday count** and public holidays count like other days. The answer says so beside the number. With a word, the answer names it and says which days were counted.
- **Every source counts by the same days.** The database works the number out itself, so a question over millions of rows brings no rows here. It is the same number in every kind of database, in documents, in files, and [between two systems](#a-number-over-several-sources) when the order lies in one and the parcel in the other.
- **A time counts by its day where the company is**, by the clock of `time_zone`: an order of 23:30 UTC is one of the next day in Berlin.
- **The map can have several**, such as the days of the office and those of the shop. When they differ, a query names the word that it means: `working_days_between(ordered_on, shipped_on, 'Shop day')`. One that names none is refused with what each of them says. So is a number, and its page in the company map says it.
- **Whoever asks for working days and gets all days hears it.** An agent is told of `working_days_between` and of your word before it writes a query. In Ask, a question that speaks of working days, in one of many languages, and was counted with `days_between` goes back to the model once. When it stays so, the number says beside it that every day counts.
- **Public holidays are left out for the years 2000 to 2040**, from 2016 on as they were in that year and before by the rules of 2016. In other years only the days of the week and `days_off` count. A holiday of a single town, or one that a government named for one year, belongs into `days_off`.
- **What it cannot say:** half days, the holidays of two places in one word, and hours of work. Write two words for two places. The time in which somebody has to answer [an approval](approvals.md#only-while-people-work) goes by the working time of the area, and not by this word.
- **An older Runtime** does not know the field and refuses a package that has it.

This was tried with a program that walks along the calendar day by day: each day from 2000 to 2040, in PostgreSQL, MySQL, MariaDB, SQL Server, Oracle, MongoDB, in files, and in the SQL of SAP as far as another database can run it. Over 3 million rows in PostgreSQL it took less than a second. No real model was asked.

### How much there is per working day

In Berlin, May 2026 has 18 working days and July has 23. Who holds the turnover of one month against the other sees a drop of a fifth, and nothing has dropped. `working_days()` is the number of working days in the time of a line:

```sql
SELECT date_trunc('month', order_day) AS month, turnover / working_days() AS per_day
FROM order WHERE during(order_day, 'this year') GROUP BY 1 ORDER BY 1
```

| month | turnover | `working_days()` with the word above | per day |
| --- | --- | --- | --- |
| 2026-05 | 18,000.00 EUR | 18 | 1,000.00 EUR |
| 2026-07 | 23,000.00 EUR | 23 | 1,000.00 EUR |

- **The time of a line** is the day, week, month, quarter or year by which it is grouped, as far as the question asks for it: with `order_day >= '2026-03-11'`, March begins on the 11th. Without such a group it is the time in `WHERE`, for everything or for each region. `weekday(order_day)` and `month(order_day)` work too: all Mondays of this year, every May since 2024.
- **A time that is not over yet counts up to today**, and the answer says so: "2026-12" is not over yet: it has 11 working days up to today, 2026-12-15, and 20 in all. For days that lie ahead, such as what falls due until the end of the month, the second number is the right one. A month that has not begun counts as a whole.
- **A number of the company has a day of its own**, and a question can go by another day of the same rows: `during(finished_on, '2026-12')` for the jobs that were finished in December, where the number goes by the planned day. Both days in `WHERE` are refused, because the time is that of one of them.
- **Which days count** says [your word for them](#how-many-working-days), and without one Monday to Friday. `working_days('Shop day')` names one of several.
- **A program counts them out of the lines**, as with [`OVER`](#out-of-the-lines-of-an-answer), and no source is asked for them. So it is the same over every kind of database, over several sources, and for numbers of the company.
- **It stands behind `SELECT` and `ORDER BY`**, with `+ - * /` and `round`. To choose lines by it, write a `SELECT` around it: `SELECT month, per_day FROM (SELECT …) WHERE per_day > 100`.
- **Where no day is a working day**, such as on a Sunday, the line has no number per working day, and the answer says for how many lines that is so.
- **A query for which nobody knows the time is refused**, with what to write: without a time in `WHERE` and in `GROUP BY`, with single days taken out of it (`weekday(order_day) < 6`), and with a `FILTER` for a part of it.
- **In Ask**, a question that speaks of working days and was counted with every day goes back to the model once, with `working_days()` and how many there are. The card says which days counted, and how many.
- **What it cannot say:** it stands in no number of the company map yet. Write it into the question.

This was tried against a program that looks at each day, for 400 times and lines made up by chance. No real model was asked.

### How a question runs

1. **Before the model writes**, it is told the tables that it may ask: what they and their columns are called and mean, which numbers there are, along which
   links they are joined, and the language above. In a company with hundreds of tables these are the ones that fit the words of the question; the others stand
   there by their names, and the agent has a tool, `look-up-tables`, to be told about one of them. No value of a row is in it.
2. **The query is held against the map** as it is on this day, with the roles that the person has now. What does not fit is refused with a sentence, and the
   model may put it right twice. A third time nothing is asked, and the agent says what it could not find out.
3. **The database says what the question would read** before it runs, and one that would read more than the connection allows is not run (`too_expensive`).
   PostgreSQL, MySQL, MariaDB, Snowflake, BigQuery and MongoDB say it: `most_megabytes` in the [settings of the connection](databases.md#what-a-question-may-read), 500
   when nothing stands there. For SQL Server, Oracle, Redshift and Databricks the time is the limit.
4. **The query runs with the login that can only read.** After five seconds, or after `most_seconds` in a warehouse, the database ends it, and the model hears
   what would make the question smaller: a shorter time, fewer tables, one group of rows.

   **The first lines of an order come from your index.** "The newest 20 orders", "the 10 largest invoices" or "when was the last order" are there in a few thousandths of a second, also in
   a table with millions of rows, when PostgreSQL, MySQL, MariaDB, SQL Server or Oracle has an index on this column. Without one the database reads the whole table, and a large one is then too much
   (`too_expensive` or `timeout`). So make an index for each column by which people ask for the newest or the largest: the day of the order, its amount. Where nearly no row fits the
   condition of the question, the index is the long way; the Runtime ends it after half of the time and asks without it.

   **So does one row by its number.** "What is with order 4711?" goes to the index of this column, whatever the column is in the table: a text, a whole number that the map calls a text, an id of the type
   `uuid` or `uniqueidentifier`, a `char(10)` as old systems have it, a `varchar` of SQL Server or of MySQL with one of the older orders of letters. The number has to be written as the database shows it.
   Numbers that begin with something (`like 'RE-2027-%'`) come from the same index in MySQL, MariaDB and SQL Server, when capitals do not count for the column and the beginning ends with a digit or a
   sign. PostgreSQL and Oracle find any beginning in an index on the small letters, which PostgreSQL has to be told: `create index on invoices (lower(no) text_pattern_ops)`. Otherwise, and for
   a part in the middle (`like '%47%'`), each row is read.

   **And so do the rows of one person.** With "each person sees their own rows" the address of the person stands in every question that this person asks, in whatever capitals the database has it. In MySQL,
   MariaDB and SQL Server an index on the column of the address is enough, when its order of letters takes capitals and small letters as the same, as most of them do. In PostgreSQL and Oracle
   make the index on the small letters: `create index on orders (lower(sales_person))`.
5. **The model gets the lines and the sentences beside them.** A program works out what people ask next: the sum of all lines, the highest and the lowest, and
   for two times the difference and the percentage. A model that adds up numbers itself makes mistakes. When a query with a number of the company
   chooses no time at all, a sentence says that it counts all days, so that a model that was asked for a quarter and forgot it notices. Of an answer with many lines the model reads the first
   100, and the person sees them all.
6. **An answer without a query names no figure that nobody has said.** Asked "And yesterday?" after an answer about last week, two models of a vendor made up a sum in 7 of 48
   tries, and said it as if they had looked. So a program goes through each answer for which the tables were not asked. A figure in it has to stand in what the agent was told: the
   messages of the person, its own earlier answers, its instructions, what another tool has said. Else the agent hears which figure it is and that it has to ask first. The person
   reads nothing of such an answer. After three of them the step ends with `answer_invalid`. Days, years, "the last 12 months" and "the top 10" are no figures here. When the tables
   were asked, this program no longer looks: a share that the model works out from the lines goes out. With [`sources`](sources-of-answers.md) every sentence is held against them.

**The [record](record.md#what-is-in-it) holds the query that ran**, as the program wrote it, with its values beside it, and what the model wrote. What the
[content checks](content-checks.md) hide from the model stands there as a sign too.

| Code | It means |
| --- | --- |
| `bad_query` | The query does not fit the map, or the database cannot do it. The sentence says what to write |
| `no_person` | Nobody is named for whom it is asked. An agent that starts by a clock has no rows to see, so a question needs a person |
| `too_expensive` | It would read more than the connection allows |
| `no_partner` | Of several sources: so many rows of one have [no partner](questions-across.md#in-a-runtime) in another that a number would be wrong. The sentence says how many, and what has an answer |
| `values_hidden` | The database has said after the question that it [put something else in the place of a value](databases.md#what-the-database-hides-from-the-login), and the answer would be made of it |
| `timeout` | The database needed longer than it may |
| `map_outdated` | A table is not as the map describes it. [Compare with the database](#compare-with-the-database) says what is different |

Questions belong to the part `questions` of the Runtime. An administrator [turns it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or whoever runs the Runtime writes `features: [questions]` in the [settings of the area](runtime.md#new-parts-of-an-area). Until then, a
release with such a read is not active there.

### The stock of each day, and the versions of a customer

Two kinds of tables hold the same thing several times, and a sum over them looks right and is wrong. Nobody has to say in the map that a table is one of them: its key and the names of its columns say it.

**How it stood on each day.** A table of the stock has a row for each product on each day, and one of the balances has a row for each account at the end of each month. Whoever adds them up counts the same
pallet once for each day on which it stood there. So a sum takes the last day:

| Question | What counts |
|---|---|
| `SELECT sum(pieces) FROM stock` | the last day up to today. What is planned for later does not stand there yet |
| `… WHERE during(day, '2026-11')` | the last day of November that there is, also when it is the 27th |
| `… GROUP BY date_trunc('month', day)` | the last day of each month |
| `… WHERE day = '2026-11-03'` or `GROUP BY day` | each day by itself, as it is written |
| `average(pieces)`, `max(pieces)`, `sum(pieces) / count(DISTINCT day)` | all days: an average or the highest stock |
| `SELECT product FROM stock WHERE pieces = 0` | the last day too, so "what has run out?" is about today |

It is the last day among the rows that the person may see. The answer says so, with the day: "Each row of "Stock" says how it stood on one day, so the days are not added up. The last day that there is counts:
2026-12-14." A number of the map counts the same way, in an answer, on its page, and beside its known answer, also when it is made of several sources.

- **How it is known.** The key has one day, or the table has one that is called "snapshot", "month end" or "Stichtag". And a name says that the amount stands there: stock, level, balance, backlog, headcount and
  their like, in the nine languages of the product. What came in or went out on a day is added up as before: "sales", "pieces received", "change of the stock". So is every amount of which no name says anything.
- **MongoDB and apps** cannot find the last day by themselves. The model is told to name one day, or to ask for a line for each day.

**The year and the month as two numbers.** A bookkeeping keeps the balance of each account with `fiscal_year` and `period`, or `GJAHR` and `MONAT`. The two are read as one: the last period is the last month of
the last year, among the rows that the question asks for and the person may see. `GROUP BY fiscal_year` takes the last period of each year, `WHERE fiscal_year = 2026 AND period = 6` the one that it names, and the
answer says which: "The last period that there is counts: Fiscal year 2026, Period 12." The periods of a financial year are no months of the calendar, so nothing is compared with today.
Where the rows say their fiscal year themselves, nobody is asked when it begins.

**A time of day for each reading.** A tank is read at 06:10, the next one at 06:40, and no moment has them all. There is no last one that a sum could take, so the question is refused, and the model reads how to ask:
the newest reading of each tank by `rank() OVER (PARTITION BY tank ORDER BY read_at DESC)`, and the sum of those. An average, the highest and a list go as before. `GROUP BY read_at` is a line for each day, with
many readings in it, so it is refused as well. Where no name says what a reading is, such as `kwh` of `meter_readings`, the sum stays as it is written, and the answer says that all readings are added up and when
that is right. A title such as "kWh used" settles it.

**A copy of every order for each day.** A warehouse often writes down a whole table every night, as `order_snapshots` with the day and the number of the order as its key. There a count has each order once for each
of these days too. When the question names no time, a count, a sum, an average and a list take the last copy, and with a time the count and the sum take the last one of it. How often one order stands there
(`WHERE order_id = …`) is the number of its days and stays as it is, and so does `count(DISTINCT order_id)` over a month. Such a table is known by the word "snapshot" in its name or in that of its day, in the
nine languages, together with the number of the order in its key.

**A sum around the lines.** `SELECT sum(n) FROM (SELECT day, sum(pieces) AS n FROM stock GROUP BY day)` adds the days up after all, one level higher, and so does a share of `sum(sum(pieces)) OVER ()` beside a line
for each day. Both are refused with the sentence that says what to write in their place. `avg()` and `max()` around such lines are right and go.

**The share of each line.** Most models write `100 * sum(net) / (SELECT sum(net) FROM bill)`, some put that SELECT into WITH, and some write `sum(net) OVER ()` beside GROUP BY. Where the SELECT inside takes the same
rows as the one outside, with the same FROM, JOIN and WHERE, each of them is read as `sum(sum(net)) OVER ()`. A group that HAVING leaves out stays in the whole: its condition then chooses as QUALIFY does. A SELECT
inside that takes other rows is refused, and the sentence says how the share of one part is written (`asked/of-the-whole.ts`).

**From when until when something held.** The customers of a data warehouse have a new row each time that one moves, with a key of its own, and the number of the customer stands beside it. The model reads
which columns say from when until when a row held, and how it is today: `carrier.is_current`, or the two days. When nothing in the question chooses a time, the answer says that every row counts.
A join to such a table counts each amount once when its condition leaves one version: the one of today, the one without an end, or the one of a day (`c.valid_from <= b.billed_on AND (c.valid_to IS NULL OR c.valid_to > b.billed_on)`).

A model that writes SQL itself, for a database that no map describes, reads the same beside the comment of the table.

### Up to when a table goes

A warehouse or a copy is often filled at 02:00, once a week, or when the month is closed, and some nights the filling fails. "How much did we sell today?" then gets a 0 that is right for the database and
wrong for the person. So when a question asks for days up to today, or for days of the last twelve months, the Runtime also asks for the newest rows of this table. When the table ends too early, the agent is told so beside the answer:

> The newest "ordered_at" of the rows of "order" is 2026-12-29 18:02, so there is none of 2027-01-01, which was asked for. It looks like this when a table is filled at night or once a week, or when its
> last filling failed. Say up to when the numbers go. Do not say that nothing happened since: that is not known here.

- **When it is said.** Nothing at all of a time that was asked for is there, such as today or this week. Or a part is missing: more than three hours that are at least a twentieth of that time, or more than
  three days, and more than is usual between the newest hundred rows of this table. So a list of contracts with one in ten days is not called old after a week. Where these rows are all of one or two
  days, such as those of an invoice run, up to two more questions look at the days before. In an answer with a line for each month or
  week, the last line counts as such a time. "This month" and "the month before" in one question are two of them.
- **Which day counts** is the field by which the question chooses its rows or makes its lines, such as the day of the order. Of a field for which there are rows behind today, such as a day of delivery, nothing is
  said: people plan with it. What another table of the question lacks is not said either, unless the question names a day of it.
- **A list that keeps a row for each time** says nothing of it: the addresses of partners, each from a day until another one. The newest "valid from" is the day on which somebody moved last, and no day up to which the table goes.
- **Whose rows.** They are those that the person may see, and the sentence says so when that is not all of them.
- **What it costs.** One more small question, for the newest 100 values of one column within a year. An index on the day answers it at once. Its answer is kept, so a table that is up to date is asked again
  after an hour at the earliest, or when the newest row is too old for a question. It has two seconds (ten in a warehouse) and the limits of the connection. When it does not get through, the
  answer stands without this sentence. It is not in the record as a question of its own; the sentence is, with the answer.
- **A table from a file** has the same sentence, and says that nobody has brought a newer file.

Nothing tells the Runtime what a job has written at night: it sees only the rows. If one branch of ten was not filled, the table still has rows of today, and nothing is said.

### A day, a week or a month without a line

"Orders for each day of last week", and on Sunday nobody ordered: six lines come, and a chart puts Monday beside Saturday. So the facts of the answer say `Nothing was found for "2026-12-27".`, for each day, week, month,
quarter or year between the first line and the last one. More than twelve are counted and not named. Nothing is said when the question leaves lines out on purpose, such as the weekends or what is under an amount, or when there
are more lines than the answer holds.

### What the person sees

In a [conversation](conversations.md) of the Console the answer stands there in these parts:

- **The sentence** of the agent, such as "In 2027 the turnover in DACH is 312,400.00 EUR so far, 8.1 % more than in the same months of 2026".
- **The lines** below it, as a table or as a chart. A chart is there when the lines have an order in time, or are few groups of one number: bars for groups, a line for
  many months, and never more than what the eye tells apart. **Table** shows the same numbers with every digit, in the words of the language of the page. **Save as CSV** gives
  the file, in which a text that a spreadsheet would run as a formula is only a text.
- **Of whom only some rows count** stands above the lines: "Only the rows of Orders count that you may see." It is there when a rule about rows lets this person see
  only a part of a table, and never when they see all of it. The agent is told the same with the rule, such as `region == "north"`, and says it beside the numbers, so that
  nobody takes the turnover of their own region for that of the company. A rule that names a column of which agents never hear is not told to it.
- **How this was asked**: the query that ran, its values, the tables, the numbers with one meaning, how many lines came back, how much was read of how much, and which day was "today".
  For [MongoDB](#documents-of-mongodb) it also says in words how the answer was found, and how many documents were looked at.

When a word of the question can mean two things in the map, the agent asks the person back and names them. When the tables do not hold what somebody asks for, it says "I
cannot answer this from these tables" and what is missing. Both are told to the model, and the 60 questions below measure how well it keeps to it.

Who sees the lines: the person who asked, because a conversation is their own, and in the record of the run whoever may see [what was read](database.md#who-reads-what-was-read). When the
conversation is taken along as a file, the sentences are in it, and the lines are in the CSV of the answer.

**Follow up** as with a colleague. "And without Austria?" asks the same tables anew, with the rows that the person may see at that moment. **Stop** ends the query in the
database too.

### Examples of right answers

Somebody asked for the best customers, the answer was wrong, and a person put it right. The next one who asks something like it should get the right answer at once. So a
question whose answer was right can be kept with its query, as [an entry of the business map](package-format.md#examples):

```yaml
id: turnover-by-region
title: Turnover by region
question: Which countries brought us the most turnover last quarter?
also: [Where did we sell the most in the last three months?]
query: SELECT region, turnover FROM order WHERE during('last quarter') GROUP BY region ORDER BY turnover DESC
state: approved
source: { kind: person, ref: Olivia Owner, quote: This answer was right. }
owner: role:finance-head
```

- **Nothing is learned by itself.** Like each entry, an example has an owner and a source, and it does nothing until somebody [approves](map-review.md) it.
- **It is a pattern, no stored answer.** Before the model writes, it is told up to four examples that are most like the question, with their queries. It keeps the form of the
  query and changes the values, the days and the limit. What it writes is held against the map like every other query, with the roles of the person who asks.
- **It is found by its words**: those of its question, of `also`, of its title, and what the map calls the numbers and columns of its query. So a question in German finds an example in English, when
  the map has the German words.
- **It falls silent when it no longer fits.** An example whose query cannot be asked any more, because a column was closed or a number is outdated, is told to nobody. The check of
  the package says so (`EXAMPLE_NOT_USED`), and so do its entry in Studio and the check of the map. The same holds for one table: an agent that may not ask it never hears of the example.
- **The record says which example was followed.** A query follows an example when it asks the same tables in the same form, with other values. It stands in the event
  `database.asked` as `example`, and below the answer under **How this was asked**.

Write no name and nothing else about a person into an example: its question and its query go to the model of everybody who may ask these tables, and into the package.

In a [try in Studio](try-a-draft.md) and in a test, entries that nobody has approved yet can be used, so that a person sees what a draft does. An example is the one exception: it counts
only after its approval, because nobody would see that an answer followed something that no one has said yes to.

### Was that right?

Below an answer that came out of a table, in a [conversation with a draft in Studio](try-a-draft.md#talk-with-an-agent), whoever may change the package says whether it was right.

- **Right.** The question and its query become a draft in the business map, an [example](#examples-of-right-answers), with the owner of the number that it uses. It waits there like every
  other draft, and no agent hears of it before somebody has [approved](map-review.md) it. Studio takes the query from the try itself, so nobody can hand in one that never ran. Of a later
  message in a conversation ("and last week?") the person writes the question as somebody asks it who has said nothing before. An answer that followed an example already makes no second one,
  and one that somebody has rejected does not come back.
- **Not right.** The person says what was wrong: the number, the time, or which rows were counted, and writes why. It goes to whoever answers for the meaning of the number, or, when the wrong
  rows were counted, of the table. Where the owner in the map is a role or nobody, it goes to those who may approve entries in the project. They get a message without the question and without
  the words, and read both at the entry in the business map until one of them says that it is done.

Each person has one word for each answer, and can change it or take it back. A draft that came of it goes too then, unless somebody else said the same or has worked on it. What was said is
kept for 30 days, like the try. An answer that was not right stays until somebody has looked at it, and a year at the longest. The question, the query and the words are encrypted with the
key of the organisation.

The [page with the conversation](try-a-draft.md#talk-with-an-agent) also lists the examples of the project, how often the tries of the last 30 days followed each, and how many wait for an approval.

**In the Console** the same stands below each answer, with the thumbs of the part [`quality`](quality.md#what-people-think). Whoever finds an answer out of tables not good says what was wrong: the
number, the time or the rows, and one line why. It goes to whoever answers for the numbers and tables that the query named, as the release of the run has them (`owner`):

- They get one email. As long as they have not looked at an entry, more answers with it write no other one.
- The page **Changed sources** (`areas/<area>/sources`) has a section **Answers that were not right**, and the inbox a line that leads there: each number and table with how often somebody said it and
  what was wrong, and the cases, for whoever may see them. No question, no value and no word of a person stands there or in the email.
- The owner presses **I have looked at it**. The record of the area keeps that (`map.answers_seen`), and the entry comes back when somebody says it again.

A thumb up in the Console counts for the quality of the agent and makes no example by itself: the question of a person there is about their own work, and it does not leave the Runtime. Whoever
changes the package asks the same question in a conversation with the draft in Studio, with values that anybody may read, and presses **Right** there.

A meaning is changed in Studio and comes with the next release, as every entry of the map. For a program: `quality.mark` takes `wrong` (`number`, `time` or `rows`), `sources.list_not_right` lists it and
`sources.end_not_right` ends it ([runtime-openapi.json](runtime-openapi.json)).

### How well it answers

`apps/agent-runtime/src/__tests__/sixty` has a made-up company with 1,200 orders, 60 questions of its people in five roles, in English and German, with the answer that is right, and ten
questions that the tables cannot answer. Each change of the Runtime asks them all with a scripted model, which shows that every one of them can be asked, that the numbers come out and that nobody sees
a row of another role. On MongoDB they are asked by `mongodb.container.ts` beside it (`bun run test:databases`). How well a real model does is measured with one command, on your own database for tests:

```sh
TEST_DATABASE_URL=postgres://… bun apps/agent-runtime/src/__tests__/sixty/real-models.ts models.yaml
```

It prints for each model how many are right, how many queries were put right, the time, the tokens and the price, and ends with an error below 54 of 60, or when one of the ten gets a number. With `--with-examples` behind it, ten [examples of right answers](#examples-of-right-answers) are
approved before, and the end is an error below 57.

Two models of DeepSeek on 2026-12-29. An answer counts as right when its lines are the right ones, or when they stand among more and the text names the right numbers:

| Model | Right, of 60 | With ten examples | Of the ten without an answer, those that heard only that | Half of the answers within | US dollars for a question |
| --- | --- | --- | --- | --- | --- |
| deepseek-v4-pro | 57 | 58 | 10 | 4.2 seconds | 0.006 |
| deepseek-flash | 57 | 57 | 8, and with the examples 7 | 2.5 seconds | 0.001 |

To the others of the ten the small model also said that the tables do not hold it, and showed lines that it had found on the way. What was wrong was wrong in one of these ways: the model took another
period than the one that was meant (all of last year in place of last year up to today), it forgot a condition of the question, or it asked back where the map has one meaning. The page shows the
query, the days and the condition below each answer, so whoever reads it can see that. Your tables have other names than these: try it with twenty questions of your own whose answers you know.

In a [test of the package](tests.md) a question goes the same way: the map and the rows of the person of the test hold there too. The person needs a role:
`person: { account: mia, roles: [role:sales-de] }`. A [try in Studio](try-a-draft.md#talk-with-an-agent) shows the same card below the answer. The person of a try is made up and has a role and no
email address, so a role whose rows go by `${person.email}` sees none there. In a [test made from a real case](tests.md#from-a-real-case) the answer comes from the test, and the query is still held against the map.

## Documents of MongoDB

A collection of [MongoDB](databases.md#prepare-mongodb) is asked like a table. The map says what its documents mean, the model writes the same `SELECT`, and the same
program holds it against the map. Only the end is another one: in place of SQL the program writes a pipeline.

### A collection, and a list inside of it

An order often holds its lines as a list. "Which products did we send most of?" goes over these lines and not over the orders, so each such list is a table of its own.
Its name is the collection, a point, and the list with `[]` behind it:

```yaml
# ontology/objects/order.yaml
title: Orders
table: orders
key: [order_no]
fields:
  order_no: { type: string, title: Order, column: _id, agents_may: [show, join] }
  region: { type: string, title: Region, column: ship_to.region, agents_may: [show, group] }     # a field inside of another one
  total: { type: string, format: decimal, currency: EUR, title: Total, column: total, agents_may: [show, add_up] }

# ontology/objects/order-line.yaml
title: Order lines
table: orders.lines[]                  # one row for each item of the list "lines"
key: []
fields:
  order_no: { type: string, title: Order, column: _id, agents_may: [show, join] }                # from the document around it
  sku: { type: string, title: Article, column: "lines[].sku", agents_may: [show, group] }        # from the item
  pieces: { type: integer, title: Pieces, column: "lines[].pieces", agents_may: [show, add_up] }
```

- A list inside of a list is one more table, `orders.lines[].serials[]`, up to three of them inside of each other. A list of plain values has its value under the name of
  the list: `column: "tags[]"`.
- **Rules about rows hold for each table.** The rule of the orders does not reach the lines by itself, so write one for them too. It can name a field of the document around
  them, such as `region == "DE"` with `column: ship_to.region`.
- **A field is read by what the map says it is.** One document has `total` as a number, the next one as the text `"1204.50"`: both count. A day can be a `Date`, or a text such as
  `2027-03-04`. What cannot be read so, such as `03.04.2027` for a day or "n/a" for an amount, is an empty value, and never an error or a guess.
- Text without a letter, `null` and a field that is not there are all the same: empty.
- **A number has 34 digits at most.** MongoDB rounds away what is behind them and does not say so. A sum or a product that is so large that one of its first twelve digits
  behind the point could be lost is refused, and nobody gets one that is nearly right. It takes two amounts of 17 digits each to come there.
- A list inside of documents is for questions. [A read with its own call](databases.md#databases-of-documents) takes the documents, and reads `lines.sku` as a list.

**A draft** comes from the documents, because MongoDB has no list of its fields. The Runtime looks at up to 1,000 of them, the oldest and the newest ones, and at the rule for
documents (`$jsonSchema`) when the collection has one. It offers each list as a table, and writes beside the entry what a person has to know: "1,000 documents were looked at: "total"
is a text in 12, "shippedAt" is missing in 204." Without a model the names of the fields are the titles, and somebody puts them into words. An administrator can also make one [in the Console](#in-the-console).

### From the question to the pipeline

- **The program knows eight steps** and no other one: `$match`, `$project`, `$set`, `$unwind`, `$lookup`, `$group`, `$sort` and `$limit`. The operators inside of them stand in a list too. None
  writes, runs a program, or reads a collection that the question does not name. Right before the pipeline leaves, a second program holds it against these lists once more.
- **No text of the model is a field, a step or an operator.** A text of the question is a value: `"$gt"` and `"$name"` are looked for as these letters.
- **A first step that an index can help** takes the documents that can matter, by the days, the values and the rows that the person may see. Then each value is read as the map says, and all
  conditions are held against it exactly.
- **An address is found in an index in whatever capitals it is written.** With "each person sees their own rows" it stands in every question of this person. An index of MongoDB tells `Mia@acme.test` from
  `mia@acme.test`, so the program looks at each way to write the first letters, 64 of them at most, and then at the whole address. Make an index on the field with the address. Without it
  each question reads the whole collection, and a large one is refused. The same way finds a name that somebody looks for in small letters, and a beginning (`like 'Mül%'`). A part in the middle
  (`like '%ler%'`) stands nowhere in an index.
- **Several tables of one document** are read together: orders with their lines cost one look at the orders. That needs a key that no two documents have alike, `_id` or a field with a
  unique index.
- **Another collection is found by an index.** When no index of it begins with the field that joins the two, and it has more than 1,000 documents, the question is refused with the field that needs
  one, because the database would read all of that collection again for each row.
- **What can be done before the look into another collection is done there.** MongoDB looks there once for each row, which takes about five times as long as reading the row. So rows with the
  same link are put together first, and an answer that has an order looks only until it has its lines: 200,000 orders with their customers take one to two seconds on a small machine. When that
  needs more memory than MongoDB gives, or the answer could need rows that were left away, the question is asked once more without it, and **How this was asked** shows that one.

| Limit | What holds |
| --- | --- |
| Time | five seconds, `maxTimeMS`. Then the database ends it |
| What is read | `most_megabytes` of the connection, 500 without it. The database says before whether it has an index for the first step, and how many documents fit it. Without an index it is the whole collection. More than the limit is refused with both numbers |
| Memory | what MongoDB gives to one step, 100 MB. It may not write to its disk for it (`allowDiskUse: false`), so a question that needs more is refused |
| Lines | those of the read, at most 1,000 |

### How it was found

Under **How this was asked** the answer has the way in words, with the names of the map, then the steps in one line, how many documents were looked at, and the whole pipeline:

> It goes through “Order lines”, each together with what belongs to it from “Orders”. Only rows with this count: Placed at is from Mar 1, 2027 to Mar 7, 2027. There is one line for each value of Article. The
> largest Pieces comes first. Only the first 3 lines are taken.
>
> `$match  $unwind lines  $group sku  $sort  $limit 3`, 1,204 documents looked at

A program writes this sentence from the question that ran, and not the model. Whoever knows no MongoDB can see from it that the wrong days or the wrong rows were counted, and say so under
[**Was that right?**](#was-that-right). The [record](record.md) keeps the way too.

### Why DynamoDB takes no questions

DynamoDB finds documents by a key. It does not add them up or group them, and it joins nothing. "The three best sellers of March" would mean that the Runtime reads the whole table, page by page, pays for each of them,
and adds up in its own memory. So DynamoDB stays with [reads that somebody has written](databases.md#prepare-dynamodb): they name the key, and each one costs what its author knows. The
[checks of the map](map-checks.md) say so at a table of DynamoDB that has `questions`. When people need to ask such data, take it to a warehouse or to PostgreSQL first, as
Amazon offers it (export to S3, zero-ETL to Redshift), and connect that.

### How far this was tried

On MongoDB 8.0 and 4.4, with the [60 questions](#how-well-it-answers): all have the same numbers as on PostgreSQL, once with a collection for each table, and once with documents as they grow over the years, with the lines
inside of the orders and with numbers and days in several forms. Of a cluster that is spread over several machines (sharded): MongoDB looks from one collection into another one that is spread only since 5.1, and before that such a question is
refused. Atlas speaks the same protocol, and was not tried.

## Tables from files

Targets, a list of offices, prices of a supplier: many tables stand in no database. They come as a file of Excel, CSV or JSON, and are asked about in the same
way, with the same numbers with one meaning, links to other tables from files, rows for each role, and examples:

```yaml
# connections.yaml
connections:
  our-files: { kind: tables, title: Tables from files, access: itself }

# ontology/objects/target.yaml
table: targets-2026          # tables/targets-2026.csv
questions:
  connection: our-files
```

- **The rows are a part of the package.** [`tables/<id>.csv`](package-format.md#tables) is signed with the release. Everybody who may read the package may read them,
  whatever the map says about the rows of a person: the map decides what an agent answers.
- **Nothing else can be reached.** The Runtime works each question out in a process of its own that gets these tables and no other thing: no secret, no
  database, no address. It is ended after 20 seconds, or when it takes too much memory. A question over 200,000 rows takes about a second.
- **The same answers.** What is asked goes through the same check as a question to a database, and the result is worked out by the program against which
  the queries of all nine databases are tested, with exact numbers.
- **The record** shows the question as a query, in the words of PostgreSQL, although no database ran it. The answer says that its rows came as a file and
  are as fresh as that file.
- **One question asks one place.** A table from a file and one of a database are two connections, and no question brings the two together.
- **A new version of the table** is a new release. [The page with the changes](changes.md) shows how many rows it has now, and the rows that are different.

### Lists in a file of JSON

What another program hands out is often JSON: a list of objects, or one object on each line (`.json`, `.jsonl`, `.ndjson`). Each list in it is a table, and each of its
items is a row:

```json
[ { "no": "R-1", "customer": { "name": "Muster GmbH" }, "total": 120.5, "lines": [ { "sku": "S-1", "pieces": 2 }, { "sku": "S-2", "pieces": 1 } ] } ]
```

| Table | Columns |
|---|---|
| `returns`, of the file `returns.json` | `no`, `customer.name`, `total` |
| `returns, lines` | `no` (of the return), `sku`, `pieces` |

- **A field inside of another one is a column** and is called by both, `customer.name`.
- **A list inside of an item is a table of its own.** Its first column names the item to which each row belongs: by its number, such as `id`, `no` or `orderNo`, or by another
  column whose values are short, hold a digit and stand only once. When there is none, both tables get the number of the row. The two belong together, so a question can go over both.
- **Several lists beside each other** in one object, `{"exported": "2027-03-01", "orders": [...], "customers": [...]}`, are a table each. What stands beside them is one row, and Studio leaves it out until somebody ticks it.
- **One value where others have a list** counts as a list with one item. An empty list has no rows. A list inside of a list has no name, so it stands in its cell as it is written.
- **What each column holds** is found out as for every other file, and a day that is written as a text is a day. A number keeps its digits: one with more than 15 of them
  is a text, so that nothing is rounded. What an export of MongoDB writes for a day, an exact number or an id (`{"$date": "…"}`) is read as that value.
- **A file is there as a whole or not at all.** `Line 41,234 is no complete JSON: character 30 of it does not fit.` names the first place that is wrong.
- **An object that is used as a list,** `{"R-1": {…}, "R-2": {…}}`, is one row with many columns, because nothing in the file says that its names are values. Write it as a list before you add it.
- **Limits:** those of every other table, and 60 levels inside of each other. A field with a text of more than 4,000 characters is left out, and the page says so.

### Files that people add to a conversation

With `given_tables: true` a read of the kind `question` takes in the files of the person too, beside the tables of the package:

```yaml
# ontology/reads/ask-our-files.yaml, shortened
connection: our-files
call: { question: [target], given_tables: true, limit: 200 }   # question: [] asks nothing but the files of the person
```

The area needs `features: [chat, questions, files]`. Then a CSV file, a workbook or a file of JSON in a message is text for the agent, as before, and a table that it can ask:

- **Only the person who has added a file can ask it,** and only in that conversation, from that message on. What somebody else has added to a shared case,
  and what an agent or a workflow made, is never asked. An administrator sees in the record that a file was asked, and no row of it.
- **Each sheet that is shown is a table.** It is called by its file, `umsaetze_maerz` for "Umsätze März.csv", and with several sheets by the sheet too,
  `bestand_lager`. So is each [list in a file of JSON](#lists-in-a-file-of-json), `returns` and `returns_lines`. A name that the package has already gets a number. The names and columns reach the model as data from outside, never as instructions.
- **The Runtime finds out what each column holds:** whole numbers, amounts, days, moments, yes or no, or text. Decimal commas, signs for money, percentages and
  days as `14.03.2026` are read by one rule for the whole column. Where a rule was chosen, for example the day before the month, the agent hears it and can say it.
- **Two of these tables can be joined** by columns with the same name, when no value stands twice in one of the two, and a list of JSON with the
  items around it. Files of a person and tables of a
  database are two connections, and are never joined.
- **A table is there as a whole or not at all.** A line with one value too many is named, `Line 88,021 has 4 values, and there are 3 columns.`, and nothing of the
  sheet can be asked. A formula without a result in the file, a password and a damaged file are said in the same way.
- **Limits:** 200,000 rows and 200 columns in a table, 30 sheets of a file, and 50 tables in a conversation.

The [example with targets and offices](../../packages/agent-spec/fixtures/v1/targets) holds all of it.

## In Studio

The step **Rules** of a project has two lists: all entries by their risk, and **Tables and numbers**. A project that holds nothing else opens with
the second one. A table stands there as it was described: its columns with what they are called, what they mean and what agents may do, the numbers
that are worked out from its rows, and which rows each role sees. Everything is changed in forms, and the text of the file is always one press away.
Whoever changes something makes a draft of it, and the [approval](map-review.md) is the same as for every entry. This part of Studio is behind the
switch `studio.gaps.dat`; a package can hold tables and numbers whatever the switch says.

**Draft from the database** asks for what no program can know, once for all tables: who is responsible, from which day the entries hold, and by which clock a
day begins, when a column holds a time. The clock of the organisation (**Settings**, **General**) is suggested, and without one that of the person. It matters
for every number by month: an order of half past midnight on 1 July is one of 30 June in UTC. The page of a table says by which clock its days begin, and
**Change** sets another one.

When a table is read again, because it has a new column, what people have said about its questions stays: which rows each role sees, the clock, what an
agent may do with each column, and their words. A column that somebody has closed is never opened by it. The new column waits beside the entry until
somebody takes it.

After an approval the page stays at the entry and offers the next one that waits. A question of the draft opens the form at the field that it is
about, and a guess needs no answer: the approval says that it is right. An amount can be typed as a report has it, `4,812,330.10`, and the form
shows how it was read.

[Three tables and one number in 20 minutes](questions-in-20-minutes.md) is a script to try all of this with somebody who knows the business and no
SQL.

### Let an agent ask, in Studio

When the map holds a table, **Let an agent ask** stands beside **Write a number**. A person chooses an agent and ticks the tables that it may ask. An agent
that asks nothing yet has all of them ticked. **Save** makes one version with everything that the files need: a read for each database, the read among the
tools of the agent, and a [policy](policies.md) for the agent and for the roles that see rows of these tables, because an agent does only what the person
behind it may do too. The page then leads to a conversation with this agent in **Try it**.

- A tick that is taken out takes the table away again.
- Another agent is never changed: when two agents have the same read, the one that is changed gets a read of its own.
- The page says which tables wait for approval, and of which no role sees a row yet.

### Add a file with tables

**Add CSV, Excel or JSON** stands beside a conversation in **Try it**, under **Tables from a file**, and above **Tables and numbers** on the business map. It takes a
file of up to 20 MB (`.csv`, `.tsv`, `.txt`, `.xlsx`, `.xlsm`, `.json`, `.jsonl`, `.ndjson`):

1. **The file is read on the person's computer.** Each sheet that holds a table, and each [list in a file of JSON](#lists-in-a-file-of-json), is shown with its columns, their kinds and their first values, and with
   everything that is worth knowing: a sum that was left out, an amount or a day that can be read in two ways, a cell that holds an error of Excel. A sheet
   that cannot be taken in says why, with its line and column. Nothing is saved yet.
2. **The person decides** which sheets become tables, what each column holds, whether agents may use it, which agents may be asked, and which roles see the
   rows. A column that looks as if it says something about a person is closed from the start.
3. **Add** makes one version of the draft: the rows as `tables/<id>.csv`, a business object for each table, and, the first time, the connection `files`
   and the read `ask-tables` of the agents that were chosen. A list of JSON gets a link to the table around it. Where no [policy](policies.md) allows this read yet, the agents and the roles that see the
   rows get one, because an agent does only what the person behind it may do too. The table can be asked in **Try it** at once, and waits for approval on
   the business map like every other entry.

A file that was added before is recognised by its name and its sheets. Then only the rows are new: names, meanings and approvals of the columns stay. When
the new file has lost a column that the table needs, or two of its lines say the same where rows have to differ, the page says so and offers to add it
as another table.

### Draft from the database

Nobody has to type 40 columns. A [connected Runtime](connect-studio.md#the-tables-of-a-database) shows the tables of a database for tests, a person
chooses some, and a draft comes back:

- names, kinds, keys, and links by the keys of the database or by names that fit;
- the comments that the database has for its columns, as what they mean. One that says what the codes of its column stand for, such as `10 web, 20 shop,
  30 phone` or `0 = no, 1 = yes`, becomes `value_words` too, so that an answer says "phone" and not 30, and people can ask for it. That happens only when the
  whole comment is such a list, after a name in front of it or in brackets behind it;
- days that are kept as digits: the database counts for whole numbers and short texts how many of their values are days, and no value leaves it for
  that. At least 98 of 100 have to be. The ones that are not are named in the draft, so that somebody looks at them;
- whether the tax is in an amount, when a comment or a name says it in one of nine languages: "net, without VAT", `total_ttc`, `price_excl_vat`. `net` and `gross` alone say nothing,
  because many lists mean a discount by them. Only with the tax itself in a column beside them, and no discount in the table, they are taken for it, and the draft asks whether that is right;
- in what an amount is kept when it is not there in full: cents (`net_ct`, `total_cents`, "in whole cents"), the smallest coin of its currency when a column with the currency of each row stands beside it, thousands and millions (`PLAN_TEUR`, "in Tsd. EUR", "en milliers d'euros", 「千円」, 「百万円」), lakhs, crores and micros. Such a field gets [`kept_in`](#cents-and-thousands), and you are asked with an example: "Does 4,711 in net_ct mean 47.11?" A number that a query of your company or a model works out from such a column loses its division by 100, and its limits are changed with it. When the database is read again, a field that the map has already stays as it is, so that no number changes by itself;
- which way round the exchange rate of each row is (`KURSF`, `exchange_rate`, `currency_factor`), when a column with the currency and an amount stand beside it. No name says it, so the draft looks: whether the amount times the rate or divided by it is the other amount of the row, and what a dollar or a yen is worth by it. The database gives counts and averages for each currency, and no row leaves it for that. Such a field gets [`rate`](#the-rate-of-each-row), the two amounts get their currencies, and you are asked with an example: "Are 1,000 USD with the rate 0.855 in KURSF worth 855 EUR?" Where the rows do not say it, the draft asks you which way round it is. What your company works out with such a rate becomes one sum: `net * coalesce(nullif(kurs, 0), 1)` is `net * kurs`, because an invoice in the own currency has the rate 1 by itself;
- that the rows of a table [lie in each other](#groups-that-lie-in-groups), when a column points to its own table and its name says "the larger one" (`parent_id`, `manager_id`, `OBERGRUPPE`), or when the rows say it: many name few, and these name others again. The database counts them, and no row leaves it. A
  successor or a copy is none, whatever the rows look like. The draft asks: "Does each "Product group" lie in the one that "parent_id" names, as a product group in a larger one?";
- in what a quantity is counted: in the unit of each row, when a column with units stands beside it (`uom`, `MEINS`, `Mengeneinheit`), or in the one that its comment or its name says ("weight in kg", `weight_kg`). When values of
  the columns may be read and all rows have the same unit, that is the unit of the number, and the draft asks whether it stays so;
- what a column may be used for: a text can be shown and grouped, an amount added up, a key joined. A whole number is added up when its name says that it counts something or is an amount, such as `net_cents`. A column that looks like personal data is
  `never`, whatever a model says. So is one whose example values are email addresses, telephone or account numbers, whatever its name is, and one that
  is linked to such a column. A column that the [database hides from the connection](databases.md#what-the-database-hides-from-the-login) is `never` too, and the draft asks whether an agent needs it;
- with a model, what the columns are called and mean, other words that people use, and a few numbers. The model sees names, comments and at most
  20 example values, and those only when all of them are short codes, such as `DE` or `in_transit`. The draft shows no other values either. A comment that is written like an order to the model is quoted to it as data and marked in the
  draft.

Every guess is marked as one. Which rows a role sees is never guessed: until somebody says it, nobody sees any. The page compares the draft with the
map first, and an entry that a person changed or approved never changes by itself. With the first table of a database, the project also gets its name in
`connections.yaml`, and an empty project gets its head.

Without a connected Runtime, [`nexgile-agents map draft`](command-line.md) with `--from-sql` and `--connection` writes the same draft into a file,
which the page takes in.

### Compare with the database

**Compare with the database now** at a table or a number asks the same Runtime: is every column still there, does the link find its other side,
does the known answer still come out? A column that was renamed in the database shows there, with the numbers that use it. In an area for the real
work, the [watch of the sources](map-watch.md) does this by itself.

## In the Console

The page of a database under **Connections** leads to **Questions in plain language** (`connections/all/<name>/questions`), when the area has the switch
`questions`. Administrators, operators, builders and auditors see on it what the active packages say about this database, and ask an agent beside it:

- **What each table means:** its fields in words, what agents may never ask, which rows each role sees, and the numbers with one meaning. A collection of
  MongoDB and the lists in its documents stand together, because they are one thing for the people who work with it. All of it comes out of the signed packages. The Console
  changes nothing of it: people write and approve it in Studio.
- **Ask a question** is a conversation like every other one, with an agent that has a read of the kind `question` for this database. It needs the part `chat`, and a role that
  may talk to the agent. The answer has its chart or its lines, **How this was asked**, and [Was that right?](#was-that-right) under it. **Whole conversation** opens it on its own page.
- **A JSON file becomes tables** shows the [lists of a file](#lists-in-a-file-of-json) with their first rows, on the computer of the person and before anything
  leaves it. A list that is not ticked is taken out of the file. **Ask about it** puts the rest into the next message, for an agent that [takes files of people](#files-that-people-add-to-a-conversation). It needs the
  part `files`. The file may have 20 MB, and the area often allows less for a message.

**Look what is there** is for administrators. **Look now** asks the database for its tables or collections, with the account of the connection and nothing else: names, how many rows, and which lists
are in the documents. They choose up to 50 of them, and **Make a draft** gives a first description. Of a collection the program looks at up to 1,000 documents, and
says at each field what a person should know: "text in 12" when it is an amount in the others, "missing in 204" when some documents do not have it. A field whose name holds a point or
begins with `$` is named among the open points, because no question can ask for it. **Change the words** is for what the fields
are called and what they mean, and **Save as a file** gives `map-<connection>.json`, which Studio takes in on the [business map](business-map.md) of a project, as it takes the file of
[`nexgile-agents map draft`](command-line.md).

- **Nothing of a draft is kept,** and nobody can ask about it. Whoever leaves the page without the file loses it, and the page says so before.
- No model sees anything of it. Studio can [ask a model for the words](#draft-from-the-database).
- Each look stands in the record of the area as `connection.tables_looked_at`, with who it was, before the database hears of it. One runs at a time for each database, and the page waits at most 90 seconds for it.
- A database that [takes no questions](#why-dynamodb-takes-no-questions) has the page too. It says why.

## What the check says

[The check of a package](checks.md#questions-about-tables) finds what does not fit together before anything is approved: a number over a table
that nobody may ask, a table of which no role sees a row, a word with two meanings, a link by which nothing may be joined, two links that both say how the rows of a table lie in each other, and every mistake in a
formula or a condition.

## For developers

The format is in `packages/agent-spec/src/schema/questions.ts`, `numbers.ts` and `question-read.ts`. `packages/agent-spec/src/meanings` checks conditions and formulas against a table,
and gives their trees to whoever writes a query. No text of a package ever becomes a part of a query as it is written: a column stands there by the
name that the object gives for it, and a value is handed over beside the query.

`packages/agent-spec/src/asked` reads a query of a model: `askableOf` collects what can be asked, `patterns.ts` finds the examples that fit a question and the one that a query follows, `checkQuestion` holds a query against it and gives a tree
without a word of the model, and `periods.ts` works out days. `writeQuestion` in `packages/agent-ontology/src/questions` writes the query of each of the
nine databases from this tree. For MongoDB `writePipeline` beside it writes the steps, `guard.ts` has the lists of what may stand in them, and `way.ts` says in words how an answer was found.
`packages/agent-ontology/src/questions/answer.ts` works the same tree out row by row without SQL, for tables from files, and `asked-tests.ts` and `asked-documents.ts` in
`packages/agent-runtime/src/ontology-checks/__tests__` hold the others against it on every database. `packages/agent-spec/src/own-tables` reads what
people have written into the cells of a sheet, finds the lists in a file of JSON (`json.ts`), and holds the file of a package against its business object.
`apps/agent-runtime/src/table-desk` and `apps/agent-console/src/asking` are the page of the Console.
`packages/agent-spec/src/testing/question-attacks.ts` has the attacks that must never come through. Whoever adds a word to the language adds it to all of them.
