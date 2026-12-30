# Skills

A skill is know-how that an agent reads when its task needs it: how the company writes to customers, what a customer usually means by
"money back", how a deadline is counted. The agent sees only the description at first, and reads the text when the description says that it
helps. So a skill costs nothing in the runs that do not need it.

A skill is a folder in the [package](package-format.md#skills), in the open form that others use too
([agentskills.io](https://agentskills.io/specification)). The folder of the example `claims`:

```
skills/claim-letters/
  SKILL.md                  the text, which names the files
  references/tone.md        read when the text says so
  references/answers.csv
  scripts/answer_by.py      a program
  assets/paper.png
```

`SKILL.md` has a head with `name` and `description`, and the text for the agent below it. The other files can be of any kind. The table of the
fields and all limits stand in the [package format](package-format.md#skills).

## Write a good one

- **The description decides.** It says what the skill is for and when to read it: "How a claim is answered. Read it before you write to a
  customer who sent something back."
- **The text is short, and names its files.** Say what stands in each file and when it is needed: "The sentences that we use stand in
  `references/answers.csv`."
- **One skill for one task.** Three short ones are read only when each of them is needed.
- **No key and no password.** Everybody who has the package has the skill too. The [check](checks.md) finds most of them, also in a file that is
  no text, and a release with one is refused.

## Write its files

**In Studio**, open the project and then **Code**. *New file* offers "File of a skill" as soon as the project has a skill: write its path, such as
`claim-letters/references/tone.md`, or take a file from this computer. The page shows a picture as a picture. Of every other file that is no text it
says the size, and you can download it or put another one in its place.

**In TypeScript and in Python**, the files stand in the code, or in a folder beside it that is taken as it is:

```ts
import { skill } from '@nexgile/adk'
import { skillFolder } from '@nexgile/adk/folders'

const tone = skill('house-style', { description: 'How we write to customers.', body: '# How we write\n\nShort sentences.\n' })
const letters = skillFolder(new URL('./skills/claim-letters/', import.meta.url))
```

```python
from nexgile_adk import skill, skill_folder

tone = skill("house-style", "How we write to customers.", "# How we write\n\nShort sentences.\n")
letters = skill_folder("skills/claim-letters")
```

**With Git**, a folder that you copy into `skills/` of the package comes with the next push ([Git](git.md)). The bytes of every file stay as they are,
also the ends of its lines.

**A program that talks to Studio** sends the text of a file, or its bytes as Base64 behind `data:application/octet-stream;base64,`
([Studio for programs](studio-for-programs.md)).

## What changed

The comparison of two versions names each file of a skill that is new, different, renamed or gone. A program that is new or different counts as a
change whose effect nobody can say without reading it, like the program of a step.

## What an agent does with it

An agent has the skills that its file names. Of those in `skills` it knows only the names and descriptions at first, and opens a text when its task needs it. The
text of those in `always_read` stands in its instructions ([always, or when it needs it](shared-texts.md#always-or-when-it-needs-it)), with a list of their files. It has two tools:

| Tool | What the model gets |
| --- | --- |
| `read-skill` | The text, with a list of its files below it. With the path of a file, that file. A long one comes in pieces of whole lines. Of a file that is no text it hears only the size |
| `run-skill-program` | What a program prints. It is there only when a skill of the agent has a program that a [sealed box](sealed-box.md) can run: a file `.py`, `.js`, `.mjs` or `.cjs` below `scripts/` |

A program starts in the folder of its skill, as a person would start it: `python scripts/answer_by.py 2027-01-04`. The model gives what stands behind
the name, a text for the standard input, and up to ten texts as files. It can never give a program, or write over a file of the skill. For the rest
the program is like the [script of a step](scripts.md): no network, no system, the limits of the box, its text and what it said in the record of the run, and
the checks of the content on everything that comes out. A value that the area hides reaches the program as it is, and the model sees its sign.
What the program writes is gone afterwards. The model reads the texts among it.

**Where no box is, or nobody has turned code on in the area**, a program can be read and does not run. The agent hears why, and that it must not guess
what the program would have given. A package with such a skill can be installed there and works on.

## The library of your organisation

**Skills** on the start page of Studio holds what is written once for all projects: a skill with its files, or a [shared text](shared-texts.md), which is a
skill without any. An owner, an admin or an editor puts one in and takes it into projects, and every member reads them.

### Put one in

| Way | What you give |
| --- | --- |
| **New skill** | Its title, the sentence that says when to read it, and the text |
| **Take in a zip** | A zip with one skill or several, or a file `SKILL.md`. Your browser opens it |
| **From Git** | A folder of a connected repository, with a branch, a tag or a commit. Studio shows every skill below it. What comes in is the commit that you looked at, whatever is pushed meanwhile |

Before anything comes in you see each skill with its files, its size and its programs, and what Studio does not take over: a field in the head that the format does
not know, a link, what a system keeps for itself. A skill with a mistake, such as a file of more than 1 MB, two `SKILL.md`, or a file that Git LFS keeps
elsewhere, does not come in, and the page says which file it is.

### Somebody else looks at it

What comes in waits, and so does every newer version. No project can take it before an owner, an admin or somebody who may release in its [unit](units.md) has
approved it. That is never somebody who wrote in it. Only whoever is alone in an organisation approves their own, and the audit log says so.

Studio has looked at the folder before, and says what a person has to see for themselves:

| What it marks | Why |
| --- | --- |
| Something like a key, or the address or account of somebody | It would be in every project, and a [release](releases.md) with a key is refused |
| Signs and texts that nobody sees, such as a comment, or that are written in a code | They can hold orders to the model |
| A text that tells the model to forget its instructions, or to read this skill before everything else | A skill is know-how and gives no orders |
| A program outside `scripts/`, a file that is something else than its name says, a Word or Excel file with a macro | Nobody expects a program there |

Behind each mark stands its file and line, and a click shows them. The person says for each kind of mark that they have seen it, and before that they cannot approve the version, also
not with a program (409 `not_seen`). Refusing a version needs a reason, and its writer reads it on the page of the skill. The list says so of a skill that was refused before any version of it was approved.

### Take it, and take a newer one

A project takes a skill with all its files (menu beside the name of the project, then **Skills**). A newer version changes no project: the project says that there is one, and a
person takes it. Files that somebody changed in the project stay when the newer version did not change the same ones. Where both did, Studio asks. A release holds a copy, so nothing
that is changed later changes it.

Whoever takes one says for each agent whether it reads it always, when it needs it, or not at all.

The page of a skill says who answers for it (nobody, once that person has left the organisation), which projects have it and in which version, and compares any two of its versions. A project with an older version has a button beside its name
there that takes the newer one. **Share with…** says who answers for the skill, and whether all projects may take it or only those that you choose. In a project that has it already it stays,
also when the skill is deleted.

In an organisation with [units](units.md) a skill belongs to one of them or to the whole organisation. Whoever makes one says to which, **Move** on its page puts it into another, and only projects
of its unit and of units below it can take it. **Share with…** offers no others.

**Share with…** also proposes a skill [for new projects](shared-texts.md#for-new-projects).

## Limits

1,000 skills in an organisation. A skill has up to 200 files beside its text, 1 MB each and 10 MB together, and Studio keeps the newest 30 versions and those that a project has
([Limits](../cloud/limits.md)).

## For developers

| What | Where |
| --- | --- |
| The folder, how it comes in, and what the look finds | `packages/agent-spec/src/skills` |
| The routes `studio.skills.*` | `packages/platform-client/src/schemas/studio-skills.ts`, [Studio for programs](studio-for-programs.md) |
| The library | `apps/platform-api/src/studio/skills`, on top of the shared texts in `apps/platform-api/src/studio/texts` and `packages/db/migrations/0512_studio_skills.sql` |
| The two tools of an agent | `packages/agent-runtime/src/agent-step/skills.ts` |

The library, with files, approval and sharing, is behind the [switch](new-parts.md) `studio.gaps.lib`. Without it, the shared texts are as they were.
