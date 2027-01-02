# What is there, what is off, and what comes next

One page for whoever decides about the product, and for a customer who wants to know where it stands before the first day. It says what people can do today, what is switched off and why, how each thing was tried, and what only the owner of the product can do. It stands as of 31 December 2026.

**In short:** everything of the [plan "Studio, every feature in full"](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2112) is built and tested. Each of its [63 lines](plans/63-gaps.md) is done by hand in the running product, and the table there says how it stands. All of it is **off** until somebody turns it on, and the plan has released and deployed nothing. Of the systems of other companies, only the models of one vendor were tried with a real account so far.

## What people can do

| Somebody wants to | What is there |
| --- | --- |
| Talk with an agent | In [Studio before a release](try-a-draft.md), in the [Console](conversations.md), on [pages for employees](work.md), in [Teams, Slack and Telegram](channels.md), and [without an account on a website](public-agents.md). Charts, tables, documents and pages stand [beside the chat](sheets.md) |
| Describe work | Workflows with [decision tables that differ by region or customer](decision-tables.md), [schedules](schedules.md) that also call web addresses, [new tries](tries.md) after a failure, [emails in the company's design](mail-designs.md), [large files](files.md), [encrypted and signed files](protect.md) |
| Ask what the company knows | [Knowledge bases](knowledge-bases.md) of documents and websites, one search over several of them, [questions that go over many documents](knowledge-facts.md), [questions to databases](questions.md) in plain words, [indexes of your own](company-index.md) |
| Let an agent remember | [A memory](memory.md) that people see, repair and delete, which other programs may write into, and which can lie in a service outside |
| Work in the systems of the company | [43 systems](ready-connections.md) with 1382 actions and 123 starts stand ready. Others come from [an OpenAPI file](drafts-from-openapi.md) or [an MCP server](mcp.md). Agents also work in [code repositories](repositories.md) and in [a browser](computer.md) |
| Keep to rules | [Rules for contents](content-rules.md), also [in words that a model checks](checks-by-a-model.md), [16 ready sets for laws and standards](rules-for-laws.md) with a report for the auditor, [topics](only-these-topics.md), [personal data](personal-data.md), [what a person asks about their own data](requests-of-people.md), [who has said no to agents](said-no.md), [what stands below each email](below-emails.md), [a letter that says that somebody was hurt](danger-in-a-letter.md), [or has died](somebody-has-died.md), [how many messages one person gets](messages-to-one.md), and [what a file says beside its pages](more-than-its-pages.md) |
| Know how good an agent is, and make it better | [25 ready judges](judges.md) and own ones, for a run, a conversation or a call of a tool. [Real runs become tests](case-tests.md), and [Studio proposes what to improve](improve.md) by itself |
| See what happens and what it costs | [Every run](console.md) with its steps, times and costs, [reports](usage.md), [limits](budgets.md) from an hour to a month, [all Runtimes on one page](all-runtimes.md), [who did what](audit-overview.md) |
| Use agents from a program | [Libraries](program-libraries.md) for TypeScript, Python, Java and C#, [ready code](ready-code.md) for each agent, [a client in any language](programs-from-the-api.md) from the description of the API, [gRPC](grpc.md), [checks of a text](checks-for-programs.md) for other programs |
| Build with many people | [Units](units.md), [members and groups](project-members.md), [branches](branches.md), [a way from development to live](ways.md), [skills](skills.md) with 25 ready ones, [an app store](app-store.md) |
| Not run it themselves | [A trial](trial-runtime.md) of two weeks, or [a Runtime for real work](hosted-runtime.md) in a region that they choose |

How much it carries, and what was broken on purpose meanwhile, stands in [How large](sizing.md#for-100-2000-and-20000-people): in two and a half hours with 22 breaks nothing was lost and nothing done twice. What people tried to do to it stands in [255 tries to get around its walls](../security/agent-tries.md).

## What is off, and why

A new area and a new organisation begin with nothing. An administrator turns on each of the 39 parts of an area on the page [New parts](new-parts.md#turn-a-part-on-and-off) of the Console, and reads there first what can leave the network. Nexgile opens each of the 17 groups of Studio for an organisation, and its owners turn them on.

| Why it is off | Parts of an area | Groups of Studio | What has to happen |
| --- | --- | --- | --- |
| Nothing is missing. It waits for the word of the owner | 13 | 5 | [Below](#what-only-the-owner-can-do), the first line |
| The customer decides, because texts go somewhere or people may do something new | 17 | 10 | An administrator turns it on, with a reason |
| Something has to be set up | 4 | 1 | The service of the [sealed boxes](sealed-box.md), or an index |
| Nobody has tried it with a real system | 5 | 1 | A try with a real account, [below](#what-only-the-owner-can-do) |

Which part belongs where, what it needs, what can leave your network with it and how it was tried: [the parts of an area](runtime.md#new-parts-of-an-area) and [the groups of Studio](new-parts.md#the-switches-of-studio). These tables come out of the program, so they are never older than it.

## How it was tried

| How | What |
| --- | --- |
| **With a real account** | The models of one vendor, on 28 to 30 December: whole conversations, sentences with their sources, questions to databases and over documents, judges, simulated users, an agent at a browser |
| **With the real service, which needs no account** | arXiv and Hacker News, and skills out of public folders at GitHub, GitLab, Bitbucket and SourceHut |
| **With the program itself**, on our own machine | 6 databases, 12 stores for a search, the sealed boxes in containers and in a cluster, a server for files, the kits of other makers of agents |
| **With a copy of ours** that refuses what the documents of the maker say it refuses | The other 41 systems that stand ready, 9 databases and 5 stores in a cloud (4 of the databases are [Salesforce, SAP, ServiceNow and Dynamics 365](app-sources.md), which are asked like one), Teams, Slack and Telegram, the services for models, checks of texts, memory, secrets and scans, the servers for code, the four registries for libraries, the place for hosted Runtimes |

A copy shows that we do what the documents say. It does not show that the documents are right, that a limit is where they say, or how fast the real one is. So the first customer with a real account at one of them should [check the connection](check-a-connection.md) before an agent uses it: one press on its page, or one command. It takes minutes, takes away again what it has made, and says what differs. The [table there](check-a-connection.md#a-database-an-index-a-model-or-a-check-of-texts) has the last try of each database, store, model and check.

## What only the owner can do

In the order in which it helps most. The steps of each stand in [the issue for the owner](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113). Nothing in it holds back what is there.

| | What | What it opens | How long |
| --- | --- | --- | --- |
| 1 | Say which parts are [on from the start](new-parts.md#on-from-the-start), and with which release | 13 parts and 5 groups for every new customer, without a press. Existing customers keep what they have | A decision |
| 2 | A key for a model, with a small limit of money, for the tests that measure how good an agent is | The numbers of quality with a real model: judges, rules in words, topics, skills, the proposed model. Until then they were measured with open models of ours, or not at all | An hour |
| 3 | Test accounts at Microsoft 365 and Google Workspace | The systems that most companies ask for first, and the knowledge bases that read them | A day |
| 4 | Test accounts at the other systems, most of them free: Jira, Confluence, Salesforce, HubSpot, GitHub, Slack, Asana, Trello, Notion, Telegram, Discord | Their pages lose "Tried with a made-up service" | A day, one command each |
| 5 | An app of our own at LinkedIn, X, YouTube and Instagram that these networks let in | We see whether posts and answers go out there as they should. Each customer needs such an app too, so we learn what it takes | Weeks, so ask early |
| 6 | Accounts at npm, PyPI, Maven Central and NuGet, and [the names there](publish-libraries.md#once-the-accounts) | People take the libraries as they take every other one. Until then they get them as a file | Half a day |
| 7 | A place, a price, a contract and somebody on call for [Runtimes that we run](hosted-runtime-operators.md#before-you-begin) | Customers without machines of their own | Weeks |
| 8 | A lawyer or an auditor who reads the sets for laws and standards | We may say who has read them. The sets say themselves that they are no legal advice | Weeks |
| 9 | Say yes or no to [pull request 2111](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/pull/2111), which divides the tests of the server and of Studio's pages at GitHub into more jobs | These tests come to their end. Today GitHub stops them in the middle, so no run can be green | Minutes |
| 10 | Bring `main` to staging, look at it there, and say when it goes to customers. It brings changes of the database with it: try them with a copy first ([deploying](../cloud/fly.md#deploying), [updates](install.md#updates) of a customer's Runtime) | Everything on this page, for real people | Half a day |
| 11 | More machines at GitHub for the tests, or fewer pushes at once. On 31 December a run waited for six hours, and most were cancelled by the next push | Within the hour it is known whether `main` is good | Minutes, and a price |

## What nobody has checked

- **2,000 and 20,000 people at once.** The [numbers for them](sizing.md#for-100-2000-and-20000-people) are computed from runs with 100 and 400 people, on one machine.
- **People who have never seen it.** The guides were followed word for word by developers who had not built the part, and not by customers.

## What it does not do

It stands in [the guide](README.md#what-the-product-does-not-do), and [what can still happen](security.md) on a page of its own. Two things people look for and do not find: tests of [functions of your own](tests.md#your-own-functions) with a button in Studio, and Studio in another language than English.
