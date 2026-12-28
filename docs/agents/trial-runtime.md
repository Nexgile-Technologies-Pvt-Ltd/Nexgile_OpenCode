# Try it hosted by Nexgile

A company that wants to see its first agent work needs a [Runtime](connect-studio.md), and that is a program in its own network. This page is
about the way before that: **a Runtime that Nexgile runs for a trial**, made in about a minute, with made-up data only and with an end.

It is off. An installation of Nexgile offers it once the owner has done the steps of the [guide for operators](trial-runtime-operators.md), and an
organisation gets it with the switch `studio.gaps.hst` ([new parts](new-parts.md)). Where one of the two is missing there is no link, no page
and no answer.

## Ask for one

1. Open Studio, then **Runtimes**, then **Try it hosted by Nexgile**.
2. The page says where it runs, for how many days, and what its models may cost. Press **Make a trial Runtime**.
3. Four steps follow: a space of its own, its database, the Runtime, the connection with Studio. You can leave the page meanwhile.
4. Press **Open the trial**. Its Console opens in a new tab. You are signed in there as who you are in Studio.

Owners, Admins and Editors ask for one, open it and wake it up. Whoever asked for it, an Owner or an Admin ends it. Viewers see how it is. An organisation has
one at a time, and three in all. After them comes a Runtime in its own network.

## What it is, and what it is not

| | |
| --- | --- |
| **Its own** | One machine, one database, one volume, one address and one set of keys for each trial. Two organisations never share anything of it |
| **Made-up data only** | Its one connection leads to a made-up system for accounting in the same machine. It reaches no system of your company: every host but Studio's is refused, whatever a package or a setting says |
| **The strictest content rules** | A model reads no name, address or number of a person: each is hidden before. Text that looks like a hidden order waits for a person. No setting in the trial makes them weaker |
| **A limit of money** | Its models work until they have cost what the page says. Then no agent works any more, and everything can still be looked at. The key of the maker of the models is never in the trial |
| **The same rules as everywhere** | It is the same program. Approvals, rights, limits, checks and the record hold in it as in your own Runtime |
| **Sleep** | When nobody used it for half an hour, it sleeps and costs nothing but its space. Opening it, or **Wake it up**, brings it back in a few seconds, with everything that was in it. While it sleeps, no start by a time or by another program happens |
| **An end** | On its last day everything in it is deleted. Whoever asked for it, and the Owners and Admins, get a mail three days before. An end by hand does the same at once |

It is not a place for real work: there is no backup, no promise that it is always there, and no way to connect a real system. What you build is
not in it. Projects, drafts and releases are in Studio, and the same release goes to your own Runtime later.

## Who can reach it

Its address is `https://<20 letters>.<the address for trials>`. Nobody can guess it, and knowing it is not enough:

- Without a pass every address below the one for trials answers in the same way, whether a trial has it or not.
- A pass comes from Studio alone, for a person who is signed in there and may use the trial. It works once, for a minute, and becomes a cookie of that one address.
- The pass ends with the person's session in Studio, with their place in the organisation, with the switch and with the trial. That is asked again every few seconds.
- The machine itself has no address in the internet. It takes only what Studio's door brings it.

Each asking, opening, waking and ending is in the [audit log](../cloud/audit-log.md) of the organisation (`studio.trial.*`).

## The proof of the end

After the end the page lists what was deleted, each with the moment when the place where it ran said that it is not there any more: the machine, the storage with the
database and all files, each copy of the storage, the keys, and the connection with Studio. The place is asked once more later, for anything
that it made too late. The page keeps the list. Nothing of the content of the trial is in it.

## When something goes wrong

| The page says | What it means |
| --- | --- |
| The place where trials run is full | It is tried again by itself. After ten minutes without success the trial is given up, and everything of it is deleted |
| The place does not answer | The same |
| Its machine stopped, and is started again | What was in it is on its volume, and is there again |
| This takes longer than it should | It goes on by itself |
| The trial could not be made | Nothing of it is left. It does not count as one of the three |
| All places for trials are taken | The installation has as many as its operator allows. Try again tomorrow |

## For developers

- **Studio's side** is in [`apps/platform-api/src/studio/hosted`](../../apps/platform-api/src/studio/hosted): the steps (`steps.ts`) with a job that
  can stop at any place and go on anywhere, the machines behind the interface of the platform for its runners (`machines.ts`), the door (`door.ts`), and the models with
  their limit (`models.ts`). The routes are in `packages/platform-client/src/schemas/studio-trials.ts`.
- **The machine's side** is in [`apps/agent-runtime/src/trial`](../../apps/agent-runtime/src/trial): its settings, which nobody writes
  (`settings.ts`), and the program that starts PostgreSQL, the made-up system and the Runtime (`machine.ts`). [`infra/trial`](../../infra/trial) puts them together.
- **On your machine:** [the local stack](../cloud/local-stack.md#runtimes-for-trials) makes trials as programs of your computer, with the same code.
- **Tests:** `src/studio/hosted/__tests__` runs the whole life of a trial against the fake of the platform's provider, with a failure at each call, and once with the real program. In the
  browser: `apps/web/e2e/studio/hosted.e2e.ts`.
