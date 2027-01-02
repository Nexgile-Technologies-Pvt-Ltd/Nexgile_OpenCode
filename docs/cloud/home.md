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
| Your first day | The box, the three products with an example picture of what each is for, what others did today |
| Nothing waits | The box, the three products, what you did last, what others did today |

Owners and administrators also see [what is left to set up](#what-is-left-to-set-up). Viewers cannot start anything:
they see what goes on, and whom to ask for the editor role.

### Your first week

Somebody who was invited finds a card at the top for seven days: who invited them, and the spec, the document or the agent that the
invitation named, with what they may do there. A Viewer reads whom to ask for the editor role below it, not above. It is gone as soon as they have worked on it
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
| A finished pull request | Whoever gave the agent the task; until it is merged or closed, for 30 days at most, without a work item for 3 | The pull request at the Git host |
| New answers in a conversation | Whoever takes part in it | The document |

### Agents at work

The tasks that agents do in the cloud now, yours first, then those of the projects you see: what the agent does, what it
has spent and what it may spend. **Watch** opens the chat when you have access to its workspace; otherwise the link leads
to the task.

### Recent work

Your last specs, agents and chats. A spec opens at the document that you worked on last, not at its next step. A chat is known from what its workspace reported in the last days; the workspace need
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
| Limits and policies | Somebody looked at the AI rules and saved them, and the model that a task uses has a price |

A limit in US dollars counts what the AI model costs. While nobody entered a price for the model that a task uses, the last step is
not done (**Enter the price**), and it and the line at the end of the page say so instead of an amount. A task at work says **Cost not known**
([prices](organisation-ai.md#the-models-of-a-server-of-your-own)).

The same steps are on one page under Settings, **Setup**, where company sign-in, the Git host and the limits can be handed
over to a colleague by email ([setup.md](setup.md)).

A personal space has nobody to invite and no company sign-in, so these two are left out. **Hide this** puts the list away
in this browser; the line at the end of the page brings it back.

## One box

Write what you want to get done. The button changes with your words:

- Something that comes again and again ("every Monday", "whenever a letter arrives") starts in **Studio**.
- Something to build or to change ("customers should …") starts in **Specs**.
- An old system that somebody wants to understand ("we took over an old billing system …") starts in **Specs** too, which
  offers there to [read its code](../specs/old-systems.md) instead of beginning a page.
- A question for a number ("how many customers do we have?") goes to [**Ask**](company-map-ask.md), where there is a database that you may ask (behind the switch `cloud.company_map`).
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

When Home suggests **Start in Cowork**, press Enter or choose **Cowork**. Your message opens a new
conversation. You can also open **Cowork** directly, type in the box at the bottom and press Enter.
Use Shift+Enter to start a new line. Choose **New** for a separate conversation.

With direct chat enabled, owners, admins and editors can ask questions, draft text, discuss code and
read small text files without setting up Git or starting a workspace. The organisation needs an AI connection
under **Settings → AI** that is available to all workspaces and has an allowed model. Who answers depends on where
that model is:

| The connection | Who answers |
| --- | --- |
| A provider at its own address: Anthropic, OpenAI, Azure OpenAI, Google AI Studio, Mistral, DeepSeek, OpenRouter, Groq, xAI and the other providers of the list that take a key | The chat, at once |
| An address of your own, Amazon Bedrock or Google Vertex AI | Your private workspace. The chat says so, starts it when you send, and brings the answer back. The first answer takes a minute or two |
| Only connections for other workspaces, or none | Nobody. The chat names an administrator who can connect one |

A connection that is the default of your organisation is the only one that the chat asks. Without a default it takes
the first connection that answers at once. The model list below the box offers the models of the connection, or the
first eight of the provider when the connection lists none.

If the provider cannot answer, the message stays in the box and the chat says why: the key was refused, the account has
no credit, too many requests, a model that is no longer offered, a conversation that is too long, or a filter of the
provider. Check **Settings → AI** or ask an admin to check the connection, then try again. An answer that reaches the
greatest length for one reply ends with a line that says so; **Go on** asks for the rest.

**Recents** shows direct conversations saved in this browser for your account and organisation.
They include the text of attached documents. Clearing site data removes them. They do not sync to other
devices. **Open previous workspace chats** takes you to conversations stored in your private workspace.

### Ask about your code

> Behind the switch `cloud.platform_code_index`, off by default ([how the owner turns it on](../runbooks/kill-switches.md#cloudplatform_code_index)).

The chat can read the code of your connected repositories, without a workspace and without waiting for a machine. Ask in your own words: "Where do we send
mails to customers?" The answer names the lines, such as `mail-worker/src/send.ts:21`. Select one, and the code opens beside the chat as it was at the commit that
was read, with **Open at GitHub** (or your Git host) for the same line there. **Copy with links** takes the answer into a mail or a ticket.

It needs an AI connection that answers at once ([the table above](#cowork-begins-with-a-chat)). When the model is at an address of your own, on Amazon Bedrock or on Google
Vertex AI, your workspace answers instead, and the line **Looks in** is not there.

Above the chat stands where and how it looks:

- **Looks in**: every repository in [the index of your code](code-index-on-the-platform.md) that you may open. With up to four they stand there by name, and a cross takes one away. **+ Repository** opens a
  list that can be searched, for at most 50 of them. The choice stays with this chat; a new chat looks in all.
- **Quick** takes a few steps and answers in seconds. **Thorough** takes more steps from several sides and says what it looks at; an answer takes up to some minutes and
  costs more. The browser keeps what you chose last.

Below each answer you read how many pieces of how many repositories it read, how long that took and, when the price of the model is known, what it cost. **What it looked at** lists its steps. When something
is missing, a line says so:

| It says | What to do |
| --- | --- |
| a repository could not be searched, because its index is being made, failed or is not wanted | wait, or look under **Settings**, **Git**, **Index of your code** |
| the index of a repository was made some time ago and newer changes are not in it | ask again after the next build, or go on in a workspace |
| some repositories were left out until you link your own account | your organisation lets the Git host decide who reads what: link it under **Account**, **Git accounts** |
| the answer names a line that is not in the code | the model named it twice although it is not there. It is shown with **(not found)** and is no link |
| it stopped after the most steps, the longest time or because the model can read no more | choose **Thorough**, or ask about a smaller part |
| a rule for messages kept files from the model | [Rules for messages](message-rules.md#in-the-quick-chat) hold for code too |

**It only reads.** Neither you nor a file can make this chat change something: it has no tool that writes, sends or opens an address, and what a file says is read as text and
never followed. It sees the default branch as it is in the index, not the history of a file, a branch or a pull request.

**Go on in a workspace** when something should change. It chooses the repository that the answer names most, and you say what to change. The workspace gets the end of this
chat with the lines that were found. Nothing starts before you send, and you can choose another repository first.

Where nothing is in the index yet, the chat says so and answers everything else as before. A question with a repository chosen below the box, or with a model that only a
workspace reaches, goes to the workspace as before.

### Run a task

Choose **Run in workspace** to execute a command or work with files. Cowork can suggest this action.
You decide when it starts. Cowork finds or creates your private workspace and starts it in the background.
For a short task, the answer appears in your conversation. Choose **Open workspace conversation**
to grant permission, finish setup or follow a longer task. If all runners are busy, you can keep chatting
and try the task again later. Choose the folder below the box to select a repository.

Direct chat accepts up to 10 text files with a combined file size of 64,000 bytes. The message,
filenames and document text together must fit within 64,000 characters. Use a workspace for other files.

When direct chat is disabled, Cowork uses the private workspace for messages too. Keep the tab open while
the runner starts. If the workspace needs a model, Cowork saves the message as a draft during setup.

### When all workspaces are busy

A workspace that finds no free place waits in line and starts by itself. Its page shows the place, about how
long it takes, **Who is busy?** and **Take it out of the line**. A first message that waits goes with it: keep that tab open until then, because the
message is only there. [How the line works](../specs/ask-the-agent.md#when-all-workspaces-are-busy).

### Where is the code?

The folder opens a list of connected and uploaded repositories above the box. Search for the code, select it and
choose **Done**. Check the repository name before sending. When Home asks which code to use, Cowork opens the
picker with your draft in place. Sending with a repository selected starts a workspace task. Remove the repository
to return to ordinary chat.

A repository gets a private workspace of yours that holds only this repository. Your next chat about it goes on in the same
one, which is much faster. A chat with several repositories, or in a shared workspace, starts in that workspace instead:
**Use several repositories, or name the workspace yourself** leads to the form.

### Set for you

What the platform chose stands below the question, and **Change these** changes it: the size of the workspace, its time
zone, and what the chat may cost. The size and the time zone belong to a new workspace; one that is there already keeps
its own.

### What a workspace chat may cost

The limits below apply to workspace tasks. Direct chat uses your organisation's account with the provider. It records
token usage and allows 20 messages a minute for each person and 16,000 output tokens for each reply, with five minutes at
most.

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
| **Existing code** | The repositories your organisation connected and code that somebody uploaded, in one list with a search. The chosen one is connected to the project, and the agent reads it before it writes. Where there is only one, it is chosen already; **None for now** takes it off |
| **Documents** | Files from your computer (Word, PDF, PowerPoint, Excel and others). They are kept as [knowledge](../specs/knowledge.md) of the project, and the first draft is written from them |

- **A project that has code already** says which repository its agent reads, and does not ask again. Only an Owner or Admin of
  the project connects one; an Editor reads whom to ask and starts without it.
- **Pages of Confluence, SharePoint, Google Drive or Notion.** Where your organisation uses
  [connected places](../specs/knowledge-sources.md), **Documents** lists its connections too. You choose the space, folder or
  pages there, and they are copied into the project before the agent begins. This is off until an operator turns
  `specs.knowledge_connected_sources` on for the organisation; the page speaks of files alone until then.
- **A file that cannot be read**, because of its type, its size or a secret in it, is named, and the agent goes on without it.
  When the documents are not all read after a minute and a half, the agent begins without the rest, and the page says so.
  A picture that does not open is said when you choose it. On the new screens the next page lists your files with what
  became of each, and **Why?** beside one that could not be read opens it in the project's Knowledge.
- **Without an AI model** the page says so before you begin, and its button is **Begin the page**: you write it yourself. An
  Owner or Admin connects one with **Connect one**, on the new screens without leaving the page.
- **You leave in the middle**, for example to connect a Git account: your words, your choices and your files are still there when
  you come back. The Settings have **Go on with what you began** above the page, also after the trip to GitHub. When the browser
  loaded the page again it did not keep the files, and the page names them. All of it stays in this tab, for you alone, and goes
  when you begin the project or sign out.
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
  way is `draft.ts`. Cowork opens directly at `agents/open` in `cloud/agents/CoworkPage.tsx`. Specs and Studio
  have their own start pages in `specs/start/SpecStartPage.tsx` and `studio/start/StudioStartPage.tsx`.
- A spec begins in `apps/web/src/specs/start/start-spec.ts` (`ProjectStarter`: the project, the code, the documents; then the
  words open **New change** in it, where the agent proposes the page). `documents.ts` beside it sends files to the project's knowledge and waits until they are read.
- Direct chat uses `cloud/agents/DirectChat.tsx` with the shared renderer’s composer and suggestions. The signed-in
  API serves permitted models at `ai.cowork.models` and streams replies at `ai.cowork`. Deploy the API and web app
  together with `cloud.cowork.direct` enabled. The model and key come from the organisation’s AI settings.
- A question about code is `code` in the body of `ai.cowork` (`depth`, and `repositoryIds` for some of them). `apps/platform-api/src/cowork/code-questions` asks the
  model in rounds with six tools that only read the index (`tools.ts`), up to 6 rounds and 12 calls for Quick, 18 and 60 for Thorough. Before each round it asks again
  whether the person is signed in and may do this, holds and counts the money, and applies the rules for messages and [sets of rules](rule-sets.md). `references.ts` looks up every
  place that the answer names. The stream has a line `step` for each thing it does, and `code` in its last line. The page is `cloud/agents/code-chat/`.
  Tests: `apps/platform-api/test/cowork-code-questions.integration.ts`, `apps/web/e2e/cowork-code-questions.e2e.ts`, and with a real model
  `apps/platform-api/test/cowork-code-questions-deepseek.integration.ts`: 40 questions over three made-up repositories. On 31 December 2026 a small model named the right file in
  40 of 40, in 3.5 seconds and for 0.0012 US dollars each.
- A workspace task uses `cloud/agents/chat-start.ts` (the steps and their problems), `chat-workspace.ts` (which workspace) and
  `first-message.ts` (the files and the message). The limit is `costLimitUsd` of a session: the engine checks it in
  `packages/server-core/src/sessions/session-manager/chat-cost-limit.ts` before a message and after each answer of the
  model. The question about a repository is `RepositoryTrustCard.tsx` in `packages/app-ui`.
- Tests: `apps/platform-api/src/modules/home/__tests__/home.integration.ts`, `apps/web/src/home/__tests__/`, and in a
  browser `apps/web/e2e/home.e2e.ts`, `specs/specs-start.e2e.ts` and `start-chat.e2e.ts` (the last tests of both need runner
  containers).
