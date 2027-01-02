# Budgets in money

An organisation says in US dollars what it, its groups and each of its people may spend on AI models in a day, a week or a month,
**whoever pays the model**: with the organisation's own key, with a key of a workspace, or with Nexgile's models. At a
warning somebody is told; at the end nothing new that costs money starts, and what goes on is finished cleanly.

Behind the switch [`cloud.person_budgets`](../runbooks/kill-switches.md#cloudperson_budgets) (off by default, CTL-1, CTL-2).
The other limits stay as they are beside it: the month of the plan, which counts only models that Nexgile pays
([usage and quotas](usage-and-quotas.md)), and the day limits of agents
([what agents may spend](organisation-ai.md#what-agents-may-spend)). The first limit that ends stops the work.

The code is in `apps/platform-api/src/modules/usage/` (`budgets.ts`, `budget-rules.ts`, `spend.ts`, `ai-use.ts`; of
groups `group-budgets.ts` and `spend-groups.ts`, of asking for more `asks.ts`, of the report `spend-report.ts`), the routes in
`packages/platform-client/src/schemas/budgets.ts`, `budget-groups.ts` and `budget-asks.ts`.

## What a budget is

| Part | Choice |
| --- | --- |
| Whose | the organisation; each person (one amount for everybody); one person in place of that (an exception, also "no limit"); [a group](#groups), as one amount that its people share or as one for each of them |
| Which work | everything, or one kind: chats, threads, automations, cloud runs, reviews, scans, Specs, Studio, transcriptions |
| How long | a day, a week (from Monday), a month: from midnight to midnight in the organisation's time zone, also when the clocks change |
| How much | whole cents; 0 stops everything that costs |
| Warning | at 80 % unless somebody says otherwise |

- Each combination of whose, which work and how long is there once: two people who add the same budget at the same
  moment get one budget, and the second one reads 409 `budget_exists`.
- **An exception stands in place of what each person has for the same kind of work, whatever its period.** "Mia has 300 a
  month" means 300 a month and not also 25 a day. It ends when the person leaves the organisation.
- Several budgets can hold for one piece of work: a chat counts in "everything" and in "chats", of the person and of the
  organisation. The first that is used up stops it, and only what belongs to that budget.
- Without any budget nothing changes: nobody waits for anything, only the sums are kept.

Owners and Admins set budgets (`budget.manage`). Each change is in the audit log (`budgets.created`, `.updated`,
`.deleted`) with the amounts before and after, works at once, and is refused with 409 `version_conflict` when somebody
else changed the budget since it was read.

## Groups

A budget can be for a group that was [made here](groups.md) or for one of the company's directory. People who
join or leave it there bring their budget along: for a new question at once, for work that goes on within two minutes.

- **What its people share** (`shared`) is one amount for all of them together. It holds besides what each person has: the first
  that is used up stops the work.
- **What each of them has** (`each`) stands in place of what everybody else has for that kind of work, also when it is less. A
  group has one such amount for a kind of work.
- **An exception of a person** goes before both kinds of amounts for each person.

**Somebody in several groups** counts in one of them, so that nothing counts twice. By itself it is the group that has shared a
budget the longest, then the one that has had an amount for each person the longest, then the oldest group; so a budget for another
group moves nobody. Whoever manages budgets chooses another one under **Groups**, "people are in several groups". Of the amounts
for each person the largest one holds, measured by the day.

**Each use is written down with the group that the person counts in at that moment.** Who moves to another group begins there with
what they use from then on; what they used before stays with the group before. A group that is deleted takes its budgets along, its
people then have what everybody else has, and the report goes on to name it.

**Who decides.** A budget of a group can name one person who looks after it. They need no role for it: under **Account, Usage** they see the
budget and who asks for more, and they hear of its warning and its end. Without such a person, whoever may manage budgets does.

An older image of the runner knows nothing of groups. The budget holds there all the same; its notice calls it the budget of the
person.

## Asking for more

Whoever is at the end of a budget, or comes near it, presses **Ask for more**, in the chat that waits or under **Account, Usage**: how
much more, until the end of which day, and what for. It can be one's own budget, what one's group shares, or the organisation's.

1. **Who is asked.** The person who looks after the budget of the group; else everybody who may manage budgets. When that person is
   away (they named [a deputy](organisations-and-roles.md) for everything they do), asks for themselves or is gone, everybody who may manage budgets is
   asked at once. When they do not answer, the others are asked after a day, or after half of the time that is left when that is
   shorter. Whoever may manage budgets can answer at any time.
2. **The answer** is one press: yes, less, another amount, or no. The person is told. **Nobody answers their own request**, whatever
   their roles are; where nobody else could, the page says so. Of two who answer at the same moment the first one counts, and the
   second one reads what was said.
3. **A yes** is added to the budget until the end of that day, never beyond the period that it was asked in: a yes for July is over
   on 1 August. Several add up. It stays when the budget itself is changed meanwhile. Work that waited goes on by itself
   within half a minute, without being started again.

There is one open request for each budget; it can be taken back while nobody has answered.

**Without asking.** The organisation can let everybody raise their own budget by an amount (20 US dollars unless somebody says
otherwise) once a week, from Monday. It is off by default. It never touches what a group or the organisation shares, nor a budget of 0.

## The report

Under **Settings, Usage and plan** "What it went to" shows a month, back to two years, beside the month before: by group, person,
repository, model or kind of work, the largest first, as a table and as a file for a spreadsheet. **The lines of each make the same sum**, which is
what the organisation used: what belongs to no line has one of its own ("In no group", "Without a repository", "Used, but never
reported", "Being used right now"). A workspace with several repositories is one line with their names. By group is
known since the first budget of a group; what was used up to two months before is given to the group that a person was in then. Where the
organisation shows nobody what single people do, there is no report by person.

## What counts

Every use of a model goes through **one function**, `createAiUseRecorder().record` in `ai-use.ts`. It writes the meters
of the page of the use and, while the switch is on, one row in `spend_entries`: what it cost, for whom, which kind of
work, where. The same report twice counts once (its key is unique). `__tests__/ai-use-guard.test.ts` lists every place
that asks a model or writes such a meter, and fails when there is a new one that goes past it.

**Whose work it is.** The person who asked. An automation or schedule counts for the person it runs as. Work in an
interactive workspace that names nobody, or somebody who has nothing to do with the workspace, counts for its owner, so
that leaving the name out is no way around a budget. The work of somebody who left counts for the organisation alone.
Somebody without a place in the workspace who writes in [a chat of it that is shared with them](share-a-chat.md) pays for
what they ask there. At the end of their budget their message stays in the chat, and the chat says why nothing happens; those
who work in the workspace go on with their own.

**What it costs.** The price list of the product (the catalogue of models), or the price that the organisation enters for
its contract at the connection (Settings, AI: input, output, reading from and writing to the cache, each per million
tokens). The cost is worked out when the model is used, with the price of that moment: a price that changes at noon
changes nothing before noon. **A model without a known price** counts as 0 dollars and is named on the page, with the way
to enter its price. At the end of a budget a model whose price is known to be 0 goes on; one without a price does not.

A provider's page says more than one number for a model. All of this is counted, in workspaces, in the chat without a
workspace and in the Wiki (`packages/shared/src/config/list-prices.ts`, held against the pages on 2 January 2027):

| What | How it counts |
| --- | --- |
| A long question | Above the length that the provider names, the whole call costs more: Claude Haiku 5.5 five times as much above 100,000 tokens, others twice as much above 200,000 or 272,000. What was read from the cache counts to the length. What is held before the call is counted with the higher price when the question can be that long |
| Kept in the cache for an hour | twice the price of the input at Anthropic, in place of 1.25 times for five minutes |
| The hour | DeepSeek takes half outside of Monday to Friday, 01:00 to 04:00 and 06:00 to 10:00 UTC. The hour in which the call goes out counts |
| The place | 10 % more where a provider keeps the data in a part of the world (OpenAI, Google, Claude at Google), and the prices of the region at Amazon Bedrock |
| How fast | the prices of the speed that the answer says that it had (`priority`, `flex`, `fast`) |
| What the provider says itself | OpenRouter says with each answer what it charged; that amount counts, also for a model that no list has |
| Another model answered | the price of the one that answered, where a list has it |

**A price that the organisation enters stands before all of these**, at every hour and in every place, because it is what
the contract says. Only for a long question and for one hour in the cache it goes up as the list does.

What nobody can know from here, so that the bill can differ: a discount for a whole account, taxes, the public holidays
of China (DeepSeek takes half on them too), and a region of Azure whose prices are not the usual ones. For those, enter
the prices of the contract.

**What was used before the switch was on** is copied once, two months back, from the page of the use. It is known for the
organisation and the person, not for each kind of work: it counts as `other`.

Sums are kept in steps of 15 minutes (`spend_buckets`), the largest step that begins at midnight in every time zone, so
that a change of the organisation's time zone needs no new sums.

## The end of a budget

1. **Before work starts**, the platform asks `requireRoom`: a chat with Specs' agent, an agent's job, a run in the
   cloud, a test run, Studio's assistant, Cowork's chat. The answer is 402 `quota_exceeded` with
   `details: { limitKey: 'budget', scope, work, period, amountUsd, resetsAt, timeZone }`, from which each screen says whose
   budget it is, when it goes on, and what else can be done.
2. **Every call to a runner that begins work** asks once more (`runner-spending.ts`, a table that names each channel).
   It is what holds for a workspace whose image is older than budgets.
3. **Reading, writing by hand, the terminal and Git go on**, and so does the work of everybody else.

When a budget is raised or removed, work goes on at once. When it is lowered under what is used, it is at its end at once.

## A small amount in advance

Twenty threads that ask at the same moment could each be told "there is one dollar left". So whoever is about to ask a
model holds the most that the call can cost, in a **purse** (`spend_purses`), and gives back what it did not need.
Decisions about one organisation come one after the other.

- A call starts when what is left holds everything that goes on now and this call at its most. Else it waits a moment:
  calls mostly cost less than they can.
- **Alone, a call always starts while anything is left**, also one that can cost more than the whole budget: a small budget
  would allow nothing at all otherwise.
- Together, calls may go over a budget by 1 %, or by up to half a dollar of a small one (never more than a tenth).

What a purse was used for and what is recorded as use must agree. What was used by the word or the measure of a
workspace and never came as a report (a workspace that was killed in the middle of a call, or a report that somebody
changed) counts as spent when the purse is settled, 10 minutes after it was closed or 30 minutes after its last word.
More than one cent of that is in the audit log as `budgets.use_not_reported`, and on the page.

## In a workspace

A person's own key, a subscription and a model of a company's own server are used by the workspace itself, and the platform
is not on the way. So the runner asks **before each request that costs** (`apps/cloud-runner/src/spending/`): all agents of
a workspace reach their model through the runner's own key proxy, which works out the most that a request can cost, takes
it from a purse, passes the request on, measures the answer as it comes, and gives back the rest.

- **The runner holds one purse for each payer and kind of work.** It asks the platform for the next amount before the
  last one is used up, and closes the purse when nothing used it for a minute. While the platform cannot be reached it uses
  up what it holds and then waits; it does not guess.
- **What counts in the end is the report** that the agent's engine writes about its use, as before. Where a report never
  comes (the runner was killed, or the engine reported much less than was measured), the measure counts, once: the book of
  open requests is on the workspace's disk and is worked off at the next start.
- **An answer that a person stops**, or that breaks off, has no count of most providers. It counts for the words that had
  come (a quarter of a token for each letter of the Latin alphabet), and for what was sent: as many tokens as the same model
  made of such a request before, and what the chat had sent in the five minutes before as read from the cache
  (`apps/cloud-runner/src/spending/measure.ts`, `sent.ts`). What a model thought and did not show is not known then.
- **Dictation** counts for the person who speaks, by the length of the recording. At their end, a speech model that costs
  nothing or the one on the runner itself takes over; a dictation is never lost. **Web searches of a provider** are
  counted with the request they belong to. Requests whose answers come later (batches of a provider) are refused while money
  is counted, because nobody could stop them.
- **Suggestions while typing** ([code-completion.md](code-completion.md)) count for the person who types. At their end the suggestions stop, and the line
  above the code says so.
- **Prices** are the ones above: the catalogue's, or what was entered at the connection. The use of a subscription counts
  at the prices of the list, because nobody else says what it is worth.

**What a person sees.** The answer that began is finished. The next message stays in the chat unread, with a notice above
the box: whose budget ended, that nothing is lost, and when it goes on. The chat goes on by itself at that time or as soon as
the budget is raised, with the message that waited, once. A workspace that starts asks once for all that waits in it, and a
thread that waits asks every 15 minutes, so that a raise nobody heard of holds no work. The notice offers two other ways:
a model that costs nothing, where the workspace has one (the chat then keeps it until another is chosen), and not to go on
by itself. Threads, runs of tasks and agents of a batch wait in the same way and go on by themselves; a coordinator waits only for what belongs to the
person whose budget ended. A scheduled run that would begin a chat is left out, with the reason in its history; the next one comes
by itself. One that begins a thread waits as that thread, and no other begins meanwhile.

**Who learns the amount.** The notice names an amount only to the person whose budget it is; everybody else in a shared
chat reads "the budget of the person whom this work is for". The amount is in the data of the chat, which everybody has who
may open the workspace; it is never written into files of a project or a repository.

**An older image of the runner** knows nothing of this. Its use is counted from its reports, and at the end the platform
refuses the calls of its own that would begin new work there (a run in the cloud, a job, a scheduled task). Chats that
people write in go on, and are counted, until the workspace starts with the new image: on the page of the budgets such a
person can stand over the end, and the page [names these workspaces](rule-sets.md#a-workspace-that-runs-an-older-version). A new image with an older platform counts nothing and stops nothing.

## The pages

- **Settings, Usage and plan** (`apps/web/src/budgets/`): the organisation's month with its forecast, the budgets with what is
  used of each, who comes near, what a person reads at the end. Whoever may see the use reads it; Owners and Admins
  change it there. The budgets of groups, who asks for more, what is given without asking and the report stand there too. It is read
  again every half a minute.
- **Account, Usage** (`apps/web/src/account/UsageTab.tsx`): one's own use, one space at a time: what is left and when it
  begins anew, asking for more, and [where it went](#what-a-person-used); for whoever looks after budgets of groups those budgets
  and who asks.
- **The sign at the box where one writes** (`apps/web/src/budgets/OwnUse.tsx`): [below](#the-small-sign).
- **Settings, AI**: the prices of the contract at each model of a connection, while the switch is on. With the switch off
  the fields are not there, and prices that were entered stay as they are.

## What a person used

Under **Account, Usage** each person sees what they used of their budgets, in money and in time (CTL-12): a day, a week or
a month, back to 400 days ago, by day, by kind of work, by model, by workspace, and each chat and thread with its name. A name
opens the chat. The same numbers come from the API with the person's own token (`budgets.use`, `budgets.places`).

- **The rows are those that budgets count** (`spend_entries`), so every sum is that of the budgets, and the sum of a person's
  month is the one that an administrator reads for them. What a workspace is using now and did not report yet is a part of the
  sum, named as "being used right now": it gets its own line when the step ends.
- **The time** is how long agents worked: the length of the turns that ended, as the workspace reports them (a row with
  `work_ms` and no costs). It is counted from the version of the runner that sends it, and for whoever paid for the turn.
- **Names of chats and threads** come with the end of a turn from their workspace, which takes secrets out of them
  (`spend_places`). Only the person reads them: a name stays when the workspace is deleted, so that a line does not lose its
  meaning, and goes with the person's account, or after 400 days.
- **A chat of somebody else's workspace** that was shared to write in has the name that its readers see, while it is shared,
  and the workspace is "Somebody else's workspace". Nothing of it is written down: a chat can be named after words that were
  left out for readers.
- **What has no chat of its own** is one line for each kind of work: quick chats without a workspace, dictation, suggestions
  while typing, the agents of Specs and Studio, scans.
- **Whoever sees the use of the organisation** reads one sum for each person and month ("What each person used this month"),
  and never the names of their chats or how long they worked. There is no route that answers this about somebody else, and a
  token of the organisation, which belongs to nobody, is refused (403 `person_needed`). An organisation that
  [shows nobody what single people do](../agents/members.md#show-what-single-people-do) lists nobody there (`shown: false`).
- The page of the use of the organisation ([usage and quotas](usage-and-quotas.md)) counts days of UTC and whoever asked;
  budgets count days in the organisation's time zone and whoever pays. In an organisation in UTC in which nobody works in the
  workspace of somebody else both say the same.
- When the numbers cannot be read again, the old ones stay with "as of 9:40".

**The cost of a chat, a thread and a project** in a workspace says beside it which part counts for the budget of whoever
looks: in a shared chat each person pays for what they asked (`budgets.chat`). A workspace names the thread and the project
with each cost (`usage.ai_tokens`), so all chats that a thread had count together. While the platform knows nothing of it
(`isKnown: false`, as with a workspace of an older version), the line is not there: it would deny the cost beside it. The cost
holds the answers alone. The budget also has what is asked beside them (a name for the chat, suggestions, checks) and answers
that were stopped, so it can be more, and the line then says so.

### The small sign

From the warning of a budget on, a small sign stands at the box where one writes: "5.60 left". A press opens the page above.
It looks at the budgets that hold for what the box starts (a chat, the work of a project, Specs, Studio) and names the one
that is nearest to its end. A person can switch it off on that page: then it comes only from 95 % on
(`USE_SIGN_LATE_PERCENT`). The choice is the person's, on every device (`quietUseSign` of `PATCH /api/v1/me`). A guest has no
sign, and the desktop app has none.

## Who is told

| Notice | To | When | Email |
| --- | --- | --- | --- |
| `budget.person` | the person | at the warning, at the end | off, can be switched on |
| `budget.organization` | Owners and Admins | at the warning, at the end | on, can be switched off |
| `budget.group` | the person who looks after the group's budget, else whoever may manage budgets | at the warning, at the end of what a group shares | on, can be switched off |
| `budget.request` | whoever is [asked](#asking-for-more) | somebody asks for more; again to the others when nobody answered | on, can be switched off |
| `budget.request_answered` | whoever asked | somebody answered | on, can be switched off |

Each once for a budget and a period; the end says it all, so no warning comes after it. A budget that is changed tells
anew.

## Routes

| Route | Who | What |
| --- | --- | --- |
| `GET /api/v1/orgs/:orgId/budgets` | `usage.read` (token: `usage:read`) | the budgets with used, forecast and state, the month by kind of work, who comes near, models without a price |
| `GET …/budgets/people?q=&cursor=` | the same | the exceptions, 50 a page, searched by name or address |
| `GET …/budgets/mine` | everybody in the organisation | one's own budgets, today and this month. Of a budget of the organisation only whether it is at its end |
| `GET …/budgets/mine/use?period=day\|week\|month&at=2026-12-31` | everybody, about themself | the day, the week or the month that `at` is in (today when left out): sum, time, by day, kind of work, model and workspace |
| `GET …/budgets/mine/places?period=&at=&q=&cursor=` | the same | the chats and threads of that time, the most expensive first, 50 a page, searched by the name of the chat or its workspace |
| `GET …/budgets/mine/chat?workspaceId=&sessionId=\|threadId=\|runnerProjectId=` | the same | what one chat, thread or project used of their budget: altogether, today, this month |
| `GET …/budgets/each?period=&at=&q=&cursor=` | `usage.read` (token: `usage:read`) | the sum of each person, the largest first, 50 a page |
| `POST …/budgets`, `PATCH …/budgets/:id`, `DELETE …/budgets/:id?expectedVersion=` | `budget.manage`, in a browser session | add, change, take away |
| `GET …/budgets/groups?q=&cursor=` | `usage.read` (token: `usage:read`) | the budgets of groups, by the name of the group, 50 a page |
| `GET …/budgets/groups/find?q=` | `budget.manage`, in a browser session | groups to give a budget to, at most 20 |
| `POST …/budgets/groups`, `PATCH …/budgets/groups/:id`, `DELETE …/budgets/groups/:id?expectedVersion=` | the same | add, change, take away |
| `GET …/budgets/several?q=&cursor=` | `usage.read` (token: `usage:read`) | people in several groups, with the one that counts |
| `PUT …/budgets/several/:userId` | `budget.manage`, in a browser session | choose the group that counts, or none, so that it follows from the budgets again |
| `GET …/budgets/looked-after` | everybody, about themself (token: `usage:read`) | the budgets of groups that one decides about |
| `GET …/budgets/report?by=&month=2026-12&q=&cursor=`, `GET …/budgets/report.csv?by=&month=` | `usage.read` (token: `usage:read`) | [the report](#the-report); the file is in the audit log |
| `GET …/budgets/mine/asks` | everybody, about themself (token: `usage:read`) | what one can ask for more of, who decides, and one's requests of 30 days |
| `POST …/budgets/requests`, `DELETE …/budgets/requests/:id` | everybody, for themself, in a browser session | ask for more; take it back |
| `GET …/budgets/requests?q=&cursor=` | everybody (token: `usage:read`) | the requests that one may answer: all of them for whoever has `budget.manage`, else those about budgets that one looks after |
| `POST …/budgets/requests/:id/answer` | the same, in a browser session; nobody about their own | yes with an amount, or no |
| `GET …/budgets/rule`, `PUT …/budgets/rule` | `usage.read` (token: `usage:read`); `budget.manage`, in a browser session | what everybody gets once a week without asking |

**The forecast** is what the period will have cost when it goes on like this: what was used, divided by the part of the
period that is over. It is left out while less than a twentieth of the period is over (an hour of a day), or nothing was used.

## Kept how long

One row for each use and the names of chats 400 days, as the events of the page of the use; the sums 25 months; notices and requests for more 13 months; settled
purses 31 days (`usage.retention`). When a person's account is deleted, their name goes from the rows, and their own
sums, exceptions, requests and names of chats are deleted; what the organisation spent stays. The export of an organisation holds
`spend_budgets`, `spend_group_budgets`, `spend_requests`, `spend_entries` and `spend_buckets`.

## Looking after it

- `usage_budget_asks_total{state}`: what runners were answered (`granted`, `wait`, `ended`).
- `usage_budget_gaps_total`: purses that were settled with use that never came as a report.
- `usage.spend_purses` settles every 5 minutes.
- `usage.spend_minute` follows, every minute, who joined or left a group with a budget, asks the others where nobody answered, and
  ends what was given for a while.
- Two copies of platform-api decide together: the order is kept in the database, not in the process.
