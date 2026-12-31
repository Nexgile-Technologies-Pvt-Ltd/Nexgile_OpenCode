# Classes of information: OFFICIAL, PROTECTED and the others

An authority writes on a document how careful everybody has to be with it: `OFFICIAL`, `OFFICIAL: Sensitive`, `PROTECTED` and more. With rules for classes, a Runtime keeps to that. It reads the
marking of a text or a file, gives the case that class, and from then on the case goes **only to the models, the systems and the people that your rules name for it**. A copy, a file made from it and
a further run have the class too.

Nothing of it is on by itself. It needs the part `organization_rules` of the area ([runtime.md](runtime.md#new-parts-of-an-area)) and a rule under `classes`. It holds wherever
[content rules](content-rules.md) can be written: for the whole organization, and for an area. An area can be stricter than the organization, and never looser.

## The rules

```yaml
# in the settings of an area
content:
  classes:
    - scheme: pspf
      unmarked: official
      rules:
        - from: protected
          models: { connections: [own-au] }
          systems: [case-files]
          roles: [case-officer]
```

| Field | What it says |
| --- | --- |
| `scheme` | Whose classes these are. `pspf` is the Protective Security Policy Framework of Australia: UNOFFICIAL, OFFICIAL, OFFICIAL: Sensitive, PROTECTED, SECRET, TOP SECRET |
| `unmarked` | What a new case counts as when nothing in it says a class. Without it, such a case has none, and no rule holds for it |
| `rules` | One rule for each class that needs one, at most 10. It holds for the class in `from` **and for each higher one** |
| `models` | `connections`: only models of these connections read such a text. `labels`: the connection has to have all of these [labels](models.md#labels). Without the field: each model of the area |
| `systems` | The systems to which such a text may go, by the names of their connections. An empty list: to none. Without the field: to each one of the area |
| `roles` | Only people and access keys with one of these roles see it. Without the field: everybody who sees the case |

When the organization and the area both say something, both have to be kept: a model has to be in both lists. The strictest rule holds also between classes: what a rule says from `official` on holds
for PROTECTED too.

**The names in `systems`** are those of your connections, and some that belong to the Runtime itself:

| Name | What it is |
| --- | --- |
| the name of a connection | What an action or a read of a package speaks with, also another agent, a web search and an MCP server |
| the name of a check or of a page service | A service that looks at texts for you ([content checks](content-checks.md), [reading pages](files.md)) |
| the kind of a chat channel, such as `slack` or `teams` | Conversations and notices there |
| the kind of a memory service, such as `mem0` | A memory outside of the Runtime |
| a site, such as `api.example.com` | What a program in a sealed box reaches, as its step or its tool names it under `sites` |
| `e2b` | The service outside of your network in which code may run ([places outside](outside-places.md)) |
| `browserbase` | The service outside of your network in which browsers of agents may run ([places outside](outside-places.md)). A browser that is open there when its case gets such a class is ended, and the step goes on in your own box |
| `mail` | Mails that the Runtime sends |
| `webhooks` | Programs of yours that are told of a run |
| `telemetry` | Your monitoring |
| `studio` | What the Runtime tells Studio of its runs |

> **Two ways to say "nobody outside":** `systems: []` keeps such a case inside the Runtime. Then an action of a package is refused too, and a person does that work by hand. Name the systems that are
> allowed to have such texts, such as the file system of the authority.

## What gives a case its class

A case gets the **highest** class that anything in it has. It never goes down by itself.

| What | How it is found |
| --- | --- |
| A text that starts the case, an answer of a person, a message of a conversation | A marking that stands alone in a line at the top, at the foot or in a page, in front of a paragraph (`(P) The plan …`), or in the head or the subject of a mail (`X-Protective-Marking`, `[SEC=PROTECTED]`). A sentence that only has the word in it is no marking |
| What the workflow says | `class` under its `case`, such as `case: { key: "${input.number}", class: PROTECTED }`. It can be [an expression](expressions.md) too. A word that is no class counts as the highest one that your rules name |
| What a person or a program says when they start | The field **Class of information** of the form, `class` in the request, or a field `class` beside the files of a form. An area without rules for classes refuses it with 400: it would hold nothing back |
| A file | The same, in its text, its head and foot and its properties. **A file that nobody can read** counts as the highest class that your rules name, until a person has looked. Whoever hands a file in can say its class: `class` in the address of the upload, or the same field of the form |
| A document of a knowledge base | It is looked at once when it comes in. `class` in its head, or what somebody says when they add it, counts too. A case that reads a passage of it has its class from then on |
| A document of a package | `class` in its head, which Studio shows and sets on the page of the [document](knowledge.md#documents-of-a-package), or a marking in its text |
| A copy of something | A part of a letter that somebody puts into another case is known again, also without its marking: the Runtime keeps prints of the texts with a class, and not the texts |
| A further run | A run that a case begins, repeats or goes on with has the class of that case |

Markings of before 2020 count too: `HIGHLY PROTECTED` and `CONFIDENTIAL` as SECRET, `FOR OFFICIAL USE ONLY` as OFFICIAL: Sensitive.

## What it holds back

**Models.** When the model of a role may not read the class, the next one of its list that may answers in its place, and else the reserve. It needs the same [tests](models.md) as when the first model
is away: a test of its own, and tests of the package that ran with it. When none may, the step waits, and an administrator sees it under Problems: it
goes on when a model for the class is there, and else it ends with the time of the run. This holds for every model: the one of the
agent, of a helper, of a judge, of a check, for the search by meaning, for sound and for pictures.

**Systems.** The gateway refuses the call with `not_for_class` before anything leaves. The person reads *The class of this case does not let it go to this system.*

**People.** For somebody without one of the roles the case **is not there**: not in a list, not in a search, not in the inbox, not in an export, and its address answers 404. The database holds that by
itself, so no page can forget it. Whoever sends a letter with a class that they may not see themselves gets their number, and then does not see the case. The form of a start
tells them so. A file that they have handed in they see until a case or a knowledge base has it.

> Name a role that at least one person has. A case that nobody may see is one that nobody can end.

**What is not made of such a case:** no memory for other cases, no example, no test, no question for a knowledge base, no improvement of an agent and no measure of quality. All of these would take its
words to somebody else.

## Raising and lowering

On the page of a run stands the class, with the reason: *It has a file with this class*. An operator who sees the case can

- **raise** it, alone and at once,
- **ask to lower** it, with a reason. Then **another person** decides, with a note if they want. Nobody decides about their own question.

A case is never lower than a file in it or a run that it has begun: those go down first. When something with a higher class comes into the case while the question is open, the question ends by itself.
The record of the run has each of these steps, with who and why. Nobody gets a mail about an open question: above the **Inbox** stands
how many there are, and behind it the list with the buttons to agree or not.

A document of a knowledge base goes down only with a new version of it that has a lower marking.

## In the Console

- **The page of a run** has the card *Class of information*: the class, what holds for it, what has said it and when, its files with a class, open questions, and the buttons to raise it and to ask for a lower one.
- **The form of a start** and the page to add documents have the field *Class of information*. It stands there only in an area with rules for classes.
- **The overview** of the area says for each class of your rules which models, systems and people may have it.
- An auditor sees the card without its buttons.

## Good to know

- Cases of before the first rule get no class when a rule comes. Their files and texts are looked at when something new is written in them.
- What has gone to a chat before the class went up stays there. Nothing more goes there.
- A new document of a knowledge base is not found by people with fewer rights until it was looked at. That takes 30 seconds at most.
- A knowledge base with one document of a restricted class is kept in no index and no graph outside of the Runtime, unless your rules name that service. What lies there already is taken away as soon as a
  document gets such a class, and questions are answered from the database of the Runtime. Older versions count too, because they are searched for runs that began with them. When nobody needs the document any
  more, **Delete for ever** takes it out of every version, and the index is made again.
- What was said about a class goes with the case: when the data of a case is deleted, the reasons that people have written are deleted too. That there was a class, and since when, stays with the record until
  the record itself goes.
- No test and no set of tests for Studio is made of a case with a restricted class. One that was made before goes out no more, and says why.
- A model on the machine of the Runtime itself ([small models](harmful-content.md)) sends nothing to anybody, so no rule is about it.

## For whoever runs the Runtime

- The tables are `case_classes`, `class_marks`, `class_changes` and `class_prints` ([database.md](database.md)). The policy `who_sees_it` of PostgreSQL hides rows from a request of a person who may not
  see a class. In an area without rules it costs nothing that can be measured. With them, the numbers over 50,000 runs, 10,000 of them hidden, take 150 ms.
- Prints are made with the encryption key of the area. Whoever has the database alone cannot find out with them what stood in a text.

## What it does not do

It does not decide which class something has: whoever wrote it does. It does not know caveats and releasability (`AUSTEO`, `REL`), and shows them as part of the text only. It is no accreditation: what
an authority may put on which machine is decided by the assessment under the [ISM and IRAP](rules-for-laws.md).
