# billing-demo

A small fixture repository for the skill **Link design to code** (BRN-3.3): a billing module whose two main files
make and charge the monthly invoice, beside the accounts and notifications it works with. The fixture project
`specs-projects/brownfield-billing` has its **Billing** design document, which names those parts and links none of
them yet. The skill **What is left to build** (BRN-5) uses it too: the design of `specs-projects/brownfield-payments`
names five parts, of which this code builds two (the invoice and the charge with its retries), and sends no failed
payment email, makes no refund and renders no PDF.

- `src/billing/invoice.ts`: makes a month's invoice for an account, numbered per month.
- `src/billing/charges.ts`: charges an invoice to the card on file, retrying a declined card twice.
- `src/billing/tax.ts`: the tax rate of a country (a helper of `invoice.ts`).
- `src/billing/index.ts`: what other modules may use.
- `src/accounts/accounts.ts`: accounts, and closing one (which bills its last month).
- `src/notifications/email.ts`: sends an invoice by email.
- `test/billing/invoice.test.ts`: the invoice tests (stored as `.fixture`, so this repository's own `bun test` does not
  run them).
