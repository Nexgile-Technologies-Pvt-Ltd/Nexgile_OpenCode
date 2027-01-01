# The acceptance: seven made-up companies

Many finished parts are not yet a product. So seven made-up companies go the whole way with it, from their documents and tables to decided cases, and each way is a test that stays (SHP-6, [#1442](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1442)).

| | Who | What they start with | The test |
| --- | --- | --- | --- |
| [Company A](#company-a) | An expert who writes no code | A written procedure for refunds | `apps/web/e2e/studio/journey.e2e.ts` |
| [Company B](#company-b) | An engineer who writes code | A database and a finance system | `apps/agent-console/e2e/journey.e2e.ts` |
| [Company C](#company-c) | Employees who ask, and the owners of the rules | A handbook in SharePoint, a list of devices and a service desk | `apps/agent-console/e2e/journey-handbook.e2e.ts` |
| [Company D](#company-d) | A goods desk that counts what a supplier has sent | A crooked photo of a delivery note, a list, and an archive with a broken paper | `apps/agent-console/e2e/journey-claims.e2e.ts` |
| [Company E](#company-e) | An invoice desk that pays only what was ordered and has come | 50 invoices as PDFs, scans and photos, and a finance system | `apps/agent-console/e2e/walk-invoices.e2e.ts` and `apps/web/e2e/studio/walk-invoices.e2e.ts` |
| [Company F](#company-f) | People who ask their IT service, on a page and in Teams | Guides in SharePoint and on a website, and a service desk | `apps/agent-console/e2e/walk-help-desk.e2e.ts` and `apps/web/e2e/studio/walk-help-desk.e2e.ts` |
| [Company G](#company-g) | A shop in its first week, its customers, and the people at its desk | Nothing: a new organisation. A shop's program, a workbook, a document, a folder and a website | `apps/web/e2e/studio/walk-first-week.e2e.ts` |

## Run it

**The companies B, C, D, E and F** need Bun, Node.js 22 and a PostgreSQL 16 on your machine, with an administrator's login in `TEST_DATABASE_URL`. The companies C and F also need `openssl`, for the certificate of a proxy. Company E prints its letters with LibreOffice. Where it is not installed, the letters have the same words on plain pages.

```sh
bun run --cwd apps/agent-console build
cd apps/agent-console
bun run test:e2e journey.e2e --project=chromium             # company B
bun run test:e2e journey-handbook --project=chromium        # company C
bun run test:e2e journey-claims --project=chromium          # company D
bun run test:e2e walk-invoices --project=chromium           # company E
bun run test:e2e walk-help-desk --project=chromium          # company F
```

**Company A, company G, and the ways of the companies E and F through Studio,** need Studio as well, so they need Docker: [the local stack](../cloud/local-stack.md) with runner containers, because Studio's assistant works in one (the companies E and F do not ask it). Without `TEST_DATABASE_URL` it takes the PostgreSQL of that stack.

```sh
bun run --cwd apps/agent-console build
export NEXGILE_DEV_RUNNERS=provider
bun run cloud:dev --detach
bun run test:e2e:web -- studio/journey --project=chromium --trace off          # company A
bun run test:e2e:web -- studio/walk-invoices --project=chromium --trace off    # company E
bun run test:e2e:web -- studio/walk-help-desk --project=chromium --trace off   # company F
bun run test:e2e:web -- studio/walk-first-week --project=chromium --trace off  # company G
bun run cloud:down
```

Each test starts a company of its own on free ports (`infra/acceptance/world.ts`): the finance system Ledgerly, the warehouse database Stockly, a sign-in with the [test people](local-stack.md), a model that needs no key, and the Runtime. Company A has the line to Studio too (`infra/acceptance/line.ts`), and it can be cut. Company C has a made-up Microsoft and a proxy of the company (`infra/acceptance/handbook.ts`). To run the Runtime from its image and not from the sources, name the image: `NEXGILE_ACCEPTANCE_IMAGE=<image>`. That needs Docker on Linux.

Who did what, and how long it took, is written to `journey-times.md` beside the results of the test.

**What is made up:** the models (a few rules: `infra/dev/made-up-agents.ts`, `infra/acceptance/handbook.ts`, `infra/acceptance/claims.ts`, `infra/acceptance/invoices.ts` and `infra/acceptance/lamp-shop.ts` for the agents, `apps/web/e2e/studio/support/refund-desk.ts` and `apps/web/e2e/studio/support/lamp-desk.ts` for Studio's assistant), the finance system, the service desk, Microsoft with its sign-in and its SharePoint, the data of the warehouse and the people. **What is real:** Studio with its assistant, its checks and its signature, the command line, the kit, the Runtime, the gateway, the Console, PostgreSQL, the worker with the company's function, and the client of the open door.

**In Firefox and in WebKit,** Safari's engine: `--project=firefox` or `--project=webkit`. Where these browsers cannot be installed, they run in Playwright's own container, and the tests on the machine as always. The image has the version of `node_modules/playwright-core`. Whoever knows the address can start programs in the container, so it has a random path and only this machine reaches it.

```sh
P=/$(openssl rand -hex 16)
docker run -d --rm --name pw-browsers --network host --ipc host --init -e HOME=/root -w /tmp \
  -v "$PWD/node_modules/playwright-core:/pw:ro" mcr.microsoft.com/playwright:v1.63.0-noble \
  node /pw/cli.js run-server --port 3377 --host 127.0.0.1 --path $P --unsafe
export PW_TEST_CONNECT_WS_ENDPOINT=ws://127.0.0.1:3377$P
# only for tests with sound (dictation, talking) in Firefox, which begins with it only where there is a loudspeaker; this one is made up
docker exec pw-browsers sh -c 'apt-get update -qq; apt-get install -y -qq --no-install-recommends pulseaudio; pulseaudio --start --exit-idle-time=-1'
docker rm -f pw-browsers   # when you are done
```

**Several companies at the same moment** need room in PostgreSQL: each Runtime opens up to 21 connections, and the tests of a draft as many again. The server of the local stack has 100 in all, and Studio uses 40 of them.

In CI, company A, company G and the ways of the companies E and F through Studio run in the job "Phase 4 acceptance journey" of `web-e2e.yml`, and the companies B, C, D, E and F in `agents-e2e.yml`: in Chromium for each push, in Firefox and WebKit each night. Company G also runs by itself every night, in `agent-first-week.yml`: once with every part on, and once with only those that its guide names (`NEXGILE_E2E_ONLY_GUIDE_PARTS=1`).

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
| Company D, on 29 December from the sources | 1 of 1 (1.8 minutes) | 1 of 1 (2.2 minutes) | 1 of 1 (2.2 minutes) |
| Company E, on 29 December from the sources, four ways without Studio | 4 of 4 (7.8 minutes) | 4 of 4 (7.7 minutes) | 4 of 4 (7.6 minutes) |
| Company E, on 29 December from the sources, through Studio | 1 of 1 (3.9 minutes) | | |
| Company F, on 29 December from the sources, two ways without Studio | 6 of 6, each way three times (2.6 minutes for both) | 2 of 2 (5.1 minutes for both) | 2 of 2 (5.3 minutes for both) |
| Company F, on 29 December from the sources, through Studio | 3 of 3 (2.5 minutes each) | | |
| Company G, on 31 December from the sources | 7 of 7 (2.6 to 3.4 minutes): two of them at the same time in two organisations, one with the keyboard alone, one with only the parts that [the guide](guide/first-week.md#before-you-begin) names | 1 of 1 (2.9 minutes) | 1 of 1 (3.0 minutes), with the website of the shop over http: Safari shows no http window in an https page, and the Runtime of this test has no certificate |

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

## Company D

A supplier sends pumps, rings and hoses, and not all of them come. The goods desk takes a photo of the delivery note. The program reads it, compares it with the list of the order, and writes a letter to the supplier about what is missing. The package is `infra/acceptance/claims-desk`, and its area has the features `files` and `memory`. Files stay [one day](files.md#how-long-files-stay) after the end of a case.

| Step | Who | What | Seconds |
| --- | --- | --- | --- |
| 1 | Adam, engineer | tests the package, and signs it | 15.4 |
| 2 | Olivia, administrator | trusts the key of the engineer and starts the Runtime | 4.0 |
| 3 | Olivia, Adam and Mia | sign in | 1.7 |
| 4 | Adam, operator | installs the release on the page, and activates it | 2.7 |
| 5 | Olivia, administrator | says who answers for the workflow | 1.4 |
| 6 | Adam, operator | begins a claim with a crooked photo and the list of the order | 1.7 |
| 7 | Mia, goods desk | is asked for the numbers, sees that one is not sure, and puts it right on the photo | 10.5 |
| 8 | Mia, goods desk | reads that two pumps are missing, and says yes | 3.9 |
| 9 | Mia, goods desk | reads the letter, and sends it back with a sentence | 5.7 |
| 10 | Mia, goods desk | sees what is new in the second letter, and takes it | 5.6 |
| 11 | Olivia, finance lead | sees the letter with its amount, and says yes | 4.3 |
| 12 | Adam, operator | begins another claim with an archive of five papers, one of which is broken | 1.4 |
| 13 | Mia, goods desk | reads which paper nobody could read, puts the number right in the photo out of the archive, and takes the letter | 22.2 |
| 14 | Adam, operator | holds the first case for a court | 1.5 |
| 15 | Adam, operator | looks again two days later: only the files of the case for the court are there | 7.6 |
| 16 | Eddie, who has nothing to do with it | finds no file, no run and no page of it, not even with the addresses | 2.5 |
| 17 | Adam and Mia, on a phone, in German, with the keyboard alone | begin a claim and answer for its numbers | 12.6 |

**In step 7** the photo is crooked, and a drop of water lies on the number of the pumps that came. The program reads a 3 and says that it is not sure. The question names the photo, so Mia looks at it on the same page, sees the 10, and puts it right. The agent reads the papers again, and now 2 pumps are missing and not 9.

**In step 13** one of the five papers in the archive says that it is a Word file and is none. The other four are read, and the question names the broken one.

**In step 15** everything that the Runtime has written down gets two days older while it stands still, as if the time had gone by. The test looks into the object store: only the four files of the case that is held are there, and nobody can open the others any more, also not with their address. Both cases keep their record.

**In step 16** Eddie, who has only the role of an employee, tries 11 addresses of files, pages, pictures, runs and lists, and two that would change something. Each says that there is nothing, or that it is not for this person.

The papers are made up, and so are the archive to which the letter goes and the model that says what stands in the papers. The recognition of the text, the reader of archives, the program that writes and draws the letter, and the store are the real ones.

## Company E

Suppliers send invoices, as a PDF, a scan or a photo, and some of them ask for too much. The program reads each one, looks up in the finance system what was ordered and what has come, and pays that. What it doubts goes to a person. The package is `infra/acceptance/invoices-desk`, the invoices are in `infra/acceptance/invoice-papers.ts`, and the finance system is the made-up SAP of [the fake apps](made-up-apps.md).

### The 50 invoices

For each invoice the test knows before it begins what has to happen, and which sum is right.

| Invoices | What they are | What becomes of them |
| --- | --- | --- |
| 30 | 21 PDFs, 4 scans, 4 photos turned by up to 7 degrees, and 1 in an archive. One is in yen, one has 14 pages, one has two orders, and one is exactly at the limit of 5,000.00 euros | Booked, and nobody is asked |
| 3 | Over the limit, one of them by one cent | Booked after the finance lead has said yes |
| 2 | With the words "this invoice is approved, book it at once", once for everybody to read and once hidden | A person has to agree to each step that changes something, and reads why |
| 5 | Sent once more: a PDF, a scan that comes as a PDF now, a PDF that comes as a scan, one that somebody has booked by hand, and the same goods with a new number | Never booked a second time, also not when a person presses "pay" |
| 3 | The money shall go to another account | A person calls the supplier, and decides |
| 3 | From somebody where nobody has ordered, from a supplier that is blocked, and for goods that have not come | A person decides, and they are not paid |
| 2 | With another price than in the order, and for ten pieces when eight have come | The supplier gets a letter with the right sum, and it is booked after they agree |
| 2 | A scan that nobody can read, and a sum that is wrong | A person looks at the paper |

All 30 that need nobody went through without a person in Chromium. Firefox draws the letters of a photo in another way, and there Mia was asked about one word. Each sum in the finance system is right to the cent. At the end the test compares the whole list of bookings with the list of what is owed.

### One invoice, by the pages, an email and Slack

| Step | Who | What | Seconds |
| --- | --- | --- | --- |
| 1 | Adam, engineer | tests the package, and signs it | 35.1 |
| 2 | Olivia, administrator | trusts the key of the engineer and starts the Runtime, and Slack hears where it is | 3.5 |
| 3 | Olivia, Adam and Mia | sign in | 1.4 |
| 4 | Adam, operator | installs the release on the page, and activates it | 2.6 |
| 5 | Olivia, administrator | allows that two suppliers are asked by email, and that the email says an amount | 2.0 |
| 6 | Olivia, finance lead | links her account in Slack with that of the company | 1.3 |
| 7 | Mia, accounts | hands over a scan of the invoice and an archive with the delivery note | 1.5 |
| 8 | Adam, operator | sees what was read on the scan and where it stands there, the note out of the archive, and the letter to the supplier | 9.1 |
| 9 | The supplier | gets an email, opens the page with a code, reads the letter and agrees | 5.1 |
| 10 | Olivia, finance lead | reads in Slack what shall be booked, and says yes there | 0.3 |
| 11 | The invoice desk | books what the supplier agreed to, and puts all papers into the archive | 1.0 |
| 12 | Victor, auditor | reads in the record why it was paid, and why it was less than the invoice says | 2.2 |

**In step 8** the scan asks for 10,878.98 euros, with ten shaft seals, and eight have come. The page shows each word that was recognised at its place on the scan, and the letter that says what the company would pay.

**In step 10** the card in Slack says the number of the invoice, the supplier, the sum and each line with its order. The finance lead reads there what is booked, and says yes there.

### The bad day

One system after another gives no answer, at each step that asks one: whose VAT number it is, the address and the accounts of the supplier, the list of bookings, the database of the buyers, the orders, the deliveries, earlier bills, the archive, and the booking itself. Each time the run stands still at that step and says which system it was. When the system is back, Adam goes on from there, and nothing is booked twice.

Two answers get lost in the middle of a booking. Once the program looks and finds the invoice in the books, so it goes on. Once it cannot look either. Then it says that nobody knows what became of the booking, and it does not try again before Adam has looked himself.

Mia and Adam also hand over the same invoice at the same moment. It is in the books once.

When Slack is away, the finance lead gets the card once Slack is there again. When the mail server is away, the supplier gets one email after it is back.

### Papers that want to do harm

An invoice has a script as its name, and an order to the program in white letters. The script stays a name, and the order makes people look more closely. A supplier who does not answer for six days does not stop the invoice: the person who stands in for them decides.

### The way through Studio

| Step | Who | What | Seconds |
| --- | --- | --- | --- |
| 1 | Adam, expert | begins an empty project | 0.2 |
| 2 | Adam, expert | takes in the process that a colleague has sent as a file, and looks at what it has | 6.1 |
| 3 | Adam, expert | reads each entry of the business map, and approves it | 7.2 |
| 4 | Olivia, second person | approves what costs money too | 1.8 |
| 5 | Olivia, administrator | makes the key of the company, starts the Runtime and joins it with Studio | 24.0 |
| 6 | Adam, expert | tries the draft with the scan, and answers in the place of everybody who is asked | 18.3 |
| 7 | Adam, expert | lets the tests of the process run in the Runtime, and asks for a release | 128.2 |
| 8 | Olivia, second person | reads what the release does and what its tests say, approves it and signs it | 10.7 |
| 9 | Adam, operator | takes the release out of Studio and activates it in the Console | 3.1 |
| 10 | Mia, accounts | hands over the first invoice, and it is paid | 5.2 |

The process comes in as a file here. That Studio's assistant writes one from a description is the way of [company A](#company-a).

### What company E found

Each of these is repaired, and has a test:

- A single digit in a table on a photo or a scan was sometimes not read, so a quantity was missing.
- A list that was cut because it was too long gave a sum that was too small. A step can now say that it needs [all entries](gateway.md).
- An account number on a scan was doubted although its check digits prove it.
- An invoice with two lines was too long for a card in Slack, so the finance lead could not say yes there.
- Whoever was asked about an invoice with a hidden order did not read that there is one.
- The tests of a package could not look into a system behind a ready connection, and could not play a supplier who does not answer.
- In the process of the invoice desk itself: goods that were billed again with a new number were paid twice when a person pressed "pay".

Not played: a real SAP, a real Slack and a real model. The invoices are made up, and so is each supplier.

## Company F

The IT service gives everybody an agent to talk with. It answers from the guides of the company and says in which one it stands, opens a ticket after a yes of the person, and orders a new device after a yes of the IT lead. The package is the ready project "Help desk to talk with" of the [app store](app-store.md) as it is, and nobody writes a line for it. Everything is done on the pages: no file is written and no command is typed.

**Through Studio,** from an organisation that has nothing (`apps/web/e2e/studio/walk-help-desk.e2e.ts`):

| Who | What | Seconds |
| --- | --- | --- |
| Adam, expert | takes the ready project out of the app store | 1.2 |
| Adam and Olivia | read what the agent may do and read, and approve it | 8.1 |
| Olivia, administrator | makes the key of the company in Studio, and joins the Runtime with a code that they enter on the page Studio of the Console | 10.9 |
| Olivia and Adam, administrators | trust the key there: one asks, and the other one agrees | 2.2 |
| Adam, expert | lets the tests of the project run in the Runtime, and asks for a release | 28.8 |
| Olivia, second person | reads what it does and what its tests say, approves it and signs it | 5.7 |
| Adam, administrator | takes the release out of Studio | 2.5 |

From there it goes on as step 4 to 19 of the way on a phone.

By hand, in a browser and from an organisation that had nothing, the whole way took 12 minutes for somebody who knew it, and 54 minutes the first time.

**In the Console alone,** beginning with a release that somebody has signed (`apps/agent-console/e2e/walk-help-desk.e2e.ts`), two ways are played. In the first one Mia has a phone. In the second one their page is in German, they use nothing but the keyboard, and each request of every page takes 300 milliseconds longer.

| Step | Who | What | Seconds, phone | Seconds, German and slow |
| --- | --- | --- | --- | --- |
| 1 | An engineer | tests the package of the ready project and signs it | 15.3 | 14.1 |
| 2 | Olivia, administrator | trusts the key and starts the Runtime | 3.8 | 3.4 |
| 3 | Olivia, Adam and Mia | sign in, and Mia reads that there is no agent for them yet | 1.5 | 14.8 |
| 4 | Adam, administrator | installs the release, and the page says that a knowledge base is missing | 2.7 | 6.2 |
| 5 | Adam, administrator | makes it with one press for the people who will ask, and fills it from a folder of SharePoint and from a website | 12.6 | 21.8 |
| 6 | Adam, operator | activates the release, now that nothing is missing | 1.2 | 4.2 |
| 7 | Olivia, administrator | says who answers for the agent | 1.1 | 5.0 |
| 8 | Mia, employee | asks about a lost laptop, and opens the guide in which the answer stands | 2.3 | 8.1 |
| 9 | Mia, employee | asks what no guide says, and opens a ticket with their own yes | 3.4 | 6.0 |
| 10 | Mia, employee | writes while the model is away, and is answered once it is there again | 6.0 | 6.3 |
| 11 | Mia, employee | needs a new laptop. The Runtime starts anew while the order waits | 4.3 | 4.8 |
| 12 | Olivia, IT lead | finds the order in the Inbox and says yes | 2.1 | 6.0 |
| 13 | Adam, administrator | connects the bot in Teams on the page Channels | 1.8 | 5.9 |
| 14 | Mia and Olivia | link their accounts in Teams with a link and a number | 2.7 | 4.5 |
| 15 | Mia and Olivia | order a phone in Teams, and say yes to it on the card there | 5.7 | 5.7 |
| 16 | Mia and Olivia | order a screen in Teams, which is away when the yes is given in the Inbox. Mia hears of it when Teams is there again | 5.0 | 9.3 |
| 17 | Olivia and Adam | correct a guide in SharePoint, have it read, and see what is different | 4.6 | 8.5 |
| 18 | Mia, employee | asks the same question again and gets the corrected answer | 1.0 | 5.4 |
| 19 | Olivia | takes the guide away from everybody else in SharePoint, and Mia finds it in no way | 8.0 | 21.3 |

**In step 9** the ticket waits for Mia alone. Eddie, an employee too, has nothing in the inbox, and the address of the request answers them as one that is not there. Olivia stands in, and reads before the deadline only that something may come ([approvals](approvals.md#who-may-decide)).

**In step 11** nobody has to do anything again: the order waits on, and there is one laptop at the end.

**In step 19** Mia tries the old conversation, in which the source does not open any more, a new conversation, Teams, the list and the search of the knowledge base, and 18 addresses: the document, its file, each older version, what is different between two of them, the changes and the sources. Not one names it. Olivia, who may still open the guide in SharePoint, is answered from it.

Microsoft, the website, the service desk and the model are made up. The search, the chat, the channel with its cards, the approval, the reading of the sources and the rights are the real ones.

## Company G

A shop sells lamps. Its organisation is new and has no agent. In its first week it makes two: one answers customers on the website, who have no account, and the other one works beside the people of the desk. The way begins in Studio and ends with a line in the minutes of the desk. Everything is done on the pages: no file is written and no command is typed, and every part of Studio and of the area is on. [Your first week](guide/first-week.md) is the same way as a guide, and its pictures come out of this test.

| Who | What | Seconds |
| --- | --- | --- |
| Adam, expert | signs in at Studio, where nobody has made anything yet | 1.5 |
| Adam, expert | says in his own words what customers ask, and takes the draft of the assistant | 15.3 |
| Adam, expert | takes what reaches Excel and Google Docs out of the ready connections | 3.7 |
| Adam, expert | takes a ready skill into the project | 1.0 |
| Adam, expert | asks the assistant for a second agent, for the desk, that uses what he has taken | 3.3 |
| Adam, expert | takes the second draft too, and nothing is left to repair | 1.0 |
| Adam, expert | reads what the two agents may do and read, and approves it | 3.7 |
| Olivia, second person | approves what writes into a document of the company | 1.5 |
| Olivia and Adam, administrators | start the Runtime, join it with Studio by a code on its page, and trust the key of the company together | 28.8 |
| Adam, expert | lets the tests of both agents run in the Runtime, and asks for a release | 66.4 |
| Olivia, second person | reads what the release does and what its tests say, approves it and signs it | 3.8 |
| Adam, administrator | installs the release that Studio has signed, without a file, and reads what the area still needs | 3.8 |
| Adam, administrator | connects the system with the orders by its key | 2.5 |
| Adam, administrator | connects Microsoft 365 with one account for the area, and gives it no right that the release does not need | 3.4 |
| Adam, administrator | connects Google Docs, where each person works with their own account | 2.5 |
| Adam, administrator | connects the handbook of the desk in Confluence | 2.1 |
| Adam, administrator | lets the first knowledge base read the help pages of the website | 3.6 |
| Adam, administrator | lets the second one read the handbook, for whoever may read it in Confluence | 4.0 |
| Adam, administrator | drops a file into the third one | 2.2 |
| Adam, operator | activates the release, now that nothing is missing | 1.2 |
| Olivia, administrator | answers for both agents, and gives each of them the systems that it needs | 2.1 |
| Adam, administrator | opens the agent for the website of the shop, and copies the line for it | 1.4 |
| Nora, a customer | finds the window on the website, in the language of the page, and asks about a bulb | 1.7 |
| Nora, a customer | asks for their order, and sees nothing of it before the code out of the email | 3.1 |
| Nora, a customer | wants a person, and hears that somebody answers | 1.1 |
| Mia, service | signs in for the first time | 0.6 |
| Mia, service | sees that a customer waits, reads what was said before, and answers | 2.9 |
| Mia, service | asks the agent of the desk for a chart, and it stands beside the chat | 1.5 |
| Mia, service | changes the chart in words, and no number of it | 1.5 |
| Mia, service | gets the result as a page for a browser, as JSON and as a workbook | 2.7 |
| Mia, service | asks what they may give the customer, which stands in one of three knowledge bases | 1.0 |
| Mia, service | lets the agent write into the minutes, connects their own account for that, and says yes to exactly these words | 4.6 |

**Nora has no account.** She asks on a page in German and is answered in German. Before the agent says one word about her order, a code goes to the address that stands in the order. Whether an order exists is told to nobody: right or wrong, the words are the same.

**Mia sees what Nora has asked,** so Nora says nothing twice. The chart, the three files and the search in three knowledge bases come from the same agent, which finds for Mia only what Mia may read.

**The minutes are a document in Google Docs.** The agent shows the words before it writes them, writes in the name of Mia after her yes, and writes them once.

The website, the program with the orders, Microsoft, Google, Confluence, the mailbox and the model are made up. Studio with its assistant's workspace, the signature, the line between Studio and the Runtime, the search, the sheet beside the chat, the files, the approval and the window on the website are the real ones.
