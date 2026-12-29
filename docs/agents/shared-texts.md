# Shared texts

What holds for the whole organisation, such as how it writes to customers, what its products are called, or when it is open, is written once
in Studio and taken over by every project that needs it.

With the [switch](new-parts.md) `studio.gaps.lib` this is a part of the [library of skills](skills.md#the-library-of-your-organisation): a text can have files beside it, comes in as a zip or from Git, and a second
person approves each version before a project can take it. This page says how it is without that.

Open **Shared texts** on Studio's start page (`/o/<organisation>/studio/texts`). Every member reads them. Whoever may change packages (owners,
admins and editors) writes them and takes them into projects.

## Write one

A text has a title, a sentence that says **when an agent reads it**, and the text itself in Markdown. The sentence matters: the agent sees only
the sentence at first, and reads the whole text when its task needs it. "How we write to customers. Read it before you write a letter." is a
good one.

Each change is a new version, with a note about what is new. Studio keeps the newest 30 versions, and every one that a project has. When two
people change a text at the same moment, the second one hears that there is a newer version, and nothing is lost.

A text with a password or a key in it is refused, because every project would get it.

## Take it into a project

In a project, open the menu beside its name, then **Shared texts**. Choose a text and the agents that shall read it. The project gets it as a skill,
`skills/<name>/SKILL.md`, in a new version of the project. The name comes from the first title and never changes.

**A newer version of a text changes no project.** The project says above its page that there is one, and a person takes it. So a release holds
the text as it was when it was signed, and a running agent never changes its words by itself. Whoever wrote in a text counts as an author of
the projects that take it, so they cannot approve that release ([Releases](studio-releases.md)).

The page of a text says which projects have it, which version each of them has, and which ones changed it.

| What a project has under this name | What happens |
| --- | --- |
| Nothing | It gets the text. |
| An older version, unchanged | It gets the newer one. |
| A text that somebody changed in the project | Both changes stay when they are in different paragraphs. Where both changed the same one, Studio shows both and the person decides: keep the words of the project there, or take the shared text as it is. |
| A skill of its own that has the same name | Studio asks before it writes over it. |

Which version a project has is read from its file. So it is right too when somebody goes back to an old version of the project, copies it, or
gets its files from Git.

## Always, or when it needs it

With the switch `studio.gaps.lib`, you say for each agent when it reads a text. You choose it when you take the text into the project, and change it later on the
page of the agent, under **Texts it knows**.

| Choice | What the model reads | Good for |
| --- | --- | --- |
| **When it needs it** | The sentence that says when to read it. It opens the text when its task needs it | Rules for damages, the prices of last year: what matters in some cases |
| **Always** | The whole text, in every call, before the instructions of the agent itself | How you write to customers, what your products are called: what matters in each case |

- **The order is yours.** "Always, first" stands above "Always, second". Each text stands there with its name. Where the instructions of the agent say something else than a
  text, the instructions hold, and the model is told so.
- **It costs room in every call.** Below the list stands how many tokens the texts take. Together they have at most 60,000 characters and 20 texts. From half of that on the
  page warns you, and over it the [check](checks.md#texts-that-an-agent-always-reads) names the longest text and the agent.
- **A text stands in one list only.** In both, the check says so.
- **What stands beside the text** in the folder of a [skill](skills.md) stays there: the model reads the list of the files and opens one when the text says so.
- **The try, the tests and the Runtime read the same.** The texts are a part of the package. In a [chat of a try](try-a-draft.md#talk-with-an-agent)
  you see them word for word under **What it was told**. A changed text or another order is a new version of the project, which needs its tests again before a release.

In the file of the agent it is the list `always_read` beside `skills`, in the kits `alwaysRead` (TypeScript) and `always_read` (Python):

```yaml
always_read: [how-we-write, our-products]
skills: [rules-for-damages]
```

**A Runtime from before this field refuses the package** and says which field it does not know. Bring the Runtime up to date first. A package without the field is what it was, to
the byte.

## For new projects

Your organisation can propose a text for new projects: on the page of the skill, **Share with…**, then **For new projects**. You say too whether their agents read it always or
when they need it. Whoever makes a project sees the proposed texts in the dialog and can leave each of them out. The others come with the first version, and all agents that the project
begins with read them. An agent that you make later is asked nothing: choose its texts on its page. So it is with a project that begins with a procedure, because it has no agent yet.

A proposal changes no project that is there. The project's list of skills says which ones are proposed. Only a skill that all projects may take can be proposed, and one of a
[unit](units.md) only for the projects of that unit and below it.

## In a unit

A text can belong to a [unit](units.md). Then only the people of the unit read it, whoever may change things there writes it, and only projects of the unit and of those
below it take it (409 `other_unit`).

## Delete one

The projects that have it keep it as a skill of their own.

## Limits

100 texts in an organisation, or 1,000 [skills](skills.md) with the library, and 50,000 characters in a text ([Limits](../cloud/limits.md)). At most 100 can be
proposed for new projects. An agent always reads at most 20: a project that would have more is not made, and the dialog says so. A long text costs money each time an agent reads it: several
short ones, each for one task, are better than one long one.

## For developers

Routes `studio.texts.*` (`packages/platform-client/src/schemas/studio-texts.ts`), rules in `apps/platform-api/src/studio/texts/service.ts`, tables in
`packages/db/migrations/0393_studio_texts.sql`. The Runtime knows nothing of shared texts: in a package they are skills like all others. How the texts that are
always read stand in the instructions, and how much room they take, is written once, in `packages/agent-spec/src/always-read`: the Runtime, the check and Studio use it. A token there is
an estimate from the words: for 95 of 100 texts it is less than 5 % away from a common tokenizer. Makers of models count in ways of their own, so the page says "about".
