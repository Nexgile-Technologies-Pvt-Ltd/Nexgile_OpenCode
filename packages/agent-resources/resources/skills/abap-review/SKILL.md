---
name: abap-review
description: "Load this before you review, explain, debug or change SAP ABAP code (reports, classes, function modules, .abap files). It finds SELECT statements inside loops, missing AUTHORITY-CHECKs, hard-coded clients and obsolete statements, and gives the modern ABAP fix for each."
paths:
  - "**/*.{abap,ABAP}"
---

# ABAP review

Review ABAP as a senior SAP developer would in a code review before transport to production:
security and data access first, then performance, then obsolete syntax. Report each finding
with its file and line, why it matters, and the corrected code.

## 1. Find what the code touches

Use the Cortex code graph first.

- `nxgraph_explore` with the report, class, method, function module and table names returns
  their source with line numbers and the calls between them. Treat what it returns as read.
- `nxgraph_callers` and `nxgraph_impact` on a method or function module list who calls it and
  what a change breaks, when the workspace offers them; otherwise ask `nxgraph_explore` for
  "what calls X".
- No index: `Grep` for the object's name (`CALL FUNCTION 'Z…'`, `SUBMIT z…`,
  `NEW zcl_…`) across the `*.abap` files. Say that the callers come from text search.

## 2. What to check

### Database access in loops (performance)

- `SELECT`, `SELECT SINGLE`, `UPDATE` or `MODIFY` on a database table inside `LOOP AT`,
  `DO`, `WHILE` or `SELECT … ENDSELECT`: one database round trip per row. Fix: read before
  the loop with one `SELECT … FOR ALL ENTRIES IN` (check the driver table is not empty first,
  or it reads the whole table), or a `JOIN`, into a sorted or hashed table, then `READ TABLE …
  WITH TABLE KEY` (or a table expression) inside the loop.
- `SELECT *` where a few fields are used: name the fields.
- Nested loops over two standard tables: a sorted / hashed table or `LOOP AT … WHERE` with a
  secondary key.

### Authorisation (security)

- A report or RFC-enabled function that reads or changes business data without an
  `AUTHORITY-CHECK OBJECT …` for the organisational units it filters on (sales organisation
  `V_VBAK_VKO` for sales documents, company code `F_BKPF_BUK` for accounting, plant, …), and
  without checking `sy-subrc` afterwards. Fix: the check at `AT SELECTION-SCREEN` or
  `START-OF-SELECTION`, with a message and `LEAVE` or `RETURN` when it fails. Say which
  authorisation object fits, and that the security team should confirm it.
- Dynamic SQL from user input (`WHERE (lv_where)`, dynamic table names) without
  `cl_abap_dyn_prg` escaping; `CALL 'SYSTEM'`, `OPEN DATASET` with user-given paths.

### Client handling

- `CLIENT SPECIFIED` with a literal client (`WHERE mandt = '100'`), or `USING CLIENT '…'`:
  it reads another client's data, or nothing, after a client copy. Fix: drop `CLIENT
  SPECIFIED` (the current client is used), or use `sy-mandt` if another client really is
  meant, and say why.
- Hard-coded company codes, sales organisations, user names or system IDs.

### Obsolete statements (ABAP 7.40+ has replacements)

| Obsolete | Use instead |
| --- | --- |
| `TABLES: <dbtab>` (outside a selection screen's needs) | local work areas |
| internal tables `WITH HEADER LINE`, `OCCURS n` | a table and a separate work area, or `FIELD-SYMBOLS` / `REFERENCE INTO` |
| `MOVE a TO b`, `COMPUTE`, `ADD … TO` | `b = a`, expressions |
| `READ TABLE … ` with `sy-subrc` checks everywhere | table expressions with `VALUE #( … OPTIONAL )` or `line_exists( )` |
| `CONCATENATE`, `WRITE … TO` for text | string templates `|…|` |
| `CALL FUNCTION 'POPUP_…'` style UI in background code | messages / exceptions |
| `FORM` / `PERFORM` | methods of a local class |

List obsolete statements together, after the serious findings: they are not urgent, but they
make the code harder to change.

### Correctness

- `sy-subrc` not checked after `SELECT SINGLE`, `READ TABLE`, `CALL FUNCTION`.
- A work area not cleared in a loop (`CLEAR` missing), so a row that is not found keeps the
  previous row's values (a `SELECT SINGLE` that fails leaves `wa_kna1` as it was).
- Currency and quantity fields without their reference fields; `COMMIT WORK` inside loops or
  in code called from an update task.

## 3. Show the fix

For the serious findings, show the corrected code. For a `SELECT` in a loop, give the whole
read-before-the-loop version. Keep the report's output identical unless the finding is a bug.

## What to answer with

Findings, most serious first, each as:

```
1. [Security] No AUTHORITY-CHECK for the sales organisation — zr_sales_report.abap:11
   Why: …
   Fix: … (code)
```

Then what calls the object (step 1) if the change touches its interface, and the tests a change
needs (ABAP Unit for the logic, and a run with a user who lacks the authorisation).
