# Organisation AI settings

An organisation's owners and admins can add the company's AI keys once and share them with the organisation's cloud
workspaces, and set the rules every cloud workspace follows: which models may be used, which MCP servers may start,
the permissions new sessions start with, whether anything may run with Bypass permissions, and whether members may add
their own AI connections. This page is for those admins, and for whoever runs the platform. The issue is WEB-17 (#459);
a workspace's own connections are [ai-connections.md](ai-connections.md) (WEB-06), and which providers work in the cloud
is [`docs/cloud-providers.md`](../cloud-providers.md) (RUN-11).

## Who can do what

The organisation role decides ([organisations-and-roles.md](organisations-and-roles.md)).

| | Viewer | Editor | Admin | Owner |
|---|---|---|---|---|
| See the shared connections (name, provider, models, workspaces) and the policies | yes | yes | yes | yes |
| See the last four characters of a shared key | | | yes | yes |
| Add, change, replace the key of or delete a shared connection (`secret.org.manage`) | | | yes | yes |
| See which model stands behind Recommended, Strong and Quick | yes | yes | yes | yes |
| Say whether the organisation uses AI at all, change the policies and those models, see and change what agents may spend (`org.update`) | | | yes | yes |

Nobody sees a key again once it is saved: no answer carries it, only its last four characters for owners and admins.
A write the role does not allow answers 403 `forbidden`; another organisation's people get 404 for every route.

## Shared connections

A shared connection is an API key with a provider preset, an optional base URL, the models it offers and a default
model. Its **slug** (lower-case letters, digits and `-`, at most 40 characters, set once) names it in the workspaces:
a workspace lists it as `org-<slug>`, a prefix a workspace's own connections cannot use.

**Workspaces.** A connection is for **all workspaces** of the organisation, or for **chosen workspaces** (at least one,
at most 500, each a workspace of the organisation that is not being deleted). A workspace that is deleted leaves the
lists it was in.

**Which providers can be shared.** The cloud's own rules (RUN-11's `providerAvailability({ host: 'cloud' })` and
`checkCloudEndpointUrl`), plus three of WEB-17's, all in `@nexgile/shared/config/org-ai-connections` so the page and
the API refuse with the same reasons:

| Refused | Reason key |
|---|---|
| A subscription sign-in (Claude, ChatGPT, Copilot): it is personal | `web.settings.ai.notShareable` |
| Vertex AI, Amazon Bedrock, Microsoft Foundry: they need more than a key, an address and models | `web.settings.ai.notShareable` |
| A provider the cloud does not offer (Qwen Code's local credential file, an unknown preset) | RUN-11's key (`cloud.ai.localCredentialFile`, `cloud.ai.unknownProvider`) |
| A provider type that is not the preset's (Anthropic is `anthropic`; a custom endpoint `pi_compat` or `anthropic`; Manifest, OpenCode Go and a catalog provider reached as OpenAI-compatible `pi_compat`; every other preset `pi`) | `web.settings.ai.providerTypeMismatch` |
| A custom endpoint, LiteLLM or LM Studio without a base URL | `web.settings.ai.baseUrlRequired` |
| A base URL that is not `https`, local, private, link-local (the metadata address), on another port than 80 and 443, an IP address instead of a name, or holds a user name, a query or a fragment | `cloud.ai.url.notHttps`, `cloud.ai.url.localAddress`, `cloud.ai.url.privateAddress`, `cloud.ai.url.closedPort`, `cloud.ai.url.ipAddress`, `cloud.ai.url.invalid` |
| No model listed where the provider brings no list of its own: a custom endpoint, an OpenAI-compatible one (`pi_compat`), Manifest, OpenCode Go, a catalog provider, Anthropic at another address | `web.settings.ai.modelRequired` |
| A default model that is not one of the listed models | `web.settings.ai.defaultModelNotListed` |

In development and test only, the local stack's fake model (`127.0.0.1:4120`, `host.docker.internal:4120`) passes the
address check, as RUN-11's runner and the web app's development builds let it.

Whether a provider's terms allow an organisation's key to be used by its members is RUN-11's terms review (the
"Organisation key" column of `docs/cloud-providers.md`); every row there is still pending review, so no preset is
refused for it yet.

**The key** is 8 to 4,096 printable characters without spaces. platform-api encrypts it with the organisation's key
(PLT-09's `encryptForOrg`, label `org-ai-connection`, bound to the connection's id) and stores only that and its last
four characters. It is decrypted only for the runner of a workspace in the connection's scope, for one answer. **Replace
key** stores a new one; the old one is gone at once.

