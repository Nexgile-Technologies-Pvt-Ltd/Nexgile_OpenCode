# 0037. Studio without gaps: what is new, what stays, and how each new part is switched on

- Status: Accepted
- Date: 2026-12-28
- Decision: D37
- Decided by: the owner in #1959 (the plan and its section "Decisions"); dev39 for the form of the switches, in BAS-1 (#1980)
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1959

## Context

The plan #1959 adds 89 features to Studio, the Runtime and the kits: talking with an agent, channels, knowledge bases, a sealed box for code, units, budgets and more. 14 people build them at the same time, each alone. Some of these parts touch decisions of [ADR 0033](0033-studio-runtime-and-adk.md), and nobody can ask before each step. So the decisions stand here once.

What the code says today (`461f370b`):

- ADR 0033 says that the Runtime runs only at the customer, that a builder makes data and no free code, and that Studio never calls the Runtime.
- An area of the Runtime takes its settings from one file, read at the start (`apps/agent-runtime/src/settings.ts`). No setting says that a new part is on in one area and off in the next.
- Studio has one switch, `studio.enabled` (`apps/platform-api/src/flags/registry.ts`), for all of it.
- A step kind is known in more than forty files. The compiler names four of them when one is forgotten, and tests name some more. The kits, the checks, the Console and the tests of the interpreter say nothing.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. Everything is on as soon as it is on `main` | Nothing | One state for everybody | Half of a feature reaches real cases. Nobody can take back one part alone |
| B. One switch for the whole plan | Little | A new Runtime behaves as before | The first part that is ready waits for the last one, and an area that wants a chat gets a sealed box too |
| C. A switch for each group of parts, for each area in the Runtime and for each organisation in Studio | A line in the settings, 17 flags that expire | Each part goes to the area that wants it, and is taken back alone | Two switches for one part: Studio may show what a Runtime has switched off |
| D. A branch for each part until it is ready | Merges of weeks | `main` never changes | 14 long branches change the same files. The rule of this repository is small steps on `main` |

## Recommendation

C. A Runtime belongs to the customer, so its administrator decides there. Studio is ours, so its switch is a flag like every other.

## Decision

Accepted on 2026-12-28 as the plan proposes it.

**What is new**

| Question | Decision | What holds it |
|---|---|---|
| Chat | A conversation stands beside the case and does not replace it. What an agent does in one goes through the same gateway, approvals, limits and record as in a case | `chat` |
| Channels | Agents may answer in Teams, Slack and Telegram. A channel is a way in, not a way around: who writes is a known person or a guest with the rights of a guest | `channels` |
| Code on the canvas and code of agents | Only in a sealed box: without the network, without rights and without secrets. Where no safe box can be made, code is refused. A worker stays the way for everything larger | `sealed_box` |
| A Runtime that we host | Only for trials with made-up data. It is built and tested, and stays off until the owner opens it. Real work stays in the network of the customer, as ADR 0033 says | `hosted` |
| An index, a check or a memory outside | Allowed for an area when its administrator says so, with a reason that stays in the record | `outside_index` for the index; its own setting for each of the others |
| Agents of other makers | They may give work and take it over open protocols, with a key that names what it may do | `a2a` |
| Judges and marks | A model or a person may rate what an agent did. A mark never decides about money, rights or an approval | `quality` |

**How a part is switched on**

- In the Runtime: `areas.<id>.features` in the settings names what is on, such as `[chat, files]`. Whatever is not named is off. A name that does not exist is a mistake in the settings. The route of a part that is off answers as an address that is not there.
- In Studio: one flag for each epic of the plan, by its letters, `studio.gaps.<group>`, beside `studio.enabled`. All are off for everybody, and expire on 2027-06-20.
- A Runtime without `features` answers as it did before this record, byte for byte.
- [New parts](../agents/new-parts.md) says how to use both, with a recipe for each kind of change.

**What the settings of an area become**

- The file and a page of the Console can both set something. The file comes first, and the newest change from the Console lies on top of it. For each setting it is fixed whether a page may change it, only make it stricter than the file, or not touch it, and the file can lock a name: then what stands there wins, and the page shows it as fixed. Each change on a page has a number and can be taken back. [Settings that change in the Console](../agents/area-settings.md) has the list (#1981).
- A secret is typed once, encrypted, never shown again, and renewed with an overlap.

**What stays as it is**

| Stays | Since |
|---|---|
| The Runtime calls Studio, and never the other way. Studio sees numbers and states of a Runtime, and texts of cases only when the customer allowed it | ADR 0033 |
| Every action goes through the gateway: rights, limits, approval, content checks, record. A new way in, be it a chat, a channel, a key or another agent, does not go around it | ADR 0033 |
| What two people have to agree to, two people agree to | ADR 0033 |
| No model decides about money, rights or an approval | [The guide](../agents/README.md#what-the-product-does-not-do) |
| The Runtime is one program with one PostgreSQL. What needs more, such as a sealed box or reading text in pictures, is an extra part that can be left out | [ADR 0034](0034-durable-engine.md) |
| The format of packages is `nexgile.agents/v1`. It grows by optional fields only: an old package keeps its digest and its results | ADR 0033 |
| No name of a model is fixed in code. There is always a way without a model from outside | ADR 0033 |
| Only libraries with a licence that `bun run licenses:check` allows. A small thing of our own before a large library | [CLAUDE.md](../../CLAUDE.md) |

## Consequences

- An area can have a part on that Studio does not offer to its builders, and the other way round. A package that needs a part names it, and a Runtime that has it switched off has to say so before the release becomes active. That belongs to each part.
- Each part is tested twice: switched on, and switched off. Off means that nothing of it is there: no route, no page, no work in the background.
- The number of flags of the platform grows by 17 for half a year.
- What only an account at a real service can show is collected in #1960, and the pages say which of our connections were tried against made-up services only.
- A forgotten place of a new step or connection is found by a test, `scripts/__tests__/agent-new-parts.test.ts`, and not by a customer.

## Issues this unblocks

BAS-2 (#1981), and every task of #1959 that has a switch.

## Until accepted

Nothing waits: the choice is made.

## How to revisit

The owner can change each decision with a comment on #1959; the change gets a record of its own. When a part is on for everybody, the issue that opens it removes its flag. A name under `features` stays in the settings, so that an administrator can still switch the part off.
