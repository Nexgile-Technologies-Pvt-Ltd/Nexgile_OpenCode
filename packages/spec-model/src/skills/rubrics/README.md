# Rubrics of the built-in skills

One file per built-in skill, `<name>.rubric.md`, for the run with a real model that SSK-3.2 (#667) adds
(`apps/web/e2e/specs/specs-skills-real.nightly.e2e.ts`). Each file says:

- **Scenario**: the fixture project, what the person asks, and how a scripted person answers each question card.
- **Criteria**: what is scored, with points. A criterion marked **Must** fails the run on its own, whatever the total.
  Mechanical checks name the function of `@nexgile/spec-model` that does them; the rest are for a judge model or a
  person reading the run.
- **Pass**: the total a run needs.

The criteria a program can decide are checked by the skill's entry in `RUBRIC_CHECKS` (`../rubric-checks.ts`), on a
record of the run; the rest are scored by a judge model in the nightly run, or by a person reading a recorded run. The
same checks score the skill's scripted run in `bun test`
(`apps/platform-api/test/skill-harness/builtin-skills.test.ts`); `../rubric.ts` reads the file
(`parseSkillRubric`) and adds up a score (`scoreRubric`). The folder is not part of the catalogue (`../builtin/` is), so
nothing here reaches a project. docs/specs/skills.md, "Testing built-in skills", says how the runs work.
