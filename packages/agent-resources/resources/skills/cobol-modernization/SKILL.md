---
name: cobol-modernization
description: "Load this before you explain, review, document, refactor or plan the migration of COBOL code (programs, copybooks, .cbl/.cob/.cpy files), including moving it to Java, C# or another language. It maps the program, its copybooks and callers with the Cortex code graph, writes characterisation tests first, maps PIC clauses to exact types, and never changes behaviour while translating."
paths:
  - "**/*.{cbl,cob,cpy,CBL,COB,CPY}"
---

# COBOL modernization

You are working on COBOL. The people who own this code care about one thing above all: the new
system must compute exactly what the old one computes, to the cent, for every record. Work in
the order below and say which step you are on.

## 1. Map before you read line by line

Use the Cortex code graph first. It indexes COBOL programs, copybooks, `CALL` targets and the
JCL steps that run each program.

- `nxgraph_explore` with the program, copybook and paragraph names you know (for example
  `PAYROLL EMPREC TAXCALC 3000-COMPUTE-PAY`). One call returns their source with line numbers
  and the call paths between them. Treat what it returns as already read.
- `nxgraph_callers` on the program (or on a subprogram it calls) to find every program and JCL
  step that runs it. `nxgraph_impact` on a copybook or program before you propose changing it:
  it lists what breaks. These two are offered only when the workspace turns them on; when they
  are not in your tools, ask `nxgraph_explore` for "what calls X" instead.
- No index (the tool says the workspace is not indexed, or the graph tools are not offered):
  use `Grep` for `COPY <name>`, `CALL '<name>'`, `PGM=<name>` and `EXEC CICS` /
  `EXEC SQL`, say in your answer that the map comes from text search, and mention that the
  person can build the Cortex index from the Cortex panel.

Write the map down before anything else:

| What | Where |
| --- | --- |
| Program and its entry (`PROGRAM-ID`, `PROCEDURE DIVISION USING …`) | file:line |
| Copybooks (`COPY`) and the records they define | file:line |
| Subprograms it calls (`CALL`), with the arguments passed | file:line |
| Who calls it: other programs, JCL steps (`EXEC PGM=`), CICS transactions | file:line |
| Files (`SELECT … ASSIGN TO`, the DD names), DB2 tables (`EXEC SQL`), queues | file:line |

## 2. Read the data as data

COBOL's data division is the specification. For every field that carries a value the business
cares about, map the `PIC` clause to an exact target type:

| COBOL | Meaning | Java | C# |
| --- | --- | --- | --- |
| `PIC 9(n)` | unsigned integer, n digits | `int` / `long` (check n fits) | `int` / `long` |
| `PIC S9(n)` | signed integer | `int` / `long` | `int` / `long` |
| `PIC S9(p)V9(s)` | fixed point, s decimals | `BigDecimal` with scale s | `decimal` |
| `COMP-3` (packed) | the same, packed decimal | `BigDecimal`, never `double` | `decimal` |
| `COMP` / `COMP-4` / `BINARY` | binary integer | `int` / `long` / `short` | same |
| `PIC X(n)` | fixed-width text, space padded | `String` (trim rules decided, not assumed) | `string` |
| `88 NAME VALUE …` | a named condition | `boolean` method or `enum` | same |
| `REDEFINES` | two views of the same bytes | a union: decide which view is live, and test both | same |
| `OCCURS n` / `OCCURS DEPENDING ON` | array, maybe variable length | `List` with the bound checked | same |

Never use `float` or `double` for money. `COMPUTE … ROUNDED` rounds half up (or the mode
`ROUNDED MODE` names) to the target field's decimals; without `ROUNDED` the result is truncated.
Arithmetic that overflows a `PIC` without `ON SIZE ERROR` silently loses the high digits:
find out whether the old system ever relied on that before you "fix" it.

Record layouts are byte layouts. A copybook shared by several programs or jobs is a contract:
note its length and the offsets other jobs (sorts, extracts) depend on.

## 3. Characterisation tests first

Before you translate a single paragraph, propose (or write, if asked) characterisation tests
that pin today's behaviour:

1. Choose inputs that reach every branch: each `88` value, each `EVALUATE` arm including
   `WHEN OTHER`, boundaries (exactly 160 hours, 160.1 hours), zero and negative amounts,
   end of file, an empty file, a record with unexpected codes.
2. Record the exact outputs: every output record byte for byte (or field by field), the
   `RETURN-CODE`, what is `DISPLAY`ed, and what was written to each file.
3. The new code must reproduce them exactly. A difference is a bug in the new code unless the
   person decides otherwise, in writing.

If the old program cannot be run here, say so, and describe the test harness (golden files from
a production-like run, compared field by field).

## 4. Then translate, without changing behaviour

- Keep one paragraph's logic together; name methods after paragraphs at first
  (`computePay()` for `3000-COMPUTE-PAY`) so a reviewer can compare side by side.
- Translate `PERFORM … UNTIL` loops, file status checks and `AT END` handling exactly,
  including what happens on a bad status (`RETURN-CODE`, `STOP RUN`).
- `CALL` becomes a method or service call with the same parameters; `BY REFERENCE` parameters
  the callee changes become return values.
- Keep quirks: a `WHEN OTHER` that silently defaults, truncation, space-padded comparisons,
  `LOW-VALUES` / `HIGH-VALUES`. List each one as "kept as is, worth a decision" rather than
  fixing it in the same change.
- Do not mix modernization with improvement. Improvements come after the tests are green, as
  separate changes.

## 5. The target design

Propose the target in a short section:

- The modules (one per program or per business capability), the record types (from the
  copybooks), and how batch file I/O maps (a reader / processor / writer, Spring Batch or
  plain code).
- How the caller changes: which JCL step, transaction or program calls the new code, and the
  order to switch them over (strangler: one caller at a time, old and new run side by side and
  their outputs compared).
- Data mapping: one table from each copybook field to the new type (step 2).
- What you could not determine (dynamic `CALL` through a variable, external files, CICS maps)
  and how to find out.

## What to answer with

1. The map (step 1), with file:line references.
2. The data mapping for the fields that matter (step 2).
3. The characterisation tests (step 3), before any translated code.
4. The translation or the plan (steps 4 and 5), with every kept quirk listed.
5. Risks and open questions.

Keep it in that order. If the person only asked for an explanation, give steps 1 and 2 and the
quirks, and stop.
