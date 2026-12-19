# Rubrics of the built-in skills

One file per built-in skill, `<name>.rubric.md`, for the run with a real model that SSK-3.2 (#667) adds
(`apps/web/e2e/specs/specs-skills-real.nightly.e2e.ts`). Each file says:

- **Scenario**: the fixture project, what the person asks, and how a scripted person answers each question card.
- **Criteria**: what is scored, with points. A criterion marked **Must** fails the run on its own, whatever the total.
  Mechanical checks name the function of `@nexgile/spec-model` that does them; the rest are for a judge model or a
  person reading the run.
- **Pass**: the total a run needs.

Until the nightly suite lands, a person scores a recorded run by hand with the same file. The folder is not part of the
catalogue (`../builtin/` is), so nothing here reaches a project.
