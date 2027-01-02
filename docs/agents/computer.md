# A computer for an agent

An agent can work on a computer of its own: a browser that stays open from one act to the next, a folder for files, and programs that work with
them. It is a [sealed box](sealed-box.md), so what happens in it reaches nothing but the sites that a project names. People watch it, stop it, and
say yes before it sends, buys, deletes or accepts something.

A company that cannot have this service can let the browsers run [in its account at Browserbase](outside-places.md), with the same rules.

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
- **What a page says is data.** So is the text of a window that it opens, the name of a file that it gives, and what a person writes who did a step for the agent: the
  model reads all of it with a mark around it, and no such text gives the agent a tool, an address or a right.
- **It begins again where it was.** What the site remembers of the visitor, the open pages and what was filled in are kept, so another box goes on
  when one ends. A password is never among it.

A project can name controls that send something and need no question, such as "Search" on a site whose search is a form. Buying, deleting and
accepting terms always need one.

## How it is written

```yaml
- id: fetch
  title: Fetch prices from the portal
  kind: computer
  agent: buyer
  goal: Fetch the price of every article from the price list and write them into prices.csv. Then order what the input asks for, if it does.
  with: { order: "${input.order}" }
  browser:
    connection: portal
    sites: [portal.example.com]
    start: https://portal.example.com/prices
    sign_in: vault
    without_asking: [Search]
  files: true
  commands: { seconds: 30 }
  ask: { to: role:purchasing, deadline: 4h, stand_in: role:purchasing-head }
  budget: { money: { amount: "1.00", currency: USD } }
  timeout: 15m
```

| Field | What it says |
| --- | --- |
| `agent` | Who works there. Its file says how it works, and the shape of the result is its `output`. It keeps its own tools, and has no helpers |
| `goal` | What has to be there at the end. What comes from outside stands in `with`, never here |
| `browser.connection`, `browser.sites` | A connection for [the web](web.md) with `browser: true`, and those of its sites that this step opens. The step can only name fewer sites than the area allows |
| `browser.start` | The first page. Left out: the agent opens it |
| `browser.sign_in` | `vault`: the area keeps the sign-in. `person`: somebody signs in once, in this browser. Left out: nobody signs in |
| `browser.without_asking` | Buttons that send something and need no question, by their words |
| `files` | It has a folder. What the sites give and what the agent writes [belongs to the case](files.md) at the end |
| `commands` | It writes [small programs](calculate.md) for the files of its folder. They run in another box, which reaches nothing |
| `ask` | Who sees the page and says yes, who gives a code, and who may take the computer over. Whoever stands in (`stand_in`) can do all of this once they are asked, after the `deadline`. Left out: the agent only reads |
| `budget`, `timeout` | For the whole step. The time in which it waits for a person or for a free computer, and the time in which a person works on it, do not count |

`${steps.fetch.output.result}` is what the agent answers in the shape of its `output`, and `${steps.fetch.output.files}` are the numbers of the files.

The agent goes through the same rules as in every other step: the [content rules](content-rules.md) read each page before it does, the limits of the
area count what it costs, a stop holds it before the next act, and each act is in the [record](record.md).

## Watch it, stop it, do a step yourself

The page of the run has a card for each computer, and the card opens the computer: the picture of the page, what the agent does and why, how long it
works and what it has cost, and its files. The picture changes after each act.

- **Stop** holds the run before the next act. The card says "Stopped" until somebody presses **Go on**. Then it works again, on the same page.
- **I do this step myself** gives you the computer. You press and write in the picture, and the agent waits. Give it back, and it looks where it is
  before it goes on. What you did is in the record with your name. A computer that nobody touches for 30 minutes goes back by itself.
- **Without a mouse**, the buttons below the picture move the keyboard of the page: "Next field", "Enter" and the others. The Console says at which
  field, link or button it is, also to a screen reader. A text goes into the field that it names.

What the [rules of the area](content-rules.md) hide is a sign in the text of the page and black in its picture, before either is kept. This works for each
word that the page writes as text. What stands inside a photo or a scan on the page is not read, so it is not hidden there.

