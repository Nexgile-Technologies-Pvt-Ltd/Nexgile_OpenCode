# Home: the first page of an organisation

After signing in everybody lands on one page, `/o/<short name>/home`. It says what waits for you, has one box to start
something new, and shows what is going on. The same page is the first link of the header in every product, and `/` and
`/o/<short name>` lead to it.

No workspace is needed to see it or to start something: a workspace is made when an agent has to run code, and never
before (["Cowork begins with a chat"](#cowork-begins-with-a-chat)).

## What the page shows

The order follows what there is. It does not change while you have words in the box.

| Your day | From top to bottom |
| --- | --- |
| Something waits for you | What waits, the box, the agents at work and what you did last, what others did today |
| Your first day | The box, the three products with a picture of what each is for, what others did today |
| Nothing waits | The box, the three products, what you did last, what others did today |

Owners and administrators also see [what is left to set up](#what-is-left-to-set-up). Viewers cannot start anything:
they see what goes on, and whom to ask for the editor role.

### Your first week

Somebody who was invited finds a card at the top for seven days: who invited them, and the spec or the agent that the
invitation named, with what they may do there. It is gone as soon as they have worked on it
([what they see first](organisations-and-roles.md#what-they-see-first)).

The page is read again when you come back to its tab and every half minute, because an agent may stop to ask at any time.

### Waiting for you

Everything that goes on only when you have done something, over all products. The first three are cards, the others rows,
at most 12; the line below the greeting counts all of them. Agents that stopped to ask come first, then what other people
wait for, then what you can read later.

| What waits | Who sees it | It leads to |
| --- | --- | --- |
| An agent stopped to ask, on a task or in a chat | Whoever gave it the task, or owns the chat's workspace; for 7 days | The chat |
| An automation asks for permission to use a tool | Whoever may decide it in the project | The run of the automation |
| A part of a spec to approve | Whoever was asked, and their [deputy](../specs/deputies.md) | The document |
| A Studio release to approve or to sign | Whoever may do it, never the person who wrote it | The releases of the agent |
| Questions somebody sent | Whoever they were sent to | The questions |
| A finished pull request | Whoever gave the agent the task; for 30 days, without a work item for 3 | The pull request at the Git host |
| New answers in a conversation | Whoever takes part in it | The document |

### Agents at work

The tasks that agents do in the cloud now, yours first, then those of the projects you see: what the agent does, what it
has spent and what it may spend. **Watch** opens the chat when you have access to its workspace; otherwise the link leads
to the task.

### Recent work

Your last specs, agents and chats. A chat is known from what its workspace reported in the last days; the workspace need
not run for this.

### Today

One line for each other member who did something in the last 24 hours: approved, released, started, worked on or commented
on something that you may see, or joined. What anybody says to an agent in Cowork is never told.

### What is left to set up

Only for owners and administrators (`org.update`), and only while something is left. The steps can be done in any order:

| Step | Done when |
| --- | --- |
| AI model | Your own connection answers, or the starter model is on |
| People | Somebody else is a member or invited |
| Company sign-in (owners, with a plan that has it) | Sign-in with the company account is on |
| Git host | A Git host is connected |
| Limits and policies | Somebody looked at the AI rules and saved them |

The same steps are on one page under Settings, **Setup**, where company sign-in, the Git host and the limits can be handed
over to a colleague by email ([setup.md](setup.md)).

A personal space has nobody to invite and no company sign-in, so these two are left out. **Hide this** puts the list away
in this browser; the line at the end of the page brings it back.

## One box

Write what you want to get done. The button changes with your words:

- Something that comes again and again ("every Monday", "whenever a letter arrives") starts in **Studio**.
- Something to build or to change ("customers should …") starts in **Specs**.
- A question or a task with a result at the end starts in **Cowork**, and so does everything else.

The words are read in your browser and sent nowhere for this. The three cards below the box take the same words to another
product. Your words stay in the memory of the tab until the product has them: they are in no address and no log.

**Attach files** and **Repository** stand below the words, and go with them to the product you choose: Cowork reads the files
with your first message, Specs keeps them as documents of the project, and Studio reads them as the procedure. Files alone,
or a repository alone, are enough to go on. With a repository the button leads to Cowork unless your words fit Specs.
While something waits for you, the box is one line for words alone: the page it leads to asks for the files and the
repository.

Enter starts, Shift+Enter is a new line. Only products that are on for your organisation are offered, the one of your work
first (**Your area** on the first page after signing up, and in your account).

## Cowork begins with a chat

When Home suggests **Start in Cowork**, press Enter to open Cowork with your message already visible.
You can also click the **Cowork** card to send your message there. **Preparing your chat…** appears while
Cowork opens your private workspace and wakes the runner. Keep the browser tab open. Once the runner is
ready, the message and reply appear together in the new conversation. If the workspace still needs a
model, Cowork saves your message as a draft while you configure it.

You can switch to Home, Specs or Studio while the runner starts. Return to Cowork to see the conversation.
For a repository task, `/o/<short name>/agents/start` handles repository selection and checkout.

**Attach files** (or drop them on the box) sends up to 10 files with the message. They are checked before anything starts:
an empty or a too large one says so at once.

When a step fails, your words, your files and the repository are still there: **Retry** sends the same message,
**Change the message** gives it back to the box. The usual reasons are written out: no workspace runner on this server, no
hours left in the plan, as many running workspaces as the plan allows, or no right to make a workspace.

**No AI model yet?** Before your first chat the page says so, with the way to connect one or the name of somebody who can.
You can start all the same: your message and its files wait in the chat until a model is there.

### Where is the code?

Work on code asks one question more. **Repository** opens it below the box: the repositories of every Git account that your
organisation connected, and code that somebody uploaded, in one list with a search. The ones you worked in last come first.
**No repository** goes on without code. When Home sends you here with words about code ("fix the login test"), the question
is open already and nothing starts before you answered it.

A repository gets a private workspace of yours that holds only this repository. Your next chat about it goes on in the same
one, which is much faster. A chat with several repositories, or in a shared workspace, starts in that workspace instead:
**Use several repositories, or name the workspace yourself** leads to the form.

### Set for you

What the platform chose stands below the question, and **Change these** changes it: the size of the workspace, its time
zone, and what the chat may cost. The size and the time zone belong to a new workspace; one that is there already keeps
its own.

### What a chat may cost

A chat that begins here may cost 5 US dollars, or what you chose last: 1, 5, 10, 25 or no limit. When it has spent that, the
agent stops, says so in the chat, and takes no message until somebody raises the limit. What it spent, the limit and the
field to change it are in the chat's details (the **i** at the top). Whoever may write in the chat may change it.

The cost is counted from the prices of the model. When the price of a model is not known, its work counts as $0.00 and the
limit does not stop it; the chat's details say so.

### May this repository run commands by itself?

The agent works in a repository from the first message. What the repository brings for agents is left out until the owner
of the workspace allows it: its hooks, skills, `AGENTS.md`, `CLAUDE.md` and steering files. Until then the agent asks before
each command. The question stands above the message box and names the commands and files; **Show everything** lists all.

- **Allow** is for this repository in this workspace, and is not asked again. The commands you saw are allowed with it. One
  that was not on the screen, or that is added later, is reviewed by itself (**Review hooks**).
- **Not now** puts the question away for this chat.
- When the repository changed while you looked, the question shows what it brings now and asks again.
- A repository with links that lead outside it cannot be allowed.

Tasks that agents do on their own in a project (threads) wait until the repository is allowed. The project's page asks for
it ([Connect a repository](connect-a-repository.md#starting-checking-out-and-trusting)).

### An answer goes on

Below the newest answer of a chat, when it is more than a sentence or two, stands what you can do with it:

| Button | What it does |
| --- | --- |
| **Save as creation** | Keeps the answer as a document of the workspace, under **Creations** |
| **Turn into a spec** | Opens [the start page of Specs](#specs-begin-with-one-question) with the answer in the box |
| **Make it a routine** | Opens [the start page of Studio](#studio-begins-with-the-procedure) with the answer in the box, where the organisation has Studio |

Nothing begins before you press the button there, and the chat stays as it is. An answer that is longer than the box takes comes as a
document, **Answer from a chat.md**. A Viewer, who can begin neither, does not see the last two. The desktop app has none of the three
below the answer; **Save as creation** is in the answer's menu there.

### Where an answer comes from

In an answer from documents (PDF, Word, Excel, PowerPoint, text), a statement with a dotted line under it names the words it comes
from. Choose it, and the document opens beside the chat with these words marked: a PDF at their page, any other document at the part
around them. **Open the whole document** opens it in the preview. Escape closes it.

The app looks for the words in the document itself. When the document does not have them, it says so and shows them as the answer gives
them: read the document before you rely on that part of the answer. Spaces, line breaks, capitals and the kind of quotation marks
do not count; every letter and digit does. A scanned PDF is a picture
without words that can be looked for, and the app says that instead.

The agent writes these links by itself, and not every model does it in every answer. A copy of the answer, and what
goes on in Specs, in Studio or as a creation, has the words without the links. The desktop app does the same.

## Specs begin with one question

`/o/<short name>/specs/start`. "What do you want to build or change?" One or two sentences are enough. Choose a project, or
name a new one: only you see it until you add people. Then the spec is made, named after your first sentence, and the
agent writes the first draft of its requirements while you watch: the document opens with the **Agent** tab beside it. If no
AI model can answer now the spec is there all the same, and its page says what is missing.

When the project has a spec of the same name already, the page says so and lets you choose: **Open it**, or **Start another
one**, which gets a number after its name, such as "Basket (2)".

### What is there already?

Three choices below the box. The last two can both be chosen:

| Choice | What it does |
| --- | --- |
| **Only the idea** | Nothing more is asked |
| **Existing code** | The repositories your organisation connected and code that somebody uploaded, in one list with a search. The chosen one is connected to the project, and the agent reads it before it writes |
| **Documents** | Files from your computer (Word, PDF, PowerPoint, Excel and others). They are kept as [knowledge](../specs/knowledge.md) of the project, and the first draft is written from them |

- **A project that has code already** says which repository its agent reads, and does not ask again. Only an Owner or Admin of
  the project connects one; an Editor reads whom to ask and starts without it.
- **Pages of Confluence, SharePoint, Google Drive or Notion.** Where your organisation uses
  [connected places](../specs/knowledge-sources.md), **Documents** lists its connections too. You choose the space, folder or
  pages there, and they are copied into the project before the agent begins. This is off until an operator turns
  `specs.knowledge_connected_sources` on for the organisation; the page speaks of files alone until then.
- **A file that cannot be read**, because of its type, its size or a secret in it, is named, and the agent goes on without it.
  When the documents are not all read after a minute and a half, the agent begins without the rest, and the page says so.
- The page shows each step: the project, the code, the documents, the spec. When one fails, everything you gave is still
  there, and **Write the first draft** goes on where it stopped: nothing is made twice.

The specs of the project you chose stand below, with what each waits for.

## Studio begins with the procedure

`/o/<short name>/studio/start`. Drop the written procedure (PDF, Word, HTML or plain text), or say in your own words what
the agent shall do. Both make a project; the assistant reads the files and drafts the rules and the workflow. Nothing runs
before you have checked every rule and a second person has approved a release.

## For developers

| Route | Rights | What it answers |
| --- | --- | --- |
| `GET /api/v1/orgs/:orgId/home` (`orgs.home.get`) | `org.read`, a browser session | What waits, the agents at work, what the person did last, what others did today, and what is ready to use |
| `GET /api/v1/orgs/:orgId/setup` (`orgs.setup.get`) | `org.update`, a browser session | How far each step of the setup is |

- The schemas are in `packages/platform-client/src/schemas/home.ts`, with the most entries of each list
  (`ORG_HOME_LIMITS`). The handlers are in `apps/platform-api/src/modules/home/`: `waiting.ts`, `work.ts` and `setup.ts`.
- Nothing is stored for the page. Each list is read with the rights of the page it links to, so an entry never leads to a
  "not found". A new kind of waiting entry needs a member in `OrgHomeWaiting`, its query in `waiting.ts`, and its words in
  `apps/web/src/home/waiting-words.ts`.
- The page is `apps/web/src/home/HomePage.tsx`; which product fits the words is `suggest-product.ts`, and the draft on its
  way is `draft.ts`. The three start pages are `cloud/agents/StartChatPage.tsx`, `specs/start/SpecStartPage.tsx` and
  `studio/start/StudioStartPage.tsx`.
- A spec begins in `apps/web/src/specs/start/start-spec.ts` (`SpecStarter`: the project, the code, the documents, the spec, the
  first draft). `documents.ts` beside it sends files to the project's knowledge and waits until they are read.
- A chat begins in `cloud/agents/chat-start.ts` (the steps and their problems), `chat-workspace.ts` (which workspace) and
  `first-message.ts` (the files and the message). The limit is `costLimitUsd` of a session: the engine checks it in
  `packages/server-core/src/sessions/session-manager/chat-cost-limit.ts` before a message and after each answer of the
  model. The question about a repository is `RepositoryTrustCard.tsx` in `packages/app-ui`.
- Tests: `apps/platform-api/src/modules/home/__tests__/home.integration.ts`, `apps/web/src/home/__tests__/`, and in a
  browser `apps/web/e2e/home.e2e.ts`, `specs/specs-start.e2e.ts` and `start-chat.e2e.ts` (the last tests of both need runner
  containers).
