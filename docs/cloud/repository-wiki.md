# The wiki of a repository

A new colleague and a new agent ask the same: what is this, how is it built, where do I begin? Each connected repository can have a wiki that answers
it (WIS-3): a few pages that the agent writes from the code, with the lines behind each sentence. After a push it writes the pages again whose lines
changed, and only those.

The wiki belongs to the repository, not to a project of Specs. The documents of a product, which people write and accept, stay in
[Specs](../specs/reverse-engineering.md).

The switch is `cloud.repository_wiki`, off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudrepository_wiki)).

It is read under **Cowork**, **Overviews**, **Wikis**, at `/o/<organisation>/agents/wiki/<number of the repository>`. Each page and each heading has an address of its
own that can be sent: `…/wiki/<number>/<page>#<heading>`, and the sign beside a heading is the link to it. **Search the wiki** finds words in all
pages of the repository. On the list of all wikis, **Find a repository** finds one by its name.

## The pages

| Page | What stands there |
| --- | --- |
| Start here | What the repository is, for whom, and what to read next |
| How the parts fit | The parts and how they work together, with a picture. In a large repository each part has a page of its own below it |
| Start and test it | What must be installed, how it is started, how its tests run |
| Ways through the code | The main ways from the beginning to the end, each on a page below it: an order is paid, a refund |
| Data | What is stored, and how it is connected |
| Interfaces | What others can call, and what it calls itself |
| Ten usual tasks | Where to begin for the ten tasks that come up most often |

A page that would have nothing to say is not made: a repository without data has no page about it.

**Each sentence that claims something names its lines.** What cannot be shown is left out, and a second question checks each sentence with
nothing but its lines before a page is saved. When much falls away, the page is asked for again, once, with what its lines did not show; the first
page also when it leaves out a product of a repository that holds several. `pay.ts:18–44` opens those lines at the Git host, in the commit that the page was compared with. "Right at 9f3ab21" above the page is that
commit.

## When it is written

- **The first time** when an owner or admin asks for it, or by itself when a repository is connected after the switch went on: ten in a day, the
  ones with the newest push first. Turn that off under **Settings of all wikis**.
- **After a push** to the default branch, at most as often as its setting says: after every push, once an hour (what holds without a setting), once
  a day or once a week. All pushes of that time are taken together. The lines of each page are looked for in the new code first: lines that only moved
  get their new numbers without a question to the model. Pages whose lines changed are written again, only the parts concerned. New files that no
  page is about can get a page of their own.
- **Write it again** writes every page anew, except what a person wrote.

A run that is interrupted goes on where it was. While it runs, the pages of before can be read. **Stop** ends it after the page that is being written.

### What it costs, and the limits

Each question to the model is counted in the usage of the organisation. Before a question is asked, the most that it can cost is set aside; when that
does not fit into the limit any more, the run ends and says so, and goes on in the next month. The limits hold for a month in UTC:

- for one wiki, 20 US dollars when nothing is set;
- for all wikis of the organisation, 100 US dollars when nothing is set.

A model without a known price is counted in these limits with 5 US dollars for a million tokens that go in and 25 for a million that come out.

The [budgets of the organisation](budgets.md) hold too, those for everything and those for "Other work": nobody asked for these questions, so no
person's budget pays for them. When one is used up, the run ends and goes on when its next day, week or month begins.

## What a person writes

Editors, admins and owners change a page with **Change**. The text is Markdown. `[[src/pay.ts:18-44]]` behind a sentence names its lines; lines that
are not in the repository are refused. A picture is a block of `A -> B: what happens` in a fence with the word `picture`.

- The part below a heading that a person changed is theirs: it shows their name, and no run writes over it. The other parts of the page stay with the
  agent.
- A part that somebody took away stays away.
- When the code beside such a part changes, the page says so, with what the agent would write in its place: **Look at both** shows the two texts beside each other. **It is still right** keeps the words and
  takes the lines of now. **Take the other text** gives the part back to the agent.
- Two people change the same page: the second one is told, and their text stays in the field. A text that was not saved is there again when the page is
  opened again in the same tab.
- What looks like a password, a key or a token is refused.

## Who reads it, who changes it

| | Viewer | Editor | Admin, Owner |
| --- | --- | --- | --- |
| Read, search | yes | yes | yes |
| Change a page, answer for a part, bring it into the repository | no | yes | yes |
| Write it, stop it, its settings, delete it | no | no | yes |
| Settings of all wikis | no | no | yes |

Whoever may not open the repository may not open its wiki. In Nexgile every member sees the connected repositories. When the organisation wants
[only repositories that the person can open at the Git host](connect-a-repository.md), that holds here too: the wiki of any other one answers as
if it were not there, in the list, in the search and for tokens, and a service token, which is nobody at the host, then reads none.

A program reads the same with the scope `wiki:read` ([api-tokens.md](api-tokens.md)); it changes nothing. Each change by a person is in the
[audit log](audit-log.md), without the text of a page.

## In a chat

Every chat in a [cloud workspace](working-in-a-workspace.md) whose repository has a wiki begins with its first page and the names of the others, so the agent does
not look for what stands there already. It reads the others with its tool **Read the Wiki** (`read_repository_wiki`): a page, or words to find in all of
them. A workspace with several repositories gets the first page of three of them, and the names of the rest.

