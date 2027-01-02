# Open specs that change the same

Two teams can change the same rule in the same month. Nexgile tells both while there is still time to talk: a line on
top of each spec says which other open spec changes the same, how far the two agree, and what they share.

## What you see

On top of a spec: **Other open specs change the same**, and for each of them "Also changed by Slow refunds (Dana Owner, in
Design)", with a link to it and one of these:

| It says | When |
|---|---|
| **They contradict each other** | Both change the same rule of a feature, and their wordings cannot both hold: SHALL against SHALL NOT, two limits for one behaviour, or one removes the rule that the other keeps. |
| **They differ** | Both change the same rule in other words. Look whether both can stand. |
| **They ask for the same** | Both change the same rule, and say the same. One of the two may be enough. |
| **Shared area** | They change the same feature, or the same file, but no rule in common. |

**What they share** opens the rules with the wording of both specs, the features, and the files.

- A **rule** is shared when a criterion of each spec is linked to it (the section **Rule changes** of the requirements,
  [features.md](features.md)). Two wordings are compared as the checks compare two criteria of one document
  ([checks.md](checks.md)). It is a hint: a person decides.
- A **feature** is shared when both specs name it under **Features**.
- A **file** is shared when both designs name it under **Modules and Files**: as a path with a folder
  (`src/refunds.ts`), a link, or `#[[file:src/refunds.ts]]`. Folders, and names without a folder, do not count. A design
  without that section counts with the files of its code links (`#[[file:src/refunds.ts]]`, **Link to code**).
- Specs of one project are compared, and those of other projects when their files are in the same repository.

A spec is open until its last phase is approved and its work items are done. A spec that is finished, canceled or deleted
leaves the line of the others at once, and is back when somebody opens it again.
The specs of a project whose [system was switched off](close-old-system.md) are left out too, and nobody is told of them, until that system is opened again.

## Who is told

The authors of both specs (who made the spec, or [had it passed on to them](handover.md), and who linked its criteria to
rules) get one notice for each pair, in the app, and by email when both change the same rule. A pair that shared only
a feature or a file and now shares a rule is told once more. When a spec has no author
left who can see it, the project's Owners and Admins get it. Everyone can turn these off under **Notifications**.

A few seconds pass between a change and the line: a job compares the specs after the change is saved, so that saving
never waits for it.

## We have agreed

Once the two teams have talked, somebody who may edit one of the specs presses **We have agreed** and says how: who gives
way, or which spec goes first. The pair then waits quietly under **agreed**, with who said so and when.

It stays quiet until the wording of a shared rule changes. Then the line is back, says that a wording changed after this
was agreed, and the authors are told once. **Change** gives the agreement other words; **Take it back** removes it.

The **Approve** dialog names the other specs that change the same rule and that nobody agreed about yet. It keeps nobody
from approving.

## Specs of other projects

A spec of a project that you may not see is called "a spec of another project": not its name, its project or its author.
You still see which of your own rules and files it changes. The Owners and Admins of that project are told that you, by
name, work on the same, so that they can get in touch. Only somebody who may see both specs can say what was agreed; you
then read that it was, not how.

## For administrators

- The kill switch `specs.overlaps` hides the line and the notices ([kill-switches.md](../runbooks/kill-switches.md)).
- A design that was written before this was there is read with the next change of a spec in its project.
- The audit log has `specs.overlap.found`, `specs.overlap.agreed` and `specs.overlap.agreement_withdrawn`: ids and counts,
  never a wording, a file or what was agreed.

For developers: the module is `apps/platform-api/src/specs/overlaps/` (described in `apps/platform-api/README.md`), the
comparison is `packages/spec-model/src/spec-overlaps.ts`, the page's part `apps/web/src/specs/overlaps/`.
