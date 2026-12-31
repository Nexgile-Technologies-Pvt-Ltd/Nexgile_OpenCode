# Code in an account that you have already

Code of agents and of workflows runs in the [sealed box](sealed-box.md) of the Runtime, in your own network. Some companies cannot install that service, for example because their cluster has no gVisor, and pay for machines at another company already. An area can let its code run there: today at [E2B](https://e2b.dev). It stays off until an administrator of the area connects the account, with a reason.

The own box stays what it is, and is the better choice where you can have it: nothing leaves your network.

## What is the same, and what is not

A package does not notice where its code runs. The same program finds the same Python, the same packages, the same folder and the same limits, and its files come back in the same way. In front of it stand the same [stops](stops.md), the same [limits](calculate.md), the same [rules for content](content-checks.md) and the same record.

What is not the same:

| | Own sealed box | E2B |
| --- | --- | --- |
| Leaves your network | Nothing | The program, the files of its call, and what it prints and writes |
| Walls | gVisor, or a container without rights | A machine of its own for each call, and in it the walls of our box |
| Personal data | Goes into the box | What your [rules for content](content-checks.md) hide from other systems is hidden before it goes out. By default that is an account number, for example: the program then sees a sign such as `[iban 1 kfzqt]` in its place, and can work with it as with a word |
| Costs | Your machine | What E2B asks for each second of a machine ([prices](https://e2b.dev/pricing)). It stands on the bill of your account there, and not in the budgets of the Runtime |

In the record `way: e2b` stands with each such program, and what the rules for content looked at before it went out.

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
4. **Connect it** on the page **Sealed box**, or with the setting `outsidePlaces.e2b`:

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
5. **Try it** before you save it: `POST /api/v1/areas/finance/outside-places/e2b/try` with `{ "settings": { … } }`. It makes one machine, lets our own program try from the inside to get out, and ends the machine.
6. An administrator [allows code in the area](sealed-box.md#allow-it-in-an-area), as for the own box.

`GET /api/v1/areas/finance/outside-places` says where the code of the area runs now, how many machines are open, and why a place cannot be used.

## Keep it off

- **For one area:** whoever runs the Runtime writes it into the settings file. Then no administrator can connect a place, and one that is connected is used no more:

  ```yaml
  areas:
    finance:
      outside:
        places: []   # none: only the own boxes. [e2b] allows that one. Without it, an administrator decides
  ```

- **For all areas:** the [rules of the organization](content-rules.md#what-stands-in-the-rules) have the part `outside`, with the same list. What a new version forbids stops at once.

## What holds the walls there

Each call gets a machine of its own that is thrown away afterwards. E2B closes its network from outside, and lets nobody call it. Inside it, `outside.py` makes the walls that Docker makes at home before any file of the case arrives: no network, a system that can only be read and shows nothing but Python, Node.js and the folder, a user without rights, a short list of calls to the kernel, and limits for memory, processes and size. Then the program of our own box takes over, as at home.

At the first use and every day, our own program tries from the inside to get out. While one way is open, no code goes there.

A program may name [sites](sealed-box.md#a-program-in-a-run). It reaches them through the Runtime, which looks at each name and address, and never from the network of E2B.

## Nothing stays open

An open machine costs money and holds what a step gave it. So the Runtime writes each one down before it asks for it, and ends it after the call, after a stop, and when it is told to end itself. When a Runtime is killed, another copy, or the same one after its start, ends what was left behind within about three minutes. E2B ends each machine by itself as well, three minutes after the longest time of its program.

## When something is wrong

`boxes template`, **Try it** and the refusal of a program say one of these:

| What it says | What to do |
| --- | --- |
| E2B does not take the key | Give the secret a new value. The page **Secrets** asks E2B whether it takes it before it is used |
| The account at E2B is blocked | Pay the open bill there. Meanwhile code goes into the own box, when there is one |
| E2B has no template of this name | Make it, or write the name as it stands in your account. The key and the template have to belong to the same account |
| The template has no sealed box in it, or one of another release | `boxes template` again |
| The machines of this template have … MB of memory | Make the template with `--memory` |
| E2B keeps no machine of this account for so long | The smallest plan there ends a machine after an hour. Take a shorter time for the program, or another plan |
| E2B answers that something is wrong there, or not at all | Nothing: the program waits for up to five minutes, tries again in a new machine, and goes into the own box when there is one |

## For developers

- `packages/agent-runtime/src/outside-places`: `desk.ts` decides where a program goes and keeps one keeper for each area, `sessions.ts` has the list of what is open (table `outside_sessions`), `e2b/api.ts` speaks with E2B, `e2b/maker.ts` makes a box in a machine for the same `BoxKeeper` as at home, `e2b/template.ts` is the recipe of the template. A test holds that recipe and the Dockerfile of the box together.
- `infra/agent-runtime/box/outside.py` makes the walls. `infra/tests/agent-box.test.ts` runs every attack against them ("the walls of a box, machine").
- `infra/dev/fake-places.ts` (port 4176) is a made-up E2B that refuses what the real one refuses. With `--image` its machines are containers with the real walls.
- `apps/agent-runtime/src/__tests__/calculate.integration.ts` runs the same package in both places and compares the records, `outside-places.integration.ts` has the settings, the rules and the roles, and `outside-places-killed.integration.ts` kills the program at random moments and looks for machines that stayed open: `KILLS=50 RUNS=40 AWAY_MS=30000`.

E2B was tried as a made-up service that behaves as its documents of 31 December 2026 say, and not yet with a real account.
