# 0041. Nexgile runs a Runtime for a customer who wants that, in a machine of its own

- Status: Accepted
- Date: 2026-12-30
- Decision: D41
- Decided by: dev18, in RDY-6, as the plan #2112 of the owner asks for this second way; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2132

## Context

[ADR 0033](0033-studio-runtime-and-adk.md) puts the Runtime into the network of the customer and says that Nexgile hosts none in version 1, but for a [trial with made-up data](../agents/trial-runtime.md). Some companies have nobody who looks after servers. For them RDY-6 (#2132) asks for a second way that they choose: a Runtime for real work that Nexgile runs. The usual way stays the one of ADR 0033.

What stands behind the trial (`apps/platform-api/src/studio/hosted`) already makes a machine with a database and a gateway of its own at Fly.io, at Kubernetes and at a made-up place. It reaches made-up systems only, sleeps, and ends after 14 days.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. One Runtime for many customers, each with an area | Little | One machine to look after | One mistake in the program shows one customer the cases of another. Nobody can have a key, a version or a region of their own |
| B. A Runtime for each customer, with a database service for all of them | A server of databases in each region | Smaller machines | The walls between customers stand in one more program, and a restore of one customer touches the others |
| C. A Runtime for each customer, with a database, a gateway, a bucket and keys of its own | More memory for each customer | The walls are those of the machine and the network. Every customer can leave, be restored or be deleted alone | A machine that falls over is away until another one stands in its place |
| D. The trial, with its limits taken off by a setting | Nothing | Quick | Real data in something that was built for made-up data |

## Recommendation

C. It is the only one in which a mistake of ours in the program does not open one customer to another.

## Decision

Accepted on 2026-12-30.

- **A machine for each customer** holds the Runtime and its PostgreSQL. A gateway beside it is its only way out, and lets nothing through but the addresses that the customer allows. Its files lie in a bucket of its own, with a key that opens this bucket alone.
- **It is the same program** as in the network of a customer. What is hosted differs in who starts it, and in nothing that decides about work.
- **It is another kind than the trial,** in the code, in the settings, at the places and on the page. A trial becomes one only by a new order.
- **An Owner alone orders, sizes and ends it,** and says whose key it is. Nobody of Nexgile can sign in to it.
- **The platform tells the machine what it shall be, and the machine says what holds.** It is one exception to "Studio is never the one that calls": the platform calls the machines that it made itself, at a door that is closed to everybody else. A Runtime in the network of a customer is still never called.
- **Every store has a region,** and the program does not start with one that has none.
- **The machine goes on while Studio is away.** Only the customer's own key, when it is taken away, and an organisation that is shut stop it.

Added on 2026-12-31, in RDY-7 (#2133), about the copies and new versions:

- **The machine makes the copies itself** (`apps/agent-runtime/src/hosted/copies`): PostgreSQL's own whole copy once a day and its log each minute, and each file of the bucket. A database service with copies of its own would have needed option B, and a copy of the disk alone holds no moment between two copies.
- **They lie in a second region of the same part of the world, encrypted before they leave the machine.** The key that writes them can delete nothing, so nobody who gets hold of the machine can take the copies away. Only the platform deletes, after 35 days.
- **A copy counts when it was tried.** Each Runtime is brought back every 30 days in a machine beside it, which is thrown away. Whether that worked stands on the page of the customer.
- **Nobody goes back alone.** An Owner asks, a second Owner or Admin says yes, both look at it beside the running one, and then it takes its place. The Runtime of before is kept for 7 days.
- **A new version is tried on a copy of the customer's own Runtime first,** and comes in the hours that the customer chose. One that fails there never answers a request.

## Consequences

- The sentence "Nexgile does not host them in version 1" of ADR 0033 has a second exception, and this is it.
- A change of size, a new image or a machine that falls over is a pause of some seconds. Whoever comes meanwhile waits at the door and is not refused.
- What a customer of Nexgile's own cloud expects from an operator is now ours to do: backups and updates (#2133), a measured promise and help by invitation (#2134). Before the owner has named the second place of a region, nobody can order one there.
- It is off. The owner needs places, a contract and a domain first ([Run Runtimes for customers](../agents/hosted-runtime-operators.md)).

## Issues this unblocks

RDY-7 (#2133) and RDY-8 (#2134).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When customers need a Runtime that goes on without any pause while a machine is replaced: then two machines and a database that follows another one stand in place of one.
