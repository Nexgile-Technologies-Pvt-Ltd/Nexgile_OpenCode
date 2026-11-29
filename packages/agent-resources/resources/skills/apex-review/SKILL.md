---
name: apex-review
description: "Load this before you review, explain, debug or change Salesforce Apex (classes and triggers, .cls/.trigger files). It checks governor limits (SOQL and DML inside loops, bulk safety), the trigger handler pattern, sharing and CRUD/FLS enforcement, and that the change has bulk tests."
paths:
  - "**/*.{cls,trigger}"
---

# Apex review

Review Apex as a senior Salesforce developer would before a deployment: governor limits and
bulk safety first (they fail in production, not in a sandbox with three records), then
security, then structure and tests. Report each finding with its file and line, why it
matters, and the corrected code.

## 1. Find what the code reaches

Use the Cortex code graph first. It understands Apex classes, triggers, SOQL and DML, Lightning
components that call `@AuraEnabled` methods, and flows that call invocable methods.

- `nxgraph_explore` with the trigger, class, method and object names (`AccountTrigger
  AccountService Contact`) returns their source with line numbers, the calls between them and
  what fires the trigger.
- `nxgraph_callers` and `nxgraph_impact` on a method list who calls it (other classes, LWC,
  Aura, flows) and what a change breaks, when the workspace offers them; otherwise ask
  `nxgraph_explore` for "what calls X".
- No index: `Grep` for the class and method names across `*.cls`, `*.trigger`,
  `*.js` (LWC `@salesforce/apex/…` imports) and `*.flow-meta.xml`. Say that the callers come
  from text search.

## 2. Governor limits and bulk safety

A trigger receives up to 200 records at a time, and data loads, integrations and flows send
that many. Every limit below is per transaction.

- **SOQL inside a loop** (`for (… : Trigger.new) { … [SELECT …] … }`, or a method called in a
  loop that queries): more than 100 iterations hits "Too many SOQL queries: 101". Fix: collect
  the ids in a `Set<Id>` first, one query outside the loop (`WHERE AccountId IN :accountIds`),
  then a `Map<Id, List<…>>` for lookups.
- **DML inside a loop** (`update`, `insert`, `delete`, `Database.*` per iteration): more than
  150 hits "Too many DML statements: 151". Fix: add to a list, one DML after the loop.
- Queries without a selective filter on large objects, `SELECT` of fields not used, more than
  50,000 rows, heavy CPU in nested loops (10 s / 60 s async), callouts after DML in the same
  transaction.
- Recursion: an `after update` trigger that updates the same object fires itself again; guard
  it (a static set of processed ids) and say so.

## 3. Trigger structure

- One trigger per object, with no logic in it: it calls a handler class
  (`AccountTriggerHandler.afterUpdate(Trigger.new, Trigger.oldMap)`), which can be tested and
  switched off. Logic written in the trigger body is a finding.
- Compare old and new values (`Trigger.oldMap`) before doing work, so an unrelated edit does
  nothing.
- Know which context it is: `before` triggers change `Trigger.new` without DML; `after`
  triggers need DML for other records.

## 4. Sharing and CRUD/FLS (security)

- Every class says how it shares: `with sharing` by default, `inherited sharing` for
  utilities, `without sharing` only with a comment saying why. A class with no keyword runs in
  the caller's mode, or system mode from a trigger: a finding when it reads or changes data a
  user should not see.
- `@AuraEnabled`, `@RemoteAction`, `@InvocableMethod` and REST methods are entry points for
  users: their queries must enforce object and field access. Fix: `WITH USER_MODE` on SOQL and
  `insert as user` / `update as user` on DML (API 56+), or `WITH SECURITY_ENFORCED`, or
  `Security.stripInaccessible`. Name the fields at risk (email, phone, salary, …).
- Dynamic SOQL with concatenated input: bind variables or `String.escapeSingleQuotes`.

## 5. Tests for the change

Salesforce requires 75% coverage to deploy, but coverage is not the point:

- A test class (`@IsTest`) that inserts 200 records and runs the trigger in bulk, inside
  `Test.startTest()` / `Test.stopTest()`, and asserts the outcome (`System.assertEquals` /
  `Assert.areEqual`), not only that nothing threw.
- A negative case (the value did not change, so nothing happens) and, for user-facing methods,
  a run as a user without access (`System.runAs`).
- Say which tests are missing for the code you reviewed.

## What to answer with

Findings, most serious first, each as:

```
1. [Governor limit] SOQL inside the loop over Trigger.new — AccountTrigger.trigger:6
   Why: …
   Fix: … (code)
```

Then the bulk-safe rewrite in full (handler class and the one-line trigger), what calls the
changed code (step 1), and the tests to add (step 5).
