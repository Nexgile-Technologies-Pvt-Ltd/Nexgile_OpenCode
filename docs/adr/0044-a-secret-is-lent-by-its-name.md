# 0044. A secret of an area is lent by its name

- Status: Accepted
- Date: 2026-12-30
- Decision: D44
- Decided by: dev172, in TOL-1, as the plan #2112 of the owner asks for one page for all secrets; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2150

## Context

Until now each connection, bot, address and model had a secret of its own, in rows that `packages/agent-runtime/src/secrets` writes and reads. An administrator can lead a place to another address, and the stored secret is deleted then, "so nobody can send a secret that they do not know to an address of their own" ([connections.md](../agents/connections.md#the-secret)).

TOL-1 (#2150) lets several places share one secret. That breaks this rule: whoever lets a place of their own use a shared secret receives it at their own server. A second question is the key service of the company: the Runtime signs in there once, for all areas, and a page that names any path in it could name the secret of another area.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. Copy the value into each place when it is chosen | Little: each place reads its own row as before | Nothing new when a value is read | A renewal writes many rows, and one that is forgotten keeps the old value. Whoever copies can send it to their own server |
| B. Each place names the secret, and any administrator may do that | One row more to read for each call | One renewal for all | Any administrator reads every secret of the area by a connection to their own server |
| C. As B, and a second administrator agrees when the value would go to a system to which it does not go yet | A list of the systems to which each place leads | One renewal for all, and nobody reads alone what they were not given | A small company has to ask a second person, unless one person gave the value |

## Recommendation

C. A renewal has to reach every place at once, which A does not promise, and B gives every administrator every secret of the area.

## Decision

Accepted on 2026-12-30.

- **A place names the secret** (`{ named: NAME }`), and its row holds the name, never the value. The value has one row of its own, and a second one while a new value waits.
- **What a secret is, is a setting** (`secrets.<name>`): the title, the role that looks after it, the place, the day. It has the reasons, the history and the second administrator of every setting. Values never go into a setting.
- **A value goes to a new system only with two people**, or when the person who gave it leads it there. The systems of a place are the hosts to which it sends (`goesTo` in `apps/agent-runtime/src/area-settings/secret-uses.ts`). Values from outside and values that a program gave count as given by nobody. No test sends the value before the second person has agreed.
- **Who uses a secret is read from the settings**, not written into a table: a list of its own could be wrong. One table (`PLACES`) knows where a setting can name a secret. A test compares it with the source files that read a place.
- **A new value waits until each place was asked**, with the way in which the page of that place tests it. What cannot be asked, such as an address for events, says so and holds nothing up.
- **Other places than the Runtime have to be opened by the settings file** (`secretPlaces`), by name or by the beginning of names.

## Consequences

- Every new kind of place that signs in needs an entry in that table and a way to be tried. A test says so.
- After a renewal, connections and signed events take both values for the time that was chosen. A model, a bot, a memory service, a check and the password of an account take the new one alone. The page names them before somebody takes it.
- `hashKeys` cannot name one: with another key, nothing is found again that was signed before.
- A call reads two rows in place of one, in the same transaction.

## Issues this unblocks

TOL-1 (#2150), and the test walk over the whole Runtime, END-3 (#2213).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When areas ask for secrets that several areas share, or when a second administrator turns out to be needed for too many harmless changes.
