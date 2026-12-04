# Plans and billing in Cloud

This page is for Nexgile Cloud and Specs, and for the owners of an organisation. It says what a plan is, how its
limits work, how to change plans, where invoices are, and what happens when a payment fails.

> **Not available yet.** Paying for a plan in the app is not turned on. Every organisation is on the plan Nexgile gave
> it (the default plan, unless we agreed another with you), and the **Billing** page says "Billing for this
> organisation is managed by Nexgile." Plans, limits and the usage page work as described below; choosing and paying
> for a plan works once billing is on.

**Screens on this page:** the organisation's **Settings > Usage and plan** and **Settings > Billing**.

## Plans and limits

Every organisation has a plan. A plan sets limits, such as how many workspaces it can have, how many run at once, how
many members it can have and how much storage it uses. Some limits count over a month: runner time, the estimated cost
of the organisation's shared AI connections, and Specs agent jobs.

**Settings > Usage and plan** shows everyone the plan, each limit ("No limit" when there is none) and when the monthly
ones start again. Owners and admins also see how much is used.

When a limit is near or reached:

1. At **80%** and at **100%** of a monthly limit, owners and admins get a notification.
2. From **100%**, no workspace starts or wakes. Running ones keep running.
3. A little past the limit, a final notice says when running workspaces stop: 10 minutes later, so a turn in progress
   can finish.
4. Nothing is deleted because of a limit. A higher limit, or the next month, lets workspaces start again.

## Changing your plan

Owners manage the plan on **Settings > Billing**:

- **Choose a plan** lists the plans with their price and main limits. Choosing one opens the payment provider's
  checkout. When you come back, the page waits up to 30 seconds for the payment to be confirmed, then shows the new
  plan.
- A plan without a button cannot be bought here: contact us to change to it.
- When Nexgile manages your organisation's billing, the page says so and has no buttons.

A new plan's limits apply at once.

## Invoices and payment details

**Manage billing** opens the payment provider's own page, where owners change the payment method, see and download
invoices, or cancel. Your card details stay with the payment provider: Nexgile never sees them.

**Billing email** on the same page sets where invoices and payment notices go.

## When a payment fails

1. The **Billing** page says so, with **Update payment method**, and every owner gets a notification and an email.
2. The plan stays for **7 days**. Owners get a reminder 2 days before that ends.
3. If the payment still fails, the organisation moves to the default plan. Nothing is deleted, but the default plan's
   limits apply: for example, workspaces past its count cannot start.
4. Paying again later puts the plan back.

## Cancelling

**Manage billing** > cancel. The plan stays until the end of the period you paid for, then the organisation moves to
the default plan. Nothing is deleted. To delete the organisation and its data as well, see
[Organisations](./cloud-admin.md#exporting-and-deleting).

## When something goes wrong

| What you see | What to do |
|---|---|
| "Your plan's limit has been reached." | **Settings > Usage and plan** shows which. Stop a workspace, wait for the month to start again, or change the plan. |
| The new plan does not show after paying | Reload the page a minute later. If it still does not show, write to support with the time you paid. |
| A plan already exists when you choose another | Change plans in **Manage billing**; the page takes you there. |
| You cannot see **Billing** | Only owners manage billing. |

Questions about an invoice: [Get help with Cloud](./cloud-help.md).
