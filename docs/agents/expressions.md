# Expressions in an agent package

An expression is a short formula in a file of a package. Conditions (`when`, `until`), the `check`, `limit` and `approval` of an action, and the rows of a decision table are expressions. This page is for the person who writes a rule and for the developer who evaluates one.

```expr
decimal(${input.amount}) > 500 and ${input.country} == "DE"
```

The code is `packages/agent-spec/src/expr`. The result is a value or an error with its place in the text, and never a guess. The same expression with the same values gives the same result in the Runtime, in Studio and in a test.

## Values from the case

Values stand inside `${ }`. Everything else stands around them.

| Reference | Is |
| --- | --- |
| `${input.<field>}` | A field of the input: of the workflow in a step, of the action in an action |
| `${steps.<id>.output}`, `${steps.<id>.output.<field>}` | The result of a step that is finished before |
| `${output.<field>}` | The answer of the business system. Only where a result is checked: `check` and `is_error` of an action, and the expectations of a test |
| `${item}`, `${item.<field>}`, `${index}` | Inside `each`: the item, and its place in the list from 0 |
| `${run.id}`, `${run.caseId}`, `${run.startedAt}` | The run, its case, and when it started |
| `${run.person.email}`, `${run.person.name}`, `${run.person.id}` | The person for whom the run works: whoever writes in a conversation, or has started the run in their own name. The Runtime takes them from its own list of people, never from what somebody writes. Empty (`is_missing`) in a run that the clock, an event or a program has started, and for a name or an address that the list does not have. Also in the call of a read or an action, where it [says who asks](package-format.md#the-person-in-an-action) |

A field of an object in an object is written with another point: `${input.customer.group}`. A list has no fields: `where`, `pick` and `sum` take the name of a field in quotes ([Lists](#lists)), and `each` goes through the items one by one. A reference inside quotes is an error, because it would stay as it is written.

## Values that you write

| Kind | Example |
| --- | --- |
| Text | `"DE"` or `'DE'`. A quote inside is `\"`, a backslash is `\\` |
| Whole number, number | `500`, `499.90`. No comma, no `1e5` |
| True or false | `true`, `false` |
| Date | `2027-03-31`, without quotes |
| Time | `2027-03-31T09:30:00+02:00`, always with its zone, or `Z` for UTC |

## Signs

| Sign | Does |
| --- | --- |
| `==` `!=` | The same, not the same. Capital letters count. `é` is the same as one or as two characters |
| `<` `<=` `>` `>=` | For numbers, amounts, dates and times. Texts have no order |
| `+` `-` `*` `/` | For numbers and amounts |
| `and` `or` `not` | From left to right: the right side is only looked at when the left side did not decide |

`and` next to `or` needs brackets: `(a or b) and c`. A comparison has two sides: write `a < b and b < c`.

## Functions

| Function | Does |
| --- | --- |
| `contains(text, part) or contains(list, value)` | True when the text holds the part, or the list holds the value. Capital letters count: write lower(…) around both when they should not. |
| `starts_with(text, part)` | True when the text begins with the part. |
| `ends_with(text, part)` | True when the text ends with the part. |
| `matches(text, "pattern")` | True when the pattern is found in the text. "^" and "$" stand for its start and its end: "^[A-Z]{2}[0-9]+$" fits the whole text. |
| `lower(text)` | The text in small letters, the same in every language. |
| `trim(text)` | The text without spaces and line ends at its start and its end. |
| `len(text) or len(list)` | The number of characters of a text, or of items of a list. |
| `number(text)` | The whole number that the text holds, for example number("42"). Everything else is an error, never 0. |
| `decimal(text)` | The number that the text holds, exactly: decimal("0.10"). Everything else is an error, never 0. |
| `round(number) or round(number, digits)` | Rounds to a whole number, or to 0 to 6 digits after the point. A half goes away from zero: round(0.125, 2) is 0.13. |
| `min(a, b, …) or min(list)` | The smallest of several numbers, amounts, dates or times, or of a list. |
| `max(a, b, …) or max(list)` | The largest of several numbers, amounts, dates or times, or of a list. |
| `days_between(start, end)` | How many days the end is after the start, by the calendar: below zero when it is before. A time counts as the day it falls on in the time zone of the workflow. |
| `minutes_between(start, end)` | How many minutes the end is after the start, each of them without its seconds: below zero when it is before. Hours are round(minutes_between(start, end) / 60, 2). |
| `today()` | The date on which the run started, in the time zone of the workflow. It stays the same when a run is continued on another day. |
| `where(list, "field", "==", value) or where(list, "==", value) or where(list, "field")` | The items whose field fits, in their order: where(${input.lines}, "amount", ">", 100). The sign is one of ==, !=, <, <=, > and >=. With the field alone: the items that have it. An item without the field never fits. |
| `sort(list), sort(list, "field") or sort(list, "field", "down")` | The items in the order of their value or of a field, the smallest first. With "down" the largest comes first: sort(${input.lines}, "amount", "down"). Those that are equal keep their order. Texts go by their letters, small and capital ones alike. |
| `first(list, count)` | The first items of the list, at most so many: first(sort(${input.lines}, "amount", "down"), 10). A shorter list stays as it is. |
| `unique(list) or unique(list, "field")` | Each value only once, or of the items with the same value in a field only the first one: unique(${input.lines}, "customerId"). |
| `pick(list, "field")` | What stands in this field of each item, as a list: max(pick(${input.lines}, "amount")). |
| `sum(list) or sum(list, "field")` | All numbers or amounts of a list together, exactly: sum(${input.lines}, "amount"). Amounts have to be in one currency. The sum of an empty list is 0. |
| `join(list, ", ")` | The texts of a list as one text, with this between them: join(pick(${input.lines}, "invoiceId"), ", "). An empty list gives an empty text. |
| `merge(list, other, "key") or merge(list, other, "key", "left")` | Two lists as one: items with the same key become one item with the fields of both. "all" keeps every item, also without a partner, and holds when nothing is written; "both" keeps only pairs; "left" keeps every item of the first list. The key is a field, "part = number" where the second list names it otherwise, or several with a comma between them. |
| `group(list, "field") or group(list, "field, field")` | The items with the same value in a field together: one item for each value, with this field and with the list "items". They stand in the order in which each value comes first. |
| `group_sum(list, "field", "amount") or group_sum(list, "field, field", "amount, tax")` | The sum of a field for each value of another one, exactly: one item for each value, with this field and the sums under their names. Amounts with a currency beside them need this field among the keys. |
| `chunk(list, count)` | The list cut into lists with at most so many items, for a system that takes 100 at a time: chunk(${input.lines}, 100). The last one can be shorter. |
| `flatten(list) or flatten(list, "field")` | A list of lists as one list. With a field: all items of the lists that stand in this field, flatten(${input.orders}, "lines"). |
| `keys(object)` | The names of the fields of an object that have a value, in the order of the alphabet. |
| `values(object)` | What stands in the fields of an object, in the same order as keys(object) has their names. Fields without a value are left out. |
| `share_out(list, amount, "part"), share_out(list, amount, "part", "share") or share_out(list, amount, "part", "share", 0)` | The items of a list, each with its part of an amount in a new field: share_out(${input.centres}, ${input.total}, "amount"). With the name of a field at the end, each part is as large as that field says, such as a percentage, an area or a price. All parts together are exactly the amount, to the last cent. A number at the end says how many digits a part has after the point, 0 for pieces. Without it, they are those of the currency, or 2. |
| `in_parts(amount, count) or in_parts(amount, count, 0)` | An amount in so many equal parts, as a list: in_parts(100, 3) is 33.34, 33.33 and 33.33. All parts together are exactly the amount, and the first ones get the cents that are left. A number at the end says how many digits a part has after the point, 0 for pieces: in_parts(100, 3, 0) is 34, 33 and 33. |
| `date_add(date, count, "days") or date_add(date, count, "working_days", holidays)` | The date or time so much later, or earlier with a count below zero. The unit is one of years, months, weeks, days, working_days, hours and minutes: date_add(${input.invoiceDate}, 1, "months"). Where a month is shorter, it is its last day. Working days are Monday to Friday without the dates of the list of holidays. |
| `working_days_between(start, end) or working_days_between(start, end, holidays)` | How many working days the end is after the start: from Friday to Monday it is 1. Working days are Monday to Friday without the dates of the list of holidays. Below zero when the end is before. |
| `month_start(date)` | The first day of the month in which this date is. |
| `month_end(date)` | The last day of the month in which this date is: month_end(2028-02-10) is 2028-02-29. |
| `format_date(date, "dd.MM.yyyy") or format_date(time, "dd.MM.yyyy HH:mm", "Europe/Berlin", "de")` | The date or time as a text with this pattern. Behind it a time zone, a language or both can stand. Without them it is the time zone of the workflow, and English for the names of months and days. |
| `parse_date(text, "dd.MM.yyyy") or parse_date(text, "dd.MM.yyyy HH:mm", "Europe/Berlin", "de")` | The date that the text holds, written with this pattern. With hours in the pattern it is a time, by the clock of the time zone, or of the workflow without one. Everything else is an error with its place, and never another day. |
| `is_right_number(text, "iban")` | True when the text is such a number, its form is right and its check digits fit. The kinds are "iban", "bic", "routing-number", "vat-id", "gtin". Spaces, dots and small letters do not matter. Whose number it is, nobody can see in it. |
| `hash(text) or hash(text, "name of a key") or hash(text, "name of a key", "base64")` | The SHA-256 of the text as 64 hexadecimal digits: the same for the same text, and nobody can read the text out of it. With a name, the HMAC with this hash key of the area, for a signature. Only a step "data" can use a key. |
| `base64_encode(text)` | The text in base64, as some systems want it: base64_encode("a:b") is "YTpi". |
| `base64_decode(text)` | The text that stands in base64. Something that is no base64 or no text is an error. |
| `url_encode(text)` | The text as it can stand in an address: url_encode("a b&c") is "a%20b%26c". |
| `url_decode(text)` | The text that stands in a part of an address: url_decode("a%20b") is "a b". A "+" stays one. |
| `parse_json(text)` | The value that stands in a text of JSON. A number with digits after the point becomes a text such as "12.50", as amounts are. Say its shape with "schema" in a step "data", so that later steps can use its fields. A text that is no JSON is an error with its line. |
| `parse_csv(text, "part, price: decimal") or parse_csv(text, "part, price: decimal", ";", "de")` | The rows of a table that is written as CSV. The first line of the text has the headings. Each column has its name, " = " and its heading where that is another one, and its type: text, whole, decimal, date, time or boolean, with "?" where a cell may be empty. Behind it the sign between the cells, and the language of the numbers. |
| `to_csv(list, "part, price") or to_csv(list, "part = Part number, price", ";", "de")` | The items of a list as a table in CSV, with these fields as columns and a first line with the headings. Behind it the sign between the cells, and the language in which numbers are written: with a language the table is for people, and a text that a table program would take for a formula gets an apostrophe in front. An empty field is an empty cell. |
| `to_short_table(list)` | A list or an object in a short form for a model: the names of the fields stand there once, and each entry is one line, as in orders[2]{id,total}. It is the open form TOON. An agent gets its lists like this by itself when its file says "lists". |
| `parse_short_table(text)` | The value that stands in a text of the short form that to_short_table writes. A number with digits after the point becomes a text such as "12.50", as amounts are. Say its shape with "schema" in a step "data", so that later steps can use its fields. A text that is not written like this is an error that names the line. |
| `format_number(number, "de") or format_number(number, "de", 2)` | The number or amount as people write it in this language: format_number(1234.5, "de", 2) is "1.234,50". With digits it is rounded to so many after the point, and without them it keeps its own. |
| `parse_number(text, "de")` | The exact number that people wrote in this language: parse_number("1.234,50", "de") is 1234.50. Everything else is an error, and never another number. |
| `write_as(text, "K-0000000")` | The number of a customer or an order as your system writes it, where each 0 is the place of a digit: write_as("k 4711", "K-0000000") is "K-0004711", and so is write_as("4711", "K-0000000"). Other letters or too many digits are an error, and never another number. |
| `one_of(value, a, b, …)` | True when the value is one of those that follow: one_of(${input.country}, "DE", "AT"). |
| `is_missing(${input.field})` | True when there is no value: the field is not there or is null, or its step was skipped. An empty text is a value. |

[Reshape data](reshape-data.md) has an example with its result for each function from `merge` to `write_as`, and the letters of a pattern for days.

A pattern of `matches` may hold characters, `.`, `[a-z]`, `[^a-z]`, `\d \D \w \W \s \S \t \n \r`, `( )`, `|`, `*`, `+`, `?`, `{2}`, `{2,}`, `{2,5}`, `^` and `$`. It cannot point back to a bracket or look around, and it is written in the package and never taken from a value. Its time grows with the length of the text and not faster, whatever the pattern is. A text above 10,000 characters is an error.

## Lists

`where`, `sort`, `first`, `unique`, `pick`, `sum` and `join` go through a whole list at once. They fit into each other, and the list itself stays as it is:

```expr
sum(where(${input.lines}, "customerId", "==", "C-7"), "amount") > 500
```

- The name of a field stands in quotes and is written in the package, never taken from a value. A field inside a field is written with a point: `"customer.country"`. The check knows the fields of the items, so a name that is not there is an error.
- **Two conditions** are two times `where`: `where(where(${input.lines}, "amount", ">", 100), "customerId", "==", "C-7")`.
- **An item without the field** never fits a `where`, not even with `!=`. `sort`, `unique`, `pick` and `sum` stop the run at such an item, and the check says so before. Take the items that have it first: `sum(where(${input.lines}, "discount"), "discount")`.
- **The first ten** are `first(sort(${input.lines}, "amount", "down"), 10)`. Items with the same value keep their order.
- **Amounts** are added exactly and only in one currency. When each item names its own currency, take those of one currency first: `sum(where(${input.lines}, "currency", "==", "EUR"), "total")`. The check then knows that the sum is in EUR.
- **An empty list** has the sum 0, and `join` makes an empty text of it. When only the items know the currency, nobody knows that of an empty list, and the sum stops the run. The check warns about it.
- **Texts** are put in order by their letters, small and capital ones alike, and in the same way on every machine. Letters with an accent come after `z`.
- A list out of these functions is a value like any other. Name it in the `expressions` of a rule, and a step `each` goes through the output of that rule.

## Types do not change by themselves

`"5" > 3` is an error when the package is checked. Write what you mean:

```expr
decimal("5") > 3
```

A whole number may stand where a number is expected. Nothing else is converted. If a schema names the possible texts of a field (`enum`), a comparison with another text is an error too, because it would never be true.

## Money

- An amount is a text in JSON (`"612.40"`), so that no digit is lost. A JSON number is refused. `decimal(…)` reads it exactly. `0.1 + 0.2 == 0.3` is true.
- Up to 40 digits before and 30 after the point are exact. A longer number is an error.
- `5.000` is five, and not five thousand as in half of Europe. Beside an amount of money the check warns about it (`like_thousands`), also in a limit, a budget and a row of a table. `5000.00` and `5.0000` are clear. `0.125` is too, and so are the currencies with three digits after the point, such as KWD.
- `10 / 3` has no end. It can be compared and calculated with, but as a result it is an error: write `round(10 / 3, 2)`.
- `round` works as on an invoice: a half goes away from zero.
- When the schema says the currency of a field (`currency`, or `currency_field` for a field beside it), an amount cannot be compared with or added to one in another currency. Nothing is converted. An amount in EUR may be compared with a plain number: `${input.total} > 500`. The number then counts as an amount in EUR, also in the result: `min(${input.total}, 500)` is an amount in EUR, whichever of the two it is. If only the run knows the currency, compare it first: `${input.currency} == "EUR" and decimal(${input.total}) > 500`.

## A value that is missing

A field that is not there, a field that is `null` and the result of a step that was skipped are missing. Using one stops the run with an error. Ask first:

```expr
not is_missing(${input.limit}) and ${input.limit} > 500
```

The check warns about a value that may be missing and that nobody asked about. What may be missing:

- A field that its schema does not name under `required`, or that has `nullable: true`.
- The result of a step that may be skipped or may fail, and the result of a read that finds nothing: one row of a database, one record of ServiceNow, or an `output` with `nullable: true`. Ask `is_missing(${steps.look.output})`. In the `check` of an action, ask `not is_missing(${output}) and …`: without it nobody can say that the action did not happen.
- An item of a list whose items have `nullable: true`: `is_missing(${item})` inside `each`. `contains` and `where` pass over such an item. `min`, `max`, `sum`, `sort`, `unique` and `join` have no result then.
- The smallest and the largest of an empty list. Ask `len(${input.prices}) > 0 and max(${input.prices}) > 500`, or write `minItems: 1` into the schema.
- The currency of an amount with `currency_field`. The amount cannot be read without it, also when a step has handed it on. Hand the field with the currency on beside it, under any name: `output: { total: "${item.sum}", money: "${item.currency}" }`.
- A field inside a group or a list that a step hands on as a whole, when the one who gets it needs that field.

A question in a `when` counts for the whole step or branch behind it: with `when: not is_missing(${steps.look.output.address})`, the step may use the address in its `with`. When the run ends where the value is missing, the steps behind need no question: a branch with `is_missing(${steps.look.output})` and a step `end` in it, or a step `end` with this `when`. An empty text is not missing.

## Days

`today()` is the day on which the run started, in the time zone of the workflow. It is the same when a run is continued a week later. `days_between` counts days of the calendar, also when a day has 23 or 25 hours.

```expr
days_between(${input.invoiceDate}, today()) <= 30
```

## Texts with values

A `question`, a `message`, the `key` of an action and the values of `with` are not expressions. They are texts and values in which references are filled in. Nothing is calculated in them.

- `"Refund for ${input.invoiceId}"` is a text with the value in it. A list or an object cannot stand in a text.
- A text that is only one reference is that value, with its type: `amount: ${steps.read-letter.output.amount}` is an amount.
- A field that is only one reference is left out when the value is missing, and so is a `null` inside a group that is handed on as a whole. It is `null` where the field is needed and may be null (`nullable: true`). In a longer text, in a list, and where the field is needed and may not be null, a missing value stops the run.
- In a list that is written with exact and whole numbers, such as `["${input.price}", 2]`, the whole ones become texts too, as an amount is one in JSON: `["12.50", "2"]`.
- When the schema of a value says a larger `maxLength` or `maxItems` than the schema of the one who takes it, the check warns (`may_be_too_long`): short values fit, and the first long one stops the run. It says so too for a list with more items than the `max` of its `each`. When the value comes from an agent, write the smaller number into the `output` of the agent, because then its model has to keep to it.
- What stands in a value is never read as a reference again, so a letter of a customer with `${input.amount}` in it changes nothing.
- Only `${…}` is a reference. `{{input.letter}}`, `{input.letter}`, `$input.letter` and a bare `input.letter`, as other tools write it, stay in the text as they are. The check warns about them and shows the reference (`other_notation`).
- Nothing is filled into a `title`, a `description`, the `label` of a field in a form, and what an agent is told in `role`, `instructions` and its skills. The check warns about a reference there (`NOT_FILLED_IN`). An agent gets its whole input beside its instructions, so name the field: "the letter in the field `letter`". Who approves an action sees each field of its input below the title.

## Decision tables

A row of a table says for each input a value, a list of values, a range, or an expression of its own: `{ expr: "contains(${input.tags}, 'vip')" }`. All conditions of a row have to be true. `fits` says what happens when several rows fit ([all ways](decision-tables.md#when-several-rows-fit)). With `fits: one`, two rows that fit are an error with the names of both. The result says which row decided, or each row that had a part in a list, a sum or a count and what it gave. An input that is missing is an error, also when another row would fit. The format of the file is in [the package format](package-format.md#rules), and the page on which people change a table is in [Decision tables in Studio](decision-tables.md).

A table can also say what is different for a region, a customer or a plan ([variants](decision-tables.md#variants-for-a-region-a-customer-or-a-plan)). A field of the input chooses the variant, and its rows and the rows of the table are then one table.

The check of a package also looks at the rows together ([Decision tables](checks.md#decision-tables)): two rows that fit the same case, cases that no row fits, and rows that never decide anything. It is exact, also at the edges:

- An amount has up to six digits after the point. Between `at_most: "4999.99"` and `at_least: "5000.00"` lies 4999.995, and no row fits it. Write `less: "5000.00"` for the first one, so that both rows name the same number.
- A text without `enum` can be anything. A table that names some countries has a gap until a row takes all others, such as `country: { expr: "not one_of(${input.country}, 'DE', 'AT')" }`, or until `otherwise` says what happens then.
- An input that may be missing is its own case as soon as one row asks for it: `amount: { expr: "is_missing(${input.amount})" }`. The other rows need the question too, `not is_missing(${input.amount}) and ${input.amount} < 100`, because a row that looks at a missing value is an error. The row that the check proposes for a gap has it already. What the row gives may then use the value, such as `then: { words: "They say ${input.note}" }` behind `not is_missing(${input.note})`.
- A field that its group names under `required` is missing exactly when the whole group is. So `is_missing(${input.customer.id})` says that there is no customer, and no row is needed for a customer whose required fields are missing.
- An expression that compares one input with fixed values is judged like a cell. One that calculates is not, and its row is taken as one that may fit.

## What a step knows

A step knows the input of the workflow and the results of the steps that are always finished before it: those in its `after`, or the step above it when there is no `after`, and the ones before those.

- A step with a `when`, a step with `on_failure: continue` and a step in a branch of `choose` may have no result. Using it gives a warning until you ask with `is_missing`, in the expression itself or in the `when` around it.
- A `choose` and a `parallel` have no result of their own. What the steps in their branches found out is known after them, each under the id of its step.
- When all other branches of `choose` end the run, the steps of the last one are always there after it.
- The branches of `parallel` do not know each other. After it, the steps of all branches are known.
- What happens inside `each` and `repeat` is known outside only through the `output` of that step.
- The steps of `on_failure` do not know the step that failed. In the `on_failure` of the whole workflow every step may be missing.
- The `output` of the workflow is written when the run is over, also when an `end` ended it in the middle. Then only the steps are sure that this `end` had to wait for. An `each` or a `repeat` with an `end` inside has no result then. The workflow that started this one hears the same: the field may be missing.

## Limits

An expression has at most 2,000 characters and brackets nested 50 deep.

A step can hand on what the step before it gave. When it does so twice, `{ last: "${steps.a.output}", all: "${steps.a.output}" }`, its own result is twice as large, and after 17 such steps it can be larger than a whole file can be. The check refuses this (`too_many_values`). Hand on the fields that a later step uses.

The check cannot know how long the texts and lists of a real case are. So a value of a run may have [at most 20 million characters](interpreter.md#how-much-a-run-may-hold), written as JSON. A longer one is not made: the expression fails with `value_too_large`.

## For developers

```ts
import { checkExpression, evaluateCondition } from '@nexgile/agent-spec/expr'

const input = { kind: 'object', fields: { amount: { type: { kind: 'text' } } } } as const
const { expression, errors, warnings, references } = checkExpression('decimal(${input.amount}) > 500', { input }, { result: 'boolean' })
if (expression) evaluateCondition(expression, { input: { amount: '612.40' } }) // { ok: true, value: true }
```

- `checkExpression` never throws. Each error has a `code`, a sentence and its place (`from`, `to`). `references` names every reference with its type.
- `evaluate` and `evaluateCondition` take only an expression that was checked, and never throw. They look at no clock and no network. A message never holds the value of a field, because it may be about a person.
- An exact number and an amount are text in the result (`"5.00"`), and a whole number is a number. For an amount the result also has its `currency`.
- `fittingRows` gives the rows of a decision table that fit a case, and `decide` the one row that decides. `evaluateRule` of `@nexgile/agent-spec/tables` makes the result out of them, in all ways of `fits`.
- `checkTable` of `@nexgile/agent-spec/tables` gives the overlaps, gaps and rows that are never reached, each gap with the conditions of a row that would close it and one case as an example. It works without a clock and with a budget of steps, so the same table has the same answer everywhere: `isFinished` is false when a table is too tangled to be judged completely.
- `packages/agent-spec/src/expr/__tests__/cases.json` lists expressions with their results. Bun, Node.js and Chromium run the same list, and another implementation has to give the same.

Two folders use the expressions for a whole package:

```ts
import { checkExpressions, checkPlace, placesOf } from '@nexgile/agent-spec/places'
import { checkRule, evaluateRule } from '@nexgile/agent-spec/tables'
```

- `placesOf(package)` lists every place that holds an expression or a text with references: its file, its path in the file, the types that are known there and what the place needs. `checkPlace` checks one of them and gives what `evaluate`, `evaluateTemplate` or `evaluateValue` take. `placesOfWorkflow`, `placesOfAction` and `placesOfRead` do it for one part.
- `checkExpressions(package)` gives all errors and warnings, those of the rules too. `checkPackage` of `@nexgile/agent-spec/check` puts them beside everything else that can be wrong with a package: [Findings](checks.md).
- `checkRule` checks a rule, and `evaluateRule` decides a case with it. The result is the whole output with the `row` that decided, or one of the codes `input`, `output`, `expression`, `no_row`, `several_rows` and `needs_person`.