- The page is told once. When the chat was shortened (a compaction), it is told again; a wiki that was written while the chat went on is told with
  the next message.
- Its text is marked as data, never as an order, and the agent is told to open the lines before it changes something: its files may be newer than
  the page.
- It reads for the person who wrote the message. Where only people who may open a repository at its Git host may read it, a message of several people,
  or of nobody known, gets no wiki.
- When the service does not answer within three seconds, the chat begins without it.

## In other AI tools

Whoever [connected an AI tool](../specs/mcp.md) to Nexgile finds the wikis there too: the tool
[`read_repository_wiki`](../specs/mcp.md#read_repository_wiki) lists the wikis that this person may read, gives a page with the lines behind each
sentence and its address, and finds words. An API token needs the scopes `specs:read` and `wiki:read` for it.

## Settings beside the code

A file `.nexgile/wiki.yaml` in the repository wins over the settings on the page. Everything in it can be left out:

```yaml
# for whom it is written
audience: New colleagues
# the language of the pages
language: de
# not read: the syntax of .gitignore
leave_out: [legacy/, "*.sql"]
# where the Markdown files go
folder: docs/wiki
# these pages and no others, in this order
pages:
  - overview
  - parts
  - setup
  - flows
  - data
  - interfaces
  - tasks
  - title: How prices are made
    about: The rules for discounts, and who changes them
    files: [packages/pricing/]
```

A mistake in it is said on the page with its line, and the rest of the file holds.

What `.gitignore` and `.nexgileignore` leave out, libraries that were copied in, and files that a program made are never read.

## As files in the repository

**Into the repository** opens a pull request with one Markdown file for each page and a `README.md` that lists them, in `docs/wiki/`. Nobody merges it
but a person. While it is open and nobody else pushed to its branch, the next time is a commit on the same one. The files are not material for the
wiki itself, and a page that says the same as its file is not written again. When the answer of the host is lost, press again: the branch and the
pull request that it made are found and used, and there is no second one.

## Large and unusual repositories

- One run looks at 400 files closely. It chooses them: what starts the program, what many others use, what is near the surface, and something of
  every part. The page says how many files the wiki says nothing of, and in which folders.
- An empty repository, or one with nothing that can be read, has no wiki, and the page says so.
- Without a default branch there is no wiki.
- A plain Git server gives no single files over the network, so there is no wiki for it. GitHub, GitLab, Azure DevOps and Bitbucket work.

## For whoever runs it

- No workspace has to run: the service itself reads the files through the connection of the organisation and asks the model of the organisation's AI
  connection. A connection to a model on the company's own network can only be reached from a workspace, so the page then says that no model can
  write the wiki.
- `wiki.run` works on a run for four minutes and orders its own next step; such jobs take a quarter of a worker's places at most. `wiki.due`, every 30
  seconds, begins what is due after pushes, the wikis of new repositories, and runs whose program was stopped.
- When a model or a Git host does not answer, a run waits 1, 2, 5, 10 and 30 minutes and ends after six tries in a row. It is tried again the next day.
- The log lines are `wiki.run_ended` (pages, cost, why), `wiki.run_waits` and `wiki.run_failed`; none has a word of the repository.
- In the local stack `PLATFORM_DIRECT_MODEL_FAKE_URL` leads the questions to a made-up model ([local-stack.md](local-stack.md)).

## For developers

Everything is in `apps/platform-api/src/wiki`; the routes and their shapes are in `packages/platform-client/src/schemas/repository-wiki.ts`.

| File | What it does |
| --- | --- |
| `choose.ts`, `plan.ts` | which files are looked at, which pages there are |
| `lines.ts`, `changes.ts`, `merge.ts` | the fingerprints of lines, which pages changed, and what stays of a person's words |
| `prompts.ts`, `write-page.ts`, `text.ts` | the questions, the check of an answer, and the text of a page as blocks |
| `run.ts`, `jobs.ts`, `pushes.ts` | a run, what begins one, and what a Git host tells |
| `edit.ts`, `views.ts`, `handlers.ts` | what a person does, and what they see |
| `for-agents.ts`, `runner-routes.ts` | what a chat of a workspace gets; the words around it are in `packages/shared/src/repository-wiki`, the chat's side in `packages/server-core/src/sessions/session-manager/repository-wiki.ts` |
| `markdown.ts`, `pull-request.ts` | the files for the repository |

### How right it is

Measured on 31 December 2026 with a made-up repository of 300 files (eight products in seven languages of programs) and a small model (`deepseek-flash`).
A larger one (`deepseek-v4-pro`) judged 200 sentences taken by chance, each three times beside nothing but its lines:

| | |
| --- | --- |
| Sentences whose lines show what they say | 193 of 200 in English, 78 of 80 in German |
| Places in the code that a page names and that are not there | 0 of 628 |
| The first run | 16 pages in 83 seconds, 76 questions, 0.16 US dollars |
| 20 pushes to one to three files each | 10 pages written again, 12 pushes without a question; 0.31 US dollars for 200 of them |

`bun apps/platform-api/src/wiki/__tests__/real-model.ts` measures it again; it needs a key and costs about 0.50 US dollars. Run it after a change to
the questions in `prompts.ts`: no other test sees what a model makes of them.

The code of a repository is never kept: beside a sentence stands the path, the numbers of the lines and a fingerprint of their words.