**Agents that work while the key is replaced** go on. A runner hears of the new key with its next heartbeat, so for up to 30 seconds it still has the
old one. When the provider refuses that one meanwhile (401 or 403), the runner asks the platform at once and sends the same request again with the
new key: the chat shows no error. What stood still before, because the key had been refused, [goes on by itself](ai-connections.md#when-the-provider-does-not-answer).

**The first connection is the default.** When an organisation that has no connection adds one for all workspaces, it becomes the
[default shared connection](#policies) by itself, so that the agents of Specs can answer from then on. A later one does not, nor one for
chosen workspaces, nor the first one while [Nexgile's model](#nexgiles-model) answers. This finishes no step of the [setup](setup.md):
nobody has looked at the policies by it (`updatedAt` stays `null`).

**Deleting** a connection removes it from every workspace at their next fetch; sessions running on it stop working at
their next call. When it was the policy's default connection, the default is cleared.

## Policies

| Policy | Values | In a workspace |
|---|---|---|
| Allowed models | not managed, or up to 100 globs (`*` any characters) of up to 200 characters; empty: none | the model pickers list only matching models; the engine refuses others |
| Allowed MCP servers | not managed, or up to 100 globs on the server's name, `url:` or `command:`; empty: none | the engine starts only matching servers |
| Default permissions | not managed, or one of the engine's permission levels (`safe`, `ask`, `accept-edits`, `guarded`, `allow-all`) | new sessions start with them; a person may choose another level in a chat, and the small chats behind **Add Source** and the other **Add** and **Edit** buttons of the settings start with Bypass permissions, as they are there to make that one change. The steps of a task or a workflow run with nobody at hand to answer, so they start with Bypass permissions too, unless **Permissions** in the task's form (`defaults.permissionMode` in its `task.yaml`) says otherwise |
| Sessions may run with Bypass permissions | yes (default) or no | with no, nobody can choose the level, and whatever asks for it (an open or saved chat, a project, a task, an automation, the small chats and the steps above) runs in Auto, where a reviewer model checks each action that reaches outside the session's folders. Where nobody is at hand to answer, what the reviewer blocks is refused and the agent looks for another way. The default permissions cannot be Bypass permissions then |
| Members may add their own AI connections | yes (default) or no | with no, nobody adds a connection in a workspace (set up, save of a new one, duplicate: "Your organisation only allows its shared AI connections."); the workspace's existing ones stay and can still be changed or deleted |
| Chats can be looked back at | yes (default) or no | shown while `cloud.look_back` is on ([look-back.md](look-back.md)); with no, no chat of the organisation has **Look back**, nothing is kept of the steps, and no model is asked about them |
| Default shared connection | none, or a shared connection's slug | a workspace whose default is unset, gone or a shared connection uses it; a workspace's own default stays |

The first four reach a workspace as its managed settings (Settings > Enterprise), the way an organisation's policies
reach a desktop computer. A list given twice keeps one of each entry.

**The list of MCP servers is about the servers people add.** The agent in Specs (**Ask the agent**, and the agent jobs
that draft and check documents) reads the project through a connection to Specs that the platform makes for each answer.
It is part of the product, not a server somebody added, and it works whatever the list says: an organisation that allows
only its own servers still gets answers that rest on its documents, and security findings still reach its contacts. Only
that connection is left out of the match, while it has the address the platform gave it; a source that a person adds in
a workspace, also one to Nexgile Specs itself, needs an entry (`packages/shared/src/managed-settings/own-servers.ts`).

## An organisation that uses no AI

Some companies may not use AI at all: a contract, a regulator or the works council says so. An owner or admin says it once, at the top of
**Settings > AI**: **This organisation uses AI**, on until somebody turns it off and confirms it. From then on:

- **No agent works and nothing goes to a language model.** Ask the agent, drafts and checks, automations, cloud runs, Cowork and Studio are off for
  everybody, the organisation's workspaces get no connection and no model (also none of a member's own), and the MCP server gives nothing of the
  organisation to anybody's coding agent (`forbidden`, reason `uses_no_ai`). Agent jobs that run are cancelled within 10 seconds, a running
  workspace learns of it at its next heartbeat.
- **The pages leave out what needs an agent**, and ask nobody to connect a provider. Everything can be done by people: write, check, approve,
  plan, test, release.
- **Its emails offer no agent either**, also one that waited while the switch was turned (`<key>_noAi` of `web.notifications.email.*`). A system with an
  MCP server, which only agents ask, is not called, and nobody is told that its sign-in ends.
- **What our own servers do stays**, because nothing leaves them: search by meaning, text recognition in scans, transcripts of recordings, the checks of
  the texts and of personal data.
- **Nothing is lost.** The connections, their keys and the policies stay as they are and work again once the switch is on.

The switch is `org_ai_policies.uses_ai`. Every instance of platform-api reads the organisations without AI together with the feature flags (at once on a
change, else every 10 seconds) and takes every flag with `needsAi` for off (`cloud.ai`, [kill-switches.md](../runbooks/kill-switches.md#cloudai)).
A new feature where an agent works or a model is asked gets `needsAi: true` in the registry; `apps/platform-api/src/flags/__tests__/needs-ai.test.ts`
lists the flags that speak of an agent and do not have it, with the reason.

## What agents may spend

The card **What agents may spend** on the AI page holds eight numbers for the whole organisation. Each has a standard, the
service's own number, which holds while its line is empty. Owners and admins set a higher or a lower one, up to a bound of the
service. They see beside each how much of it is used now. Limits for each person and for everything together, also for chats and threads, are
[budgets in money](budgets.md); the first limit that ends stops the work.

| Number | Standard | At most | What happens when it is reached |
|---|---|---|---|
| **Specs and Studio in a day** (`specsDayUsd`): what [agent jobs](../specs/agent-jobs.md), Ask the agent, Studio's assistant, [runs of test cases](../specs/tests.md#running-cases-with-the-agent) and walks through [programs whose source is lost](../specs/lost-programs.md) cost, with the cap of each that is not finished | 25 USD | 1,000 USD | The next request is refused (402 `quota_exceeded`, `details.limitKey: 'specs.agent.daily_cost'`); the message says who can raise it (`details.raisable`), and to try again in a few minutes while only work that goes on now holds the rest of the day (`details.held`): each answer and job holds what it may cost at most until it ends. An automation then tries again every minute for half an hour. A run of test cases ends before its next case, and waits a minute instead while only other work holds the rest |
| **One request to write** (`requestUsd`): what one request in a chat may cost in all when its answer goes on over several parts ([Longer work](../specs/ask-the-agent.md#longer-work)) | 10 USD | 200 USD | The work stops with what is written; the chat says how much the rest needs and who can allow it, with **Go on** |
| **Reading old systems in a day** (`recoveryDayUsd`): the [long recovery runs](../specs/recovery-runs.md), apart from the number above | 25 USD | 1,000 USD | The runs pause and go on by themselves when there is room again |
| **Cloud runs in a day** (`runsDayUsd`): what finished [cloud runs](../specs/run-in-cloud.md) spent, with the budget of each that started | 200 USD | 5,000 USD | The next run waits for its turn; an automation's is refused |
| **One cloud run** (`runUsd`): the largest budget somebody can give one run | 50 USD | 500 USD | 422 `budget_invalid` |
| **Cloud runs at once** (`runsAtOnce`) | 20 | 100 | The next run waits for its turn; an automation's is refused |
| **Specs jobs at once** (`jobsAtOnce`) | 3 | 10 | The next job waits for its turn |
| **Questions a person in a day** (`answersPerPerson`): for the agents of Specs, and as many for those of Studio | 60 | 500 | 429 `rate_limited` until the next day |

- **A day** is a day by UTC; the card says when the next one begins on the reader's clock.
- **A run of test cases** may take a hundred cases and 20 USD, so it holds what it spent and the cap of the case it works on (1 USD), not
  all of that. Its dialog says before the start what the picked cases cost at most; so does the page of an old program.
- **A change holds at once**, for the next piece of work. Work that is going on is never stopped by a lower number, but a run of test
  cases, which looks before each case. After a change,
  cloud runs that waited for a limit start as far as there is room; a run that waited with a larger budget than a whole day has now
  gets that day's budget.
- **The least** for Specs and Studio is what one job holds for itself (1 USD): with less, none would ever start.
- **Nexgile's own model** keeps its own, lower limit of a day ([below](#nexgiles-model)); nobody in the organisation can raise it.
- **Prices.** The cost is counted with the prices of the models. A model of your own server without prices costs nothing here, so no
  limit in US dollars stops it ([The models of a server of your own](#the-models-of-a-server-of-your-own)).
- Saving them, like saving the policies, finishes that step of the [setup](setup.md), and whoever was handed the step sees the card
  too. A member or a viewer does not: the numbers say what the organisation spends.
- Two admins at once are told, as with the policies.

Whoever runs the platform sets the standards and the bounds
([platform-api.md](platform-api.md), `AGENT_LIMITS_MAX_*` and the variables named there). More agent jobs at once need more of the
machine that runs them, so look at its size before raising that bound.

## Models for hard and for simple work

A person who hands work to an agent chooses a word, never the name of a model. The card **Models for hard and for simple work** on the AI
page says which of the organisation's models stands behind each word.

| Word | For | What it takes |
|---|---|---|
| **Recommended** | Everything, until somebody says otherwise | It decides by the work: see below |
| **Strong** | Hard work | The strong model does all of it |
| **Quick** | Simple work | The quick model does all of it |

What **Recommended** takes, once an admin has chosen the models:

| Work | Model |
|---|---|
| In a [cloud run](../specs/run-in-cloud.md#which-model-does-what): the agent that builds, and the one that checks | Strong |
| In a cloud run: the two agents that read first, and the one that tries it out | The one between |
| In a cloud run: the sentence on the pull request | Quick |
| Checking documents (an [automation](../specs/automations.md)'s analysis of requirements, its check against the code) | Strong |
| Sorting [feedback](../specs/feedback.md), what a theme says, the summary of a long chat | Quick |
| Everything else that an automation does | The one between |

The project's agent has the words too, in a chat, in a draft beside a page, in an automation and in a skill. What it does
decides, in one answer:

| Work of the project's agent | Model |
|---|---|
| Writing: a page, a design, a change, a draft or a refinement beside a page, and all longer work that writes | Strong |
| Checking: contradictions, what is missing, a comparison, a check against the code | Strong |
| Finding and listing something, sorting, grouping, a summary | Quick |
| The helpers of an answer that writes or checks: they only find and read | Quick, while it is on the same connection |
| Every other question | The one between |

The words of the question say which it is (`packages/spec-model/src/question-work.ts`; English, German and French are read, any other language
is taken as *every other question* unless it asks to write).

- **Who chooses.** Owners and admins, once for the organisation; everybody else reads the card. The choice holds from the next run or answer
  on; what runs now is not changed.
- **A start.** While nobody has chosen, the card shows a start that is worked out from the names of the models on offer: the largest for
  Strong, a small one for Quick, one between them for Recommended, and the default model wherever its size fits. An admin takes it as it is
  or changes it. Until then **Recommended leaves everything as it was**: each run, job and answer works with the model it always took.
  **Strong** and **Quick**, where somebody chooses them, take the models of the start. The project's agent takes the
  start for Recommended too; a cloud run does not.
- **What can be chosen.** Every model of a shared connection that the policy *Allowed models* lets through.
- **One model.** Where the connections offer one model, all three words mean it, and nobody is asked to choose.
- **A model that is no longer offered** (its connection was deleted, it was taken out of the list or of the policy): the next one that fits does
  the work, the nearest in size and of the same connection where there is one. The card names it, and so does the page of each run. The choice
  itself stays as it was made until an admin changes it.
- **A connection for chosen workspaces** reaches only those. In another workspace the next model that fits works.
- **Removing the choice** brings back how it was before.
- **Nexgile's own model** is one model, so the words mean nothing there. A person's own connection in a workspace is never named by a word.

People meet the words at a [work item](../specs/work-items.md) (the field **Model**), in the window of a [cloud
run](../specs/run-in-cloud.md#which-model-does-what), at **Build** on the Plan page, in an
[automation](../specs/automations.md#how-hard-its-work-is) and in a [skill](../specs/skills.md#how-hard-its-work-is). The name of the model is
in the tooltip. Agent jobs that a person starts and questions in Ask the agent keep the default model, or the one that the person chose in the
chat.

### The picker with prices

There is one picker for all of these places, for the chat, for a draft beside a page and for a
[long run](../specs/recovery.md): one word, and behind it "How strong shall the model be?" with what each word is good for and about what
it costs. Names of models are seen only under **Details**, of the picker and of an answer.

- **The word is stored, never the name.** An admin who puts another model behind Strong changes the next answer of every chat that says Strong.
  The answer says it under its Details: which model wrote it, which one it was before, and which one it stood in for.
- **What it costs** comes from the connection: the price that somebody entered for a model of
  [a server of your own](#the-models-of-a-server-of-your-own), or the one that its provider publishes. Once three chats began with an answer of
  the same kind by the same model, the middle of what those did cost is said instead. A further answer in a chat costs less when it comes soon after:
  the model still knows what it read. Without a price it says "no price known", never $0. Guests see no prices.
- **A chat with a named model keeps it**, and one can still be named, under Details. When that model is no longer allowed, Recommended answers.
- **One model only**: there is no picker, and all three words mean that model.

The kill switch `specs.model_words` ([kill-switches.md](../runbooks/kill-switches.md)) takes the choice away everywhere: every run, job and
answer then works with the model it took before there were words. What was chosen stays stored.

The code: `apps/platform-api/src/modules/ai-settings/model-words.ts` (what stands behind a word, and what comes next),
`packages/platform-client/src/schemas/model-words.ts` (the words, and which work takes which model) and
`apps/web/src/settings/ModelWordsPanel.tsx`.

## Two admins at once

Every connection and the policy carry a `version`. A change sends the version the page read (`expectedVersion`; 0 for a
policy never saved); when someone else changed it meanwhile, the answer is 409 `conflict` with
`details: { reason: 'version_conflict', currentVersion }` and nothing is changed, so nobody overwrites another's
change without seeing it. Saving the same values again changes nothing and writes no audit row. The switch of
[Nexgile's model](#nexgiles-model) is not a change of the policy: a policy form that was open when an owner used it
still saves, also the first one of an organisation.

## The AI page

Every member of the organisation finds it in the organisation's settings, **AI** (`/o/<slug>/settings/ai`; the web
app's `apps/web/src/settings/AiSettingsOrgPage.tsx`). Owners and admins change it; everyone else sees it read only,
without the ends of the keys.

- **Shared connections**: a table with each connection's name and workspace slug (`org-<slug>`), provider, models,
  workspaces ("All workspaces" or how many were chosen), the key as `••••` and its last four characters (owners and
  admins), the last error a workspace reported (owners and admins; see [When a shared connection
  fails](#when-a-shared-connection-fails)), and when it was last changed. **Add connection** opens a dialog with the name (the slug is made from it and
  shown), the provider (the presets the cloud can share first; the others under "Cannot be shared" with the reason
  when picked; **Another provider**, for an address of your own, is the last one), the API for a custom endpoint (OpenAI-compatible or Anthropic), the base URL, the models (one a line,
  with the preset's known models a click away), for a server of your own [what its models can do and
  cost](#the-models-of-a-server-of-your-own), the default model, the API key (a password field, emptied when the
  dialog closes) and the workspaces. **Edit** changes everything but the slug and the key; **Replace key** stores a new
  key; both say at once [whether the key works](#whether-a-key-works); **Delete** waits until the connection's name is typed. At 50 connections Add connection is disabled with the
  limit's words.
- **Policies**: each allowed list is off (not managed) or a list, one glob a line, with how many entries it holds and
  a warning when it is empty (nothing allowed); "Test a model id" says whether the allowed-models list lets a model id
  through (`isModelAllowed`, as the engine checks it). Then the default permissions, "Sessions may run with
  Bypass permissions" (turned off, a default of Bypass permissions becomes Auto), "Members may add their own AI
  connections in their workspaces" and the default shared connection. Save says the change applies to running
  workspaces within a minute. While nobody has saved the policies yet and nothing was changed, the button says **Keep the
  defaults**: pressing it says that somebody looked at them, which finishes that step of the [setup](setup.md).
- **Checks in the browser**: the dialog and the policy form refuse what the API would refuse with the same reason
  keys (the shared rules above, the key's length and characters, 100 globs of 200 characters) before sending anything.
  A field the server still refuses shows the server's reason under it.
- **Two admins at once**: when the answer is 409 `version_conflict`, the dialog or the policy form says "Someone else
  changed these settings. Reload to see their change; your edits are kept below." with **Reload**, which shows what
  they saved and keeps what you changed: a field that one of you changed has that change, a list has the changes of both, and
  where you both changed one other field, yours is kept.

### The makers that are ready to choose

This part shows when the switch `studio.gaps.mdl` is on for the organisation ([switches of Studio](../agents/new-parts.md)). The dialog
then puts the makers of models that a Runtime knows too at the top of the list, under **Ready to choose**: Google AI Studio, DeepSeek,
Groq, Hugging Face, Nvidia NIM, xAI, OpenAI, Mistral, Cohere, OpenRouter and Together. Every other provider stands below, as before.
Nvidia NIM, Cohere and Together are new in this list.

With one of them chosen, the dialog says before anybody enters a key:

- **where you find the key**, as a link to the maker's own page;
- **what the maker can**: tools, pictures, text in pieces, an answer in a fixed shape, thinking, a cache of prompts and its limits;
- **where the texts go**, how long the maker keeps them, and whether it learns from them. Each has a link to the page of the maker that says it, and the day on which we read
  that page. Where a maker names no place or no time, the dialog says so;
- for Nvidia NIM, that its keys are for trying things out, not for work with customers.

The same facts stand in the Console of a Runtime ([Add a provider](../agents/models.md#add-a-provider)): both read
`packages/agent-spec/src/model-makers/`. With an address of your own (**More options**) nothing is said about the texts, because then
your own server gets them and not the maker.

Cohere lists no models that every key can use, so you name one: the models that we know are a click away. The key of Cohere
is not tried, like that of an address of your own: the first answer of an agent shows whether it works.

Nobody has tried Nvidia NIM, Cohere and Together here with a real account yet. The steps for it stand in
[#2113](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).

When the switch is turned off, the list is as it was before, and the API refuses a new connection to one of the three
(`cloud.ai.unknownProvider` at `body.presetId`). A connection that is there stays and works, and can be edited and deleted.

### Whether a key works

As soon as a connection is added, or its key replaced, the platform asks the provider one tiny question with that key and
says what came back. This holds in every place where a connection is added: on this page, in Specs where the agent misses
one, and on the start page.

| The provider | What happens |
|---|---|
| answers | "DeepSeek answered: the key works." |
| does not accept the key | The dialog asks for another key and stays open. **Later** leaves the connection as it is |
| accepts it, but the account has no credit left, is over its rate limit, or cannot use the model | The page says so. The key is right |
| does not answer within 20 seconds, or fails | The page says that nobody knows yet |
| is not asked: the address is one that only a workspace reaches (Another provider), or the policies allow none of its models | "The key could not be tried from here. The first answer of an agent shows whether it works." |

**Don't wait** closes the dialog while the provider is being asked: the connection is saved already. The question goes only to
the provider's own address, as in [Cowork's chat](home.md), and its few tokens are counted there too. What the provider wrote is
neither shown nor stored, and a check changes nothing: not the last error of the connection either.

### The models of a server of your own

Nexgile knows the limits and prices of a provider's own models. It knows nothing about the models behind a custom endpoint, LM Studio,
LiteLLM, or Anthropic at an address of your own. For those, the dialog has **What your models can do and cost**, a fold for each
listed model. Each field may stay empty:

| Field | What it does | When it is empty |
| --- | --- | --- |
| **Context window (tokens)** | How much of a chat the model can read. Before a chat outgrows it, the agent sums it up. | 131,072 |
| **Longest answer (tokens, thinking included)** | The most the model may write in one answer. A model that thinks for long needs more: what it thinks counts. | 32,768, and 8,192 where the server says that it takes no such number |
| **Reads pictures** | Whether pictures are sent to it. | No |
| **Price of input**, **of input from the cache**, **of output** | US dollars for a million tokens. What the agent does is priced with them. | 0, and for the cache the price of input |

**Give prices if you use budgets.** Without them all work costs 0 US dollars, so no budget and no cost limit stops anything: not that of
a [long recovery run](../specs/recovery-runs.md#what-counts-as-spent), nor those of [the agent's jobs](../specs/agent-jobs.md). An
answer already counted keeps its cost. A running workspace takes a change within a minute.

An owner or admin who types more tokens than the model can do gets the server's own refusal in the chat, so take the numbers from the
server's documentation or settings. In the API the field is `modelDetails`, by model id: `contextWindow`, `maxOutputTokens`,
`readsImages`, `inputPrice`, `cachedInputPrice` and `outputPrice`. Entries of models that are not listed are dropped. Of a provider's
own models only the prices are kept.

**The prices of your contract.** An organisation that pays a provider other prices than those of its public list enters them the same way, at the
connection of the provider, while [budgets in money](budgets.md) are on. What a budget counts is worked out with them. A price that stays empty is the
one of the list, except that of a cache, which follows the price of input as it does on the list.

**A small context window.** The agent's instructions and all its tools take about 48,000 tokens in a Code chat. Below a window of
about 107,000 to 119,000 tokens, depending on the kind of chat, the model gets only the tools to read, search, edit, run commands, plan and ask, and finds the others by name when
it needs one, so a model with 32,000 tokens can work too. It summarizes a long chat earlier. With less room than its instructions take,
the chat says "The model has no room left to answer".

**The Specs agent needs a larger one.** Its instructions, its 105 tools and what it knows of the project take about 84,000 tokens
before the first word of an answer, and with a long skill such as Reverse engineering about 100,000. In a window of 131,072 tokens
that leaves room for questions and for one document, but Reverse engineering ended with "What the agent read for this question fills
the model's memory" on a repository of three files (measured on 2026-12-29 with `deepseek-flash`). Many models of today read far more
than 131,072 tokens: enter the real number under **What your models can do and cost**, and choose a model with at least 200,000 for
Reverse engineering.

## In a workspace

In a cloud workspace's Settings > AI Provider a shared connection carries the label **Organisation**; its menu offers Set as
default and Validate Connection, never Rename, Edit, Model settings, Duplicate or Delete (the runner refuses those
anyway). The list follows a change without a reload: the runner tells the open tabs as soon as it stored one. When the
policy turns off members' own connections, a change the runner refuses shows the organisation's words ("Your
organisation only allows its shared AI connections.", "This connection is managed by your organisation.") instead of
WEB-06's owner note.

Settings > Enterprise shows the managed policies with "Set by your organisation in Nexgile Cloud" in place of the
policy file's location (`cloud.enterprise.source`), and its words name the organisation where the desktop's name MDM,
Group Policy or a policy file (`cloud.enterprise.description`, `managedDescription`, `noneDesc`). A change shows on an
open page at the runner's next heartbeat, as the connections do. The web host offers that page whenever the runner
answers `managedSettings:get`; its OpenTelemetry section shows while the runner offers it, and the desktop's audit
record export does not (the organisation's audit log replaces it).

### In Specs' Ask the agent

A chat of Ask the agent answers on the default connection unless its person chose one of the models the shared
connections offer the project's agent, within Allowed models (AGT-7,
[Choosing the model](../specs/ask-the-agent.md#choosing-the-model)). A change of the connections or of Allowed models
applies at the chats' next answers: a chat whose model is no longer offered answers on the default and says so.

## When a shared connection fails

A chat on a shared connection can fail because of the connection: the provider refuses the key, the account has a
billing problem, the rate limit is reached, the model is not found or does not support tools, the provider's data
policy refuses the request, or the provider is down or out of reach. The person in the chat reads what went wrong; for
a refused key or a billing problem the error adds that the organisation shares the connection and that an admin repairs
it. While the provider only makes a request wait ("too many requests"), the chat says so and for how many seconds.
So that an admin sees why without opening the workspace, the AI page's **Last error** column shows, for owners and
admins, the newest such error a workspace reported for each connection: what went wrong in words (for a refused key,
"The provider refused the key. Replace the key."), in which workspace ("a deleted workspace" when it is gone since) and
when; "None reported" otherwise. Below 768 px it shows under the connection's name.

- **What is reported.** The runner reports a `typed_error` of a chat whose connection (or, without one, the workspace's
  default) is an `org-` one, when its code is one of `AI_CONNECTION_ERROR_CODES` (`invalid_api_key`,
  `invalid_credentials`, `expired_oauth_token`, `token_expired`, `billing_error`, `rate_limited`, `invalid_model`,
  `model_no_tool_support`, `data_policy_error`, `service_error`, `service_unavailable`, `provider_error`,
  `network_error`, `proxy_error`). It sends `runner.warning` with `code: 'org_ai_connection_error'`, the connection's
  slug, the error code and the AI settings version it applied, through the events outbox
  ([runner-control-channel.md](runner-control-channel.md)): the code only, never the error's text, which can quote the
  provider's answer. At most one report per connection and code every 10 minutes from a runner (a refused key fails
  every chat).
- **What the platform keeps.** The event is kept as every runner event is (30 days). Its sink stores the code, the time
  and the workspace on the connection when the workspace is in the connection's scope and the report is about the
  connection as it is now: a report made with settings older than the connection's last change of key, provider,
  address or models does not count. A later report replaces an earlier one, never the other way round; a runner's clock
  ahead of the platform's is taken as the platform's now.
- **What clears it.** Replace key, or an edit of the preset, provider type, base URL, models or default model. A
  rename, a change of the workspaces or of the policy keeps it. It is the last error with its time, not the state of now:
  chats go on with the connection, and the Specs agent waits 15 minutes after a refused key before it tries again
  ([agent-jobs.md](../specs/agent-jobs.md#when-the-agent-cannot-start)).
- **Who is told.** Agents also work when nobody looks, so an error that lasts until a person does something is sent to
  every owner and admin, in the app and by email (`ai.connection_failing`, [notifications.md](notifications.md)): the
  key was refused, a billing problem, the model is not offered or takes no tools, the data policy refuses
  (`AI_CONNECTION_STOPS` in `packages/platform-client/src/schemas/ai-settings.ts`). A rate limit, an outage and the
  network pass by themselves and tell nobody. The same reason is told once, again after a week while it is still
  reported, and at once when the connection was changed and stops again; two reasons that take turns are told at most
  once a day each. `org_ai_connections.stop_told` and `stop_told_at` keep what was told last.
- **Who sees it.** `lastError` (`{ code, at, workspaceId, workspaceName }`) is in the connection for owners and admins,
  null for editors and viewers, whose page has no such column.

## Nexgile's model

ACC-5 (#636, [ADR 0018](../adr/0018-hosted-default-model.md)): a new organisation can draft and ask the Specs agent
before anyone adds a shared connection, on a model Nexgile pays for: Anthropic's API with a key the platform holds.
It is **off for every organisation until the owner sets its prices**.

- **Offered** when platform-api has the platform's key (`PLATFORM_HOSTED_MODEL_API_KEY`) and the rollout flag
  `specs.hosted_model` is on for the organisation (off by default; an operator allows one organisation with `bun run
  admin flags set specs.hosted_model --allow-org <slug>`, [the runbook](../runbooks/kill-switches.md#specshosted_model)).
  While it is not offered, nothing changes anywhere: the routes below answer `offered: false`, Settings > AI shows no
  switch, and ACC-2's setup card asks for a connection as before.
- **In use** when offered, not turned off by an owner, the policy names no default shared connection (or one that
  was deleted), and its **Allowed models** match at least one of Nexgile's models (the runner gets only those; when
  they match none, Settings > AI says so and the setup card asks for a connection). The organisation's own default
  connection always wins: once an admin sets one, the agent uses it.
  Readiness ([agent-jobs.md](../specs/agent-jobs.md#when-the-agent-cannot-start)) is then ready, and **Draft** and
  **Ask the agent** run on it.
- **Only the Specs agent uses it.** The runner of a Specs agent workspace (`workspaces.kind = 'specs_agent'`) gets it
  in its AI settings as the connection `org-platform-default` ("Nexgile's model"); a job or a chat turn on it names that
  connection, and no other workspace, nor a person's own workspace, ever gets it. The slug `platform-default` is
  reserved: a shared connection cannot take it (400 `validation_failed`, `web.settings.ai.slugReserved`).
- **A chat's own model wins** (AGT-7): a chat whose person chose a model of a shared connection answers on that
  connection, within the organisation's own limits; when that model is no longer offered, the chat falls back to
  Nexgile's model and its caps.
- **The key stays with the platform.** No answer to a person, log line or audit row holds it; the runner's key proxy
  keeps it out of the agent's processes (RUN-20). The runner meters its turns as `connectionKind: platform`, so the
  cost appears on the usage page (PLT-11) like any other.
- **Its own caps.** A job stops at 1 USD as every job does; an organisation's jobs and turns on Nexgile's model stop at
  5 USD a day (`PLATFORM_HOSTED_MODEL_DAILY_COST_USD`, never above the agent's 25 USD a day) and at its plan's monthly
  AI cost (`ai.cost_estimate_microusd.monthly`): both answer 402 `quota_exceeded`.
- **Owners can turn it off** in Settings > AI (**Nexgile's model**, a switch only owners can use; admins and the
  others see whether it is in use). Off, the setup card of ACC-2 comes back, with a line that an owner turned Nexgile's
  model off. A running agent workspace learns of any change (the switch, the flag, the key or the models) at its next
  heartbeat.

| Route | Action | |
|---|---|---|
| `GET /api/v1/orgs/:orgId/ai-hosted-model` | `org.read` | `{ hostedModel: { offered, enabled, inUse, modelsAllowed, canChange, provider, models, dailyCostUsd } }`; `canChange` only for owners |
| `PUT /api/v1/orgs/:orgId/ai-hosted-model` | `billing.manage` (owners) | `{ enabled }` → the same answer; 404 `not_found` while it is not offered |

The settings of platform-api (none of them in the repository; [secrets-and-keys.md](secrets-and-keys.md)):

| Variable | |
|---|---|
| `PLATFORM_HOSTED_MODEL_API_KEY` | Anthropic API key the platform holds; unset, Nexgile's model is never offered |
| `PLATFORM_HOSTED_MODEL_MODELS` | Comma-separated models, the first the default; default `claude-opus-5-5`, at most 10 |
| `PLATFORM_HOSTED_MODEL_DAILY_COST_USD` | An organisation's daily cap on it; default 5, never above `SPECS_AGENT_ORG_DAILY_COST_USD` (the lower one holds) |
| `PLATFORM_HOSTED_MODEL_FAKE_URL` | Development and tests only: the fake model (`infra/dev/fake-llm.ts`) instead of Anthropic; refused elsewhere |

## Limits

| Limit | Value | Answer |
|---|---|---|
| Shared connections an organisation | 50 | 402 `quota_exceeded` with `details.limit: 'ai_connections_per_org'` |
| Entries of an allowed-models or allowed-MCP-servers list | 100, each at most 200 characters | 400 `validation_failed` |
| Models of a connection | 100 | 400 `validation_failed` |
| Chosen workspaces of a connection | 500 | 400 `validation_failed` |
| Reads a person | 120 a minute | 429 `rate_limited` |
| Writes a person | 30 a minute | 429 `rate_limited` |
| Checks of a key a person | 10 a minute | 429 `rate_limited` |
| Nexgile's model, an organisation's agent cost a day | 5 USD (`PLATFORM_HOSTED_MODEL_DAILY_COST_USD`) | 402 `quota_exceeded` with `details.limitKey: 'specs.agent.daily_cost'` |
| Nexgile's model, the plan's AI cost a month | the plan's `ai.cost_estimate_microusd.monthly` | 402 `quota_exceeded` with `details.limitKey: 'ai.cost_estimate_microusd.monthly'` |
| The runner's fetches | 120 an hour a runner instance | 429 `rate_limited` |

[limits.md](limits.md) lists them with every other limit.

## The API

| Route | Action | |
|---|---|---|
| `GET /api/v1/orgs/:orgId/ai-connections` | `org.read` | `{ items, limit }`; `keyLast4` and `lastError` are null for editors and viewers |
| `POST /api/v1/orgs/:orgId/ai-connections` | `secret.org.manage` | `{ slug, name, presetId, providerType, baseUrl?, models?, defaultModel?, apiKey, workspaceScope, workspaceIds? }` → 201; `Idempotency-Key` refused (the body holds a key); a taken slug 409 `details.reason: 'slug_taken'` |
| `PATCH /api/v1/orgs/:orgId/ai-connections/:connectionId` | `secret.org.manage` | `expectedVersion` and any field but the slug and the key; `null` clears `baseUrl` or `defaultModel` |
| `PUT /api/v1/orgs/:orgId/ai-connections/:connectionId/key` | `secret.org.manage` | `{ apiKey }` |
| `DELETE /api/v1/orgs/:orgId/ai-connections/:connectionId` | `secret.org.manage` | 204 |
| `POST /api/v1/orgs/:orgId/ai-connections/:connectionId/check` | `secret.org.manage` | No body. `{ result, model }`: `works`, `credentials`, `balance`, `limited`, `model`, `no_answer` or `not_tried`, and the model that was asked (null when nobody was) |
| `GET /api/v1/orgs/:orgId/ai-policy` | `org.read` | `{ policy, usesAi }`, version 0 and `updatedAt: null` before the first save |
| `PUT /api/v1/orgs/:orgId/ai-use` | `org.update` | `{ usesAi }` → the policy's answer; the policy, its version and the connections stay as they are |
| `PUT /api/v1/orgs/:orgId/ai-policy` | `org.update` | `{ expectedVersion, allowedModels, allowedMcpServers, defaultPermissionMode, allowBypassPermissions, allowWorkspaceConnections, defaultConnectionSlug }`, all of them (`null`: not managed) but `allowBypassPermissions`, which stays as it is when it is left out. `allow-all` as the default while `allowBypassPermissions` is `false` answers 400 |
| `GET /api/v1/orgs/:orgId/agent-limits` | `org.update` | `{ agentLimits: { own, defaults, min, max, today, version, updatedAt } }`; `own` has null where the standard holds |
| `PUT /api/v1/orgs/:orgId/agent-limits` | `org.update` | `{ expectedVersion, own }`, all seven numbers (`null`: the standard); one out of bounds is 400 `validation_failed` at `body.own.<name>` |
| `GET /api/v1/orgs/:orgId/ai-model-words` | `org.read` | `{ chosen, suggested, gone, standIns, models, mayChange, version, updatedAt }`; `chosen` is null while nobody chose |
| `PUT /api/v1/orgs/:orgId/ai-model-words` | `org.update` | `{ expectedVersion, models }`: all three words, each `{ connection, model }`, or null to remove the choice; a model that is not offered is 400 `validation_failed` at `body.models.<word>` |

Every answer is `Cache-Control: no-store`. A refusal of the rules above is 400 `validation_failed` with one
`{ path, message }` per problem, `message` being the reason key. Schemas: `@nexgile/platform-client`
`schemas/ai-settings.ts`; the code: `apps/platform-api/src/modules/ai-settings/`.

## The runner's side

Every change to a shared connection or the policy raises the organisation's AI settings version
(`org_ai_settings.version`). A runner's heartbeat answer carries it as `aiSettingsVersion` (0 before the organisation's
first change), and the runner fetches `GET /internal/v1/runner/ai-settings` again when it differs from the version it
applied ([runner-control-channel.md](runner-control-channel.md)). The answer, for the workspace of the runner's
credential only:

```json
{
  "version": 7,
  "connections": [{ "slug": "org-acme-openai", "name": "Acme OpenAI", "providerType": "pi", "presetId": "openai", "models": ["gpt-4.1"], "defaultModel": "gpt-4.1", "apiKey": "…" }],
  "policy": { "allowedModels": ["gpt-4.1*"], "allowWorkspaceConnections": false, "defaultConnectionSlug": "org-acme-openai" }
}
```

- `connections`: the shared connections whose scope includes the workspace, each with its key decrypted for this
  answer. A key that fails to decrypt fails the whole answer (503), never a partial list.
- `policy`: only the policies the organisation manages (a key left out is not managed); `defaultConnectionSlug` only
  when that connection is in this answer.
- The answer is `no-store`, never cached by platform-api and never logged: the log line `org_ai_settings_delivered`
  has the organisation, workspace, runner instance, `settings_version` and the number of connections.
- `ai_connection.delivered` (the connection ids, at most 50, and their count; never a key) is written once per runner
  instance and version that hands out at least one key.

**What the runner does with it** (`apps/cloud-runner/src/providers/org-ai-settings.ts`; the runner's README has the
details):

- At start, before the runner reports ready, and at each new version: each shared connection is added or replaced in
  the workspace as the setup screen saves its preset, its key stored in RUN-04's encrypted `credentials.enc` when it
  changed; an `org-` connection no longer listed is removed with its key, even the workspace's only one (the workspace
  then shows "Add an AI connection"). The managed policies go to a file only the runner can write
  (`/run/nexgile/managed-settings.json`, mode 0600), the engine's only source of managed settings, and open tabs get
  `managedSettings:changed` at once.
- In the workspace, a shared connection cannot be changed, set up again, duplicated or deleted ("This connection is
  managed by your organisation."), and its key reads back masked, like every key.
- When the platform cannot be reached, the runner keeps what it applied last (kept across a restart, without the keys,
  in `org-ai-settings.json` in its config folder) and tries again after 1 s, doubling to 60 s. A runner that never
  fetched starts with no shared connection and sends `runner.warning` (`org_ai_settings_unavailable`) once.
- A change reaches a running workspace at its next heartbeat (every 30 s), so within a minute. A new chat uses a new
  key at once; a chat whose agent process is already running keeps the key it started with until that process
  restarts, as when an owner replaces a key in Settings > AI Provider.
  After a new address of the connection, an open chat starts its agent process again with its next message.
- A chat on a shared connection that fails because of the connection is reported to the platform as
  `runner.warning` `org_ai_connection_error` (`apps/cloud-runner/src/providers/org-ai-connection-errors.ts`; see [When
  a shared connection fails](#when-a-shared-connection-fails)).

## Audit

| Action | Details |
|---|---|
| `ai_connection.created` | slug, preset, provider type, scope, number of workspaces and models |
| `ai_connection.updated` | slug, the fields that changed, scope, number of workspaces |
| `ai_connection.key_rotated` | slug |
| `ai_connection.deleted` | slug |
| `ai_connection.delivered` | runner instance, version, connection ids, count, `hosted_model` when Nexgile's model was in it (actor: the runner) |
| `ai_policy.updated` | the policies that changed and their new values |
| `agent_limits.updated` | `changes`: each number that changed, `limit`, `from` and `to` |
| `ai_use.updated` | `uses_ai`: an owner or admin said that the organisation uses no AI, or uses it again |
| `ai_hosted_model.updated` | `enabled`: an owner turned Nexgile's model on or off |
| `ai_model_words.updated` | the connection and the model behind each word, or that the choice was removed |
| `ai_dictation.updated` | where speech is turned into text ([dictation.md](dictation.md)): `place`, and the `connection` when it is one |
| `ai_talk.updated` | who speaks the answers in a [talk with the agent](talk-with-the-agent.md): `place`, the `connection` when it is one, and `minutesPerDay`, how long each person may talk in a day |

No audit row holds a key. [audit-log.md](audit-log.md) has the catalogue.

## Data

`org_ai_connections` (the key encrypted, its last four characters, the last error a workspace reported: its code,
time and workspace), `org_ai_connection_workspaces`, `org_ai_policies`
(with `hosted_model_enabled`, the owners' switch for Nexgile's model, `uses_ai`, whether the organisation uses AI at all, `model_words`, the models behind the three words, `dictation`, where speech is turned into text, and `talk`, who speaks in a talk with the agent) and `org_ai_settings` (the version, and
`hosted_delivered`: a fingerprint of the Nexgile's model settings the agent workspaces were last told, never the key)
belong to the organisation: row-level security keeps each organisation's rows its
own, they go when the organisation is deleted, and the organisation's export holds the connections without key data,
their workspaces, the policy and `org_agent_limits`, what agents may spend ([`docs/privacy/data-inventory.md`](../privacy/data-inventory.md)). The provider sees a
workspace's requests as coming from the organisation's account.

## Observability

`org_ai_settings_deliveries_total{result}` (`ok`, `error`) counts the runner route's answers. Each runner exports
`runner_org_ai_settings_apply_total{result}` (`ok`, `failed`) and the gauge `runner_org_ai_settings_version` (the
version it applied), and logs `org_ai_settings.fetch`, `org_ai_settings.apply`, `org_ai_settings.restore` (versions,
counts and slugs; never a key) and `org_ai_settings.connection_error` (slug, code, whether it was sent).

## Tests

- `packages/shared/src/config/__tests__/org-ai-connections.test.ts`: which presets, provider types, addresses and
  default models can be shared.
- `packages/platform-client/test/ai-settings.test.ts`: the schemas and routes.
- `apps/platform-api/src/modules/ai-settings/__tests__/validate.test.ts`: the API's checks.
- `apps/platform-api/test/ai-settings.integration.ts` (`bun run test:platform`): roles, isolation between
  organisations, the stored key, validation, limits, concurrent edits, the policy, the runner's answer per workspace,
  the heartbeat version, the delivery audit, the last error a workspace reported (who sees it, scope, order, the
  clock, what clears it), and the check of a key against a made-up provider.
- `apps/cloud-runner/src/providers/__tests__/org-ai-settings.test.ts`: how each preset is saved, the apply (keys,
  removal, default, policy file, refresh), the retries and the restart; `provider-channels.test.ts`: the workspace's
  refusals; `org-ai-connection-errors.test.ts`: which errors are reported, for which connection, with no text, and how
  often.
- `apps/cloud-runner/test/org-ai-settings.integration.test.ts`: a running runner against the fake platform and the
  fake model (applied before ready, a chat on the shared key, the refusals, a new key, an MCP server outside the
  allowed list not contacted, the platform down, removal, restart, and a provider's 401 reported once with its code and
  no text).
- `apps/web/src/settings/__tests__/ai-settings-org.test.ts`: the page's rules (roles, presets, the checks before
  sending, the bodies, the policy lists, "Test a model id", the words for the server's refusals and for each last error);
  `ai-connection-last-error.test.tsx`: the Last error cell;
  `apps/web/src/host/__tests__/ai-settings-roles.test.tsx`, `ai-error-keys.test.ts` and `create-web-host.test.ts`, and
  app-ui's `cloud-setup.test.ts`: the workspace's Organisation label, read-only menu, refusal words and Enterprise page.
- `apps/web/e2e/org-ai-settings.e2e.ts` (WEB-11 suite): the page as owner, member and two admins, the checks before
  sending and the same bodies by hand, the 51st connection, axe at 1280 and 390 px; with runner containers, a shared
  connection and the policies reaching a running workspace within 60 s and leaving it after a delete, and a provider's
  401 in a chat showing as the last error on the admin page (and cleared by Replace key).
