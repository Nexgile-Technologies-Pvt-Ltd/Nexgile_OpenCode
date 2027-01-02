---
name: plsql-review
description: "Load this before you review, explain, debug or change PL/SQL, or SQL for an Oracle database (packages, procedures, triggers, .pks/.pkb/.sql/.pls files). Leave it for PostgreSQL, MySQL, SQLite or SQL Server. It checks dynamic SQL and missing bind variables (SQL injection), exception handlers that swallow errors, commits inside loops and row-by-row processing, and suggests set-based rewrites."
paths:
  - "**/*.{pks,pkb,sql,pls}"
---

# PL/SQL review

Review PL/SQL the way a senior Oracle developer would before it reaches production: security
first, then correctness, then speed. Report each finding with its file and line, why it
matters, and the fix.

## 1. Find what calls the code

Use the code graph before you judge a change's reach.

- `nxgraph_explore` with the package, procedure and table names returns their source with
  line numbers and the calls between them. Treat what it returns as already read.
- `nxgraph_callers` and `nxgraph_impact` on a procedure list who calls it and what a change
  breaks, when the workspace offers them; otherwise ask `nxgraph_explore` for "what calls X".
- No index: `Grep` for the package and procedure names (`billing_pkg.apply_late_fees`)
  across `*.sql`, `*.pkb`, `*.pks` and the application code that calls the database. Say that
  the callers come from text search.

A specification (`.pks`) change breaks every caller; a body (`.pkb`) change does not change
signatures but changes behaviour for all of them.

## 2. What to check

Check every item. Most real defects are in the first three.

### Dynamic SQL and bind variables (security)

- `EXECUTE IMMEDIATE`, `DBMS_SQL` and `OPEN … FOR <string>` with a value concatenated into the
  text (`'… WHERE name = ''' || p_name || ''''`) are SQL injection, whatever the value's
  source. Fix: static SQL when the statement's shape is fixed; otherwise placeholders with
  `USING` (`EXECUTE IMMEDIATE v_sql INTO v_total USING p_name`). An identifier that must be
  dynamic (a table or column name) goes through `DBMS_ASSERT.SIMPLE_SQL_NAME` /
  `ENQUOTE_NAME`, never raw.
- Concatenated literals also defeat the shared pool: every distinct value is a hard parse.
  Say so; it is the performance half of the same finding.

### Errors swallowed

- `WHEN OTHERS THEN NULL`, `WHEN OTHERS THEN RETURN <default>`, and a handler that only logs:
  the caller believes the work succeeded. Fix: handle the exceptions you expect by name
  (`NO_DATA_FOUND`, `DUP_VAL_ON_INDEX`), and re-raise the rest (`RAISE;`) after logging, or
  let them propagate. Preserve the error stack (`DBMS_UTILITY.FORMAT_ERROR_BACKTRACE`) in logs.

### Transactions

- `COMMIT` (or `ROLLBACK`) inside a loop: a failure part-way leaves the data half changed,
  restart is unsafe, and it is slow (redo and log file syncs per row). Fix: one transaction,
  committed by the caller; if the volume really requires batches, make each batch restartable
  and say how.
- `COMMIT` inside a procedure that others call takes the transaction away from the caller.
  Autonomous transactions (`PRAGMA AUTONOMOUS_TRANSACTION`) only for logging.

### Row by row ("slow by slow")

- A cursor `FOR` loop that `UPDATE`s, `INSERT`s or `DELETE`s one row per iteration is almost
  always one set-based statement: write it (`UPDATE … SET … WHERE <the cursor's condition>`,
  `MERGE`, `INSERT … SELECT`).
- When the loop cannot go (per-row logic in PL/SQL), use `BULK COLLECT … LIMIT` and `FORALL`
  with `SAVE EXCEPTIONS`.

### Correctness

- Re-running the job: does it apply the change twice (a fee charged again, a row inserted
  again)? Look for a flag the `WHERE` clause should check.
- `NULL` comparisons (`= NULL`, `!=` on nullable columns), implicit conversions
  (`date_col = '01-01-2024'`, `varchar_col = 123`), `SELECT INTO` without
  `NO_DATA_FOUND` / `TOO_MANY_ROWS` handling, `SYSDATE` arithmetic and time zones.
- Cursors left open on an error path; `%ROWCOUNT` read after another statement.

### Smaller things

- `SELECT *` in code, missing `%TYPE` / `%ROWTYPE` anchoring, hard-coded schema names,
  magic numbers, `DBMS_OUTPUT` as error handling.

## 3. Suggest the rewrite

For each serious finding, show the corrected code, not only the advice. For a row-by-row loop,
give the set-based statement in full and say what it changes (one transaction, one statement,
the same rows). Keep behaviour the same unless the finding is a bug, and say when it is.

## What to answer with

A list of findings, most serious first:

```
1. [Security] Dynamic SQL with a concatenated value — billing_pkg.pkb:10
   Why: …
   Fix: … (code)
```

Then the callers you found (step 1) when the change touches a specification, and the tests a
change needs (a test with a name containing a quote, a re-run that must not double charge).
