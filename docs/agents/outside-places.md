# Code and browsers in an account that you have already

Code of agents and of workflows runs in the [sealed box](sealed-box.md) of the Runtime, and an agent works in a browser of [its own computer](computer.md). Both are in your own network. Some companies cannot install that service, for example because their cluster has no gVisor, and pay for such machines at another company already. An area can use this account: for code at [E2B](https://e2b.dev), and for the browsers of the step `computer` at [Browserbase](https://www.browserbase.com). Both stay off until an administrator of the area connects the account, with a reason.

The own service stays what it is, and is the better choice where you can have it: nothing leaves your network but what goes to the sites themselves.

The page **Sealed box and computers** of the Console says where code and browsers of the area run now, and what leaves the network. It has a card for each of the two, with a line for the own service and one for the account outside:

| It says | Meaning |
| --- | --- |
| Used | All of it runs here |
| Used first, Steps in | Both are there. It runs in the first one, and in the other one while the first cannot take it |
| Off | Nobody has connected the account |
| Not there, Does not answer, Does not work | The own service is missing, or something is wrong. The reason stands below the name |
| Forbidden | The settings file or the rules of the organization allow no such place ([below](#keep-it-off)) |

Below it stands who connected the account, when and why, and how many machines or browsers are open there now. The card of the browsers also says how many sites the connections of the area allow, and the last site that was refused to a browser outside.

## What is the same, and what is not

A package does not notice where its code runs. The same program finds the same Python, the same packages, the same folder and the same limits, and its files come back in the same way. In front of it stand the same [stops](stops.md), the same [limits](calculate.md), the same [rules for content](content-checks.md) and the same record.

What is not the same:

**Code at E2B:**

| | Own sealed box | E2B |
| --- | --- | --- |
| Leaves your network | Nothing | The program, the files of its call, and what it prints and writes |
| Walls | gVisor, or a container without rights | A machine of its own for each call, and in it the walls of our box |
| Personal data | Goes into the box | What your [rules for content](content-checks.md) hide from other systems is hidden before it goes out. By default that is an account number, for example: the program then sees a sign such as `[iban 1 kfzqt]` in its place, and can work with it as with a word |
| Costs | Your machine | What E2B asks for each second of a machine ([prices](https://e2b.dev/pricing)). It stands on the bill of your account there, and not in the budgets of the Runtime |

On the page of the run each such program says "Runs at E2B, outside of your network". In the record `way: e2b` stands with it, and what the rules for content looked at before it went out.

**Browsers at Browserbase.** The program that drives the browser stays in your network. It opens, asks, holds back and hides the same things, the same people say yes and take over, and the pictures and the files come to the same places. What is not the same:

| | Own computer in a box | Browserbase |
| --- | --- | --- |
| Leaves your network | What goes to the allowed sites | The pages, what is written in them, and the files that are handed in: the browser stands there, so all of it can be read there |
| Allowed sites | Held by the browser and by the service | Held by the browser and by the Runtime, on the line between them ([below](#the-list-of-sites)) |
| A site in your own network | Can be opened | Cannot be opened: the browser is not in your network |
| `sign_in: vault` | The box fills in the password | The password stays in the vault. The people of `ask` sign in with their own hands, as with `sign_in: person`. What a site remembers after a sign-in from the vault goes to no browser over there either. A browser there that goes on for your own box begins on the page where that was, signed out, and without what stood behind a `?` in its address |
| When the Runtime ends | The browser goes on, and the next copy finds it | The browser ends. The next one begins with the open pages and with what the sites remember of the visitor |
| Costs | Your machine | What Browserbase asks for the time of a browser ([prices](https://www.browserbase.com/pricing)), on the bill of your account there, and about 100 MB of memory in the Runtime for each browser |

In the record `place: browserbase` stands with each browser that was opened there.

## Connect E2B

You need a role as administrator of the area, and the switches `sealed_box` and `settings` ([turn parts on](new-parts.md#turn-a-part-on-and-off)). The Runtime has to reach `api.e2b.app` and `sandbox.e2b.app` over `https`.

1. **Make a key** in your account at E2B, on the page [Keys](https://console.e2b.dev/?tab=keys).
2. **Make the template.** It is a machine with our sealed box in it, in your account. This takes a few minutes:

   ```sh
   E2B_API_KEY=… nexgile-agent-runtime boxes template
   ```

   `boxes template --dockerfile` asks nobody and shows what comes into it: the packages of the sealed box with the digests of their files, Node.js, and the two programs that make the walls. Do it again after each new release of the Runtime.

   | Word | Meaning | Usual |
   | --- | --- | --- |
   | `--name` | The name of the template in your account | `nexgile-agent-box` |
   | `--memory` | MB of a machine. Take the memory of a program, the size of its folder, and 540 MB more | 1152, for a program with 512 MB and a folder of 100 MB |
   | `--processors` | Processors of a machine | 1 |
   | `--address` | Another address than `https://api.e2b.app` | |
   | `--settings` | The settings of the Runtime, when your company reaches the internet through a proxy that stands there | The proxy of the environment |

3. **Put the key into the secrets of the area**, on the page [Secrets](named-secrets.md). It never leaves the Runtime but to E2B, and it comes into no machine.
4. **Connect it** on the page **Sealed box and computers** with its button "Use E2B", or with the setting `outsidePlaces.e2b`:

   ```http
   PUT /api/v1/areas/finance/settings/outsidePlaces.e2b
   {
     "value": { "key": { "named": "e2b-key" }, "template": "nexgile-agent-box", "uses": "first", "atOnce": 8, "leavesTheNetwork": true },
     "replaces": null,
     "reason": "Our cluster has no gVisor."
   }
   ```

   | Field | Meaning | Usual |
   | --- | --- | --- |
   | `key` | Which secret of the area has the key: `{ "named": "…" }` | |
   | `template` | The name of the template | |
   | `uses` | `first`: code goes there, and into the own box while E2B cannot take it. `steps_in`: the other way round | `first` |
   | `atOnce` | So many machines at the same time, for each copy of the Runtime. Your plan at E2B has a number of its own | 8 |
   | `address` | Another address than `https://api.e2b.app` | |
   | `leavesTheNetwork` | Has to be `true`: you say yes to code and files that leave your network | |

   Who said that, when and why stands on the page **Changes** and in the record of the area. A change to another address waits for a second administrator, because code and files would go to somebody else.
5. **Try it** before you save it, with the button of this name in the same form, or with `POST /api/v1/areas/finance/outside-places/e2b/try` with `{ "settings": { … } }`. It makes one machine, lets our own program try from the inside to get out, and ends the machine.
6. An administrator [allows code in the area](sealed-box.md#allow-it-in-an-area), as for the own box.

`GET /api/v1/areas/finance/outside-places` says where the code of the area runs now, how many machines are open, and why a place cannot be used.

## Connect Browserbase

You need a role as administrator of the area, and the switches `computers` and `settings`. The Runtime has to reach `api.browserbase.com` over `https`, and `*.browserbase.com` over `wss`.

1. **Make a key** in your account, on the page [Settings](https://www.browserbase.com/settings), and put it into the secrets of the area, on the page [Secrets](named-secrets.md).
2. **Connect it** on the page **Sealed box and computers** with its button "Use Browserbase", or with the setting `outsidePlaces.browserbase`:

   ```http
   PUT /api/v1/areas/finance/settings/outsidePlaces.browserbase
   {
     "value": { "key": { "named": "browserbase-key" }, "region": "eu-central-1", "uses": "steps_in", "atOnce": 3, "leavesTheNetwork": true },
     "replaces": null,
     "reason": "Our own browsers are all at work at the end of a month."
   }
   ```

   | Field | Meaning | Usual |
   | --- | --- | --- |
   | `key` | Which secret of the area has the key: `{ "named": "…" }` | |
   | `region` | Where the browsers stand: `us-west-2`, `us-east-1`, `eu-central-1` or `ap-southeast-1` | |
   | `project` | The id of a project of the account | The one of the key |
   | `uses` | `steps_in`: a browser begins there while the own service has none free, does not answer, or is not there. `first`: the other way round. One that has begun stays where it is | `steps_in` |
   | `atOnce` | So many browsers at the same time, for each copy of the Runtime. Your plan there has a number of its own: 3 on the smallest one | 3 |
   | `address` | Another address than `https://api.browserbase.com` | |
   | `leavesTheNetwork` | Has to be `true`: you say yes to pages and pictures that lie at another company | |

3. **Try it** before you save it, with the button of this name in the same form, or with `POST /api/v1/areas/finance/outside-places/browserbase/try`. It begins one browser, tries from a page of our own everything that must not pass, opens `example.com`, and ends the browser.

### The list of sites

Browserbase has a list of allowed domains, too. It holds only what a window opens: a picture, a program or a message of a page goes past it. So the Runtime gives it to them and does not count on it. It holds the list itself, before the program that drives the browser gets the line:

- The browser gets a network in which only an encrypted line to a site of the list leads anywhere. The browser holds that for everything it does, also for addresses that it loads in advance.
- Beside it, each request of each page, frame and worker stops until the Runtime has looked at it.
- What speaks past both (calls from browser to browser, WebTransport, workers for several pages, service workers) is taken out of each page before its first line runs.

Before each browser is used, a page of our own tries eight of these ways. While one of them is open, no step runs there.

**One thing cannot be held there:** a site that your organization forbids, under a wider one that the area allows, such as `never: [pay.example.com]` with `*.example.com`. Such a step does not begin over there, and says so. Name the sites one by one, or use the own service.

## Keep it off

- **For one area:** whoever runs the Runtime writes it into the settings file. Then no administrator can connect a place, and one that is connected is used no more:

  ```yaml
  areas:
    finance:
      outside:
        places: []   # none: only the own boxes. [e2b] or [browserbase] allows that one. Without it, an administrator decides
  ```

- **For all areas:** the [rules of the organization](content-rules.md#what-stands-in-the-rules) have the part `outside`, with the same list. What a new version forbids stops at once.
- **For some cases:** a [class of information](classes-of-information.md), such as PROTECTED, names the systems that may see its cases. A place that is not among them (`e2b`, `browserbase`) gets nothing of such a case: it runs in the own service, or waits for it. A browser that is open there when its case gets the class is ended, and the step goes on at home.

## What holds the walls there

Each call gets a machine of its own that is thrown away afterwards. E2B closes its network from outside, and lets nobody call it. Inside it, `outside.py` makes the walls that Docker makes at home before any file of the case arrives: no network, a system that can only be read and shows nothing but Python, Node.js and the folder, a user without rights, a short list of calls to the kernel, and limits for memory, processes and size. Then the program of our own box takes over, as at home.

At the first use and every day, our own program tries from the inside to get out. While one way is open, no code goes there.

A program may name [sites](sealed-box.md#a-program-in-a-run). It reaches them through the Runtime, which looks at each name and address, and never from the network of E2B.

## Change it, or stop using it

The buttons "Change E2B" and "Change Browserbase" open the same form with what is set now. **Stop using** takes the account away from the area: code and browsers run in the own service alone from then on. What runs there at this moment is ended. Your account over there stays, and so does the secret with its key. Each of these asks for a reason, and stands on the page **Changes**.

## Nothing stays open

An open machine or browser costs money and holds what a step gave it. So the Runtime writes each one down before it asks for it, and ends it after the call or the step, after a stop, and when it is told to end itself. When a Runtime is killed, another copy, or the same one after its start, ends what was left behind within about three minutes. E2B ends each machine by itself as well, three minutes after the longest time of its program, and Browserbase ends each browser when its line is closed. A file that a site gave is deleted there as soon as it is here.

## When something is wrong

`boxes template`, **Try it** and the refusal of a program or of a step say one of these:

| What it says | What to do |
| --- | --- |
| E2B does not take the key | Give the secret a new value. The page **Secrets** asks E2B whether it takes it before it is used |
| The account at E2B is blocked | Pay the open bill there. Meanwhile code goes into the own box, when there is one |
| E2B has no template of this name | Make it, or write the name as it stands in your account. The key and the template have to belong to the same account |
| The template has no sealed box in it, or one of another release | `boxes template` again |
| The machines of this template have … MB of memory | Make the template with `--memory` |
| E2B keeps no machine of this account for so long | The smallest plan there ends a machine after an hour. Take a shorter time for the program, or another plan |
| Browserbase does not take the key, or has no such project for it | Give the secret a new value, or correct the project |
| The account at Browserbase has no money left | Pay there. Meanwhile browsers begin in the own service, when there is one |
| Browserbase has no free place for this account, or this area has all its browsers in use | Nothing: the step waits, and its clock stands still. Take a larger plan, or a higher `atOnce` |
| Browserbase keeps no browser of this account for so many minutes | The smallest plan there ends a browser after 15 minutes. Take another plan |
| "…" is forbidden, and a wider site of the list allows it | [The list of sites](#the-list-of-sites) |
| In this browser the list of allowed sites does not hold | Their browser has changed. Nothing runs there. Tell us, and use the own service meanwhile |
| The wall holds, but a browser there did not open an allowed site | The browsers of the account do not reach the web. Look at the settings of the project there |
| E2B answers that something is wrong there, or not at all | Nothing: the program waits for up to five minutes, tries again in a new machine, and goes into the own box when there is one |

## For developers

- `packages/agent-runtime/src/outside-places`: `desk.ts` decides where a program goes and keeps one keeper for each area, `sessions.ts` has the list of what is open (table `outside_sessions`), `e2b/api.ts` speaks with E2B, `e2b/maker.ts` makes a box in a machine for the same `BoxKeeper` as at home, `e2b/template.ts` is the recipe of the template. A test holds that recipe and the Dockerfile of the box together.
- `infra/agent-runtime/box/outside.py` makes the walls. `infra/tests/agent-box.test.ts` runs every attack against them ("the walls of a box, machine").
- `browserbase/api.ts` speaks with Browserbase, `browserbase/wall.ts` is the wall on the line to a browser, `browserbase/browsers.ts` begins one with the program of our own computer (`infra/agent-runtime/browser/computer.ts`) in front of it, and `computers.ts` lets every copy of the Runtime work on a browser that one of them has begun (tables `outside_computers` and `outside_computer_acts`, encrypted).
- `infra/dev/fake-places.ts` (port 4179) is a made-up E2B and a made-up Browserbase that refuse what the real ones refuse. With `--image` the machines are containers with the real walls. With `--browser` the browsers are real ones of this machine, and all that they open comes from the made-up web.
- `infra/tests/agent-computer.test.ts` has the same tests and the same attacks for our own browser and for one there ("a computer that stays open, elsewhere"), and `apps/agent-runtime/src/__tests__/computers*.integration.ts` have the same runs of agents ("here" and "there").
- `apps/agent-runtime/src/__tests__/calculate.integration.ts` runs the same package in both places and compares the records, `outside-places.integration.ts` has the settings, the rules and the roles, and `outside-places-killed.integration.ts` kills the program at random moments and looks for machines that stayed open: `KILLS=50 RUNS=40 AWAY_MS=30000`.

Both were tried as made-up services that behave as their documents of 31 December 2026 say, and not yet with a real account.
