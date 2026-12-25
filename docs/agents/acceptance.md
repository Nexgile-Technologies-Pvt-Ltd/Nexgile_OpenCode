# The acceptance: two made-up companies

Many finished parts are not yet a product. So two made-up companies go the whole way with it, from their documents and tables to decided cases, and each way is a test that stays (SHP-6, [#1442](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1442)).

| | Who | What they start with | The test |
| --- | --- | --- | --- |
| Company A | An expert who writes no code | A written procedure for refunds | In work |
| Company B | An engineer who writes code | A database and a finance system | `apps/agent-console/e2e/journey.e2e.ts` |

## Run it

You need Bun, Node.js 22 and a PostgreSQL 16 on your machine, with an administrator's login in `TEST_DATABASE_URL`.

```sh
cd apps/agent-console && bun run build
bun run test:e2e journey --project=chromium
```

Each test starts a company of its own on free ports (`infra/acceptance/world.ts`): the finance system Ledgerly, the warehouse database Stockly, a sign-in with the [test people](local-stack.md), a model that needs no key, and the Runtime. To run the Runtime from its image and not from the sources, name the image: `NEXGILE_ACCEPTANCE_IMAGE=<image>`. That needs Docker on Linux.

Who did what, and how long it took, is written to `journey-times.md` beside the results of the test.

**What is made up:** the model (a few rules, `infra/dev/made-up-agents.ts`), the finance system, the data of the warehouse and the people. **What is real:** the command line, the kit, the signature, the Runtime, the gateway, the Console, PostgreSQL, the worker with the company's function, and the client of the open door.

## Company B

Customers send goods back and write a letter. Two helpers look into the warehouse and into the finance system, a function of the company says what the goods are worth, a rule decides, and the refund is booked. The package is `packages/adk/examples/returned-goods`. Studio is nowhere in this journey.

| Step | Who | What | Seconds |
| --- | --- | --- | --- |
| 1 | Mia, engineer | drafts the map from the tables of the warehouse | 0.8 |
| 2 | Mia | reads and approves three objects and two links at her terminal | 0.8 |
| 3 | Mia | takes the types into the package, and the compiler agrees | 4.2 |
| 4 | Mia | checks and signs the release | 1.4 |
| 5 | Olivia, administrator | trusts Mia's key and starts the Runtime | 1.8 |
| 6 | Adam, operator | installs the release from the command line and activates it in the Console | 1.9 |
| 7 | Mia | starts the worker with the company's function | 1.5 |
| 8 | The agents | book one refund and refuse another, without a person | 3.0 |
| 9 | The agents | ask a person about three others | 4.0 |
| 10 | Olivia, finance lead | approves a refund above 100 euros on her phone | 1.9 |
| 11 | Olivia | answers the questions about two returns | 2.3 |
| 12 | Ledgerly | takes a refund, loses its answer and goes silent | 1.7 |
| 13 | The Runtime | looks for the refund as long as an answer may come late, and says that it does not know | 42.4 |
| 14 | Adam | looks into Ledgerly himself, and says what he saw | 1.3 |
| 15 | Adam | lets the run go on, and nothing is booked again | 1.1 |
| 16 | A clerk, made with another kit | gets its tools and no others, and cannot pay back a return a second time | 0.3 |
| 17 | The clerk | asks for a refund above 100 euros and has to wait | 0.4 |
| 18 | Olivia | cannot agree, because she made the key of the clerk | 0.1 |
| 19 | Eddie, finance lead | agrees, and the clerk hears that it is booked | 1.6 |
| 20 | Victor, auditor | reads who decided, and checks the record | 0.6 |

Mia starts the cases of steps 8, 9 and 12 in the Console, with the form that the page makes from the input ([Starts](console.md#starts)). Olivia makes the access keys of the build server, the worker and the clerk on the page "People and keys" ([People and keys](console.md#people-and-keys)).

The seconds are those of the program that plays the people, on one Linux machine with 4 processors, in Chromium. A person needs longer: they read. In step 13 nobody waits at a screen: the package allows 30 seconds for a late answer.

At the end Ledgerly holds each return once, whoever asked for it. The same journey runs a second time on a network where each request of a page takes 300 milliseconds longer, and there Olivia and Eddie say yes at the same moment: one yes counts, and the other person reads that somebody was faster.
