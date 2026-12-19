---
inclusion: manual
kind: system-design
scope: module
---
# Billing

Billing turns each account's usage into a monthly invoice and charges it, so that accounts pay for what they used.

## Responsibility

Billing makes one invoice per account and month, with tax by the account's country, and charges it to the card on file. It does not store cards: the payment provider does.

## Public interface

- `createInvoice(accountId, month, usage, country)` makes the month's invoice, numbered per month.
- `chargeInvoice(invoice, provider)` charges it, and tries a declined card twice more before the charge fails.

## Where it lives

_Links to its folders and main files in the repository._

## Used by

- Accounts, when an account closes and its last month is billed: [accounts.ts](/src/accounts/accounts.ts).
- Notifications, which email the invoice.

## Tests

_Where its tests live, and what they cover._
