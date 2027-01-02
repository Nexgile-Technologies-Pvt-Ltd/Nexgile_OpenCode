# The app store: projects to begin with

Few companies want to begin with an empty page. The app store has whole projects that work: a flow, agents, rules, limits, approvals and tests.
Take one, and it is yours. You change what is different in your company, and [test it again](tests.md).
Some of the tests ask a [model that judges](models.md), so the area that runs them needs one with the role `judge`. The page of a project says how many
of its tests do.

There are two kinds:

- **Ready projects** come with Nexgile. They are the same for everybody, and nobody can change them.
- **Projects of your organisation** are put in by your own people, for your own people. No other organisation sees them, unless an owner allows it and you [give one away](given-projects.md).

## The ready projects

| Area | Project | What it does | It needs |
| --- | --- | --- | --- |
| Customer service | Answers from your help texts | Answers a question out of your texts and names the source. A person answers what the texts do not say | Your texts |
| Customer service | Answer mentions and comments | Reads who names you on X and what people write under your videos and pictures, sorts it and drafts the answers. A person sees each answer as it will look, and says when it goes out | [X, YouTube, Instagram and Instantly](social-systems.md#one-round-of-mentions-and-comments), or some of them |
| Customer service | Goodwill after a complaint | One agent leads, helpers look things up, code calculates and books | A finance system |
| Customer service | From the front desk to finance | One agent answers, and hands over to another one with other rights when it is about money | A finance system |
| Sales | Sort new enquiries | Reads what somebody wants, a table says what happens next, and a second agent drafts the answer | |
| Sales | Offer from a request | Finds the goods, looks up prices, adds up and takes off the discount. A person agrees to large offers | |
| Sales | Prepare a visit | Puts one page together before somebody drives to a customer: who the company is, who works there, how to get there and when to leave. What costs money at Apollo is asked only after a yes | [Google Maps and Apollo, and LinkedIn if you like](visit-systems.md#one-page-before-a-visit) |
| People | Leave request | Says yes at once where the rules are clear, and asks the manager in every other case. It never says no by itself | |
| Finance | Refund from a letter | Reads a letter, looks at the invoice, decides by a rule and books | A finance system |
| Finance | The claims of a day | Many claims, five at a time, each result checked by code | A finance system |
| Finance | New bank details of a supplier | One agent reads, another one compares, a person decides | A finance system |
| Finance | Check an expense report | Reads each receipt, and code holds it against your limits. A person in finance looks only at what does not fit | |
| IT | Help desk to talk with | People ask in a chat, on their page or in Teams. An agent answers from your guides and names them, opens a ticket after the yes of the person, and orders a device after the yes of the IT lead | A [knowledge base](knowledge-bases.md) and a service desk |
| IT | Sort the tickets of the IT desk | Reads a ticket, a table says how urgent it is, and the person on call hears of it when everybody is stopped | A service desk |
| IT | Repair a small mistake | Begins with an issue of your Git server, repairs what is small on a branch of its own, and opens a pull request after a yes. Everything else goes to the team | [A Git server](repositories.md#from-an-issue-to-a-pull-request) |
| IT | Plan a sprint | Fills a sprint in Jira from the backlog up to the points of the team. Rules say which issues may go in, an agent chooses those that the goal needs, and the product owner starts it. A second flow ends it after a yes, says where the open issues go, and writes a page about it | [Jira](work-systems.md#one-sprint-from-beginning-to-end), in the cloud or your own |
| Operations | A delivery comes late | Finds over several documents which orders wait for a part. A table says how bad it is, and the planner decides | Your lists |
| Operations | Set up a project | Makes the project of an order in Asana from your template, or a board with lists, labels and cards in Trello. Code counts the days around weekends and public holidays, an agent adds only what this order needs, and a person decides who gets in. Puts it away when it is over | [Asana and Trello](work-systems.md#one-project-for-each-order), or one of them |
| Law | Check a contract against your rules | Quotes what a contract says about five points and holds each against your rules. A lawyer reads only what does not fit | |
| Law | Somebody asks for their data | Finds out what a person wants, checks the address they write from, and lists what has to be done until when | |

Five of them are also the [templates](templates.md), which show how agents can work together. The help desk stands behind the [switches](new-parts.md) `studio.gaps.cht` and
`studio.gaps.kbs`, because it begins with a conversation and a knowledge base. Prepare a visit, Answer mentions and comments, Set up a project and Plan a sprint stand behind
`studio.gaps.cnx`, `studio.gaps.fil`, `studio.gaps.flw` and `studio.gaps.qua`, because they need ready connections, write a file, have steps that go on beside each other
and bring tests with recorded answers. The second and the third one also stand behind `studio.gaps.lib`, because their agents always read a skill.

### For one industry

Four more are made for each of six industries. They stand behind the [switch](new-parts.md) `studio.gaps.lib`.

| Industry | Project | What it does | It needs |
| --- | --- | --- | --- |
| Bank | Welcome a new customer | Reads the papers of somebody who wants an account, says what is missing, and looks for the name in your lists. A person decides about every similar name | |
| Bank | Check the papers of a loan request | Takes the numbers out of the papers, and code works out what is left each month. An adviser decides | |
| Bank | A payment that somebody does not know | Finds the payment, opens a case, and a person blocks a card that is in the wrong hands | A case desk |
| Bank | Sort a complaint and keep its deadline | Works out the last day for the answer, tells the customer, and the head of the team hears of it before it is late | |
| Insurance | Sort incoming claims | Looks whether the contract holds and what is missing. Small and clear claims go the fast way, an injury is with a person within an hour | |
| Insurance | Check a claim for a car | Holds each line of a bill against the damage, the usual prices and the contract. Only a person says no | |
| Insurance | Answer about a contract | Answers from the contract of this customer only, with the sentence. Code looks whether the sentence really stands there | |
| Insurance | Somebody wants to cancel | Works out the last day of the contract and confirms it | |
| Health | Find an appointment | Finds up to three free times that fit. Signs of an emergency go to a person at once | |
| Health | Explain a letter in plain words | One agent writes, a second one compares, and a doctor says yes before the patient gets it | |
| Health | Check a bill against the fee list | Code looks up each line, adds up and finds what stands there twice. A person decides about what does not fit | |
| Health | Order again what runs out | Works out how long each thing lasts and how much to order. A person agrees to large orders | |
| Factory | Find the reason of a stop | Reads the log of a machine and the manual, and proposes what to do. What is dangerous is only for a mechanic | |
| Factory | A customer says that parts are bad | Says how bad it is and until when to answer, and drafts the first answer for a person of quality | |
| Factory | Order parts before they run out | Reads which supplier is late, works out when each part has to be ordered, and puts one order together for each supplier | |
| Factory | Hand over the shift | Makes one page out of all notes. What is dangerous is on top, and somebody has to confirm it | |
| Shop | Remind of an open invoice | Three reminders. Whoever has a complaint gets a call and no reminder | A finance system |
| Shop | Goods come back | Says how much money goes back and pays it once. A person agrees above 200 euros | A finance system |
| Shop | Write a text for a product | One agent writes, a second one looks for what the facts do not say, and code checks length and words | |
| Shop | Answer a review | Thanks for good ones at once. A person reads every other answer first | |
| Public office | Is an application complete? | Says in simple words what is missing. It never says yes or no to an application | |
| Public office | Answer questions of citizens | Answers from the texts of the office with the place. An official answers everything else | |
| Public office | A citizen reports damage in the street | Opens one order for the workshop, also when five neighbours report the same | The orders of the workshop |
| Public office | Somebody asks for documents of the office | Says for each document what speaks against giving it out, and works out the last day. A lawyer decides | |

Each of these has at least 25 tests of its own: some for the whole way, some for one agent alone, and the rest made from its rules. The first one is a normal case, and the start form of
a trial has it filled in. All prices, deadlines, limits and names in them are made up, also where they look like a law. **What to change** says which of them a company replaces first.

### What all of them have

Each of them passes the check of the package without an error, and has at least eight tests of its own. How each one did in its tests with a real
model stands in the [test scenarios of Studio](../test-scenarios/studio/README.md), under `STO`.

Nothing in them names a real company or a real person. The finance system and the service desk are [made up](local-stack.md).

## Use one

On Studio's first page, press **App store**. Search for a word, or choose an area of work. **Works without a business system** leaves only what needs nothing but a model.
The page of a project shows its flow, with whom people talk, its agents, rules, texts, tests and files, before you decide.

While `studio.gaps.lib` is on, all projects stand in one list, and each card has **Use it** and **Look inside**:

- **What should be done?** takes your own words, such as "a customer has not paid the invoice". The project that fits best is first. When no project has all of your words, the nearest ones are there,
  and the page says so. The search knows other words for the same thing. It does not ask a model, and nothing that you type leaves the page.
- Choose an **industry**, an **area of work**, and whether a project is **from Nexgile**, **from your organisation**, or [from another one](given-projects.md). All of it stands in the address, so a link shows the same list.
- The page of a ready project begins with **What to change**: the rules, limits, texts and systems that a company looks at first, each with a link to its file.

Press **Use it** and give it a name. You need the right to make projects. A viewer looks at everything in the store, and cannot use it.

What you get is a **full copy** as version 1 of a new project, with its tests. The package is called as you call the project. Nothing that happens in the store
later changes your project by itself.

Before it works for real, a project still needs what the store says about it:

- **Business systems:** an operator [connects them](http.md) in the Runtime, under the names that the project uses.
- **Models:** the Runtime has to have [one for each name](models.md) that the project asks for.
- **A knowledge base:** somebody [makes it](knowledge-bases.md) in the Console under the name that the project uses, and lets this project search in it. In a try, in tests and in a hosted
  trial, documents of the project stand in for it.
- **People:** somebody has to have each role that is asked for a decision. Without one, a case waits.

The entries of its business map are proposals. The [approvals of another organisation or project](map-review.md) do not come along: an owner in your
company looks at each of them.

## Put one of yours in

Whoever may make projects can offer one to the others. Open it and choose **Project**, **Put into the app store**. Say what it does, for somebody who does not know it, and which area of work it is for.

1. **Studio checks it.** A project with an error in its package stays out.
2. **Studio looks for what must not be there.** It names the file and the line of each place:
   - a password, a key or another secret,
   - the address of a system inside your company,
   - the name or the email address of a member of your organisation.
3. **An owner, an admin or a [Studio approver](../cloud/organisations-and-roles.md#studio-approvers) approves it.** Until then only you and they see it. They get a message that it waits, unless you may approve it yourself, and you get one when somebody has decided.
   Whoever refuses says why.

It is the same for **each new version** of it. Until that one is approved, the others go on with the one before.

What goes in is a copy. You can go on with your project, or delete it, and the entry in the store stays as it is. Approvals of the business map, and who
gave them, are left out.

| In `documents/` | Everywhere else |
| --- | --- |
| Only email addresses of members and addresses inside your company count. A text for customers may name people | Names of members count too |

The search for secrets and names finds known shapes. It does not understand a text. Read what you put in: everybody in your organisation can see it.

## When there is a newer version

A project that was made from the store remembers from which version. When a newer one is approved, the project says so, with the words of who put it in and
**what is different**. You choose:

- **Take the changes.** What the new version changed comes into your project as a new version of it. What you changed yourself stays.
- **Both changed the same place?** Studio shows both and changes nothing. You can take the rest and keep yours in these places.
- **Leave it.** Your project works as before.

Whoever wrote something in the version of the store counts as an author of your project too. They cannot approve [its release](release.md).

## Take one out

An owner or an admin takes a project out of the store. Nobody finds it any more, and nobody can make a project from it. **Projects that were made from it stay as
they are.** It can come back, or be deleted for good.

## A project that only some people see

Everybody in the organisation can read and use what is in the store. So a version of a [private project](project-members.md) is put there only by somebody who manages the project, and
only after they said that everybody may read it (`ofPrivate`; without it 409 `private_project`). The entry never names the project behind it to people who do not see it.

## In a unit

What somebody puts in from a project of a [unit](units.md) is for the people of that unit. Whoever approves it needs the right to approve releases there too. To bring it to more
people, into a unit above or into the whole organisation, needs `manage` on the project and the same yes as for a private one.

## Limits

| | |
| --- | --- |
| Projects in the store of an organisation | 200, with those that were taken out |
| Approved versions that are kept of each | 30. When another one is approved, the oldest one goes |
| All versions together | 500 MB |

## Tried with a real model

The tests of a ready project run with answers that are written down, so they show what its rules, limits and steps do. On 2026-12-29 the tests of the 24 projects for one industry in which an agent works also ran with two models of
DeepSeek:

| Model | Cases that passed | All 24 projects once |
| --- | --- | --- |
| deepseek-flash, each case three times in a row | 271 of 275 | 0.08 US dollars |
| deepseek-v4-pro, once | 274 of 275 | 0.31 US dollars |

In these runs each project passed at least 9 of 10 cases with both. What did not pass, here or in later repeats, was made clearer in the instruction of the agent or in the test. One of these cases did something that its test does
not allow: it opened a work order for a broken bench although nobody had said where the bench is. The six projects concerned then passed every case six times in a row or more with deepseek-flash. A model still answers differently from time to
time: of a hundred cases, expect one or two that need a second look.

Before you use a project, run its tests with **your** model, on the page **Tests** of the project or with [`nexgile-agents test`](tests.md), and read what the agents wrote. Developers of Nexgile run all of them at once:

```sh
TEST_DATABASE_URL=postgres://… bun apps/agent-runtime/src/package-tests/__tests__/ready-real-models.ts models.yaml --runs=3
```

## For developers

- The ready projects are in `packages/agent-spec/ready` and `packages/agent-spec/templates`. Those for one industry are listed in `src/app-store/industries.ts`, what to change in
  `src/app-store/what-to-change.ts`, and the words for the search (`findProjects`) in `src/app-store/search-words.ts`. After a change, run `bun run docs` in
  `packages/agent-spec`. `@nexgile/agent-spec/app-store` has the list (`READY`), the files (`filesOfReady`), what a page says about a package
  (`summaryOf`) and the search for what is private (`privatePlaces`).
- A ready project holds no test that needs a mistake of a model, such as an answer with a wrong amount that the next step has to find: with a good model
  it never passes, and whoever takes the project over could not release it. Such tests are ours alone, with the mistake written down, in
  `apps/agent-runtime/src/package-tests/__tests__/ready-wrong`; `ready-says` beside it has the answers for all others. Both play in
  `ready.integration.ts`. After each change of an instruction, play the project with a real model too ([above](#tried-with-a-real-model)).
- The routes are in `packages/platform-client/src/schemas/studio-store.ts`, and the service in `apps/platform-api/src/studio/store`.
- Three tables: `studio_store_entries`, `studio_store_versions` and `studio_project_origins` ([database](../cloud/database.md)).
- Who puts in, approves, refuses, takes out, brings back, deletes and uses is in the [audit log](../cloud/audit-log.md), without a text of the project.
