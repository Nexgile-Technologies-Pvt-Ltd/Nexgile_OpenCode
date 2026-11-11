---
name: jcl-job-analysis
description: "Load this before you explain, review, document or change a JCL job or procedure (.jcl/.proc files): what each step runs, the datasets it reads and writes, the conditions between steps, and the risks of changing a dataset or a program. Uses the Cortex code graph's JCL step to program links."
paths:
  - "**/*.{jcl,JCL,proc,PROC}"
---

# JCL job analysis

A JCL job is the contract between programs and data on a mainframe. People change it rarely
and fear changing it, because the cost of a mistake is a failed overnight batch or a
production dataset overwritten. Explain it precisely and list the risks before anyone edits it.

## 1. Read the job's structure

For the job (`//name JOB`) and every step (`//stepname EXEC`), work out:

| Step | Runs | Condition | Reads | Writes | Notes |
| --- | --- | --- | --- | --- | --- |
| `STEP010` | `PGM=SORT` or `PROC=…` | `COND=` / `IF … THEN` | DD name → dataset, `DISP` | DD name → dataset, `DISP` | `SYSIN` control cards, `PARM=` |

- `EXEC PGM=X` runs a program; `EXEC X` or `EXEC PROC=X` runs a catalogued procedure
  (find its `.proc` / `PROC` member and expand it, including overrides `//STEP.DD DD …`).
- `STEPLIB` / `JOBLIB` say where the program is loaded from.
- Inline control cards after `DD *` (sort fields, `IDCAMS` commands, utility input) are part
  of the job's logic: explain them.
- Symbolic parameters (`&SYSUID`, `&HLQ`, `SET` statements) change dataset names: resolve them
  where you can, and say when you cannot.

## 2. Find the programs and who else uses the data

Use the Cortex code graph. It links a JCL step to the COBOL program or procedure it runs, and a
step to the datasets its DD statements name.

- `nxgraph_explore` with the job, step and program names (`PAYJOB STEP020 PAYROLL`) returns
  the job and the program's source with the step → program links.
- `nxgraph_callers` on a program lists the jobs and steps that run it, and `nxgraph_impact` on
  it lists what depends on it. These are offered only when the workspace turns them on; when
  they are not in your tools, ask `nxgraph_explore` for "what runs X".
- No index (not indexed, or no graph tools): `Grep` for `PGM=<name>`, the dataset name
  (`PROD.PAYROLL.EMPLOYEE.MASTER`) and the DD names across `*.jcl`, `*.proc` and the programs'
  `SELECT … ASSIGN TO` lines. Say the links come from text search, and mention that the person
  can build the Cortex index from the Cortex panel.

Link each DD name to the program's file: `SELECT EMPLOYEE-FILE ASSIGN TO EMPIN` means the
program reads the `EMPIN` DD. That tells you which record layout (copybook) the dataset must
have.

## 3. Read the dispositions and conditions exactly

- `DISP=(status,normal,abnormal)`: `SHR` shares, `OLD` takes it exclusively, `MOD` appends,
  `NEW` creates. `(NEW,CATLG,DELETE)` keeps the dataset only if the step ends normally;
  `(NEW,PASS)` passes a temporary dataset (`&&NAME`) to later steps.
- Generation data groups: `NAME(+1)` is the generation this job creates, `NAME(0)` the latest
  before it, `NAME(-1)` the one before. Within one job, the new generation stays `(+1)`.
- `COND=(code,op,step)` skips the step when the test is TRUE: `COND=(4,LT,STEP010)` skips it
  when 4 is less than STEP010's return code, that is when STEP010 returned more than 4.
  `COND=(0,NE)` skips it after any earlier non-zero return code. `IF … THEN … ENDIF` reads
  the other way round. Say in plain words when each step runs.
- `SPACE`, `DCB` (`RECFM`, `LRECL`, `BLKSIZE`) fix the record format the programs expect.

## 4. The risks of a change

For the change the person has in mind (or, when they only asked for an explanation, for the
datasets and programs in the job), list:

- **Record layout.** A dataset's `LRECL` and layout must match every program that reads it
  (its copybook) and every sort that keys on it (`SORT FIELDS=(1,6,CH,A)` means bytes 1-6).
- **Who else reads or writes it.** Other jobs, other steps, downstream extracts. A dataset
  renamed here breaks every job that names it.
- **Generations.** Changing a GDG's base name, dropping `(+1)`, or changing the GDG limit
  changes what "latest" means for every reader.
- **Disposition.** `DISP=OLD` on a shared dataset blocks other jobs; `MOD` where `NEW` was
  meant appends to yesterday's data; a missing `DELETE` on abnormal end leaves a partial file.
- **Restart.** Which step can the job restart from after a failure, and what does it have to
  clean up first (temporary datasets, a half-written generation).
- **Return codes.** A program change that returns 4 instead of 0 can skip later steps.

## What to answer with

1. One sentence on what the job does.
2. The step table (step 1), with the programs and datasets.
3. When each step runs, in plain words (step 3).
4. The programs it runs and who else uses its datasets, with how you found them (step 2).
5. The risks (step 4), most serious first, each with what to check before changing it.

Quote the JCL lines you rely on. Never guess a dataset's contents: say which program or
copybook defines it.
