# Connect a Runtime with Studio

The Runtime works in the company's own network, beside the systems that its agents read and change. Studio is where the agents are built.
The two are connected by requests that **the Runtime makes**: it calls Studio over HTTPS, at one address. Nobody opens a door to the
Runtime, and Studio cannot call it.

A Runtime needs no connection. Without one, packages are installed as files. With one, it hears of new releases, takes drafts into an area
for tests, and tells how many runs it had. When the line is cut, it works on: it starts and ends runs, asks for approvals and stops agents
as before, and tells its numbers when the line is back.

## What goes where

| From the Runtime to Studio | From Studio to the Runtime |
| --- | --- |
| its version, whether it is ready, which parts are not | the list of the organisation's releases, and the file of each |
| the kinds of what operators have to repair there, with a count | "try this draft once in the test area" |
| the ids of its areas, and of the packages that are active in each | "run the tests of this draft in the test area" |
| for each day, area and package: runs that started, how runs ended, what the models cost | "nobody waits for this try any more" |
| the result of a try or of tests, because somebody in Studio asked for it | |

**No input, no output and no name** of the real work is in it: no text of a run, no person, no title of an area, no error message. The
messages have no field for one (`packages/agent-spec/src/studio-link`), and a text in the place of an id is refused.

**Studio cannot** approve, stop, activate or read anything in a Runtime. There is no message for it. The list says which releases exist. An
operator of the Runtime installs and activates them there. A draft runs only in an area that the Runtime's own settings mark as one for
tests, and the settings decide whether the Runtime takes drafts at all.

## Pair a Runtime

1. An Owner or Admin connects a Runtime in Studio and gives it a name. Studio shows a code such as `8KZW-3M4T-Q0XR-7HJN`. It works once, for
   15 minutes.
2. An administrator of the Runtime gives the code to the program. The program makes a key (Ed25519) and sends the public half with the
   code. The private half never leaves the Runtime's database, where it is encrypted.
3. From then on the program signs every request with its key.

A new code for a Runtime that is connected already replaces it: when a program uses the code, the one before is refused.

**Taking a key back** works at once, also for a request that is open at that moment. The Runtime goes on working in its network, and
Studio hears nothing of it any more. The numbers that it told stay until the Runtime is removed.

A Runtime belongs to one organisation. On Studio's side every pairing has its own key, so the same Runtime could be paired with a second
organisation; each of the two knows only its own half.

## For developers

| Request | What it is for |
| --- | --- |
| `POST /api/v1/studio-link/pair` | the code for the public key |
| `POST /api/v1/studio-link/ask` | how the Runtime is; answers with orders and the newest list of releases, after 25 seconds when there is nothing new |
| `POST /api/v1/studio-link/numbers` | the numbers of the last days. They take the place of those that were told before |
| `GET /api/v1/studio-link/releases/:digest` | the file of a release |
| `GET /api/v1/studio-link/orders/:orderId/package` | the draft of an order |
| `POST /api/v1/studio-link/orders/:orderId/answer` | what came of an order |

- **The messages** are Zod schemas in `packages/agent-spec/src/studio-link`, because both sides may import this package. Studio's side is
  `apps/platform-api/src/studio/runtimes`. What the signature covers, the pairing code and the reading of a signed body are shared with the
  [relay](../adr/0031-relay-inside-the-company-network.md) (`apps/platform-api/src/signed-link`).
- **A signature** covers the method, the path, the time, a word that is used once and the SHA-256 of the body. A request is refused with 401
  and `details.reason`: `signature_invalid`; `replayed`, when it came before; `clock`, when its time is more than 5 minutes from Studio's,
  with Studio's time; `runtime_unknown`, when the key was taken back, or the Runtime or its organisation is gone.
- **An order** belongs to the program that took it for 90 seconds, and longer as long as each question names it (`busy`). After that it is
  given again, three times at most. Its id is the id of the work in the Runtime, so whoever gets it a second time goes on with the run of
  the first. The first answer counts, and every later one changes nothing.
- **Orders and answers** are encrypted with the organisation's key and deleted after 30 days.
- **The list of releases is a state and no message**: the Runtime says the digest of the list that it has, and gets the whole one when it is
  another. `releasesChanged(tx)` in `releases.ts` tells the connected Runtimes at once.
- **Old Runtimes.** A field that one side does not know is left out and is no error. What changes the meaning of an order gets a new
  `STUDIO_LINK_VERSION`, and Studio gives no order to a Runtime that is too old for it. `messages-1.json` beside the tests holds the messages
  of the first programs. The schemas have to read them for ever.

```sh
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres bun run test:platform studio/runtimes
```