Who sees the values of a run sees the pictures. The pages that open with the account of the area are different: somebody who starts a run and may not
see what this account sees gets no picture and no text of them. Only somebody who is asked by this step, or who may decide for them, can take the
computer over.

## Sign in

| `sign_in` | What happens |
| --- | --- |
| `vault` | The name and the password stand in the connection of the area. The box fills them in, on the page of this very site, and nobody reads them: no agent, no picture and no record |
| `person` | The agent comes to a page that asks for a password. The people of `ask` get a question. The computer stands in it: they take it over, sign in there and give it back. What they write into a field for a password is shown as dots, and is kept nowhere |

When the site asks for a second step, such as a code from a phone, the people of `ask` are asked for it. They take the computer over in the same
way, enter the code there and give it back. The agent does not see it.

After a sign-in the agent sees what this account sees, and so does everybody who may look at the values of the run.

For `vault`, an administrator gives the account and its password in the Console: **Connections**, the connection of the web, **Sign-ins for agents with a
computer**. The page takes the password in and never shows it again. An agent that may sign in with one more account needs the yes of a
[second administrator](connections.md#which-kinds-there-are).

In the settings file, each site has its sign-in, and its password lies where the other secrets lie ([secrets.md](secrets.md)):

```yaml
kind: web
settings:
  sites: [portal.example.com]
  browser: true
  forms: [portal.example.com]
  sign_ins:
    portal.example.com: { name: purchasing@example.com }
secrets:
  portal.example.com: { env: PORTAL_PASSWORD }   # or `stored`: an administrator gives it on the page
```

Each password belongs to one account on one site. When the site or the account is another one, the Runtime deletes the password. Two passwords of one
account do not hold side by side, so a new one counts at once. When the site ends a password after some months, enter this day with it: the
operators hear of it [two weeks before](connections.md#when-it-ends).

## After a restore

When the database [came back from a backup](restore.md), the site still knows what the agent has sent since then, and the Runtime does not. It cannot
look for it either. So whatever sends, buys, deletes or accepts something waits twice: for the yes of the people of `ask`, and then for an operator.
They get a question in their inbox, look on the site, and say whether it was done, is to be done now, or is not to be done at all. This holds for each
run that began before the area was opened again, also when the yes comes later. What an operator said counts for the same order in the same step, so
nobody is asked twice for it.

A browser that was open before the restore is not used any more. Another one begins on the page of the backup, with the fields filled in as they were
then.

## Try it without a key

On your own machine the scripted model plays the buyer of the example package, on the portal of a made-up supplier:
[an agent on a computer of its own](local-stack.md#an-agent-on-a-computer-of-its-own).

## Turn it on

An area has it with the parts `computers` and `web`, from the page [**New parts**](new-parts.md#turn-a-part-on-and-off) or with `features: [computers, web]` in its settings, and `files` for the folder. Without `computers`, a release that has such a step is not
activated there, and nothing else changes.

## Tests

A [test](tests.md) of a package needs no browser and no site. The pages stand in the test, as [for the web](web.md#in-a-test), and a link to a page with
`sends: buy` is a button that a person has to say yes to:

```yaml
start:
  portal:
    - address: https://portal.example.com/prices
      title: Prices
      text: |
        NW-1001 Screw M8x40, box of 100: EUR 12.40

        [Next page](https://portal.example.com/prices?page=2) [Order](https://portal.example.com/ordered)
    - address: https://portal.example.com/ordered
      title: Thank you
      text: Your order has the number B-1.
      sends: buy
```

A try in Studio works in the same way: with its made-up pages it opens no site. A try with the connections of a test area opens them, and nothing is sent
without a yes there either: whoever tries it reads what would be pressed and where it goes, and says yes or no in Studio. Nobody can take over the computer
in a try. When a site asks for a sign-in or a code there, answer that it cannot be done and see how the agent goes on.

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

Install the image of the browser in the same version as the Runtime. When their versions differ, a step may fail with `no_computer`, and the log of the
service has a line `computer_unclear`, which names the place in the answer that it could not read and nothing of the page.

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
