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

Both are calls of tools, so they count for `max_tool_calls` of the agent. Many agents that only fill in a form may call no tool at all (`max_tool_calls: 0`). When you give such an agent a skill that it has to open, Studio raises
this limit to 5 in the same version, and says so before. For one that somebody else has written, the [check](checks.md#no_tool_calls) names the agent.

**Where no box is, or nobody has turned code on in the area**, a program can be read and does not run. The agent hears why, and that it must not guess
what the program would have given. A package with such a skill can be installed there and works on.

## Ready skills

Studio brings 25 skills for work that every company has, in English and in German: invoices, Excel, Word, PowerPoint and PDF files, minutes, letters to customers, answers to complaints, offers side by side, plain language, translation,
summaries, contracts, travel costs, checks of data, research with sources, rules as tables, questions to a database, tickets, test plans, plans of a project, weekly reports, job advertisements and the first weeks of somebody new. We wrote every
word and every program of them. They come with Studio, so nothing is fetched from the internet, and you may use and change them under [our licence](../../LICENSE).

**Skills**, then **Ready skills** shows them. Search in English or German, or choose an area. What opens below a skill says when to use it, which files it has, what an agent needs for it, and the ten cases that test it. You can read every file before
you take it.

| You want to | Then |
| --- | --- |
| See whether it helps | **Try it** makes a small project of your own with one agent that has the skill, and opens a chat with it. Pressing it again opens the same project |
| Use it in a project | **Take it**, then **Into a project.** When the project has [branches](branches.md), choose the one that gets it. The agents that you choose read it when a task fits. For real work the project needs a [release](releases.md), and somebody else approves that as always |
| Give it to all projects | **Take it**, then **Into the library.** [Somebody else looks at it](#somebody-else-looks-at-it), and then every project can take it |

Before you take one into a project, Studio says what its agents cannot do yet and the skill needs: files that they may write, tables that they may ask, or something to look things up in. You can take it all the same.

**The copy is yours.** Change its words, put your logo into its template, give it another name. Two projects that take the same skill have two copies, and nobody changes the one of somebody else.

**When we make a skill better**, Studio has a newer version of it after an update. The card, the project and the library say so, and **See the difference** shows both side by side. What you changed yourself stays. Where the newer version changed
the same place, you say whose words count. Nothing changes before somebody takes it. A copy that a project took from the library gets its newer version from there.

Which version a copy is of stands in the head of its `SKILL.md`, as `nexgile-skill: meeting-minutes 1.1 en`. Without this line it is a skill like every other, and Studio offers no newer version.

**Ten of them have a program**, for example one that adds up an invoice. The page marks it with *runs in the sealed box*: it runs [there](sealed-box.md) and nowhere else, without a network. Where a Runtime has no such box, the skill says how to
do the same by hand.

**Are they any good?** Each skill has ten cases, and they run with a model once with the skill and once without it. The page shows both numbers, the two models and the day. Where nobody has measured a version yet, it says that too,
and so far that is so for all of them. A skill that turns out to make its cases less than 15 points of 100 better is taken out again. The ten cases also stand in the small project of **Try it**, so you can run them with your own model there ([Test an agent](tests.md)).

## The library of your organisation

**Skills** on the start page of Studio holds what is written once for all projects: a skill with its files, or a [shared text](shared-texts.md), which is a
skill without any. An owner, an admin or an editor puts one in and takes it into projects, and every member reads them.

### Put one in

| Way | What you give |
| --- | --- |
| **New skill** | Its title, the sentence that says when to read it, and the text |
| **Take in a zip** | A zip with one skill or several, or a file `SKILL.md`. Your browser opens it |
| **From Git** | A folder of a connected repository, with a branch, a tag or a commit. Studio shows every skill below it. What comes in is the commit that you looked at, whatever is pushed meanwhile |
| **From an address** | The link to a repository of somebody else that everybody can read ([below](#from-an-address)) |
| **Ready skills** | One of the skills that come with Studio ([Ready skills](#ready-skills)) |

Before anything comes in you see each skill with its files, its size and its programs, and what Studio does not take over: a field in the head that the format does
not know, a link, what a system keeps for itself. A skill with a mistake, such as a file of more than 1 MB, two `SKILL.md`, or a file that Git LFS keeps
elsewhere, does not come in, and the page says which file it is.

### From an address

A colleague sends you the link to a skill. Paste it as it stands in your browser: a repository, or a folder, a branch, a tag, a commit or a file of it, on GitHub, GitLab, Bitbucket, Azure
DevOps or a server of your own that speaks Git over HTTPS. Studio reads it as everybody can, without a sign-in. A private repository has to be [connected](git.md) first, and the link to a
connected one is read with its connection.

Reading was tried on 30 December 2026 with public repositories of GitHub, GitLab.com, Bitbucket and SourceHut, also with ones of several gigabytes: Studio asks for the names of the files and for
those of the skills, and for nothing else of the repository. Azure DevOps was tried with a made-up service so far, not with the real one, and the page says so.

You see all skills that stand there, up to 100, each with its sentence, its files and programs, its licence, when it was changed last, and what [the look](#somebody-else-looks-at-it) found.
Choose the ones you want: they come in with one press, from the commit that you saw, and wait together. A second person decides about all of them on one page. Each mark is confirmed for
its own skill.

Two more things are marked for a skill from an address:

| What it marks | Why |
| --- | --- |
| No licence, or one that does not let a company use it | A public repository is not free to use because everybody can read it. What Studio says about a licence is a help, and no advice of a lawyer |
| A commit that is in no branch of the repository | A Git host shows the commits of every copy under the address of the original, so the name of a known company can stand above a stranger's text |

#### Which addresses are allowed

**None**, until an owner or an admin says something else on the same page: **Only those on a list**, such as `github.com/acme` or `git.acme.example` with all that stands below it, or **All**. They
say why, and the [audit log](../cloud/audit-log.md) keeps it (`studio.skill.addresses`). With **None** Studio asks no address outside, also not for skills that came in before. An address of your own network or of the cloud
machine is refused whatever the rule says.

#### When there is a newer version

Once a day Studio looks at the places that your skills come from, one time for each repository, however many skills came from it. It never takes anything over by itself. When the files of a skill are different there, the skill
says so: since when, how many lines differ, and whether you changed the same places. You compare them file by file and take the newer version, and then it waits for a second person like every other. Until that
person approves it, projects get the version that was approved.

What you changed yourself stays. Where the newer version changed the same place, you say for each file whose words count: in a text a place is one paragraph or one table, in a program one line.
When yours count everywhere and nothing else is new, there is nothing to approve. **Not this version** leaves one out, and the next one is said again.

| Where the skill came from | What Studio follows |
| --- | --- |
| A branch, or the repository itself | The newest commit of that branch |
| A tag such as `v1.2.0` | A higher tag of the same kind, and whether the tag itself was moved. For a connected repository only the second |
| A commit | The default branch |

The page of the skill also says when the place is not what it was: the host does not answer or asks us to wait, the repository, the branch, the tag or the folder is gone, it has another name or belongs to somebody else, its history
was written anew, or the address is not allowed any more. In each case the version that you have stays as it is. When a repository was only renamed, one press follows the new address for all of its skills. **Look there no more** ends it.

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

**Who is told.** Everybody who may approve it and wrote nothing in it gets a message that it waits, in the app and by [email](../cloud/notifications.md): once a day for each
skill, however often somebody changes it, and one message for all that came in together. Of a skill of a [unit](units.md) only those hear who approve there. Whoever wrote in the version
hears that it was approved or refused, and reads the reason on its page.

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
([Limits](../cloud/limits.md)). From an address Studio reads up to 600 files and 40 MB at once, and takes in or decides about up to 100 skills with one press.

## For developers

| What | Where |
| --- | --- |
| The folder, how it comes in, and what the look finds | `packages/agent-spec/src/skills` |
| The routes `studio.skills.*` | `packages/platform-client/src/schemas/studio-skills.ts`, [Studio for programs](studio-for-programs.md) |
| The library | `apps/platform-api/src/studio/skills`, on top of the shared texts in `apps/platform-api/src/studio/texts` and `packages/db/migrations/0512_studio_skills.sql` |
| Skills from an address, and the look once a day | `apps/platform-api/src/studio/skills/from`, `packages/platform-client/src/schemas/studio-skill-source-routes.ts` and `packages/db/migrations/0575_studio_skill_sources.sql`. The job is `studio.skills.follow` |
| The ready skills | Their texts, programs and cases stand in `packages/agent-spec/ready-skills`. After a change run `bun packages/agent-spec/scripts/ready-skills.ts`, which says how to make a new version. `ready-skills-measure.ts` beside it measures them with your own key. The routes `studio.readySkills.*` are in `packages/platform-client/src/schemas/studio-ready-skills.ts` and `apps/platform-api/src/studio/skills/ready` |
| The two tools of an agent | `packages/agent-runtime/src/agent-step/skills.ts` |

The library, with files, approval and sharing, and the ready skills are behind the [switch](new-parts.md) `studio.gaps.lib`. Without it, the shared texts are as they were.
