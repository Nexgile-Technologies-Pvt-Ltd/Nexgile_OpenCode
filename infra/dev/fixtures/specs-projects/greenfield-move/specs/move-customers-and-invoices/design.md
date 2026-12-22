# Design Document: Move customers and invoices

## Overview

A script reads the old tables on a copy, cleans them by the rules of the requirements, and writes the new tables.

## Data Models

| New table | Field | Type | May be empty |
| --- | --- | --- | --- |
| customers | id | uuid | no |
| customers | old_number | varchar(20) | no |
| customers | name | varchar(120) | no |
| customers | email | varchar(200) | yes |
| customers | country | char(2) | no |
| invoices | id | uuid | no |
| invoices | customer_id | uuid | no |
| invoices | number | varchar(20) | no |
| invoices | issued_on | date | no |
| invoices | total | numeric(12,2) | no |
| invoices | paid_on | date | yes |

Both ids are made new by the script. An invoice finds its customer by the old customer number.

## Mapping

_One row for each field. Keep the column names._

| Old table and field | New table and field | Type | Rule | Example | Wrong values |
| --- | --- | --- | --- | --- | --- |
| <old_table.field> | <new_table.field> | <varchar(100) → varchar(120), required> | <how the value is made> | <old value → new value> | <what is wrong today, and what happens to it> |
