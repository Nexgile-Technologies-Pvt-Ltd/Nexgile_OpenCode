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

You need not ask for one first. A release that is signed makes its trial itself, as the next section says.

## From a release to the first answer

1. Make a project, for example with **Use it** at one of the ready projects. Ask for a [release](studio-releases.md) and let it be signed, as always. A release for a
   trial has no way of its own: the second person is asked where your organisation wants one. An Owner or an Admin can ask for a release only for tests, which needs none.
2. Open the release. Under **Try it hosted by Nexgile** stands what the release finds in the trial, before you press anything:
   - **Made up there:** the business systems that the trial has as made-up ones, with the data of the first example. When such a system cannot hold that data, such as a field that it does not have, it begins with its own, and the page of the trial names it: an example may then not find what it names. Nothing goes to your real systems.
     There are Ledgerly (accounting) and ServiceNow, and of the [ready connections](ready-connections.md) Apollo, arXiv, Asana, Box, Docusign, Dynamics 365, Freshdesk, Google Maps, Hacker News, HubSpot, Instagram, Instantly, Intercom, Jira, LinkedIn, Salesforce, SAP S/4HANA, SAP SuccessFactors, Shopify, Stripe, Trello, Workday, X, YouTube and Zendesk. Where an administrator of your company would agree to an account in a browser, the made-up one has agreed already.
   - **A knowledge base** that the package searches is made in the trial, when its connection names documents of the project that stand in for it in tests
     ([`test_documents`](package-format.md#connections-and-models)). Everybody who opens the trial finds it under **Knowledge bases**, and can ask it and bring documents. A later release brings its
     documents of then, unless somebody has changed the base in the trial: then it stays as it is.
   - **Left out there:** connections without a made-up system, such as those where each person works with an account of their own. A step that needs one stops there and says so, and everything else works.
   - **No trial can have this release:** it needs a knowledge base of your company and names no documents that stand in for it, a search by meaning, a script, a model with a mark of your company, or flows and agents of [other packages](other-packages.md). Then there is no button.
   - Which version it takes the place of. The versions of one package follow each other, and other packages in the trial stay active.
3. Press **Try it hosted**. That makes the trial when there is none, wakes it when it sleeps, and sends the release there. For the first release that takes about ten
   seconds more than the trial itself needs, and for each next one a few seconds.
4. The page of the trial shows four steps: the release is signed, it is sent, its made-up systems answer, it is ready to try. You can leave the page meanwhile. A step that did not work says why, and
   **Try again** goes on from there.
5. Press **Open the chat**, or **Start with the example**. The form opens with the values of the first example, and you can choose another one or write your own. The examples are the [tests](tests.md) of the project; one that is called `a-normal-case` comes first.

The first answer needs a model, and the models of the trial have the limit that the page shows.

**When it is good,** the card says what comes next: a [Runtime in your own network](install.md), the same release, and a list of what you connect there: your own systems, the models and the
people for each role.

| Good to know | |
| --- | --- |
| **Who sends** | Owners, Admins and Editors. Each of them can then open the trial and see what the release does there. The page says so before |
| **A project of a few people** | Whoever may not see the project sees neither its name nor its release on the page of the trial |
| **Approvals** | They hold as everywhere. Whoever started something cannot approve it, so ask a colleague to say yes. All who open the trial have all roles of the package there |
| **The data of the made-up systems** | Begins anew when the trial wakes up, and when a release that needs another system is sent. What the Runtime wrote down stays |
| **A release that is taken back** | Does not get into the trial any more. One that is there starts nothing new, as in every Runtime: send a newer one |
| **An older version** | Can be sent again. It takes the place of the newer one |

## What it is, and what it is not

| | |
| --- | --- |
| **Its own** | One machine, one database, one volume, one address and one set of keys for each trial. Two organisations never share anything of it |
| **Made-up data only** | Its connections lead to made-up systems in the same machine: accounting, and those that a release needs. It reaches no system of your company: every host but Studio's is refused, whatever a package or a setting says |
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

## For real work

A trial has made-up data and an end. For real work, [install the Runtime](install.md) in your own cloud, or order one that Nexgile runs for you: [Runtime hosted by Nexgile](hosted-runtime.md). The same signed release works in each of them.

## When something goes wrong

| The page says | What it means |
| --- | --- |
| The place where trials run is full | It is tried again by itself. After ten minutes without success the trial is given up, and everything of it is deleted |
| The place does not answer | The same |
| Its machine stopped, and is started again | What was in it is on its volume, and is there again |
| This takes longer than it should | It goes on by itself |
| The trial could not be made | Nothing of it is left. It does not count as one of the three |
| The trial has not received this release from Studio yet | Its Runtime asks Studio every few minutes, and is asked to do it at once. **Try again** asks once more |
| The Runtime of the trial refused it | Its sentence stands behind it, such as a format that is newer than the Runtime |
| Not every made-up system answers | The release is active. **Try again** looks at the systems once more |
| All places for trials are taken | The installation has as many as its operator allows. Try again tomorrow |

## For developers

- **Studio's side** is in [`apps/platform-api/src/studio/hosted`](../../apps/platform-api/src/studio/hosted): the steps (`steps.ts`) with a job that
  can stop at any place and go on anywhere, the machines behind the interface of the platform for its runners (`machines.ts`), the door (`door.ts`), and the models with
  their limit (`models.ts`), and a release on its way (`releases.ts`). The routes are in `packages/platform-client/src/schemas/studio-trials.ts`.
- **The machine's side** is in [`apps/agent-runtime/src/trial`](../../apps/agent-runtime/src/trial): its settings, which nobody writes
  (`settings.ts`), the program that starts PostgreSQL, the made-up systems and the Runtime (`machine.ts`), and what installs a release with all that it needs (`releases.ts`, and `bases.ts` for its knowledge bases). What a
  package needs, and what is made up for it, is in [`packages/agent-spec/src/trial`](../../packages/agent-spec/src/trial): Studio says it before, and the machine does the same. [`infra/trial`](../../infra/trial) puts them together.
- **On your machine:** [the local stack](../cloud/local-stack.md#runtimes-for-trials) makes trials as programs of your computer, with the same code.
- **Tests:** `src/studio/hosted/__tests__` runs the whole life of a trial against the fake of the platform's provider, with a failure at each call, and with the real program: once from the press to the end, and once with each ready project from the signed release to its first answer. In the
  browser: `apps/web/e2e/studio/hosted.e2e.ts`.
