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

## In a unit

A text can belong to a [unit](units.md). Then only the people of the unit read it, whoever may change things there writes it, and only projects of the unit and of those
below it take it (409 `other_unit`).

## Delete one

The projects that have it keep it as a skill of their own.

## Limits

100 texts in an organisation, 50,000 characters in a text ([Limits](../cloud/limits.md)). A long text costs money each time an agent reads it: several
short ones, each for one task, are better than one long one.

## For developers

Routes `studio.texts.*` (`packages/platform-client/src/schemas/studio-texts.ts`), rules in `apps/platform-api/src/studio/texts/service.ts`, tables in
`packages/db/migrations/0393_studio_texts.sql`. The Runtime knows nothing of shared texts: in a package they are skills like all others.
