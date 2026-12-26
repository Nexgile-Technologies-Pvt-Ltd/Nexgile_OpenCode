# The acceptance: three made-up companies

Many finished parts are not yet a product. So three made-up companies go the whole way with it, from their documents and tables to decided cases, and each way is a test that stays (SHP-6, [#1442](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1442)).

| | Who | What they start with | The test |
| --- | --- | --- | --- |
| [Company A](#company-a) | An expert who writes no code | A written procedure for refunds | `apps/web/e2e/studio/journey.e2e.ts` |
| [Company B](#company-b) | An engineer who writes code | A database and a finance system | `apps/agent-console/e2e/journey.e2e.ts` |
| [Company C](#company-c) | Employees who ask, and the owners of the rules | A handbook in SharePoint, a list of devices and a service desk | `apps/agent-console/e2e/journey-handbook.e2e.ts` |

## Run it

**The companies B and C** need Bun, Node.js 22 and a PostgreSQL 16 on your machine, with an administrator's login in `TEST_DATABASE_URL`. Company C also needs `openssl`, for the certificate of its proxy.

```sh
bun run --cwd apps/agent-console build
cd apps/agent-console
bun run test:e2e journey.e2e --project=chromium             # company B
bun run test:e2e journey-handbook --project=chromium        # company C
```

**Company A** needs Studio as well, so it needs Docker: [the local stack](../cloud/local-stack.md) with runner containers, because Studio's assistant works in one. Without `TEST_DATABASE_URL` it takes the PostgreSQL of that stack.

```sh
bun run --cwd apps/agent-console build
export NEXGILE_DEV_RUNNERS=provider
bun run cloud:dev --detach
bun run test:e2e:web -- studio/journey --project=chromium --trace off
bun run cloud:down
```

Each test starts a company of its own on free ports (`infra/acceptance/world.ts`): the finance system Ledgerly, the warehouse database Stockly, a sign-in with the [test people](local-stack.md), a model that needs no key, and the Runtime. Company A has the line to Studio too (`infra/acceptance/line.ts`), and it can be cut. Company C has a made-up Microsoft and a proxy of the company (`infra/acceptance/handbook.ts`). To run the Runtime from its image and not from the sources, name the image: `NEXGILE_ACCEPTANCE_IMAGE=<image>`. That needs Docker on Linux.

Who did what, and how long it took, is written to `journey-times.md` beside the results of the test.

**What is made up:** the models (a few rules: `infra/dev/made-up-agents.ts` and `infra/acceptance/handbook.ts` for the agents, `apps/web/e2e/studio/support/refund-desk.ts` for Studio's assistant), the finance system, the service desk, Microsoft with its sign-in and its SharePoint, the data of the warehouse and the people. **What is real:** Studio with its assistant, its checks and its signature, the command line, the kit, the Runtime, the gateway, the Console, PostgreSQL, the worker with the company's function, and the client of the open door.

**In Firefox and in WebKit,** Safari's engine: `--project=firefox` or `--project=webkit`. Where these browsers cannot be installed, they run in Playwright's own container, and the tests on the machine as always. The image has the version of `node_modules/playwright-core`. Whoever knows the address can start programs in the container, so it has a random path and only this machine reaches it.

```sh
P=/$(openssl rand -hex 16)
docker run -d --rm --name pw-browsers --network host --ipc host --init -e HOME=/root -w /tmp \
  -v "$PWD/node_modules/playwright-core:/pw:ro" mcr.microsoft.com/playwright:v1.63.0-noble \
  node /pw/cli.js run-server --port 3377 --host 127.0.0.1 --path $P --unsafe
export PW_TEST_CONNECT_WS_ENDPOINT=ws://127.0.0.1:3377$P
docker rm -f pw-browsers   # when you are done
```

**Several companies at the same moment** need room in PostgreSQL: each Runtime opens up to 21 connections, and the tests of a draft as many again. The server of the local stack has 100 in all, and Studio uses 40 of them.

In CI, company A runs in the job "Phase 4 acceptance journey" of `web-e2e.yml`, and the companies B and C in `agents-e2e.yml`, in three browsers.

## What was played

On 25 December 2026, and company C on 26 December, on one Linux machine with 4 processors and 16 GB, with the Runtime from the image of `infra/Dockerfile.agent-runtime` and the command line as it is built for people (`packages/adk/scripts/build.ts`).

| | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| Company A | 3 of 3 (3.7 minutes each) | 1 of 1 (3.9 minutes) | 1 of 1 (5.0 minutes) |
| Company A, in German and with the keyboard alone | 3 of 3 (3.7 minutes) | | |
| Company A, slow network, two people at once | 3 of 3 (5.7 minutes) | | |
| Company B | 3 of 3 (1.7 minutes) | 1 of 1 (1.7 minutes) | 1 of 1 (1.7 minutes) |
| Company B, slow network, two people at once | 3 of 3 (3.1 minutes) | | |
| Company C | 2 of 2 (0.9 minutes) | 1 of 1 (1.1 minutes) | 1 of 1 (1.1 minutes) |
| Company C, slow network | 1 of 1 (2.7 minutes) | | |

The image was built from b17e59b7a, and for company C from d86a2bb13. Both also passed from the sources in a fresh clone of 17ad53197 (company B: 07156e68) with an empty home folder; company C had two steps fewer then. Not played: Windows and macOS, a real phone (the finance lead's phone is a window of its size), and a real model.

Building company C found defects that no test had seen, among them that a run started in the Console never used the accounts of the person ([#1541](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1541)), that a database was asked for a person whom it could not know ([#1548](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1548)), and that an employee could only start a run as an operator or a builder, who sees the runs of everybody ([#1617](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1617)).

Playing on the image and side by side found four defects that no other test had seen, and each has a test now: two runs of `nexgile-agents test` took the same port; the Runtime had no folder for the tests of a draft when its file system is only read; its health check asked at the wrong port; and the report of a test that got no connection to the database spoke in the words of the database.

## Company A

A customer writes that something came late and wants money back. The procedure of the company says who gets it, up to which amount without asking, and until when. An expert makes an agent out of it. Nobody in this journey writes a line of code. Only the administrator uses a terminal, once, to join the Runtime with Studio.

| Step | Who | What | Seconds |
| --- | --- | --- | --- |
| 1 | Adam, expert | gives the assistant the written procedure, and says what he wants | 13.0 |
| 2 | Adam, expert | answers what the procedure leaves open, and takes the draft | 3.0 |
| 3 | Adam, expert | reads each entry of the business map beside its source, and approves it | 1.4 |
| 4 | Olivia, second person | approves the refund too, because money that is gone does not come back | 0.4 |
| 5 | Olivia, administrator | makes the key of the company, starts the Runtime and joins it with Studio | 18.8 |
| 6 | Adam, expert | lowers the limit of a day on the canvas | 0.8 |
| 7 | Adam, expert | tries the draft with a letter, and says yes himself, in the finance system for tests | 4.0 |
| 8 | Adam, expert | makes tests out of the refunds that people decided last year | 1.0 |
| 9 | Adam and Olivia | approve the refund with its new limit | 1.0 |
| 10 | Adam, expert | lets the tests run and asks for a release | 10.0 |
| 11 | Olivia, second person | reads what the release does and what its tests say, approves it and signs it | 0.9 |
| 12 | Mia, operator | takes the release out of Studio and activates it in the Console | 0.6 |
| 13 | Olivia, administrator | says who answers for the agent and for the workflow, and gives both the books | 2.3 |
| 14 | Olivia, administrator | makes a key for the program that reads the mailbox of the shop | 0.9 |
| 15 | The line | to Studio breaks | 0.0 |
| 16 | Customers | write: one refund is booked, one is refused, and one waits for a person | 1.0 |
| 17 | Eddie, finance lead | approves the large refund on his phone, without a line to Studio | 1.7 |
| 18 | Victor, auditor | reads who decided about the large refund, and checks the record | 0.5 |
| 19 | The line | to Studio is back, and Olivia sees that the Runtime is there again | 16.1 |
| 20 | The finance team | writes a new limit into its procedure, and a day later the Runtime does not use the old one any more | 48.5 |
| 21 | Eddie, finance lead | hears that a refund was not booked, and looks after the customer himself | 1.8 |
| 22 | Adam, owner of the refund | reads in the Console which sentence is gone | 0.4 |
| 23 | Adam, expert | gives the assistant the new procedure, and takes what it changes | 5.5 |
| 24 | Adam and Olivia | approve the refund with the new sentence | 1.0 |
| 25 | Adam, expert | lets the tests run beside the old version, and asks for the next release | 12.9 |
| 26 | Olivia, second person | reads what is different, approves it and signs it | 0.9 |
| 27 | Mia, operator | takes the new version out of Studio and activates it | 0.6 |
| 28 | Adam, owner of the refund | sees that the refund and its procedure say the same again | 36.3 |
| 29 | The customer | writes again: now a person has to agree, and the money goes back | 2.1 |
| 30 | Olivia, administrator | starts the Runtime anew, and reads in Studio what it did, also while the line was cut | 2.7 |

In steps 9 and 24, two people say yes, because a refund cannot be taken back. In steps 10 and 25 the Runtime runs each case three times, and from the second version on also with the version before.

**What takes long.** Step 1 waits for the first container of the organisation, step 5 for the Runtime to start and to speak with Studio, and step 19 until the Runtime has found Studio again. The Runtime looks at each document once a day. In step 20 nobody waits a day: the test writes into the database that the next look is due, and the Runtime, which asks once a minute, looks again. In step 28 it looks at the document of the new version within a minute too. A person needs longer for the rest: they read.

What the test looks at, beside the pages:

- The finance system holds each refund once, with the amount that people agreed to. What the expert tries never gets there: each try and each test has a finance system of its own.
- With the line cut, one refund is booked, one is refused, and one waits for the finance lead, who says yes on a phone.
- After the procedure has changed, the letter of a customer leads to a person and not to a refund, until version 1.1.0 is active.
- Studio hears afterwards what happened while the line was cut: five runs. It never hears about whom.

The same journey runs two more times: **in German and with the keyboard alone** (a German procedure and German letters, the Console in German; [Studio's own pages are in English](README.md#what-the-product-does-not-do)), and **on a network where each request of a page takes 300 milliseconds longer**, where Eddie and Adam say yes at the same moment: one yes counts, the other person reads that somebody was faster, and the refund is booked once.

## Company B

Customers send goods back and write a letter. Two helpers look into the warehouse and into the finance system, a function of the company says what the goods are worth, a rule decides, and the refund is booked. The package is `packages/adk/examples/returned-goods`. Studio is nowhere in this journey.

| Step | Who | What | Seconds |
| --- | --- | --- | --- |
| 1 | Mia, engineer | drafts the map from the tables of the warehouse | 0.8 |
| 2 | Mia, engineer | reads and approves the three objects and two links | 0.8 |
| 3 | Mia, engineer | takes the types into the package, and the compiler agrees | 3.9 |
| 4 | Mia, engineer | tests the package with the function of the company, each case three times | 17.0 |
| 5 | Mia, engineer | signs the release with the report in it, and answers for the team with a reason and a last day | 0.8 |
| 6 | Olivia, administrator | trusts the key of the engineer and starts the Runtime | 1.5 |
| 7 | Olivia and Adam | sign in | 0.7 |
| 8 | Adam, operator | installs the release from the command line, and activates it in the Console | 2.1 |
| 9 | Olivia, administrator | says who answers for each agent and each workflow, and which systems it may use | 4.6 |
| 10 | Mia, engineer | starts the worker with the function of the company | 1.2 |
| 11 | The agents | book one refund and refuse another, without a person | 2.9 |
| 12 | The agents | ask a person about three others | 3.9 |
| 13 | Olivia, finance lead | approves the refund above 100 euros on her phone | 1.7 |
| 14 | Olivia, finance lead | answers the questions about two returns | 2.2 |
| 15 | Ledgerly | takes a refund, loses its answer and goes silent | 1.4 |
| 16 | The Runtime | looks for the refund as long as an answer may come late, and says that it does not know | 42.3 |
| 17 | Adam, operator | looks into Ledgerly himself, and says what he saw | 1.3 |
| 18 | Adam, operator | lets the run go on, and nothing is booked again | 0.6 |
| 19 | The clerk, made with another kit | gets its tools and no others, and cannot pay back a return a second time | 0.3 |
| 20 | The clerk, made with another kit | asks for a refund above 100 euros and has to wait | 0.3 |
| 21 | Olivia, finance lead | cannot agree, because she made the key of the clerk | 0.1 |
| 22 | Eddie, finance lead | agrees, and the clerk hears that it is booked | 1.5 |
| 23 | Victor, auditor | reads who decided about the large refund, and checks the record | 0.5 |

**The tests of step 4** are four cases: a refund that nobody is asked about, an invoice that nobody paid, a refund above 100 euros, and one whose answer gets lost on the way. Each runs three times, and three times more with one agent alone in the place of the desk and its helpers. All pass with the team. But four cases are too few to say that a team is better than one agent, so the report breaks that rule. In step 5 Mia answers for it with a reason and a last day, and in step 8 Adam reads both before he activates.

The example has ten tests more, which Mia writes later: a no, a finance lead who is away for two days, a second return on one invoice, goods that come back too late, a letter that gives orders, and others. With all 14, the report keeps every rule, and nobody has to answer for anything. `apps/agent-runtime/src/__tests__/returned-goods.integration.ts` runs them, and breaks the package in six ways, such as taking out the approval: each time exactly the tests that are about it fail. To run them yourself, start [the local stack](local-stack.md) and type what stands at the top of `.nexgile-dev.yaml` in the folder of the package.

Mia starts the cases of steps 11, 12 and 15 in the Console, with the form that the page makes from the input ([Starts](console.md#starts)). Olivia makes the access keys of the build server, the worker and the clerk on the page "People and keys" ([People and keys](console.md#people-and-keys)).

The seconds are those of the program that plays the people, on one Linux machine with 4 processors, in Chromium. A person needs longer: they read. In step 16 nobody waits at a screen: the package allows 30 seconds for a late answer.

At the end Ledgerly holds each return once, whoever asked for it. The same journey runs a second time on a network where each request of a page takes 300 milliseconds longer, and there Olivia and Eddie say yes at the same moment: one yes counts, and the other person reads that somebody was faster.

## Company C

Employees ask for a phone, a laptop or a monitor. What a device may cost stands in the handbook of the company, in SharePoint. The agent reads it with the account of the employee, so nobody hears of a page that they may not see. The program looks for the devices that the employee has in a database, a rule decides, and the service desk gets the order. The package is `infra/acceptance/equipment-desk`. Nobody but the engineer and the administrator uses a terminal.

Mia and Eddie have only roles that the package names, as nearly everybody in a company: `employee`, and Eddie `it-lead` too. They are no operators and no builders. The package opens the start by hand to employees ([Starts](starts.md#for-people-who-are-no-operators)), so they ask for a device themselves, and in the list of runs they find their own requests.

| Step | Who | What | Seconds |
| --- | --- | --- | --- |
| 1 | Eddie, owner of the handbook | writes the rules for devices in SharePoint | 0.0 |
| 2 | Mia, engineer | tests the package with documents of its own, and signs it | 8.1 |
| 3 | Olivia, administrator | trusts the key of the engineer and starts the Runtime | 1.7 |
| 4 | Olivia, Adam, Eddie and Mia | sign in | 1.2 |
| 5 | Adam, operator | installs the release on the page, and activates it | 1.5 |
| 6 | Olivia, administrator | says who answers for the agent and for the workflow | 1.9 |
| 7 | Eddie, owner of the handbook | connects his account, reads the rules and approves them | 3.2 |
| 8 | Mia, employee | asks for a phone, and the page says that it happens in her name | 1.5 |
| 9 | Eddie, employee too | asks with the number of her request, and hears nothing of her run | 1.2 |
| 10 | Mia, employee | does not agree at Microsoft, tries again later, and the run goes on by itself | 2.4 |
| 11 | Mia, employee | asks for a monitor, and gets none, because hers is half a year old | 2.7 |
| 12 | Mia, employee | asks for a laptop, which her lead has to allow | 1.4 |
| 13 | Olivia | lowers the limit for laptops in the handbook, while Eddie thinks | 0.0 |
| 14 | Eddie, IT lead | says yes, and nothing is ordered, because the page is another one now | 1.4 |
| 15 | Eddie, owner of the handbook | finds the new version in his Inbox, reads it and approves it | 1.1 |
| 16 | Mia, employee | asks for the same laptop again, and the new rules do not allow it | 2.7 |
| 17 | Olivia, owner of a page of her own | connects her account, and approves a page that says something else | 3.1 |
| 18 | Mia, employee | asks for a phone, and two approved pages disagree about its price | 1.4 |
| 19 | Olivia, one of the two owners | reads both passages in the Inbox and says which one is right, and the run goes on | 6.7 |
| 20 | Mia, employee | asks for one more phone, and nobody is asked again | 1.4 |
| 21 | Eddie | reads what Olivia said about his page | 0.1 |
| 22 | Adam, who may not see the pages | asks for a phone, gets none, and learns nothing of the pages | 2.6 |
| 23 | Mia, employee | finds her own requests and not the one of Adam, and nothing that is for operators | 0.1 |
| 24 | Mia | asks for a laptop, and takes the access to her account back while Eddie thinks | 1.4 |
| 25 | Eddie, IT lead | says yes, and Mia is asked for her account again before anything is ordered | 1.1 |
| 26 | Mia | agrees again, and the laptop is ordered | 1.3 |
| 27 | Victor, auditor | reads from which page, in which version and with whose approval it was decided | 0.6 |

**In step 2** the engineer tests the package without any SharePoint: each of the eight tests has its own [documents](tests.md#documents). They are a small phone, a laptop that the lead allows, a monitor that is too new to be replaced, a page that nobody approved, one for another country, one that the employee may not see, two that disagree, and one that changes while the lead thinks.

**In step 9** Eddie types the number of a request that Mia has made. Nothing starts, because each case runs once. The page says that this case was started before and not in his name, without the run and without who it was.

**The order in step 14** does not go out, although the lead said yes: the gateway looks at the page once more right before it writes, and there is a new version. In step 25 it cannot look, because the employee has taken the access back, so it asks the employee and nobody else.

**What the auditor reads in step 27** stands in the record of the run: both pages with their owners, their versions and the last day of their approval, which one says what, and that Olivia Owner has said which one is right. In the run of step 22 there is nothing of a page, for nobody.

Microsoft is made up, with its sign-in, its search and its rights (`apps/platform-api/test/fakes`). The Runtime reaches it under the real names, through a proxy that opens the encryption as the proxies of companies do. A real SharePoint is on the list of what a person outside the team has to check ([#1445](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1445)).
