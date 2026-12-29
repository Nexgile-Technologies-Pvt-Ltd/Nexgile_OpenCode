# A computer for an agent

An agent can work on a computer of its own: a browser that stays open from one act to the next, a folder for files, and programs that work with
them. It is a [sealed box](sealed-box.md), so what happens in it reaches nothing but the sites that a project names. People watch it, stop it, and
say yes before it sends, buys, deletes or accepts something.

This page says what the computer does and never does, and how to install it. The sites, the sign-ins and the rules for content come from the
connection for [the web](web.md).

## What it does, and what it never does

Each act names what stands on the page, as a person reads it: open an address, press "Next page", fill in "Amount", choose "Germany", go back,
change the tab, hand in a file. After each act the agent gets the text of the page, and people get a picture of it.

- **It does nothing twice.** Each act has a key. When the Runtime is ended in the middle and asks again, it gets the answer of the first time.
- **It asks before it sends, buys, deletes or accepts terms.** It tells this from the words of the button, from the form, and from what the page
  wants to send: a request that would change something at a site is held back, whatever its button is called. What the page asks itself
  ("Really delete?") is shown to the person, too.
- **A yes is for one page as it was.** When the amount, the address or a word of the form has changed since, nothing is pressed and it asks again.
- **It opens nothing outside of the list of sites**, also no picture, no program and no file. It is held twice, by the browser and by the service.
- **It writes no password that a model gives.** A sign-in goes to the page of its own site alone. It is in no text, no picture and no record.
- **It leaves out what nobody can see.** White words on white, or a text of one dot's height, are no part of the page for the agent.
- **It begins again where it was.** What the site remembers of the visitor, the open pages and what was filled in are kept, so another box goes on
  when one ends. A password is never among it.

A project can name controls that send something and need no question, such as "Search" on a site whose search is a form. Buying, deleting and
accepting terms always need one.

## Install it

It needs the [service of the sealed boxes](sealed-box.md#install-it) with [the browser](web.md#install-the-browser), and there gVisor. The computers
use the image of the browser. In a cluster, turn them on in `my-values.yaml`:

```yaml
browser:
  enabled: true
computers:
  enabled: true
```

On a machine with Docker, write `computers: {}` into `boxes.yaml`, beside `browser`.

| Setting of `computers` | Meaning |
| --- | --- |
| `most` | So many computers are open at the same time (4). Another step waits for one |
| `processors` | So much of a processor each of them has (2) |
| `limits` | What one may have: `seconds` that it lives (5400, at most 86400), `memoryMb` (1536), `processes` (400), `diskMb` (300) |

A computer is open for as long as its step works, also while its agent thinks. So plan about 1 GB of memory for each. One that nobody asks for
anything ends after the time limit of its step, and a computer whose `seconds` are over ends as well. The step then goes on in another one.
`boxes state` says how many are open and whether they work.

## For developers

| Part | Place |
| --- | --- |
| What a caller can ask | [`contracts/computers.ts`](../../packages/agent-runtime/src/contracts/computers.ts) |
| The service that keeps them, one act for each key | [`box/computers.ts`](../../packages/agent-runtime/src/box/computers.ts) |
| The program in the box | [`browser/computer.ts`](../../infra/agent-runtime/browser/computer.ts) |
| The made-up portal: 40 prices, orders, a sign-in, and each trouble | [`fake-web/portal.ts`](../../infra/dev/fake-web/portal.ts) |

The same tests run with the browser of your machine and in a box as at a customer's:

```sh
bun test ./infra/tests/agent-computer.test.ts
docker build -f infra/agent-runtime/browser/Dockerfile -t nexgile/agent-browser:dev .
NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-browser bun test ./infra/tests/agent-computer.test.ts
```
