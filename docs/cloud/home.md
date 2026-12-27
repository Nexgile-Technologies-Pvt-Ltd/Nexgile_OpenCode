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

### Go on where you stopped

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

A personal space has nobody to invite and no company sign-in, so these two are left out. **Hide this** puts the list away
in this browser; the line at the end of the page brings it back.

## One box

Write what you want to get done. The button changes with your words:

- Something that comes again and again ("every Monday", "whenever a letter arrives") starts in **Studio**.
- Something to build or to change ("customers should …") starts in **Specs**.
- A question or a task with a result at the end starts in **Cowork**, and so does everything else.

The words are read in your browser and sent nowhere for this. The three cards below the box take the same words to another
product. Your words stay in the memory of the tab until the product has them: they are in no address and no log.

Enter starts, Shift+Enter is a new line. Only products that are on for your organisation are offered, the one of your work
first (**Your area** on the first page after signing up, and in your account).

## Cowork begins with a chat

`/o/<short name>/agents/start`. Send the first message, and the rest happens by itself: your private workspace is found or
made, its computer starts, and the message goes to the agent. The page shows the three steps; a first start takes a minute
or two. You can look at Home, Specs or Studio meanwhile.

When a step fails, your words are still there: **Retry** sends the same message, **Change the message** gives it back to
the box. The usual reasons are written out: no workspace runner on this server, no hours left in the plan, or no right to
make a workspace.

## Specs begin with one question

`/o/<short name>/specs/start`. "What do you want to build or change?" One or two sentences are enough. Choose a project, or
name a new one: only you see it until you add people. Then the spec is made, named after your first sentence, and the
agent writes the first draft of its requirements. If no AI model can answer now the spec is there all the same, and its
page says what is missing.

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
- Tests: `apps/platform-api/src/modules/home/__tests__/home.integration.ts`, `apps/web/src/home/__tests__/`, and in a
  browser `apps/web/e2e/home.e2e.ts`.
