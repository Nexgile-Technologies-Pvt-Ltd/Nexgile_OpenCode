# Personal data in uploaded files

What the personal data finder looks for, how often it is right, and what it cannot do. The finder is
`packages/shared/src/personal-data/` (DSI-6). It runs on our own servers and in the browser: no text goes to another
service or to a model.

**It does not find everything.** It finds values with a clear shape and columns with a clear heading. A name or a
street address in a sentence is not looked for at all
([ADR 0020](../adr/0020-personal-data-names.md) has the measurements behind this). A file without a finding can still
hold personal data: whoever adds it stays responsible for what is in it.

## What it looks for

| Kind | In a sentence | In a column of a table |
| --- | --- | --- |
| Names of people | No | Under a heading such as First name, Vorname or Prénom. Under Name, Customer or Owner only when the values look like a first name and a surname and the table has another personal column. |
| Email addresses | Yes, except the domains kept for examples (`example.com`, `.test`), shared mailboxes (`support@`, `info@`) and logins in web addresses | Yes, under any heading |
| Telephone numbers | With their country (`+49`, `0049`), in the American form, or behind a word such as Tel. or Phone | With their country under any heading; every other form under Phone, Telefon, Mobile and the like |
| Street addresses | No | Under a heading such as Address or Straße, when the values hold a street and a number |
| Dates of birth | Behind words such as born on, date of birth, geboren am or née le | Under a heading such as Date of birth or Geburtsdatum |
| Bank accounts (IBAN) | Yes: the country's length and the check digits must be right | Yes, under any heading |
| Payment cards | Yes: the network, the length and the check digit must be right | Yes, under any heading |
| National numbers | Yes, by the country's own rule. A number whose shape many others have (tax ID, PESEL, BSN) only behind its word | Under any heading for the clear shapes, under their heading for the others |
| Public IP addresses | Yes, except private networks, the ranges kept for guides, networks, versions and sections | Under a heading such as IP or Client IP |

National numbers: Germany (tax ID, pension insurance number), Austria, Switzerland (AHV), France (NIR), the
Netherlands (BSN), Belgium, Italy (codice fiscale), Spain (DNI, NIE), Poland (PESEL), Sweden, the United Kingdom
(national insurance number), the United States (social security number), Brazil (CPF) and India (Aadhaar).

Spaces and dashes inside numbers are allowed.

## Columns

A column is judged by its heading and a sample of up to 500 values, then counted in full, so the finding is one line:
"Column C: 2,998 of 3,000 look like email addresses". A finding holds the kind, the counts, the sheet, the column and
the first 20 lines, never a value.

## How often it is right

Measured on made-up values and on values that only look alike, 300 of each for every kind
(`bun scripts/personal-data/rates.ts`; the same set every time). Real files are less tidy than made-up ones, so expect
lower rates there.

<!-- rates -->
| Kind | Found of 300 made-up examples | Wrong findings in 300 near misses |
| --- | --- | --- |
| columns of names | 100 % | 0 % |
| email addresses | 100 % | 0 % |
| telephone numbers | 100 % | 0 % |
| columns of street addresses | 100 % | 0 % |
| dates of birth | 100 % | 0 % |
| bank account numbers (IBAN) | 100 % | 0 % |
| payment card numbers | 100 % | 0 % |
| national numbers | 100 % | 0 % |
| public IP addresses | 100 % | 0 % |
<!-- /rates -->

Of the documents in this repository (guides, records and descriptions), fewer than 1 in 100 have a finding.
`scripts/__tests__/personal-data-rates.test.ts` runs with the unit tests and each night. It fails when a kind is found
in fewer than 95 % of its examples, when more than 2 % of the look-alikes are marked, or when this table is out of
date. After a change to the finder, write the table again: `bun scripts/personal-data/rates.ts --write`.

## Speed

The time grows with the length of the text only. The longest text a knowledge file may have (2,000,000 characters)
takes less than a second on one core (`packages/shared/src/personal-data/__tests__/speed.test.ts` holds this for
texts made to be slow).
