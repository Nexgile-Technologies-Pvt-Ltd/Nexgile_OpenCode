# One source for several projects

Six projects need the same policy library. It is connected once, for the organisation, and shared with the six (SRC-8). Its
files are copied and stored once, and each project finds them as if they were its own. People of a seventh project do not learn
that it exists.

## For whom a source is

Every place that is [connected](knowledge.md#connect-a-place) on the organisation's page **Knowledge** (**Settings**) says for
whom it is:

| Answer | Where its files are found |
| --- | --- |
| **Everyone in the organisation** | In every project. This is what was always so. |
| **Only people of the projects you choose** | In these projects and in no other. Owners and Admins of the organisation see them too. |

Two questions are asked of every file, and both need a yes:

1. **Does this person have a role on one of the projects of the source?** An Owner or Admin of the organisation has one on every
   project. So has everyone of the organisation, on a project that everyone may see. A person who has a role on one
   [area](areas.md) of a project only, or whom a single document was shared with, has none here.
2. **Is this person among the readers of the file?** That is what was chosen under
   [Who reads the copies](knowledge.md#who-reads-the-copies), and sharing a source does not change it.

**In a project, only what is shared with it is there.** Somebody with a role on two projects finds a library in the one it is
shared with, and not in the other: not in its search, not in the lists, not for the agent that works there, and not when they
link a file. The page of a file they may read opens wherever they are.

## Share a source

Owners and Admins of the organisation share sources.

- **When you connect it**: after the files were counted, choose for whom the source is. You can tick up to 200 projects.
- **Later**: **Change** next to "Shared with 6 projects" on the row of the source. It holds at once, also in search and for the
  agent, however many files there are. Nothing is copied or read again.

No project is needed at first. Then only Owners and Admins read the source, until they choose one.

Each project shows its sources under **Shared with this project** on its page **Knowledge**, with how many files there are, when they
were last copied, and **Show its files**.

What cannot be shared:

- **A source of one project.** Its files belong to that project. Connect the same place on the organisation's page and share
  it from there.
- **What a script sends** ([Send files from a system of your own](knowledge-sources.md)). It is for everyone in the organisation.
- **Files that people uploaded** on the organisation's page. They are for everyone in the organisation too.

## Take a project out

Untick it. Its people do not find, open or list the files any more with their next request, and get the same answer as for a
file that was never there. The other projects notice nothing.

What was made in the project stays:

- A **link** to such a file, at a document or a work item, stays and says **No longer shared with this project**, with the day it was
  linked and without the file's name. Whoever may link files can take it away. When the source is shared again, the link has its file
  again.
- A **requirement** or a sentence that rests on such a file keeps that it rests on one, without the name and the quoted words. So does
  an entry of an [older version](past-versions.md), and a [list of demands](demands.md) that was read from one.
- **Text that a person wrote** from the file is their text, and stays.

A project that is archived finds nothing in a shared source, and its people do not read it through that project any more. After it is
opened again they do. A project that is deleted is on no list any more.

## Ask for documents

An Admin of a project who needs documents of the organisation presses **Ask for documents** under **Shared with this project**, and
says in their own words what is missing, in at most 500 characters. The Owners and Admins of the organisation get a notice, at
most one a day for each project, and read the words under **Asked for** on the organisation's page. There they choose a source and press
**Share it**, or put the question aside. The question is gone as soon as a source is shared with the project. The Admin can change it or
take it back before.

## Several connections of one kind

After a merger there are two Microsoft tenants. An organisation can have up to 20 connections, also several of the same kind. Each
source and each file says which connection it came through, by its name and its address: "Read through North (north.sharepoint.com)".
Give connections names that people know. Two files of the same name from two tenants are two files, in the lists, in search and for the agent, which names the
connection too. Nexgile does not join two connections, and does not look for the same file in both; that two files say nearly the
same is told under [Copies that say nearly the same](knowledge.md#copies-that-say-nearly-the-same).

## Limits

| | |
| --- | --- |
| Connections of an organisation | 20. The next one is refused, with the number. |
| Projects a source is shared with | 200 |
| A question of a project | 500 characters, one at a time |

All limits: [limits.md](../cloud/limits.md). The audit log says who shared which source with which projects, by their ids
(`specs.knowledge.source_shared`), and never what a project asked for.
