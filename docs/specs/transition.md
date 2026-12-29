# Transition steps: old and new side by side

An old system and its new one often run side by side for months. "Where do I change a customer's address today?" then needs
one answer every day. The transition steps of a [parity plan](parity.md) are that answer (RPL-3): step by step, where people
use each feature, and which of the two systems owns each kind of record. They only write it down: nothing here switches
traffic or copies data. The hours of the change itself have a plan of their own: [switch-over.md](switch-over.md).

Open the parity plan and choose **Transition steps** (`…/specs/<KEY>/parity?plan=<id>&view=steps`).

## The table

The steps are the columns, in their order; the features of the old system are the rows, and the kinds of record stand below
them. Before the first step the old system has everything.

A step stores only what changes with it. What it does not say is as in the step before it, and stands there in lighter
letters. So a feature that moves in step 2 is in the new system from then on, without another click, and changing an earlier
step changes what holds in the later ones.

**A feature** is used in the **old** system, in the **new** one, in **both** (for the groups you name, such as "the pilot
shops"), or in **neither** once it was dropped. Features that only the new system has are not in the table: nobody asks where
they are used.

**A kind of record** ("Address", "Order") has one **owner**: the system where it is changed. Name the features that change it.
The other system has nothing of it, **reads** it at the owner, or gets **copies**; or what is changed there is **copied
back**, or copies go **both ways**. With copies, write how late one may be, and with copies back what holds when both sides
changed the same record.

**A step** has a name, a planned day and the real one, what must hold before it begins and before it is over, and the **way
back**. The last step with a real day is **today**.

When the project says [where its features are live](places.md), a step can be **only for** some of its countries, customers or
sites. Once such a step is over, the page of the places proposes the new states (RPL-7).

## What does not fit together

The page lists it above the table, and marks the cells:

| Problem | Why |
| --- | --- |
| Two owners | Both systems own the same kind of record in one step, so two different addresses are both right |
| Not copied back | People change a record in a system that does not own it, because a feature that changes it is used there, and nothing brings the change to the owner |
| Unclear copies | Copies are made, and nobody wrote how late one may be, or what holds after a conflict |
| No way back | Nobody wrote how to go back from the step |
| Wrong order | A step is planned before the one in front of it |

A problem is named once, in the step where it begins. Problems stop nobody from saving.

## Dates

When a planned day moves and later steps have one too, the page asks: move them by the same number of days, or leave them.
Nothing moves without an answer, and a step that is over never does.

## A spec from a step

**Make a spec from the copy rules** writes a spec with one requirement for each kind of record that is copied while the
step holds, also when an earlier step said so: the direction, the delay, and the rule for conflicts. What nobody wrote yet is
named as open. A step has one such spec. It is a start: changing the step later does not change the spec.

## Printing

**Print** makes the table without the rest of the page, with the names of the steps on top of each sheet and each cell's words
beside its colour. Choose A3 in landscape: 60 features with eight steps fit on two sheets.

## Asking the agent

"Who owns the address after step 2?" is answered from the plan, with the name of the step and its day (`list_parity` with
`steps`, [mcp.md](mcp.md#list_parity)). The agent changes nothing here.

## Who may do what

Everyone who reads the project reads the table. Editors, admins and owners of the project change it; a role on the old
project is not needed, because the table has names and never the words of a rule. A feature that is gone on the old side
stays in the table, marked, while a step or a kind of record names it.

Two people can fill different cells of one step at the same time. A step, a kind of record, or who owns one in a step, that
somebody changed while your dialog was open is not saved over: the page says so and keeps what you typed.

## Limits

30 steps and 100 kinds of record a plan, 500 features or records in one change, 2,000 features in the table (the page says
how many are left out). Deleting the plan deletes its steps. The kill switch is
[`specs.transition`](../runbooks/kill-switches.md#specstransition); while it is off the table can be read and printed.
