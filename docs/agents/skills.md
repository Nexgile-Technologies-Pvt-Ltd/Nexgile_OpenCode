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
