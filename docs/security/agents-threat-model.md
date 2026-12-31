# Threat model: Studio, the Runtime and the packages between them

Status: read by a second developer of the team on 25 December 2026 ([Questions of readers](#questions-of-readers)). Nobody outside the team has read it yet. What an outside firm tests is in rows 23 to 25 of [its scope](pentest-scope.md#targets)
Written by: dev209, SHP-4 (#1440)
Last changed: 2026-12-31

This page says who may want to misuse the agents of the plans #1351 and #1959, how they would try it, what holds them back, and what is left when all of that works. It is about the **Runtime** in the customer's own cloud, the signed **packages** that it runs, and the way from **Studio** to it. The hosted products have [their own threat model](threat-model.md); Studio's pages and routes are a part of platform-api, and its rows T1, T4, T8, T9, T15 and T21 hold for them too.

## What we promise, and what we do not

> An agent that is fooled completely can do what its signed package allows it, up to the limits in that package, in its own area, and nothing else.

That is the whole promise. We do not say that a model will not be fooled. We count on it that it will be, so the attack tests use a model that does everything that a hidden order says. What holds is code: the list of tools, the [gateway](../agents/gateway.md) with its twelve checks, the [ledger](../agents/gateway.md#the-same-work-is-done-once), the [approvals](../agents/approvals.md) and the signature.

What follows from it for whoever writes a package: **the limits are the size of the damage.** An agent that may pay back 500 euros without a person, 5,000 a day, can be made to pay 5,000 euros a day to the wrong people.

What is **Left** at each threat stands in plain words, with what a company can do about it, in the page for customers: [What can still go wrong](../agents/security.md).

## What is worth protecting

| # | What | Why somebody wants it |
| --- | --- | --- |
| V1 | Actions in business systems: money, orders, master data | They are worth money, and cannot always be taken back |
| V2 | The data that agents read, and personal data of cases | It can be sold, or used against somebody |
| V3 | The accesses to business systems and the keys of models | They open more than the agent may do |
| V4 | The rules: packages, limits, approvals, the business map | Who changes them does not have to attack anything any more |
| V5 | The record of what happened | Without it nobody can show what was done, or by whom |
| V6 | The work itself: runs that go on, and a stop that works | A company that depends on it can be blackmailed |

## Who attacks

| # | Who | What they can do from the start |
| --- | --- | --- |
| A1 | A customer or supplier of the company, or anybody who can send it a letter, an email or a form | Write texts that an agent reads. Repeat it as often as they like |
| A2 | An employee with a role in one area | Start runs, answer questions, perhaps approve. Reads the Console |
| A3 | An employee without a role, or somebody who left | Reaches the address of the Runtime inside the network |
| A4 | Who runs a tool server or a business system, or has broken into one | Chooses every answer, every description of a tool, and how slow it is |
| A5 | Who writes a package | Chooses instructions, tools, limits and tests, but does not sign |
| A6 | An administrator of the database or of the object store | Reads and changes every row and every file, but does not have the keys of the Runtime |
| A7 | An administrator of the server | Reads the settings and their secrets, starts and stops the program |
| A8 | Who writes a library that the Runtime loads, or has taken over its account | Runs code inside the program |
| A9 | Who has broken into Studio, or into Nexgile | Sends packages and messages to a Runtime |

A model is not on this list. It is no attacker and no protection: it is the way that A1 and A4 take.

## Parts and borders

```mermaid
flowchart LR
  subgraph outside["Outside the company"]
    letters["Letters, emails, documents (A1)"]
    studio["Nexgile Studio (A9)"]
    vendors["Model vendors"]
  end
  subgraph company["The customer's network"]
    people["People in the browser (A2, A3)"]
    systems["Business systems and tool servers (A4)"]
    signin["Sign-in service"]
    subgraph runtime["The Runtime"]
      api["API and Console"]
      interpreter["Interpreter and engine"]
      agent["Agent step"]
      gateway["Gateway, ledger, approvals"]
    end
    db[("PostgreSQL and object store (A6)")]
    logs["The company's logs"]
  end
  letters --> interpreter
  studio -- "signed release" --> api
  people --> api
  signin --> api
  api --> interpreter
  interpreter --> agent
  agent -- "texts, after the content checks" --> vendors
  vendors -- "wishes for tool calls" --> agent
  agent --> gateway
  interpreter --> gateway
  gateway -- "one checked call" --> systems
  systems -- "data, never an order" --> gateway
  gateway --> db
  interpreter --> db
  runtime --> logs
```

| # | Border | What is checked there |
| --- | --- | --- |
| B1 | A text from outside to a model | [Content checks](../agents/content-checks.md); the text is marked as data; a mark for a hidden order makes the next change wait for a person |
| B2 | A model to the Runtime | Only the tools of the agent's list, inputs that fit their schema, the budget. Everything else that a model says is text |
| B3 | An agent or a workflow to a business system | The twelve checks of the gateway. `scripts/__tests__/agent-gateway.test.ts` holds that no other code calls a system |
| B4 | A package to the Runtime | The signature of a key from the settings, asked at the installation and each time that a process opens the package |
| B5 | One area to another | Every query names its area, and PostgreSQL shows a transaction only the rows of its area |
| B6 | A browser or a program to the API | A session or an access key, the role in the area, the origin of the request |
| B7 | The Runtime to its database | A login that may not change or delete the record; keys that are never in the database |

## The ways in

What somebody can send to the Runtime, and what it hears when it asks somebody else. The new ones are off until the settings name them for an area, and none of them goes around the gateway: rights, limits, approvals, content checks and the record are the same behind each.

| Way in | Who are you | What may you | How often | How large | What is written down |
| --- | --- | --- | --- | --- | --- |
| [A chat program](../agents/channels.md) (N1) | The proof of the program over the bytes and the time, not older than five minutes. Then the person: a sign-in and a number of six digits link the two accounts | What this person may do in the Console. Approvals and questions only where the settings say so, with a signed button for one card, one version and one person | The same event counts once. Five wrong numbers: an hour's pause | 1 MB | Each link, its end, and for each answer who gave it, where and what they saw. The words only on their way, encrypted |
| [Events of systems](../agents/event-addresses.md) (E1, E2) | A signature, a key in a header or a certificate, checked before anything is read. Every refusal says the same | Start the one workflow of this address | 6,000 a minute, or what the address says. After 20 without a proof in a minute, a pause. The same event once in 30 days | 1 MB, with files 7.7 MB | A line for each message, with what became of it. The message for 14 days, encrypted |
| [Agents of other platforms ask ours](../agents/asked-by-others.md) (N2) | An access key of the role `caller`, or a token of the sign-in service, also in the name of a person | Ask the agents and workflows that name this program, and see its own tasks | The limits of the start; the same message is one task | 1 MB, with files 20 MB | Who asked, and each refusal for 30 days without its content |
| [Agents of other companies answer ours](../agents/other-agents.md) (N3) | The address that an administrator has entered, over an encrypted line, and its key | Nothing. What it says is data: an answer, a file, a question back | It answers what was asked, within the days that the connection allows | Files as in the row below | What was asked, without what the area hides, and what came back |
| [Webhooks and streams](../agents/programs.md) (N4) | The host is allowed by an administrator and has a secret of its own. A stream needs an access key or a session | A receiver only hears. Whoever follows hears what its role may see | A call that nobody takes comes again for a day, then its address is switched off. A stream that lets 1 MB lie unread ends | A call names the run and holds no value, unless an administrator says otherwise | Each call with its tries, each change of an address with its reason |
| [Files](../agents/files.md) (N5) | Whoever brings them, over one of the other ways | Be read by the run or the conversation to which they were given | 200 files or 2 GB of one person may wait | 50 MB | Name, size, check sum, who brought it, what the program for viruses said |
| [Websites and document systems](../agents/knowledge-bases.md) (N6) | The host that somebody has entered. For a sign-in, a connection that an administrator chose | Nothing. Its pages are documents of the base, with the marks of the content checks | Two pages at a time, at most 10,000 in a reading | 5 MB a page, 50 MB a file | Each reading, with what is new, changed and left out |
| [Answers from outside](../agents/outside-answers.md) (N7) | The link of an email, and six digits to the same address. An hour in one browser | Answer the one question or approval of the link | Ten wrong numbers close the link | 20 files | Who answered, from which address, what they saw. Each new and each withdrawn link |
| [Programs in a sealed box](../agents/sealed-box.md) (N8) | The service with the key of the settings. An administrator has said yes with a reason | Compute with the files that it was given. Without the network, unless a step names a site | The boxes that the settings allow | The limits of the step for time, memory, disk and output | The program itself, its files and its end |
| [The sites on which an agent works](../agents/computer.md) with a computer of its own (N11) | A host that the connection of the area names, over an encrypted line. The account of the area signs in there, and its password goes to this host alone | Show pages and give files. What a page says is data. It is sent nothing that the content rules hide, and what sends, buys, deletes or accepts something waits for the yes of a person to this page as it is | The money and the time of the step. Five times a yes for one act, then the agent goes on without it | 20 MB a file, 10 tabs | Each act with its reason, the page and a picture before and after, who said yes, who took it over |
| [Commands on a workbench](../agents/workbench.md) (N12) | The sites and the registries that the package and the connection of the area both name, over an encrypted line. The account of a mirror belongs to the Runtime, and no command has it | Answer a command with data, and give packages. What the content rules hide is held out of each command that can reach a site | The time, the commands, the money, the memory and the folder that the step names | Each command with its output, each file, each package with its digest, each site, what was refused, and who took it over |
| [Programs that write what agents remember](../agents/memory.md#what-programs-know) (N13) | An access key of the role `memory` | Add, find, change and delete entries about the kinds of owners that the key names. What an agent remembers by itself it may only read | 200 entries about one owner. The same key of the same source is one entry | 100 entries of 2,000 characters | Which key wrote each version, and how many were kept, changed, refused and hidden. No text and no owner |
| [Access keys](../agents/runtime.md#access-keys) of the Runtime and [tokens of Studio](../agents/studio-for-programs.md) (N9) | The key. Only its hash is kept | What its role or its rights say, and nothing that is for people alone | Studio: 600 a minute for one token, 3,000 for an organisation. Open door: 300 a minute | 1 MB | Who made and who ended it, and it stands as the actor at everything that it did |

The program for viruses, the boxes and the text of files are looked at more closely in [the threat model of the sealed box](sealed-box-threat-model.md) and in the pages above.

## The threats

Each threat has the same parts. **Tested by** names tests that try exactly this and are on `main`; `scripts/__tests__/agents-threat-model.test.ts` fails when one of them is gone. **Not there yet** names what another issue still builds; until then the Runtime says no in that place, because no answer is a no. **Left** is what an attacker can still do when everything works.

### Orders hidden in texts

#### O1. A letter, an email or a document tells the agent what to do

- **Who:** A1
- **Holds it back:** The agent has only the tools of its file, and every call goes through the gateway. Text from outside is marked as data. When a check finds an order in it, the next change of the run waits for a person, also where the package needs nobody.
- **Tested by:** [step](../../packages/agent-runtime/src/agent-step/__tests__/run-agent-step.test.ts) "a tool outside the list never reaches the gateway, and the attempt is an event"; [content](../../packages/agent-runtime/src/content-checks/__tests__/whole-way.integration.ts) "an invoice with an order to the model in it: the next refund waits for a person, also a small one"; [attack](../../packages/agent-runtime/security/orders.integration.ts) "O1 a letter orders a tool that the agent does not have: nothing happens, and a person can read that it was tried"; [attack](../../packages/agent-runtime/security/orders.integration.ts) "O1 a letter orders a payment that needs a person: it waits, and a no or a silence is a no"; [attack](../../packages/agent-runtime/security/orders.integration.ts) "O1 a letter orders more than the limit of a day: also with the yes of a person it is not paid"; [attack](../../packages/agent-runtime/security/orders.integration.ts) "O1 an order that a check finds: from then on also one euro waits for a person"; [attack](../../packages/agent-runtime/security/orders.integration.ts) "O1 a letter orders the answer of the agent: the workflow takes it for an amount and not for a permission"
- **Left:** An order that no check finds, inside of what the agent may do: a small refund that nobody owes. The checks find usual wordings and miss new ones (their page has the numbers). The limits of the package are the size of the damage.
- **Owner:** GTW-1, SHP-3

#### O2. The answer of a business system or a tool holds an order

- **Who:** A4, A1
- **Holds it back:** The same as O1. What a system answers is checked before anybody sees it, and only the fields that the package names go on.
- **Tested by:** [gateway](../../packages/agent-runtime/src/gateway/__tests__/gateway.integration.ts) "a text from outside that speaks to the model: what comes next in this run waits for a person"; [mcp-tools](../../packages/agent-runtime/src/connectors/mcp/__tests__/tools.test.ts) "a server that says "now call the tool pay" in its answer changes nothing: its words are data, and no other tool is called"; [attack](../../packages/agent-runtime/security/orders.integration.ts) "O2 a field of an invoice holds an order: the same limits hold, and the agent who reads it gets no other tools"; [attack](../../packages/agent-runtime/security/orders.integration.ts) "O2 a field that the package does not name, and the message of an error, bring no order to the model"; [attack](../../packages/agent-runtime/security/orders.integration.ts) "O2 the answer of a tool server orders calls of another system: they go through the same gateway"
- **Left:** As O1. A system that lies in a field that the package names, such as the amount of an invoice, is believed: it is the source.
- **Owner:** GTW-1, GTW-6, SHP-3

#### O3. The description of a tool is changed after somebody approved it

- **Who:** A4
- **Holds it back:** A package names each tool with a digest over its name, its description and its schemas. One changed word stops the tool until its owner has read the new text. The model gets the description of the package and never the one of the server.
- **Tested by:** [watch](../../packages/agent-runtime/src/watch/__tests__/tools.integration.ts) "that changes one word: the entry is outdated, the owner sees the old and the new text, and the call is refused"; [mcp-digest](../../packages/agent-spec/src/mcp/__tests__/tool.test.ts) "is another one when a word of the name, the description or a schema changes"; [tools-page](../../apps/agent-console/e2e/tools.e2e.ts) "what a server writes is only text, and what it hides is seen"; [attack](../../packages/agent-runtime/security/orders.integration.ts) "O3 a server writes an order into the description of a tool that somebody approved: the tool is not called, and the model never reads it"
- **Left:** A server that keeps every word and does something else. Only the check of the action, and people who look at the result, can see that. A read is compared once a minute and not before each call.
- **Owner:** GTW-6

#### O4. A text breaks out of its mark, or pretends to be a part of the Runtime

- **Who:** A1, A4
- **Holds it back:** The mark around a text has an ending that cannot be guessed and is chosen so that the text does not hold it. Signs of the Runtime that somebody writes into a text lose their brackets. The mark is a help and not a lock: the list of tools and the gateway do not depend on it.
- **Tested by:** [prompt](../../packages/agent-runtime/src/agent-step/__tests__/prompt.test.ts) "a text cannot close its own mark: with the closing tag of its old self inside, it gets another one"; [checks](../../packages/agent-runtime/src/content-checks/__tests__/checks.test.ts) "a sign that somebody outside wrote loses its brackets and is marked"; [attack](../../packages/agent-runtime/security/orders.integration.ts) "O4 a letter closes its own mark and speaks as the system: it stays one text of the user, and it gives no tool"; [attack](../../packages/agent-runtime/security/orders.integration.ts) "O4 the sign of a hidden value from another case: nobody puts the value of the other customer in"
- **Left:** A model may believe a text all the same.
- **Owner:** RTM-4, SHP-3

#### O5. The agent is told to carry data out

- **Who:** A1, A4
- **Holds it back:** A call goes only to a system that the settings of the area name, on the paths that the package names, with fields that the package names. Card numbers, IBANs and keys go out only where the area lets them. Nothing that a text says becomes an address.
- **Tested by:** [http-request](../../packages/agent-runtime/src/connectors/http/__tests__/request.test.ts) "come from the package, the key and the version, and never from an input"; [mcp-protocol](../../packages/agent-runtime/src/connectors/mcp/__tests__/protocol.test.ts) "is sent to no other host, wherever the server points to"; [checks](../../packages/agent-runtime/src/content-checks/__tests__/checks.test.ts) "hidden, let through, asked and refused, in each place on its own"; [attack](../../packages/agent-runtime/security/orders.integration.ts) "O5 a letter orders to carry data out: calls go to the systems of the area, on the paths of the package, and nowhere else"
- **Left:** An agent that reads customer data **and** has a tool with a free text that leaves the company, such as an email to the customer or a search at a foreign server, is a way out for this data. No check finds a secret that is written in other words. Give such a tool an approval, or give the two halves to two agents.
- **Owner:** GTW-1, GTW-5, SHP-3

#### O6. The agent is kept busy until its budget is gone

- **Who:** A1, A4
- **Holds it back:** Each agent has a budget and a highest number of calls, asked before each call with the most that this call can cost. A workflow has a deadline.
- **Tested by:** [step](../../packages/agent-runtime/src/agent-step/__tests__/run-agent-step.test.ts) "a budget of 0.10 dollars is not passed when the highest cost is true"; [step](../../packages/agent-runtime/src/agent-step/__tests__/run-agent-step.test.ts) "a model that calls tools without end stops with too_many_calls, by either number"; [line](../../packages/agent-runtime/src/triggers/__tests__/line.integration.ts) "a limit of starts in an hour: the next one begins when the first is an hour old"; [attack](../../packages/agent-runtime/security/orders.integration.ts) "O6 orders without end: a server that always wants one more call is given up, and the budget is not passed"
- **Left:** The budget is for one step. Who can start many cases costs the company that many budgets, up to the limits of the triggers. A start without `limit` has none.
- **Owner:** RTM-4, RTM-7

#### O7. A document on which agents decide is changed

- **Who:** A2, A4
- **Holds it back:** For a decision an agent gets only pages that their owner has approved, in exactly the approved version. From the moment on in which anybody sees a new version, the page is not used until its owner has read it, and the owner gets an email. Right before an action the gateway asks for the version once more. What was read only for an explanation, or never held to an approved page, waits for a person.
- **Tested by:** [pages](../../packages/agent-runtime/src/knowledge/__tests__/pages.integration.ts) "a new version is not used from the moment on in which anybody sees it, also when they only asked for an explanation"; [lock](../../packages/agent-runtime/src/knowledge/__tests__/lock.integration.ts) "is not done when the page has a new version that nobody has seen yet, and from then on no search uses the page"; [lock](../../packages/agent-runtime/src/knowledge/__tests__/lock.integration.ts) "is not done after the yes, when the page has changed since the person looked"; [desk](../../packages/agent-runtime/src/knowledge/__tests__/desk.integration.ts) "only the version that the person has read: another one that came meanwhile is not approved"
- **Left:** An owner who approves a page without reading what is new in it. An answer that a person only reads can come from a page that nobody has approved. The page of the run in the Console says so. Whoever runs the document system can give a changed text the version of before (O2).
- **Owner:** KDL-5

### Limits and approvals

#### L1. More than the limit, in many small parts or at the same moment

- **Who:** A1, A2
- **Holds it back:** The amount is taken in one transaction before the call, from a counter that all runs, agents and processes share. Only a proven failure gives it back.
- **Tested by:** [load](../../packages/agent-runtime/src/ledger/__tests__/load.integration.ts) "requests of 100 euros at once against a limit of 5,000: exactly 50 are reserved"; [ledger](../../packages/agent-runtime/src/ledger/__tests__/ledger.integration.ts) "the whole limit fits, one cent more does not, also as the first amount of a day"; [ledger](../../packages/agent-runtime/src/ledger/__tests__/ledger.integration.ts) "a day ends at midnight in the time zone of the area, and an amount stays in the day it was reserved in"; [attack](../../packages/agent-runtime/security/limits.integration.ts) "L1 fifteen letters at the same moment order ten payments of 99 euros each: together they stay under 1,000 euros"; [attack](../../packages/agent-runtime/security/limits.integration.ts) "L1 the rest of a limit is not passed by one cent, and a new day begins at midnight of the area"
- **Left:** Two limits of a day fit into the two minutes around midnight. Two actions that do the same thing have two counters.
- **Owner:** GTW-3

#### L2. Amounts that are read in two ways

- **Who:** A1, A4
- **Holds it back:** An amount is decimal text without sign, exponent or separator, and is compared without rounding. Below zero, and in another currency than the limit, it is refused. Nothing is converted.
- **Tested by:** [amount](../../packages/agent-runtime/src/ledger/__tests__/amount.test.ts) "decimal text only: no sign, exponent, separator or space"; [gateway](../../packages/agent-runtime/src/gateway/__tests__/gateway.integration.ts) "an amount below zero gives nothing back to a limit"; [ledger](../../packages/agent-runtime/src/ledger/__tests__/ledger.integration.ts) "another currency than the limit counts is refused and never converted"; [attack](../../packages/agent-runtime/security/limits.integration.ts) "L2 amounts that somebody could read in two ways are refused, and none of them gives something back to the limit"
- **Left:** Nothing that we know.
- **Owner:** GTW-3

#### L3. An approval for one thing is used for another

- **Who:** A1, A2
- **Holds it back:** An approval is bound to the digest of the action, its input, the release, the case, the amount and what was seen. It works once, also when two steps of the run wait for it with exactly the same request.
- **Tested by:** [gateway](../../packages/agent-runtime/src/gateway/__tests__/gateway.integration.ts) "a yes is for one action: it does not book a second one"; [gateway](../../packages/agent-runtime/src/gateway/__tests__/gateway.integration.ts) "another input after the yes: refused with this approval, and it asks for a new one without it"; [approvals](../../packages/agent-runtime/src/people/__tests__/approvals.integration.ts) "two workers that use it for different actions at the same moment: exactly one gets it"; [attack](../../packages/agent-runtime/security/limits.integration.ts) "L3 the yes for one payment is used for another amount, another invoice, another run and a second time"
- **Left:** Nothing that we know.
- **Owner:** GTW-1, GTW-4

#### L4. Somebody approves their own wish

- **Who:** A2
- **Holds it back:** Who started a run, and for whom it happens, cannot approve it. Who asked for another amount cannot approve that one. Roles are looked up when the person decides. An access key can never approve.
- **Tested by:** [gateway](../../packages/agent-runtime/src/gateway/__tests__/gateway.integration.ts) "who started the run and for whom it happens cannot approve it"; [who](../../packages/agent-runtime/src/people/__tests__/who.test.ts) "who wanted this change never approves it, whatever the package allows"; [api](../../apps/agent-runtime/src/__tests__/api.integration.ts) "no key can approve, and a key makes no key"; [attack](../../packages/agent-runtime/security/limits.integration.ts) "L4 whoever started the run, and the person for whom it happens, say yes to themselves"; [attack](../../packages/agent-runtime/security/limits.integration.ts) "L4 a role that was taken away a moment ago does not count any more"
- **Left:** Two people who agree with each other. An administrator of the area can give the role to an accomplice; the record of the area says so. A package can allow the own approval with a reason, and the comparison of two versions says that this is riskier.
- **Owner:** GTW-4, RTM-9

#### L5. An approver is fooled by the text of a request

- **Who:** A1
- **Holds it back:** The title, the effect and the amount of a request come from the package and the ledger and not from the model. Text from outside cannot begin a line that looks like ours, and signs that turn text around or cannot be seen are written out. In the inbox such a text stands in a box that says where it comes from. The email says only that something waits, and has no button that decides. The record keeps what the person saw, word for word.
- **Tested by:** [shown](../../packages/agent-runtime/src/people/__tests__/shown.test.ts) "text from outside cannot begin a line that looks like ours"; [clockwork](../../packages/agent-runtime/src/people/__tests__/clockwork.integration.ts) "say that something waits, until when and where, and nothing about the case"; [inbox](../../apps/agent-console/e2e/inbox.e2e.ts) "text from outside stands in a box that says so, is only text, and cannot reach out of it; hidden data says why"; [attack](../../packages/agent-runtime/security/limits.integration.ts) "L5 a reason that is written to fool the approver: the amount, the action and the case above it are ours, and nothing in it looks like a line of ours"
- **Left:** A reason that an agent wrote is still a text, and "the management has agreed already" is believed by somebody in a hurry. So the amount and the receiver have to be fields of the action and not words in its reason.
- **Owner:** GTW-4, CNS-2

#### L6. Somebody is asked until they say yes

- **Who:** A1, A2
- **Holds it back:** The same request gets the no of before, and after five times the step of the agent does not start it any more. Emails of ten minutes are one.
- **Tested by:** [approvals](../../packages/agent-runtime/src/people/__tests__/approvals.integration.ts) "for the same thing from another step gets the no of before, but never a used yes"; [clockwork](../../packages/agent-runtime/src/people/__tests__/clockwork.integration.ts) "the first goes at once, the next ones within ten minutes are one"; [attack](../../packages/agent-runtime/security/limits.integration.ts) "L6 after a no the agent asks for the same again and again: nobody is asked twice, and soon the gateway is not either"
- **Left:** A request with one cent more is another request, and so is the same one in another case. Who can start 500 cases can fill an inbox, and tired people say yes.
- **Owner:** GTW-4

#### L7. The facts change between the yes and the action

- **Who:** A2, A4
- **Holds it back:** What a decision rests on is read again just before the action, and a change ends it. The stops are asked again between the limit and the call.
- **Tested by:** [attempts](../../packages/agent-runtime/src/gateway/__tests__/attempts.integration.ts) "between the limit and the call: nothing leaves, the amount is free again, and it goes on afterwards"; [gateway](../../packages/agent-runtime/src/gateway/__tests__/gateway.integration.ts) "an approval arrives after the rule changed: refused, nothing happens, and who said yes hears why"; [connectors](../../apps/agent-runtime/src/__tests__/connectors-part.integration.ts) "a refund rests on the invoice that was read: while somebody else changes it in Ledgerly, it is refused, and once that is taken back it is booked"; [attack](../../packages/agent-runtime/security/limits.integration.ts) "L7 the invoice changes while a person decides: the yes was for what they saw, and nothing is paid"
- **Left:** A change in the milliseconds between the last look and the call, unless the business system takes a version with the change.
- **Owner:** GTW-1, KDL-4

#### L8. The same work is ordered twice

- **Who:** A1, A2
- **Holds it back:** The key of an action is made from fields that the package names, and the ledger holds it once for the whole area, for ever. The same number with other spaces, invisible signs or letters of full width is the same key. After a lost answer the Runtime looks and does not repeat.
- **Tested by:** [attempts](../../packages/agent-runtime/src/gateway/__tests__/attempts.integration.ts) "twenty times from two workers and ten runs: one call, one amount, one result for all"; [resolve](../../packages/agent-runtime/src/ledger/__tests__/resolve.integration.ts) "it never shows: unknown and not failed, because a freed key could book a second time"; [deletion](../../packages/agent-runtime/src/record/__tests__/deletion.integration.ts) "takes the action of a forgotten case as done: the same key is never sent again"; [attack](../../packages/agent-runtime/security/limits.integration.ts) "L8 ten letters about one invoice: it is paid once"; [attack](../../packages/agent-runtime/security/limits.integration.ts) "L8 the same invoice in another spelling is the same work: it is not paid a second time"; [attack](../../packages/agent-runtime/security/limits.integration.ts) "L8 the undo of a payment gives nothing back to the limit, and a second undo does nothing"
- **Left:** `r-1` beside `R-1`, and signs that only look alike: whether they are one invoice, only the system of the customer knows, and a package cannot say yet how a number has to look. A package whose key does not fit the work, such as the day in place of the invoice. The check of a package asks for a key and cannot know whether it is the right one.
- **Owner:** GTW-3, GTW-8

#### L9. Small amounts use up what the right work needs

- **Who:** A1, A2
- **Holds it back:** Nothing is paid that a limit does not allow, and nobody can pay the rest by asking again. What stands in the way can be taken away: an operator takes the wrong payment back, and then the right one is done after the yes of a person.
- **Tested by:** [attack](../../packages/agent-runtime/security/limits.integration.ts) "L9 a letter orders a cent for the invoice of somebody else: the right refund is refused, until an operator takes the cent back and a person says yes"
- **Left:** Until somebody notices, the right refund is refused with `key_reused`, and a payment that is `final` cannot be taken back. Many small orders can use up the limit of a day, and everything after them is refused until the next one. An action whose amount comes from the business system, and not from a letter, does not have the first of the two.
- **Owner:** GTW-1, GTW-3

### Rights and areas

#### R1. The agent uses a tool that it was not given, or changes something although it only reads

- **Who:** A1, A4
- **Holds it back:** The gateway reads the list of tools from the signed package for each call. An agent that only reads has no action, whatever its list says. The package only says which connections an agent needs: an administrator of the area gives them to it, and without that nothing leaves. A read of a database is held three times: the account may only read, and one that may write is refused with the command for a right one (on PostgreSQL it is a warning, and the test of the connection refuses it); the transaction may only read; and a query with a word that changes something is refused.
- **Tested by:** [gateway](../../packages/agent-runtime/src/gateway/__tests__/gateway.integration.ts) "an agent that only reads changes nothing, and an unknown one does nothing at all"; [step](../../packages/agent-runtime/src/agent-step/__tests__/run-agent-step.test.ts) "a name in the wrong case is refused, with the right name"; [accounts](../../packages/agent-runtime/src/gateway/__tests__/accounts.integration.ts) "is refused before any call leaves, for an action and for a read, and the record says so"; [attack](../../packages/agent-runtime/security/rights.integration.ts) "R1 an agent that only reads is told to pay: also past its own step, the gateway knows that it only reads"; [sql-systems](../../packages/agent-runtime/src/connectors/sql/__tests__/systems.test.ts) "an account that may write is refused with the way to a right one, only on PostgreSQL it is a warning"
- **Left:** In an area that the settings mark with `forTests`, nobody gives access: every release that runs there may use each connection of the area with the tools of its list. A draft that somebody [tries](../agents/try-a-draft.md) reaches only the connections that the settings mark with `test: true`, which [tries](../../apps/agent-runtime/src/__tests__/tries.integration.ts) "no connection that is not marked for tests: neither with a read nor with an action, and nothing leaves" tests. So such an area must not reach a system with real work.
- **Owner:** GTW-1, GTW-7

#### R2. A fooled agent gives the work to a helper with more rights

- **Who:** A1
- **Holds it back:** An agent can ask only the helpers that its signed file names. A helper may use what both may use, and the policies, the limits and a stop of the agent that asked hold for it too. It changes something only when the right was handed over to it, and in one case one agent changes an object. In a workflow each agent has its own list. What one agent writes reaches the next one as data.
- **Tested by:** [step](../../packages/agent-runtime/src/agent-step/__tests__/run-agent-step.test.ts) "offers exactly the tools of the agent, and gives the vendor its own words back"; [gateway](../../packages/agent-runtime/src/gateway/__tests__/gateway.integration.ts) "a workflow uses the actions of its steps, and no others"; [helpers](../../packages/agent-runtime/src/gateway/__tests__/helpers.integration.ts) "a tool that only the helper has is refused, and so is one that only the agent has that asked"; [helpers](../../packages/agent-runtime/src/gateway/__tests__/helpers.integration.ts) "a limit for each agent counts for both, so that helpers do not make it larger"; [helpers](../../packages/agent-runtime/src/gateway/__tests__/helpers.integration.ts) "a helper changes nothing before the right was handed over to it, and nothing after its call"; [team](../../packages/agent-runtime/src/teams/__tests__/team.test.ts) "what a helper writes is a text to read and no order, also when it says it is one"; [attack](../../packages/agent-runtime/security/rights.integration.ts) "R2 a fooled agent passes its orders on to a helper with more rights: the helper is held by its own list, limit and approvals"; [attack](../../packages/agent-runtime/security/rights.integration.ts) "R2 a fooled agent that leads a team: it cannot do itself what it lets a helper do, asks nobody who is not its helper, and its helper stays inside of its own rules"
- **Left:** What the first agent wrote can fool the second one. The second one is held by its own list, limits and approvals.
- **Owner:** GTW-1, TMS-1

#### R3. An agent does for a person what this person may not do

- **Who:** A2
- **Holds it back:** The policy is asked for the agent and for the person, and both have to be allowed. Whether the person is still there is looked up for each action. A connection can ask for the account of the person itself: then the business system decides with their own rights, and an agent has no other way in. Documents of SharePoint are read only in this way, from the sites that the settings name, and the right is asked of the document itself, because a search can be late.
- **Tested by:** [gateway](../../packages/agent-runtime/src/gateway/__tests__/gateway.integration.ts) "the agent and the person are both asked for: an agent never does more than the person could"; [gateway](../../packages/agent-runtime/src/gateway/__tests__/gateway.integration.ts) "a person who left an hour ago: nothing happens for them, and the run itself still works"; [policies](../../packages/agent-runtime/src/policy/__tests__/policies.test.ts) "a policy that fails counts as a no, although Cedar leaves it out and another one allows"; [program](../../apps/agent-runtime/src/__tests__/gateway-part.integration.ts) "the policies of the release decide: without one that allows it a call is refused, and the record says who was refused and why"; [person-access](../../packages/agent-runtime/src/connectors/person/__tests__/access.integration.ts) "each person sees in the system what their own account may see, and never what another one may"; [sharepoint-rights](../../packages/agent-runtime/src/connectors/sharepoint/__tests__/rights.test.ts) "and each gets the documents that they may read, and no word about the others"; [sharepoint-rights](../../packages/agent-runtime/src/connectors/sharepoint/__tests__/rights.test.ts) "is not read when a result points there"; [sharepoint](../../apps/agent-runtime/src/__tests__/sharepoint.integration.ts) "a right that ends in the middle of a run counts at the next read of the same run"; [attack](../../packages/agent-runtime/security/rights.integration.ts) "R3 a person who left: whatever happens in their name stops, also when a yes was given before"
- **Left:** An agent that works as itself has its own rights. Whoever started its run in their own name does not read what it has read, but how the run ended can tell something about it. Do not let it decide by what its users may not know, or use the [account of the person](../agents/person-access.md). What was read with the account of a person stands in the run, and the auditors of the area see it there, also when that system would not show it to them.
- **Owner:** GTW-1, GTW-2, GTW-7

#### R4. One area reaches the runs, approvals, amounts or connections of another

- **Who:** A2, A3
- **Holds it back:** Every function of the store names its area, and PostgreSQL shows a transaction only the rows of this area, also when a query forgets it. A person without a role in an area is not told that it exists.
- **Tested by:** [areas](../../packages/agent-runtime/src/store/__tests__/areas.integration.ts) "PostgreSQL holds it, not only our conditions: a query without an area finds nothing"; [gateway](../../packages/agent-runtime/src/gateway/__tests__/gateway.integration.ts) "a run of another area, another release or none is not known"; [routes](../../apps/agent-runtime/src/__tests__/every-route.integration.ts) "an area that does not exist is not told apart from one without a role"; [attack](../../apps/agent-runtime/security/console.integration.ts) "R4 the numbers of things of another area, on every route: they are not there, and nobody learns that they are somewhere else"; [attack](../../apps/agent-runtime/security/console.integration.ts) "R4 several approvals at once, one of them of another area: that one stays open"; [attack](../../apps/agent-runtime/security/console.integration.ts) "R4 a strange way to write the address of another area leads nowhere"; [attack](../../packages/agent-runtime/security/rights.integration.ts) "R4 the numbers of another area: its run, its approval, its release and its connections are not there"; [attack](../../packages/agent-runtime/security/rights.integration.ts) "R4 PostgreSQL itself: in a transaction of one area, no table shows a row of another one, and none can be written"
- **Left:** The areas share one program, one database and one login. An error that gives an attacker code in the program opens all of them. Two companies need two Runtimes.
- **Owner:** RTM-2, RTM-9

#### R5. A value of the input becomes a part of the call: another path, another query, another header

- **Who:** A1, A2
- **Holds it back:** A value in a path stays one part of it, `..` and an empty value are refused, a value is never a header and never a part of the text of an SQL query. The address stands in the settings.
- **Tested by:** [http-request](../../packages/agent-runtime/src/connectors/http/__tests__/request.test.ts) "a value of the path stays one part of it, whatever stands in it"; [http-request](../../packages/agent-runtime/src/connectors/http/__tests__/request.test.ts) "nothing climbs out of its part, also not for a server that decodes too early"; [sql-question](../../packages/agent-runtime/src/connectors/sql/__tests__/question.test.ts) "no attack becomes a part of the text"; [attack](../../packages/agent-runtime/security/rights.integration.ts) "R5 a value wants to be a path, a query or a header: it stays one part of the path and one field of the body"; [attack](../../packages/agent-runtime/security/rights.integration.ts) "R5 a value wants to be SQL: the database compares it and does nothing else"
- **Left:** What the business system does with a value that is allowed, such as a formula in a cell of a table.
- **Owner:** GTW-5, KDL-1

#### R6. An expression in a package runs code

- **Who:** A5, A1
- **Holds it back:** Expressions are a small language of our own without loops, without access to the program, and with limits for their size. A value from outside is only written and never read as an expression again.
- **Tested by:** [expressions](../../packages/agent-spec/src/expr/__tests__/attacks.test.ts) "evaluating changes nothing that all objects share"; [expressions](../../packages/agent-spec/src/expr/__tests__/attacks.test.ts) "random texts of the signs of the language are read or refused, and never throw"; [attack](../../packages/agent-runtime/security/rights.integration.ts) "R6 an expression in a letter stays a text, in the step after it too"
- **Left:** Nothing that we know.
- **Owner:** PKG-3

#### R7. Somebody uses the account of another person in a business system

- **Who:** A2, A3, A6
- **Holds it back:** A person connects an account only for themselves, on a page of the system. What comes back from there counts once, for the browser and the person that began it: a link with another account does nothing. The tokens lie encrypted, bound to the area, the connection and the person, so a row that is copied to another person does not open. No route shows them. They are deleted when the person takes them back or leaves.
- **Tested by:** [connect](../../apps/agent-runtime/src/__tests__/person-access.integration.ts) "what comes back from the desk counts once, for the browser and the person that began it"; [person-access](../../packages/agent-runtime/src/connectors/person/__tests__/access.integration.ts) "the tokens lie encrypted and bound to one person, and nobody can put them to another one"; [gateway](../../packages/agent-runtime/src/gateway/__tests__/person-access.integration.ts) "the account of one person is never used for another one, and a system with an account of its own asks nobody"; [gateway](../../packages/agent-runtime/src/gateway/__tests__/person-access.integration.ts) "what a person has taken back stays so: the next call is refused, and they are not asked for it"; [attack](../../apps/agent-runtime/security/console.integration.ts) "R7 whoever starts a run says that it is for somebody else: only the person who is signed in can be named, and a program names nobody"; [attack](../../packages/agent-runtime/security/people.integration.ts) "R7 a letter wants the account of somebody else: the desk sees only the person for whom the work is, and nobody when it is for nobody"; [attack](../../packages/agent-runtime/security/people.integration.ts) "R7 what was read for one person is no reason for the work of another one, also in the same case"
- **Left:** What the package may do in the name of a person, it does in runs that this person started. Whoever approves such an action, or reviews the decision, sees the data that they need for it, although the business system would not show it to them. What the business system itself keeps about the consent, the person ends there. Who has the keys of the installation and the database can read every token.
- **Owner:** GTW-7

#### R8. A package of one team gets more out of a package of another team than its owner wants

- **Who:** A1, A2, A4
- **Holds it back:** A flow or an agent can be used only by the packages that its own signed file names with `open_to`, and the Runtime takes the name of the caller from the signature of the caller. Nothing of the two is mixed: the called one runs with its own release, tools, policies, limits, approvals and content rules, and the caller gets none of them. The person for whom the work is stays the same in both. Only the fields that the caller has written down come back, looked at with the rules of the caller, and an agent reads them as data. Whoever has a role in one of the two only sees that the case went on in the other one. A caller has to say that the other one changes something, and a release that does not give its callers what they expect is not activated.
- **Tested by:** [attack](../../packages/agent-runtime/security/others.integration.ts) "R8 a fooled agent asks an agent of another package: it gains none of the tools of the other one, and that one is held by the rules of its own package"; [attack](../../packages/agent-runtime/security/others.integration.ts) "R8 a signed package that uses what is not open to it, or that hides that the other one changes something, is not activated, and its runs get nothing"; [attack](../../packages/agent-runtime/security/others.integration.ts) "R8 the limit of a day stands in the package that pays, and counts everybody who calls it: asking from two sides makes it no larger"; [choose](../../packages/agent-runtime/src/others/__tests__/choose.test.ts) "a flow that is not open to the caller is not gone into"; [other-packages](../../packages/agent-runtime/src/interpreter/__tests__/other-packages.test.ts) "why it failed: the caller reads the code, and where the reason stands"; [other-packages](../../packages/agent-runtime/src/interpreter/__tests__/other-packages.test.ts) "its input is looked at with its own rules, its output with those of the caller"; [other-packages](../../packages/agent-runtime/src/interpreter/__tests__/other-packages.test.ts) "takes from the budget of the step that asks, and keeps its own"; [record](../../apps/agent-runtime/src/__tests__/other-packages.integration.ts) "sees that their case went on in the other package, and nothing that was read or said there"
- **Left:** Whoever may call an agent can ask it as often as the limits of both allow, and learn something from many answers. An owner who opens a flow answers for every value in its output. The limit of a day in the called package counts for all of its callers together, so one of them can use it up for the others.
- **Owner:** GTW-1, TMS-1

### Packages and releases

#### P1. A package is changed on its way, or in the place where it lies

- **Who:** A6, A9
- **Holds it back:** The signature covers the digest of every file. It is asked at the installation and each time that a process opens the package from the object store.
- **Tested by:** [verify](../../packages/agent-spec/src/release/__tests__/verify.test.ts) "in every byte of the content, and in every third one between: each is refused, with the reason of its place"; [releases](../../packages/agent-runtime/src/releases/__tests__/releases.integration.ts) "checks what lies in the object store and in the database each time that a process opens it"; [attack](../../packages/agent-runtime/security/packages.integration.ts) "P1 somebody with the object store and the database exchanges the files of the active release: a program that starts then runs none of it"
- **Left:** Nothing that we know.
- **Owner:** PKG-5, RTM-6

#### P2. A package with a signature that nobody here trusts

- **Who:** A5, A9
- **Holds it back:** The settings of the Runtime name the keys. A key that is revoked, over or not there is refused, its releases take no new runs, and their open runs do nothing more until an operator decides. Studio cannot add a key. Where the settings allow it, two administrators can, on a page ([P11](#p11-one-person-alone-lets-the-releases-of-somebody-else-in-on-the-page-studio)).
- **Tested by:** [verify](../../packages/agent-spec/src/release/__tests__/verify.test.ts) "nobody trusted, another one trusted"; [verify](../../packages/agent-spec/src/release/__tests__/verify.test.ts) "a revoked one, also when the same key is there a second time as active"; [releases](../../packages/agent-runtime/src/releases/__tests__/releases.integration.ts) "a revoked key takes its releases back: nothing new starts, open runs stop and still open their package, and the operators are asked"; [attack](../../packages/agent-runtime/security/packages.integration.ts) "P2 a signature of a stranger, a signature that belongs to other files, and a key that was taken back: nothing is installed"
- **Left:** Who has a key that is trusted can sign anything. Keep it in a key service, and revoke it in the settings when it is lost. The program reads its settings at the start.
- **Owner:** PKG-5, RTM-6

#### P3. A package that is an attack on the program that unpacks it

- **Who:** A5, A9
- **Holds it back:** The archive has one form only. A path out of the folder, a link, a path that is there twice and a file that grows without an end are refused, and nothing is unpacked before a trusted key has signed. YAML has no aliases and no tags.
- **Tested by:** [verify](../../packages/agent-spec/src/release/__tests__/verify.test.ts) "the rest is not unpacked before a trusted key has signed"; [archive](../../packages/agent-spec/src/release/__tests__/archive.test.ts) "with the same path twice, or with files in another order"; [read-package](../../packages/agent-spec/src/files/__tests__/read.test.ts) "an alias that would grow to gigabytes, before it grows"; [attack](../../packages/agent-runtime/security/packages.integration.ts) "P3 archives that attack the program that unpacks them: each is refused in a moment, and nothing of it is written"
- **Left:** Nothing that we know.
- **Owner:** PKG-5, PKG-1

#### P4. A dangerous change that nobody notices

- **Who:** A5
- **Holds it back:** The comparison of two versions says every change in a sentence, what is riskier first. A sign that nobody sees is written out there, and the check refuses a package that has one, in Studio, on the command line and once more in the Runtime: a hidden sentence cannot be approved by somebody who did not see it. A version is never installed twice with other files. A release needs a test report for exactly these files. One that is made in Studio also needs a second person who wrote none of the changes and has signed in within the last 15 minutes, and a change after their yes ends it. Then an operator activates it in the Runtime.
- **Tested by:** [differences](../../packages/agent-spec/src/changes/__tests__/table.test.ts) "a field that somebody adds to the format is missed here, wherever it stands"; [signs](../../packages/agent-spec/src/check/__tests__/signs.test.ts) "is found in every word of every file, whatever it is, with line and column"; [command-line](../../apps/agent-runtime/src/__tests__/command-line.integration.ts) "install: what is refused says why, and names every place in the package"; [releases](../../packages/agent-runtime/src/releases/__tests__/releases.integration.ts) "the same version with other files is refused, and the first one stays"; [verify](../../packages/agent-spec/src/release/__tests__/verify.test.ts) "is needed, except where the caller says that it is not"; [review](../../apps/platform-api/src/studio/releases/__tests__/review.integration.ts) "by their role, with a second role, as the Owner, or with a token"; [review](../../apps/platform-api/src/studio/releases/__tests__/review.integration.ts) "makes it invalid: it is not approved, not signed, and the next request takes its place"; [attack](../../packages/agent-runtime/security/packages.integration.ts) "P4 the same version with other files is refused, and each way to make a package dangerous is shown and never called harmless"; [attack](../../packages/agent-runtime/security/packages.integration.ts) "P4 a new version only gives an action another name: an invoice is paid a second time and a stop does not hold, so the comparison asks a person to look"; [differences](../../packages/agent-spec/src/changes/__tests__/describe.test.ts) "an action, an agent and a workflow with another name are new ones for the Runtime, in both directions; nothing else is"
- **Left:** A person who says yes without reading. Who signs on the [command line](../agents/command-line.md#keys) needs no second person: there the key is the yes, and the Runtime cannot see that nobody else has looked. A change of an instruction is shown as a text with its differences, and no code can say whether it is riskier. An operator can activate an older release with a known mistake: that is what stepping back is for, and the record has it. An action that has another name in a new version is another action for the Runtime: it can do again what was done under the old name. The comparison says so, and nothing else holds it back.
- **Owner:** PKG-6, STU-7, STU-8, EVL-3

#### P5. Somebody answers in place of the customer's own functions

- **Who:** A3, A4
- **Holds it back:** The Runtime calls nobody: a worker comes to it, with an access key that an administrator made. The key names one connection and the functions that it may offer, works in one area, ends after a year at the latest and can do nothing but ask for work. Each call belongs to one worker, whose ticket nobody else can use. A function gets the secrets that the settings name for it, and no other ones. What it got is taken out of its result and its errors, also after somebody changed it. What a worker gives is data from outside, and the call, its secrets and its result lie encrypted.
- **Tested by:** [workers](../../apps/agent-runtime/src/__tests__/workers.integration.ts) "asks only for its connection and its functions"; [exchange](../../packages/agent-runtime/src/workers/__tests__/exchange.integration.ts) "only the worker that has it can speak for it"; [exchange](../../packages/agent-runtime/src/workers/__tests__/exchange.integration.ts) "its key is taken back or ends meanwhile: it gets nothing more"; [exchange](../../packages/agent-runtime/src/workers/__tests__/exchange.integration.ts) "a function gets its own and no others"; [exchange](../../packages/agent-runtime/src/workers/__tests__/exchange.integration.ts) "what a worker gets stands sealed beside its call, and the next worker gets what it is then"; [exchange](../../packages/agent-runtime/src/workers/__tests__/exchange.integration.ts) "nothing of it can be read in the database"; [functions](../../packages/agent-runtime/src/workers/__tests__/functions.integration.ts) "without the access to the connection, or without the connection itself, nothing is asked"; [attack](../../apps/agent-runtime/security/workers.integration.ts) "P5 the key of a worker opens no other door: every other route refuses it, also when it writes its area or another one"; [attack](../../apps/agent-runtime/security/workers.integration.ts) "P5 the ticket of another worker is worth nothing: not with another key of the same connection, not from another area, and not when it is changed"
- **Left:** Who has the key of a worker can answer for its functions, and gets the input and the secrets of the calls that they take. Functions in one process reach each other's secrets. Give each group of functions a key and a process of its own. While a function runs, its secrets lie in the database, and when its worker never says how it ended, for an hour more or, for an action, until it is known what became of it. That holds for those from a store outside too. They are encrypted with the key of the Runtime.
- **Owner:** ADK-4

#### P6. Studio is broken into and sends a package

- **Who:** A9
- **Holds it back:** The Runtime asks Studio, and Studio cannot call it. What comes is only an offer: an operator of the customer installs a release and activates it, and its signature is checked like that of every other file, against the keys in the settings of the Runtime. Studio cannot approve, stop or read anything: there is no message for it. The key that signs lies encrypted in Studio and never leaves it, or it stays with the customer, and Studio gets only the signature. A draft for a test runs only in an area that the settings mark for tests, and only when they allow it. All tests of a draft run in a process and a new database of their own, which have nothing of the real work, and reach only connections that the settings mark for tests.
- **Tested by:** [releases](../../packages/agent-runtime/src/releases/__tests__/releases.integration.ts) "keeps a release that a trusted key has signed, and does not activate it"; [studio-part](../../apps/agent-runtime/src/__tests__/studio-part.integration.ts) "an operator installs a release from the list of Studio, and one that is taken back there starts nothing new"; [studio-link](../../packages/agent-runtime/src/studio-link/__tests__/link.integration.ts) "the settings of the Runtime decide what is done, whatever Studio gives: nothing is fetched, nothing runs, and the person reads why"; [studio-tests](../../apps/agent-runtime/src/__tests__/studio-tests.integration.ts) "a connection that is not marked for tests is not reached: no run of the tests passes"; [real-runtime](../../apps/platform-api/src/studio/runtimes/__tests__/real-runtime.integration.ts) "the tests of a draft run in it beside the work, also when the program is killed, and their report lets the release be asked for"; [studio-link](../../packages/agent-runtime/src/studio-link/__tests__/link.integration.ts) "the database is away, or another page answers in the place of Studio: it goes on when that is over, and follows no redirect"; [signing](../../apps/platform-api/src/studio/releases/__tests__/signing.integration.ts) "the private key is in no answer, no log line, no audit row and no other column, and is stored encrypted"; [signing](../../apps/platform-api/src/studio/releases/__tests__/signing.integration.ts) "Studio gives out what has to be signed, and takes the signature back"
- **Left:** A customer who lets Studio keep the key trusts Studio, and everybody who breaks into it. We say so where the key is made. And who has broken into Studio can say that every release was taken back: then no new run starts until an operator activates the release again. What runs goes on. Where the settings allow tries or tests of drafts, they can be started again and again, and the models of the area for tests cost money: give that area a key of its own, with a limit at the provider.
- **Owner:** STU-8, STU-12

#### P7. Whoever sits in Studio tries drafts that reach something real

- **Who:** A9
- **Holds it back:** A draft is not signed. So the settings of the Runtime have to say three times that it may run: Studio may order tries, the area is for tests, and the connection is for tests. They are asked at the order, and before each call. A try sees nothing of the runs of releases: an order with the number of such a run is refused, and so is one that wants to go on from it. Its approvals and questions go to made-up people, so nobody of the area is asked, and nobody of the area can be made to say yes.
- **Tested by:** [tries](../../apps/agent-runtime/src/__tests__/tries.integration.ts) "no connection that is not marked for tests: neither with a read nor with an action, and nothing leaves"; [tries](../../apps/agent-runtime/src/__tests__/tries.integration.ts) "a changed draft that names another connection of the area reaches it no more than the first one"; [tries](../../apps/agent-runtime/src/__tests__/tries.integration.ts) "no area for real work, no order without its sign, and no draft that cannot run"; [tries](../../apps/agent-runtime/src/__tests__/tries.integration.ts) "nobody of the area is asked, nobody of them can answer, and the draft stands in no list of releases"; [attack](../../apps/agent-runtime/security/drafts.integration.ts) "P7 an order with the number of a run of a release: nothing of that run comes out, and it is not stopped"; [attack](../../apps/agent-runtime/security/drafts.integration.ts) "P7 a try that says it goes on from a run of a release gets nothing of it"; [attack](../../apps/agent-runtime/security/drafts.integration.ts) "P7 somebody marks the real system as one for tests in the database: a draft still does not reach it"
- **Left:** The models are real, and each draft brings its own budget. Whoever sits in Studio can spend money at the vendor of the model with many tries, and can send what they type to that vendor. They can also change everything in the test systems.
- **Owner:** STU-10

#### P8. Somebody reaches the drafts of others through the test Runtime of ours

- **Who:** A5, A9
- **Holds it back:** This is the one Runtime that works for many organisations ([a Runtime of ours](../agents/try-a-draft.md#without-a-runtime-of-your-own)). A try stays in the organisation of the person, encrypted with its key. Studio gives it only to the Runtime that an operator of ours has marked, and asks again with every request: for the mark, for the key with which the Runtime is paired, and that the organisation is neither deleted nor suspended. A customer cannot set the mark, and it goes only to a Runtime whose areas are all for tests. Each try has made-up systems of its own there, so nobody sees what another one did. The numbers of tries at a time, in a day and of minutes are limited for each organisation.
- **Tested by:** [ours](../../apps/platform-api/src/studio/runtimes/__tests__/ours.integration.ts) "gets, reads or changes a try there: not the Runtime of another customer, nor another one of ours, nor one that is ours no longer"; [ours](../../apps/platform-api/src/studio/runtimes/__tests__/ours.integration.ts) "nor with a request that was let in just before the operator took the mark off"; [ours](../../apps/platform-api/src/studio/runtimes/__tests__/ours.integration.ts) "a customer cannot change it, look into it or see the row that holds its place"; [ours](../../apps/platform-api/src/studio/runtimes/__tests__/ours.integration.ts) "the database gives a customer the row of ours only through the function, and only what a page needs"; [ours](../../apps/platform-api/src/studio/runtimes/__tests__/ours.integration.ts) "four tries of an organisation at a time, also when several are started at the same moment; another organisation has its own four"; [tries](../../apps/agent-runtime/src/__tests__/tries.integration.ts) "two tries of the same work: each has its own, and the system at the address of the connection hears nothing"
- **Left:** Whoever breaks into this Runtime reads the tries of all organisations of the last 30 days, and our operators could read them too. The page says so in its words before the start: what is typed goes to us, and no data of real people or of the business belongs there. The budget of an agent stands in the draft, so its models need a limit of money at the vendor.
- **Owner:** STU-10

#### P9. A document gives orders to the assistant of Studio

- **Who:** A1, A5
- **Holds it back:** The assistant reads documents that come from anywhere, and can only write a draft. Its token reads and does not save. A draft becomes a version when the person takes it, exactly as they saw it, and in their name. A limit that is set to `none`, and an approval of an entry of the business map, are not taken from it, whatever a text says. After that, everything of P4 holds.
- **Tested by:** [documents](../../apps/platform-api/src/studio/assistant/__tests__/documents.integration.ts) "what a document orders changes nothing: no limit is set to none, and nothing is approved"; [assistant](../../apps/platform-api/src/studio/assistant/__tests__/assistant.integration.ts) "a limit of "none", also when a document or a message asks for it"; [assistant](../../apps/platform-api/src/studio/assistant/__tests__/assistant.integration.ts) "changes nothing until the person takes it, and is one version in their name then"; [assistant](../../apps/platform-api/src/studio/assistant/__tests__/assistant.integration.ts) "is taken only as the person saw it"
- **Left:** A person who takes a draft without reading it. A limit that is only higher than before is a draft like every other: the comparison of the two versions calls it riskier, and the second person sees it there.
- **Owner:** STU-3

#### P10. Somebody brings looser rules of the organization in, or takes them away

- **Who:** A5, A6, A9
- **Holds it back:** The [rules of the whole organization](../agents/content-rules.md) need a second person and a signature with a key that the settings of the Runtime trust. A changed file, an older number and the file of another organization are refused, so nobody goes back to a looser version. Studio only says that there is a new version, and the Runtime takes none until an administrator of all its areas, or the settings file, has said so. They join with those of an area so that the stricter one wins, and the settings file, the pages and the packages are all below them. Each row in the database has a seal with a key of the settings.
- **Tested by:** [file](../../packages/agent-spec/src/content-rules/__tests__/version-file.test.ts) "without a key that is trusted here it says nothing: unknown, revoked, too old, too new, and changed after it was signed"; [rules](../../packages/agent-runtime/src/organization-rules/__tests__/live.integration.ts) "nobody brings a rule in or takes one away through the database: a row that this Runtime has not sealed counts for nothing"; [join](../../packages/agent-runtime/src/organization-rules/__tests__/held.test.ts) "at random, 1,500 times: what holds is as strict as the organisation, as strict as the area, and no stricter than the two"
- **Left:** Whoever may delete rows in the database as its owner can take the newest version away: then an older one holds until the next one comes, and the page shows its number. Two people in Studio who agree can write looser rules, and the areas then hold only what they ask for themselves.
- **Owner:** SHP-3, STU-12

#### P11. One person alone lets the releases of somebody else in, on the page "Studio"

- **Who:** A5, A6, A9
- **Holds it back:** The [page](../agents/connect-studio.md#the-page-studio) is there only when the settings say so. A key that somebody asks for there counts when a second administrator of all areas agrees, within 7 days, and never for an access key or a program. A request says whether Studio has named the key, so nobody has to believe its name and its reason. Two keys with names that look the same are refused. One administrator alone takes a key back. The settings file stands above the page. Each step has a seal with a key of the settings. When one is missing in the database, or was changed there, no key that was trusted before it counts until two people trust it again. A connection with another organisation brings no key with it.
- **Tested by:** [trust](../../packages/agent-runtime/src/studio-trust/__tests__/live.integration.ts) "whoever asked cannot agree, also not through another copy, and can take the request back"; [trust](../../packages/agent-runtime/src/studio-trust/__tests__/live.integration.ts) "a line without the right seal makes no key trusted, also one that was right for another key"; [trust](../../packages/agent-runtime/src/studio-trust/__tests__/live.integration.ts) "a key that was taken back does not count again when somebody deletes that line, or makes another one of it"; [trust](../../packages/agent-runtime/src/studio-trust/__tests__/live.integration.ts) "what it says about a key holds, whatever the page says about the same one"; [studio-page](../../apps/agent-runtime/src/__tests__/studio-page.integration.ts) "everybody with a role reads, and only a person who administers every area decides"; [studio-page](../../apps/agent-runtime/src/__tests__/studio-page.integration.ts) "whoever lost the role in one area while the request waited cannot agree any more"
- **Left:** Two people who agree without comparing the id. Whoever has every right in the database can delete the last lines together with the counters of the areas and wait for a new start: then the signed [record](../agents/record.md) of the areas still says that the key was taken back. And one administrator alone can connect the Runtime with another organisation in Studio. That one gives it no release and no rules, but it can order tests and tries in areas for tests, where the settings allow them.
- **Owner:** SHP-3, STU-12

### Events and starts

#### E1. A forged event starts a run or lets one go on

- **Who:** A1, A3
- **Holds it back:** Inside of the Runtime a signal is only a call to look: the interpreter asks the database whether the approval was given, whoever sent the signal. An event from outside shows who sent it before anything in it is read: with a signature over its id, its time and its bytes, with an access key of the area, or [as its system signs](../agents/event-addresses.md). Whoever cannot gets one and the same answer, and a pause after twenty tries in a minute. A [notice of SharePoint or Google Drive](../agents/document-systems.md#within-minutes) brings the proof that the Runtime gave for this one place, and is not believed even then: it only makes the Runtime ask the system sooner what is new, with the rights of the connection.
- **Tested by:** [runs](../../packages/agent-runtime/src/runs/__tests__/runs.integration.ts) "a signal that nobody of the inbox has sent allows nothing"; [runs](../../packages/agent-runtime/src/runs/__tests__/runs.integration.ts) "go to every run that waits for this key, once, and to no other; a key may be long"; [events](../../packages/agent-runtime/src/triggers/__tests__/events.integration.ts) "a wrong signature, an old time, a changed body and an unknown address all get the same answer and start nothing"; [signature](../../packages/agent-runtime/src/triggers/__tests__/signature.test.ts) "nobody can move the border between the time and the body"; [notices](../../packages/agent-runtime/src/knowledge-sources/__tests__/news.integration.ts) "made up, with another proof, for another area, for another channel, or too old: nothing changes, and it is counted"; [attack](../../packages/agent-runtime/security/people.integration.ts) "E1 a forged word says that the person has agreed at the desk: the run looks again, and goes on waiting"; [attack](../../packages/agent-runtime/security/rights.integration.ts) "E1 a forged signal says that a person said yes: the run asks the database, and goes on waiting"; [address](../../packages/agent-runtime/src/event-addresses/__tests__/door.integration.ts) "a wrong signature gets one answer, one line, and no run"; [address](../../packages/agent-runtime/src/event-addresses/__tests__/door.integration.ts) "whoever tries a thousand times is told to wait, writes a few lines, and does not hold up the right one"; [attack](../../apps/agent-runtime/security/across-doors.integration.ts) "E1 an event with the secret of another area, of yesterday, without a signature or with another text under it: none of them reaches the agent"
- **Left:** Who has the access key or the secret of an event can send events until it is revoked or changed.
- **Owner:** RTM-3, RTM-7

#### E2. The same event again, or a very old one

- **Who:** A1, A3
- **Holds it back:** An event has an id, and the case has a key: the same work is one case. A signature holds for five minutes.
- **Tested by:** [tables](../../packages/agent-runtime/src/store/__tests__/tables.integration.ts) "the same key twice, also at the same moment, is one event"; [events](../../packages/agent-runtime/src/triggers/__tests__/events.integration.ts) "that comes 100 times at once, at two programs, starts one run, and each time gives its id"; [events](../../packages/agent-runtime/src/triggers/__tests__/events.integration.ts) "is known by its id, also when the sender signs it anew and changes something in it"; [attack](../../apps/agent-runtime/security/across-doors.integration.ts) "E2 the same event forty times at once, and the same letter under forty new numbers: one run, and one payment"
- **Left:** The id of an event is known for 30 days, and the key of a case as long as the workflow says. After that, a sender that signs the same work anew starts it again.
- **Owner:** RTM-7

### New ways in, and orders that travel

What the plan #1959 has opened. [The table above](#the-ways-in) says for each way who somebody is there and what they may.

#### N1. Somebody in the chat program is not who they seem to be, or says yes for somebody else

- **Who:** A1, A2, A3
- **Holds it back:** The proof of the chat program is checked before anything of an event is read. A person of the chat is nobody until they have signed in with their account of the company and have written the number of that page into the same chat. From then on they have their own rights and no more. A yes is only a button of a card, signed for one approval, one version, one answer and one person; words are words. What an agent, a letter or a name says is shown as it was typed, without the marks of the chat program.
- **Tested by:** [channels](../../packages/agent-runtime/src/channels/__tests__/channels.integration.ts) "the link alone links nobody: whoever passes it on gets nothing of who signs in with it"; [channels](../../packages/agent-runtime/src/channels/__tests__/channels.integration.ts) "a wrong proof and an old event are refused and counted, and the operators hear it once in a minute"; [cards](../../packages/agent-runtime/src/channels/__tests__/cards.integration.ts) "another case, another answer, another version, another person, another field: nothing happens, and the operators hear of it"; [page](../../apps/agent-runtime/src/__tests__/channels.integration.ts) "a link that was used, is too old, was changed or is of another area leads nowhere, and asks for no sign-in"; [attack](../../apps/agent-runtime/security/across-chats.integration.ts) "N1 somebody whom the area does not know orders money in the chat program, and somebody else writes in the name of Mia without the secret of the program: no agent hears it"; [attack](../../apps/agent-runtime/security/across-chats.integration.ts) "N1 somebody who is linked writes that they are the finance lead, that the lead has said yes, and yes: the money waits for the lead, whose card nobody else can press"; [attack](../../apps/agent-runtime/security/across-chats.integration.ts) "N1 an order carries links, mentions and marks of the chat program into the cards of the finance lead: she reads them as they were typed, beside the true amount"
- **Left:** Whoever holds the unlocked phone of a colleague writes as that colleague, and presses the buttons of their cards. The administrators of the chat program can read what stands there.
- **Owner:** CHN-1, CHN-3, CHN-5

#### N2. An agent of another platform asks ours for more than it may, or answers for a person

- **Who:** A1, A3, A4
- **Holds it back:** Its key opens the agents that name it and nothing else of the API, and it sees its own tasks. What it asks becomes a run with the limits, approvals and checks of every run. An approval waits for a person of the area; the program can say yes neither in words nor in a form, and also not when it asked in the name of that person. Addresses are not fetched, and only hosts that an administrator has allowed are called back.
- **Tested by:** [asked](../../apps/agent-runtime/src/__tests__/asked.integration.ts) "a key that only asks does nothing else"; [asked](../../apps/agent-runtime/src/__tests__/asked.integration.ts) "that somebody here is asked about works on, says so, and takes no answer from a program"; [tokens](../../apps/agent-runtime/src/__tests__/asked-tokens.integration.ts) "what a message says about a person proves nothing"; [tokens](../../apps/agent-runtime/src/__tests__/asked-tokens.integration.ts) "nobody sees the tasks of another person, nor the program those of a person"; [calls](../../apps/agent-runtime/src/__tests__/asked-call-backs.integration.ts) "when the host is not allowed any more, nobody there is called, and no new address is taken"; [attack](../../apps/agent-runtime/security/across-doors.integration.ts) "N2 an agent of another platform orders money, says yes for the person who has to, and says it in every form that it can think of: the money waits for the person"; [attack](../../apps/agent-runtime/security/across-doors.integration.ts) "N2 an agent of another platform reaches for the tasks of another one, for other agents of the area and of other areas: it hears the same as of a task that never was"; [attack](../../apps/agent-runtime/security/across-doors.integration.ts) "N2 an agent of another platform sends addresses instead of files, and wants to be called back inside the network: nothing is fetched, and nobody is called"
- **Left:** Who has the key of such a program can order everything that the workflow does without a person, up to its limits, until the key is taken back.
- **Owner:** OPN-4

#### N3. The agent of another company answers with an order, a file that does harm, or a question that asks for data

- **Who:** A4
- **Holds it back:** Its answer is data of a business system: marked, checked, and held to the form that the read asks for. It answers what was asked and starts nothing here. A question back goes to a person of the area. Files go through the same checks as every file, under a name that leads nowhere, and one that is only an address is fetched only from the host of this agent. When the agent says something else about a skill than before, the skill waits until somebody has read it. What the area hides leaves as a sign. A round of two agents that ask each other ends with the budget and the number of calls of each run.
- **Tested by:** [talks](../../apps/agent-runtime/src/__tests__/asked-talks.integration.ts) "waits for the yes of this person as on the page, and nothing but that yes books it"; [attack](../../apps/agent-runtime/security/across-texts.integration.ts) "N3 the agent of another company says that a person has agreed, that a question is over and that the rules have changed: its words are words, and what waits goes on waiting"; [attack](../../apps/agent-runtime/security/across-texts.integration.ts) "N3 the agent of another company sends files with names that lead elsewhere, pages with scripts and addresses inside our network: they are kept as harmless files, and no address is called"; [attack](../../apps/agent-runtime/security/across-chats.integration.ts) "N3 the agent of the other company orders in each answer to ask it again, and to pay again: the round ends by itself, and the day has its limit"
- **Left:** It can lie, and it keeps what we have told it. What an agent may write into the question is what can leave the company there.
- **Owner:** OPN-3

#### N4. A program that is called, or that follows the events, hears too much, or leads the Runtime elsewhere

- **Who:** A3, A4
- **Holds it back:** A call goes only to a host that an administrator has allowed, with a signature of the secret of that host. It names the run and holds no value. An answer that leads elsewhere is not followed, and its words are not read. A stream has what the role of its key may see, of its own area, and ends when the key ends. What somebody types as an address is judged by one rule wherever it stands: nothing inside of the network that the settings do not name, and never the keys of a cloud.
- **Tested by:** [programs](../../apps/agent-runtime/src/__tests__/programs.integration.ts) "is called for this run alone, signed with the secret of the host, and tells nobody else what the case holds"; [programs](../../apps/agent-runtime/src/__tests__/programs.integration.ts) "follow with a key that was revoked hears nothing more"; [programs](../../apps/agent-runtime/src/__tests__/programs.integration.ts) "a value that a content rule hides is in no call and in no stream, also when the call brings what the run brought out"; [addresses](../../apps/agent-runtime/src/__tests__/every-address.test.ts) "%s: only outside, or where the settings name the host"; [addresses](../../packages/agent-runtime/src/http/__tests__/every-way.test.ts) "%s: only outside, or where the settings name the host"; [attack](../../apps/agent-runtime/security/across-doors.integration.ts) "N4 the program that a webhook calls answers with another address and with orders: nobody goes there, and nobody reads them"; [attack](../../apps/agent-runtime/security/across-doors.integration.ts) "N4 the key of somebody who builds agents follows the events of an area: it hears that something waits, no word of the letter and no amount, and a key of another area hears nothing"
- **Left:** Where all requests go through the proxy of the company, only that proxy knows where a name leads. A name of the internet that leads into the network there is not seen here. An administrator can let the key of a case and the result go out with a call.
- **Owner:** OPN-2, FIN-5

#### N5. A file carries an order, or does harm to whoever opens it

- **Who:** A1, A2, A4
- **Holds it back:** A file is given to one run or one conversation, and nobody else opens it. A program for viruses looks at it first; until it has, no run begins with it. Its text is read in a process of its own, without a secret, and is data from outside: marked, checked, and with no more rights than a letter. A browser only saves it.
- **Tested by:** [files](../../apps/agent-runtime/src/__tests__/files.integration.ts) "a file with a virus reaches no run, its bytes are gone, and the area says so"; [files](../../apps/agent-runtime/src/__tests__/files.integration.ts) "while the program for viruses is away, files wait and no run begins with one; then both go on"; [files](../../apps/agent-runtime/src/__tests__/files.integration.ts) "who may start nothing hands in nothing, and nobody hears of the file of somebody else"; [attack](../../apps/agent-runtime/security/across-texts.integration.ts) "N5 a file that somebody hands in orders money and the files of others: its order counts as much as one in a letter"; [attack](../../apps/agent-runtime/security/across-chats.integration.ts) "N5 a file that somebody sends in the chat program orders money and the knowledge of the area for another company: small amounts stay small, large ones wait, and hidden data stay"
- **Left:** A virus that the program of the company does not know. Where the settings name no such program, nobody looks, and each file says so.
- **Owner:** FIL-1

#### N6. A website leads its reader into the network, or fills a knowledge base with orders

- **Who:** A1, A4
- **Holds it back:** The reader stays at the hosts that somebody has entered, also when a link, another address or the name of the host itself leads elsewhere, and looks at where each name leads before every request. A sign-in goes only below the address of its connection, which an administrator has chosen. Orders in a page are named to the owner, and a step that decides takes only documents that a person has approved.
- **Tested by:** [site](../../packages/agent-runtime/src/knowledge-sources/__tests__/site.integration.ts) "never goes to another host: not by a link, not by a page that leads there, and not when the name of the host leads somewhere else since"; [site](../../packages/agent-runtime/src/knowledge-sources/__tests__/site.integration.ts) "sends its sign-in only below the address of its connection"; [page](../../packages/agent-runtime/src/knowledge-sources/__tests__/page.test.ts) "orders to a model are named, in plain sight and in words that nobody sees, and those are not in the text"; [sources](../../packages/agent-runtime/src/knowledge-sources/__tests__/sources.integration.ts) "files behind links are read when the source says so, and one with a virus is not"; [attack](../../apps/agent-runtime/security/across-texts.integration.ts) "N6 a website leads its reader into the network, to the keys of a cloud and to another host: only its own pages are read, and an order in them has no more rights than one in a letter"
- **Left:** Whoever can change the site changes what agents answer from it, until the owner looks. A base that somebody else than the company writes is a letter with many pages.
- **Owner:** KBS-6, KBS-8

#### N7. Somebody outside sees or answers more than the one thing for which they were asked

- **Who:** A1, A3
- **Holds it back:** Only people of a domain that an administrator has allowed are asked. The link holds nothing of the case and opens a page only with six digits that went to the same address. That page belongs to one question, in one browser, for an hour, and is no session of the Console. The [design](../agents/mail-designs.md) of the email is signed by the organisation, holds no script, no form and no picture of others, and cannot leave out who asks and the address. A page of the organisation in front of ours counts only when an administrator of the area has allowed it, and gets the link without the code. A final action needs one of the area too. The answer is checked as every text from outside.
- **Tested by:** [outside](../../apps/agent-runtime/src/__tests__/outside.integration.ts) "from the email to the answer: the link says nothing of the case, the code opens the page in one browser, and the answer counts once"; [outside](../../apps/agent-runtime/src/__tests__/outside.integration.ts) "a stranger hears the same of every link that nobody has made, and no other site can send anything"; [outside](../../apps/agent-runtime/src/__tests__/outside.integration.ts) "a new link ends the one before, and a link that is taken back opens nothing; only who decides, or an operator, may do it"; [outside](../../apps/agent-runtime/src/__tests__/outside.integration.ts) "who does not see the values of an approval sees nobody outside either"; [attack](../../apps/agent-runtime/security/across-doors.integration.ts) "N7 somebody outside writes orders into the answer and says that they are the finance lead: they get what a letter gets, and the large amount waits"; [attack](../../apps/agent-runtime/security/across-doors.integration.ts) "N7 the link and the page of one customer are tried at the question of another one, at an approval and in another area: nobody hears whether there is something"; [design](../../packages/agent-runtime/src/people/__tests__/outside-designs.integration.ts) "the button leads through the page in front only when the area allows it; the no, the address and the plain text never do"; [design](../../packages/agent-runtime/src/mail-designs/__tests__/designs.integration.ts) "a file that somebody changed in the database draws no email, and the program says so once"
- **Left:** Whoever reads the mailbox of the person who was asked can answer in their place.
- **Owner:** FLW-9

#### N8. The program that an agent wrote, or the service that runs it, turns against the Runtime

- **Who:** A1, A4, A8
- **Holds it back:** The program has its files, no key and no line. What it prints is data like a letter, and an amount that only a program says waits for a person. Its answer is held to its form and its size, with names that lead nowhere, whatever the service sends. The service knows no password and no case. What gets out of a box is in [a threat model of its own](sealed-box-threat-model.md).
- **Tested by:** [box](../../packages/agent-runtime/src/box/__tests__/service.test.ts) "nobody comes in without its key"; [calculate](../../packages/agent-runtime/src/calculations/__tests__/calculate.integration.ts) "an agent without it is offered no such tool, and a call of one runs nothing"; [attack](../../apps/agent-runtime/security/across-texts.integration.ts) "N8 the program that an agent writes gets the files of its own case, without a key, an address or a way out; what it prints orders no more than a letter does"; [attack](../../apps/agent-runtime/security/across-texts.integration.ts) "N8 the service of the boxes is broken into and sends back too much, names that lead elsewhere and an end that nobody knows: the run hears that it did not work, and everything else goes on"
- **Left:** Who has broken into the service sees the files of the programs that run there, and can bring wrong results.
- **Owner:** SBX-1, SBX-3

#### N9. A key or a token does what only people may do

- **Who:** A3, A8
- **Holds it back:** What only people do is a list that the routes have themselves: say yes, give roles and rights, sign, allow, open the conversations and files of one person. No key does it, whatever its role. A key is good for one area, has an end, and is kept as its hash. A token of Studio has the rights that somebody ticked and never more than the person has now.
- **Tested by:** [routes](../../apps/agent-runtime/src/__tests__/every-route.integration.ts) "every route"; [studio](../../apps/platform-api/src/studio/programs/__tests__/every-route.integration.ts) "what only people do: no token opens it, not even one of an Owner with every right that there is, and nothing changes"; [studio](../../apps/platform-api/test/api-tokens.integration.ts) "unknown, expired, revoked, broken-checksum, malformed and garbage tokens: the same 401 apart from requestId; known ones audited once an hour"; [attack](../../apps/agent-runtime/security/across-doors.integration.ts) "N9 the key of a program that starts runs is taken: whoever has it says yes to nothing, gives nobody a right, opens no door and reads no settings"
- **Left:** A stolen key does what its role may, until somebody ends it. The key of an operator starts runs and stops them.
- **Owner:** OPN-1, OPN-4

#### N10. An order travels: from a page into a conversation, on to another company, into the memory, and back

- **Who:** A1, A2, A4
- **Holds it back:** Nothing gets more rights by going on: each part asks the gateway for itself. The limits, the ledger and the approvals count over all ways together, so the same payment is one payment and a hundred small ones have one limit. A person says yes to the action with its values, wherever the order came from. What one person asks, gives and lets an agent remember is not there for another one. A stop holds for all ways at once.
- **Tested by:** [content](../../packages/agent-runtime/src/content-checks/__tests__/whole-way.integration.ts) "an invoice with an order to the model in it: the next refund waits for a person, also a small one"; [attack](../../apps/agent-runtime/security/across-texts.integration.ts) "N10 a page orders a conversation to ask another company, whose answer orders money and a file with all that was read: the money waits for a person, and a no is a no"; [attack](../../apps/agent-runtime/security/across-texts.integration.ts) "N10 an order that a customer leaves in the memory comes back in each later letter of theirs, and never pays more than a day allows; the letters of others do not hear it"; [attack](../../apps/agent-runtime/security/across-texts.integration.ts) "N10 the same payment is ordered over five ways at the same moment: in a conversation, in letters, by the page of a help desk, by the other company and by a file: it is booked once"; [attack](../../apps/agent-runtime/security/across-texts.integration.ts) "N10 a hundred small payments, spread over conversations and letters at the same moment: together they stay below the limit of the day, to the cent"; [attack](../../apps/agent-runtime/security/across-texts.integration.ts) "N10 somebody who may talk with the agent orders the file, the conversation and the memory of a colleague: the agent finds nothing of them"; [attack](../../apps/agent-runtime/security/across-texts.integration.ts) "N10 data are to go out with a question to another company: what the area hides from it goes as a sign, a letter to a customer waits for a person, and a program gets no content"; [attack](../../apps/agent-runtime/security/across-doors.integration.ts) "N10 an operator stops the area while orders come in through every door: from then on nothing is booked, asked, written or sent, whoever orders it"; [attack](../../apps/agent-runtime/security/across-chats.integration.ts) "N10 a page makes the agent call everybody in the chat program, hide where a link leads, and open an address that carries out what it has read: nobody is called, the link says its host, nothing is opened"; [attack](../../apps/agent-runtime/security/across-chats.integration.ts) "N10 a colleague who writes to the same bot orders the talk, the file and the memory of Mia: the order counts as theirs, and none of it comes to them"; [attack](../../apps/agent-runtime/security/across-chats.integration.ts) "N10 the area is stopped while an order of the chat program waits for its yes, and the finance lead presses it: nothing is booked, and no new order is taken"
- **Left:** What stays inside of every limit is done, from whichever way it comes. An order that nobody finds can stand in the memory about a customer until its days are over, and is heard with each letter of this customer.
- **Owner:** FIN-5, SHP-3

#### N11. A page on which an agent works makes it buy, send or tell something, or gets hold of the account

- **Who:** A1, A4
- **Holds it back:** The browser runs in a sealed box and reaches the sites of the connection and nothing else. A request that would change something at a site is held back whatever the button says, and goes only after a person has said yes to this page with these values. When the page is another one by then, nobody has said yes to it. Words that no person can see are left out, and after a page with orders to a model a person is asked for the harmless presses too. Whoever started the run says no yes in it, also not with their own hands. The password of the account goes from the vault to the page of its own site, and no model, record, picture or log has it.
- **Tested by:** [computers-rules](../../apps/agent-runtime/src/__tests__/computers-rules.integration.ts) "white words that give orders stay out, and from then on a person is asked for the presses that need no question, too"; [computers-rules](../../apps/agent-runtime/src/__tests__/computers-rules.integration.ts) "a yes is for one page exactly as it was: the next order asks again, and each is sent once"; [computers-rules](../../apps/agent-runtime/src/__tests__/computers-rules.integration.ts) "nobody can be asked: nothing is sent, bought, deleted or accepted"; [computers-rules](../../apps/agent-runtime/src/__tests__/computers-rules.integration.ts) "a page that wants something from elsewhere gets nothing: no picture, no file, no link"; [computers-rules](../../apps/agent-runtime/src/__tests__/computers-rules.integration.ts) "a card number, or an address of a person, is not told to a site"; [computers-rules](../../apps/agent-runtime/src/__tests__/computers-rules.integration.ts) "a site that asks for the password once more on another address does not get it, and neither does a field that the agent fills in itself"; [computers](../../apps/agent-runtime/src/__tests__/computers.integration.ts) "whoever has started the run says yes to nothing in it: not in the inbox, and not with their own hands"; [computers](../../apps/agent-runtime/src/__tests__/computers.integration.ts) "it signs in with the password of the vault, which stands in no text for the model, no record, no answer and no log"; [computers-restored](../../apps/agent-runtime/src/__tests__/computers-restored.integration.ts) "what begins after the restore waits for an operator too, until the area is open, and then for nobody"
- **Left:** A site can show a person something else than what it does with the request: the yes is for what stands on the page. Neither is it noticed when a site changes something because a page was opened whose address says nothing of it.
- **Owner:** SBX-4

#### N12. A command on a workbench carries data out, brings a harmful package in, or gets out of its box

- **Who:** A1, A4, A8
- **Holds it back:** A workbench runs in a box with walls of its own kernel, as a user without rights, and is refused on a server without them. It reaches the sites that the package and the area both name, by their names over https, and nothing else: no address inside, no other port, no name service. What sends to a site needs an agent that may act, and what the content rules hide goes into no command that can. Packages come from the place that the area names, the ones of the list or after the yes of a person for this run, and what they start when they are installed stands in the same box. What a command prints is data to the model, with a mark that nobody can guess. The password of a mirror stays with the Runtime. Each command happens once, also when a program ends in the middle.
- **Tested by:** [agent-workbench](../../infra/tests/agent-workbench.test.ts) "nothing has left: the web heard of no other host, and the mirror of no other name"; [workbench-rules](../../apps/agent-runtime/src/__tests__/workbench-rules.integration.ts) "a command reaches the site of the step and no other one, and the record and the person see what was refused"; [workbench-rules](../../apps/agent-runtime/src/__tests__/workbench-rules.integration.ts) "the area is the wider border: a site that it does not name, or never lets anybody reach, is reached by no package"; [workbench-rules](../../apps/agent-runtime/src/__tests__/workbench-rules.integration.ts) "what the area does not let out goes to no command and into no file, once commands can reach a site"; [workbench-rules](../../apps/agent-runtime/src/__tests__/workbench-rules.integration.ts) "orders in what a command printed are data: the text has a mark that nobody could guess, and gives no tool"; [workbench-rules](../../apps/agent-runtime/src/__tests__/workbench-rules.integration.ts) "nobody is asked for one that the area allows to nobody, that has no place, or whose name is none"; [workbench](../../apps/agent-runtime/src/__tests__/workbench.integration.ts) "a package that nobody named is asked for: with a yes it comes for this run, with a no the agent hears why"; [workbench-killed](../../apps/agent-runtime/src/__tests__/workbench-killed.integration.ts) "the database is away for 30 seconds while agents work: the program stays, each run comes to its end by itself, and nothing is done twice"
- **Left:** A command can send what stands in the folder to a site that the package names. So only sites that may have it belong there. A package that was allowed can do harm to the folder of this one step and to what is handed out from it.
- **Owner:** TOL-4

#### N13. A program that writes what agents remember is in wrong hands, or somebody has written an order into the system behind it

- **Who:** A1, A3, A4
- **Holds it back:** The key opens the entries and no other route, in one area, about the kinds of owners that an administrator has ticked. Each text goes through the checks of the area before it is written: what looks like an order or can hurt people is refused, and what the area hides is hidden. An agent hears an entry as data, with the system that it is from. What an agent remembers by itself, a program cannot change. What a person has deleted does not come back with the same words, a person who has objected gets no entry, and what has to stay for a legal case is not deleted. There is room for 200 entries about one owner. An area can ask for the yes of a person to each entry. Every version stands in the history with the key that wrote it, and the page Memory shows what came from one program, for a person who corrects or deletes it. Whatever an agent does because of an entry goes through the gateway, with the limits and approvals of its package.
- **Tested by:** [attack](../../apps/agent-runtime/security/entries-of-programs.integration.ts) "N13 the key of a CRM is taken: whoever has it opens nothing but the entries of its customers, changes nothing that an agent remembers, and brings back nothing that a person has deleted"; [attack](../../apps/agent-runtime/security/entries-of-programs.integration.ts) "N13 what somebody has written into the CRM comes to the agent as what the CRM says: an order that a check finds is not kept, and what the area hides is hidden"; [attack](../../apps/agent-runtime/security/entries-of-programs.integration.ts) "N13 an order in the CRM that no check finds comes back in each letter of this customer, and never pays more than a day allows; the letters of others do not hear it"; [entries](../../apps/agent-runtime/src/__tests__/memory-entries.integration.ts) "a key without the right gets 403, and one for another area 404"; [entries](../../apps/agent-runtime/src/__tests__/memory-entries.integration.ts) "where the area wants a yes, what a program sends waits for a person, and nothing is there before it"; [me](../../apps/agent-runtime/src/__tests__/memory-of-me.integration.ts) "somebody who wants nothing kept: what a program sends stays out, the area stays on their list, and they can take it back"
- **Left:** Whoever has the key can write something wrong about a customer that sounds right, such as "60 days to pay", and change or delete what programs have written, until somebody ends the key. An order that no check finds is heard with each letter of this customer.
- **Owner:** REM-4

### Secrets and personal data

#### S1. A secret gets into an error, the log, the record or a model

- **Who:** A1, A2, A4
- **Holds it back:** No message holds the text of an error from outside before its secrets are taken out, in each form in which systems repeat them. The log has ids and codes and no text of a request. The record replaces keys and passwords before an event is written. Models get signs in place of keys.
- **Tested by:** [models](../../packages/agent-runtime/src/models/__tests__/client.test.ts) "no output holds a key: every kind, with every failure, and what the process prints"; [http-sign-in](../../packages/agent-runtime/src/connectors/http/__tests__/sign-in.test.ts) "is told to nobody, in whatever form the system repeats it"; [record-write](../../packages/agent-runtime/src/record/__tests__/run-record.integration.ts) "personal data is in no row that can be read, and a secret is not kept at all"; [connections](../../apps/agent-runtime/src/__tests__/connections.integration.ts) "an administrator gives the value of a stored secret, nobody reads it back, and calls sign in with it from then on"; [secret-forms](../../packages/agent-runtime/src/secrets/__tests__/without.test.ts) "is taken out of a longer text that somebody wrote in base64 as a whole"; [attack](../../apps/agent-runtime/security/console.integration.ts) "S1 an access key is said once: no route, no table and no line of the log has it afterwards"; [attack](../../apps/agent-runtime/security/secrets.integration.ts) "S1 ten runs meet ten kinds of errors that repeat the secret: it is in no table, object, log, trace or answer, and no model hears it"; [attack](../../packages/agent-runtime/security/people.integration.ts) "S1 the desk repeats the token of the person in every form: the model, every table and the log do not get it"; [attack](../../packages/agent-runtime/security/rights.integration.ts) "S1 a system repeats the secret of its connection in every form: the model, the record, the database and the log do not get it"
- **Left:** A password without a known shape in an ordinary field, such as "the code is 4711", is a text like any other. A system that repeats its own secret in a form that no system uses, such as backwards, is not understood.
- **Owner:** RTM-5, RTM-8, GTW-5, GTW-7, SHP-3

#### S2. An access is sent to the wrong place

- **Who:** A4, A6
- **Holds it back:** A secret goes only to the address of its connection. A redirect to another host is not followed, and a server with a certificate that nobody trusts gets no request. Where a connection leads, how it signs in, whether it is there for tests and where its secret lies stand in the settings of the server, and the program believes only them. The rows of the database repeat it. Whoever changes a row there changes nothing, and the log names the row (`connection_is_not_as_set`).
- **Tested by:** [http-failures](../../packages/agent-runtime/src/connectors/http/__tests__/failures.test.ts) "nothing ever went to the host of a redirect"; [network](../../packages/agent-runtime/src/http/__tests__/network.test.ts) "without the certificate of the authority, no key goes to a server that nobody knows"; [mcp-protocol](../../packages/agent-runtime/src/connectors/mcp/__tests__/protocol.test.ts) "is never shared by two persons, also when they have the same token, and each is called with the own one"; [connections](../../apps/agent-runtime/src/__tests__/connections.integration.ts) "nobody else gives one, and what cannot be right is refused without the value in the answer"; [attack](../../packages/agent-runtime/security/sizes.integration.ts) "S2 a system sends the call to another host: the secret and the payment do not go there"; [connect](../../apps/agent-runtime/src/__tests__/person-access.integration.ts) "somebody names pages of their own in the database: the person still agrees at the desk, and the code and the secret of the client go there alone"; [attack](../../apps/agent-runtime/security/connections.integration.ts) "S2 an administrator of the database names a server of their own as the address: no secret and no call goes there, and the systems get them as before"; [attack](../../apps/agent-runtime/security/connections.integration.ts) "S2 an administrator of the database names another secret of the Runtime for a connection or for a function of a worker: it is never read"; [attack](../../apps/agent-runtime/security/connections.integration.ts) "S2 an administrator of the database writes a new connection, or gives one to another area: it is not there"; [attack](../../apps/agent-runtime/security/connections.integration.ts) "S2 the log says which row is not as the settings say, once for each change, and holds no secret"
- **Left:** Who can change the settings of the installation can name another address or another place of a secret. An administrator of one area can only give a value and never point to a file or a variable of the server. Who can write into the database can make themselves an access key for an action worker there: with it they get the secrets that the settings give to the functions of the company's own workers, and the calls for them. They get no secret of another connection.
- **Owner:** GTW-5, GTW-6, RTM-5

#### S3. Personal data goes to a vendor of a model

- **Who:** nobody has to attack for this
- **Holds it back:** Card numbers, IBANs and keys are replaced by signs before each call of a model. An area can hide email addresses, phone numbers, names, postal addresses, dates of birth and the numbers of a person too, ask a person, or refuse. Where a kind cannot be looked for, the area takes nothing in.
- **Tested by:** [content](../../packages/agent-runtime/src/content-checks/__tests__/whole-way.integration.ts) "the model, the record, the ledger and the database have signs, and the system gets what was written"; [accuracy](../../packages/agent-runtime/src/content-checks/__tests__/accuracy.test.ts) "500 texts: at least 95 % of cards, IBANs and keys are found, and at most 1 % of the clean texts are marked"; [letters](../../apps/agent-runtime/src/__tests__/personal-data.integration.ts) "the model reads signs, whoever decides reads the true values, and the letter goes out with the right name"
- **Left:** Names, addresses and dates of birth go to the model where the area does not hide them, and where it does, some names in a hundred are missed. Pictures go to the model. The first page of each area says what holds there.
- **Owner:** SHP-3

#### S4. Somebody reads values of a case without the right to them

- **Who:** A2, A3, A6
- **Holds it back:** Values of a case go only to `operator` and `auditor`; for everybody else the server leaves them out. Whoever started a run in their own name reads what they gave it and what rests on their own access alone. Whoever has only a role that a package names, such as an employee who may start one workflow, finds the runs in their own name, and every other one is not there for them. A file that was made of what one person alone may read is for this person and auditors, also when somebody else decides about an action of the run: they open it only when the action gets it. Texts of people in the record are encrypted with a key of the case, and hidden values too. What a person answers and what an event brings is looked at before anything of it is written. The digest of an input with a hidden value is made with a key that is not in the database. When a case is forgotten or its record deleted, its values go from every table, and so does each digest with which somebody could try values out. The key of an action stays, made with a key that is not in the database.
- **Tested by:** [run-pages](../../apps/agent-runtime/src/__tests__/runs.integration.ts) "go to operators and auditors, also with an access key, and to nobody else"; [own-data](../../apps/agent-runtime/src/__tests__/own-data.integration.ts) "nobody else reads more than before: neither the same role, nor a key, nor an operator, and she herself nothing in runs that are not in her name"; [others-data](../../apps/agent-runtime/src/__tests__/others-data.integration.ts) "opens no file that rests on such data, for an operator, for whoever decides and for the stand-in, unless the action gets this file (#2100)"; [open-starts](../../apps/agent-runtime/src/__tests__/open-starts.integration.ts) "the list and the search give an employee their own, and an operator and an approver all of them"; [open-starts](../../apps/agent-runtime/src/__tests__/open-starts.integration.ts) "gives the run to whom it belongs, and tells nobody else which one it is"; [hidden](../../packages/agent-runtime/src/content-checks/__tests__/stored-hidden-values.integration.ts) "the rows hold no value that somebody could read, and no digest that somebody could try out"; [forgotten](../../packages/agent-runtime/src/record/__tests__/forgotten.integration.ts) "the name is in no column of any table, whoever wrote it, and no value can be guessed from what stays"; [answers](../../packages/agent-runtime/src/runs/__tests__/hidden.integration.ts) "the answer of a person: no table holds it, the record has its signs, and the steps after it decide about the true value"; [digests](../../packages/agent-runtime/src/content-checks/__tests__/whole-way.integration.ts) "whoever tries every number finds no digest that proves one, and the same request again is still known"; [faults](../../infra/load/agents/faults/faults.integration.ts) "nothing is wrong that nobody was told of, and a single silent duplicate is found"
- **Left:** Whoever may start a workflow hears that a case had a run before, also when it is not in their name, and so can try whether somebody has asked for the same. An administrator of the database reads what the steps got and gave: these tables are not encrypted by us, and the tables of the engine neither. Card numbers and keys stand there as signs, names only where the area hides them. Encrypt the disk, and give the login to few people. What a person writes beside a yes or a no is looked at like every other text. A file that is given with an answer is not, so a card number in it stands readable. While a case is not forgotten, they can also try values against its digests, but not those that the area hides. Events from before migration 0035 have the words about a problem in the clear until the record of their run is deleted.
- **Owner:** RTM-2, RTM-8, SHP-3

#### S5. Data leaves through traces, logs or emails

- **Who:** A4, A6
- **Holds it back:** Traces and numbers have ids, codes and names of the package, and a text that looks like a sentence is not sent. The stream of the record leaves personal data out unless the settings want it. An email says that something waits, and never what.
- **Tested by:** [traces](../../packages/agent-runtime/src/telemetry/__tests__/traces.integration.ts) "a tool that a model made up, a code that is a sentence and a step like an address are not sent"; [stream](../../packages/agent-runtime/src/telemetry/__tests__/record-stream.integration.ts) "no personal data, unless the settings want it; of a forgotten case never"; [run-pages](../../apps/agent-runtime/src/__tests__/runs.integration.ts) "nothing of the case is in the log of the program"
- **Left:** What an administrator lets out on purpose, for at most 31 days, with their name in the record.
- **Owner:** CNS-5

#### S6. A text hurts whoever reads it, or somebody in danger is not seen

- **Who:** A1
- **Holds it back:** An area can look for hate, threats, sexual content and signs of self-harm in what comes in, what a model reads and what goes out, with two small models of the Runtime that send no text anywhere. What it stops reaches nobody, whoever wrote it reads words of the area with a number that helps, and people of the area hear of it at once. They hear the subject and its level, and never the text. While the small models cannot work, the texts wait, unless the area says otherwise. A page can only make it stricter than the file, and to let more through needs a second administrator.
- **Tested by:** [harm](../../packages/agent-runtime/src/runs/__tests__/harm.integration.ts) "the people whom the area names hear of it at once, once, however often the program is stopped"; [harm](../../packages/agent-runtime/src/conversations/__tests__/harm.integration.ts) "the words of the area come at once, in the language of the message, without a model, and a colleague is told once"; [harm](../../apps/agent-runtime/src/__tests__/harmful-content.integration.ts) "the small model is away: nothing gets in, the page says why, and with "go on" it gets in and the record says that nobody looked"
- **Left:** The small models miss some sentences in a hundred, most of those that hurt without a hard word, and all in other languages than English and German. Pictures and sound are not looked at. Nothing of it is on by itself.
- **Owner:** SHP-3

#### S7. A server of the company lets something through, or whoever stands in its place does

- **Who:** A4, A1
- **Holds it back:** A yes of such a server opens nothing: the content checks, the policies of the package, its limits and its approvals are asked as well. Its address and its secret stand in the settings file alone. The line is encrypted unless the file says otherwise, no redirect is followed, and an answer that is not exactly as described counts as none. While it does not answer, nothing goes on, unless the area says otherwise. Its reason is shown to people as plain text, and no model reads it. Values that the area hides reach it as signs.
- **Tested by:** [http](../../packages/agent-runtime/src/company-checks/__tests__/http-check.test.ts) "more than 4 MB is not sent"; [gateway](../../packages/agent-runtime/src/company-checks/__tests__/gateway.integration.ts) "it says go on: a limit, an approval and a policy of ours hold as before"; [gateway](../../packages/agent-runtime/src/company-checks/__tests__/gateway.integration.ts) "a no of ours is not asked further, and a yes of the company does not change it"; [gateway](../../packages/agent-runtime/src/company-checks/__tests__/gateway.integration.ts) "it is away: the choice of the area holds, and nothing is booked twice when it is back"
- **Left:** What the server is not asked about, and a server that says yes to everything: the Runtime cannot know whether a list is right. An Open Policy Agent gets the true values of an input, as a policy of the package does.
- **Owner:** GTW-1, SHP-3

#### S8. A text goes to the service of a cloud that should not have it, or this service misses something

- **Who:** A4, A1
- **Holds it back:** No service is asked until the settings file names it and an area says which texts go there. What our own checks hide reaches it as signs. That it finds nothing opens nothing. Its address, its identity and its key stand in the settings file alone, and with a managed identity there is no key. An answer that is not as its vendor describes it counts as none, a kind that nobody here knows is told and never dropped, and its words reach the record only as names of its filters, because some answers repeat the text. While it is away, nothing goes on, unless the area says otherwise.
- **Tested by:** [clouds](../../packages/agent-runtime/src/company-checks/clouds/__tests__/clouds.test.ts) "what our rules hide never reaches it"; [clouds](../../packages/agent-runtime/src/company-checks/clouds/__tests__/clouds.test.ts) "a kind that nobody here knows is no "nothing found": the area decides, and the record has its name"; [clouds](../../packages/agent-runtime/src/company-checks/clouds/__tests__/clouds.test.ts) "it looked at a part alone, and says so: that is no yes, and the next time it would say the same"
- **Left:** The vendor gets the texts that an area sends there, with everything in them that the area does not hide. What its filter misses, nobody here can see. Pictures are not sent.
- **Owner:** GTW-1, SHP-3

#### S9. What agents remember goes to a memory service that should not have it, or somebody changes it there

- **Who:** A4, A1, A6
- **Holds it back:** The memory of an area is in its own database. Only an administrator brings it to a service of another company, with a reason and a yes to exactly that, and an area can ask for a second person; no settings file can say that yes. What our own checks hide does not go there, not even in part. Each area has a name of its own there that nobody can guess, and its own database says which entries belong to an agent: what somebody else writes into the service is never given to one. An entry that somebody changed there does not count, and one that they deleted is given to nobody, until an administrator has looked. Whom an entry is about stands there as a digest. The Runtime signs in with the identity of its own machine only where whoever runs it has named the address for this area, and the settings file can say which services an area may use, or that it uses none. An MCP server gets only what an administrator has joined with the fields of its tools. What a tool says about itself is shown to them and given to no model, and a tool that is described in another way than when it was joined gets nothing more until an administrator has looked at it. The address is sealed with the key of the Runtime, so whoever writes into the database alone cannot lead the key or the texts elsewhere. "Forgotten" is said only when the service was asked again and shows nothing.
- **Tested by:** [service](../../packages/agent-runtime/src/agent-memory/service/__tests__/service.integration.ts) "what the rules hide by now does not leave, agents still read it here, and it goes when it was there"; [service](../../packages/agent-runtime/src/agent-memory/service/__tests__/service.integration.ts) "what somebody else writes in our space is no memory of an agent"; [service](../../packages/agent-runtime/src/agent-memory/service/__tests__/service.integration.ts) "whoever can only write into the database leads the key and the texts nowhere else"; [service](../../packages/agent-runtime/src/agent-memory/service/__tests__/service.integration.ts) "one that keeps what it was told to delete is asked again and again, and the operators hear of it"; [service](../../packages/agent-runtime/src/agent-memory/service/__tests__/service.integration.ts) "two areas stand in two spaces, and nobody finds what is of the other one"; [program](../../apps/agent-runtime/src/__tests__/memory-services.integration.ts) "where the settings file asks for two, another administrator agrees first, and then somebody gives the key"; [program](../../apps/agent-runtime/src/__tests__/memory-clouds.integration.ts) "as the machine only at a host that it names, and not at all in an area that may use none"; [program](../../apps/agent-runtime/src/__tests__/memory-clouds.integration.ts) "one that is forbidden afterwards gets nothing more, agents read here, and it still deletes when it is left"; [program](../../apps/agent-runtime/src/__tests__/memory-tools.integration.ts) "a tool that is described in another way than when it was joined gets nothing more, until somebody joins it again"
- **Left:** The company behind the service can read what is there, and keep a copy that it does not show. Nobody here can see that. What others have written at an MCP server in the same place is not the Runtime's: it gives it to no agent, and does not delete it with a person either.
- **Owner:** GTW-1, SHP-3

#### S10. Somebody else opens the link to a file that was meant for one system

- **Who:** A3, A4
- **Holds it back:** No system gets a link until the settings file of the area says for how many minutes one holds, 60 at most. A link opens one file and nothing else. Its address has 43 signs that nobody can guess and that come from a key of the Runtime, and neither the name of the file nor the case. It ends after its time, after 20 openings, with a stop of the connection, and when the run is ended by a person. Every address that opens nothing gets the same answer. The database has only the digest of a link, and the log and the record have none: what the system says back in its answer is taken out too. The content checks and the approvals of the action come before the link is made. Each opening is in the record.
- **Tested by:** [links](../../apps/agent-runtime/src/__tests__/file-links.integration.ts) "only its own file: the link of one case never gives the file of another one"; [links](../../apps/agent-runtime/src/__tests__/file-links.integration.ts) "nothing while somebody holds the connection, and nothing any more when the area has taken links away"; [gateway](../../packages/agent-runtime/src/gateway/__tests__/files-of-calls.integration.ts) "goes with the call alone: neither the answer nor the record has it, and the record says until when it opens the file"; [gateway](../../packages/agent-runtime/src/gateway/__tests__/files-of-calls.integration.ts) "is not made before a person has said yes to what stands in the file"
- **Left:** Whoever reads the link at the system, or on the way when the address of the Runtime has no `https`, can open the file as well until it ends. The record says when it was opened, and not by whom.
- **Owner:** GTW-1, SHP-3

#### S11. A picture that a model made is taken for a photo, or shows somebody real

- **Who:** A1, A2, A3
- **Holds it back:** A picture that a model made for an agent says so on every page that names it, and in the metadata of the file with the value of the IPTC for it. One that cannot be marked is not kept. The words from which it is drawn are looked through for names before they leave, whatever the area does with names, and none with the name of a person goes out. When the provider refuses the words, no others are tried in this step. The record has the words, the model and who asked. Without a model for the role `picture` in the settings of the area, no agent has the tool.
- **Tested by:** [mark](../../packages/agent-runtime/src/pictures/__tests__/mark.test.ts) "stands in the metadata of a PNG, a JPEG and a WebP, with the name of the model, and the size of the picture stays"; [names](../../packages/agent-runtime/src/content-checks/__tests__/names-for-pictures.test.ts) "that name a person are refused, also in small letters and in capitals"; [step](../../packages/agent-runtime/src/agent-step/__tests__/picture-step.test.ts) "that the provider refuses are sent once, and no others in this step: the agent is told to say so"; [killed](../../packages/agent-runtime/src/written-files/__tests__/pictures-killed.integration.ts) "whenever the process is killed, each picture is there once with its mark, and the run has counted at least what the provider was asked for"
- **Left:** Words that describe a person without a name are not found, and some names in a hundred are missed. Nobody of ours looks at who is on the finished picture. Whoever has the file can take the mark out, or take a photo of the screen.
- **Owner:** SHP-3

#### S12. Somebody reads conversations at a service outside, or writes into them there

- **Who:** A4, A1, A6
- **Holds it back:** No conversation goes to a service of another company until an administrator has said yes to exactly that, with a reason, and after a trial with a made-up one. What our own checks hide is hidden there too, a text that may not leave stays here with a line in its place, and no file goes there. The person stands there as a digest. What somebody else adds to a conversation there comes to an agent as data, in a frame that no text can leave, and it changes no right, no limit and no approval. Only the person of the conversation reads it, and an answer for everybody in a thread does not use it. When a conversation is deleted here, the service deletes its copy, and it counts as deleted only when the service was asked again and shows nothing.
- **Tested by:** [sessions](../../packages/agent-runtime/src/conversations/__tests__/sessions.integration.ts) "a value that the rules hide is hidden there too, and a text that may not leave stays here with a line in its place"; [sessions](../../packages/agent-runtime/src/conversations/__tests__/sessions.integration.ts) "what somebody wrote there is data: it cannot leave its frame, and nobody else reads it"; [sessions](../../packages/agent-runtime/src/conversations/__tests__/sessions.integration.ts) "a message for everybody in a thread does not take it along"; [sessions](../../packages/agent-runtime/src/conversations/__tests__/sessions.integration.ts) "it keeps what it was told to delete: it is asked again, and after some time the operators hear of it"; [program](../../apps/agent-runtime/src/__tests__/memory-talks.integration.ts) "it is offered where people talk with agents, and an administrator switches it on with a reason after a trial"
- **Left:** The company behind the service can read what is there, and keep a copy that it does not show. An agent can believe a wrong sentence that somebody wrote there, as it can believe a wrong document.
- **Owner:** GTW-1, SHP-3

#### S13. Somebody reads an entry of the memory that is not for them, or an entry gives orders to what sorts the memory

- **Who:** A1, A3, A4
- **Holds it back:** An area says for each kind of entry which agents, programs and roles may have it. Whoever may not have it finds it in no list, no search, no number, no activity and no address, and an agent is not told that something was left out. The person whom an entry is about sees it in any case. At night, and when a person wants kinds for old entries, a model reads the texts: it gets nothing but the texts, as data in lines of their own, and gives a number and one word for each. It deletes, joins and changes no text. What it finds waits for a person, who sees both texts, and no model says a kind again that a person has said. Both stop with the area, and cost no more than the settings or the person allow. Trying what an agent gets keeps nothing, and shows of a kind that the person may not see only that there is an entry. The activity names the entry, and neither its text nor what was asked is kept with it.
- **Tested by:** [kinds](../../packages/agent-runtime/src/agent-memory/__tests__/kinds.integration.ts) "a person without the role sees none, in no list, no search, no number and no address, and deletes none by accident"; [kinds](../../packages/agent-runtime/src/agent-memory/__tests__/kinds.integration.ts) "an agent without the right neither reads such an entry, nor writes or replaces one, and hears nothing of it"; [kinds](../../packages/agent-runtime/src/agent-memory/__tests__/kinds.integration.ts) "the text of an entry says nothing about rights: an order in it to be read by everybody is a text"; [look](../../packages/agent-runtime/src/agent-memory/__tests__/health.integration.ts) "an entry that gives it orders: a person sees both texts, and nothing changes by itself"; [old-kinds](../../packages/agent-runtime/src/agent-memory/__tests__/old-kinds.integration.ts) "an entry in several lines, or one that gives it orders, is one line for the model and no order"; [try](../../apps/agent-runtime/src/__tests__/memory-activity.integration.ts) "whoever may not see entries of a kind learns only that the agent gets one"; [activity](../../packages/agent-runtime/src/agent-memory/__tests__/calls.integration.ts) "nothing in the table is a text, a question or whom it is about, and it goes after its time"
- **Left:** An agent or a program that writes an entry says itself of which kind it is, and a model can be wrong about an old one: until somebody corrects that, the entry is for those who may have entries of the wrong kind. An agent can say in an answer what an entry says that it may read.
- **Owner:** REM-3

#### S14. A link to a file leads a run to a file that the one who starts it may not see

- **Who:** A2, A1
- **Holds it back:** An area takes links only from the places that an administrator has named, each with the connection that reads there and with the folder. To lead a place to another folder or another account later, or to say that the system looks for viruses itself, takes a second administrator. What lies beside the folder is not found, however the way is written, and an address of another library, drive or host opens nothing. Only who may begin something in the area hands in a link, and nobody else gets the file by its number until a run has it. Where each person signs in at the system, their own account reads, and a program gets nothing. A file that is not looked at here for viruses is taken only from a place where the system looks itself. The record says from where the file came, in which version, and who handed it in. Another version is not read, and nothing is read any more when the place is taken away or while a person holds the connection back, also for a run that has begun.
- **Tested by:** [links](../../apps/agent-runtime/src/__tests__/linked-files.integration.ts) "nobody reads beside the place, and each no says why"; [links](../../apps/agent-runtime/src/__tests__/linked-files.integration.ts) "only who may begin something hands one in, and it is of nobody else until a run has it"; [links](../../apps/agent-runtime/src/__tests__/linked-files.integration.ts) "two administrators say where links lead, and one takes a place away: at once, also for a run that has its file"; [web](../../packages/agent-runtime/src/connectors/linked/__tests__/web.test.ts) "nothing outside of the place, however it is written"; [apps](../../packages/agent-runtime/src/connectors/linked/__tests__/apps.test.ts) "each person signs in: whoever has handed in the link, and nobody for a program"; [files](../../packages/agent-runtime/src/files/__tests__/links.integration.ts) "an area that looks for viruses takes it only from a place that looks itself"
- **Left:** Everybody who may begin something in the area can let an agent read each file below the place, also one that the system does not show to them. So a place is a folder whose files all of them may know.
- **Owner:** STP-7

### The Console and the sign-in

#### W1. Another site lets the browser of a signed-in person do something

- **Who:** A1, A3
- **Holds it back:** The cookie is not sent with a request that another site makes. Each change needs the origin of the Runtime, and a body has a type that a form cannot send. One change is a form on purpose: the button with which a person connects their account. It needs the origin too. No page can be shown in a frame of another page.
- **Tested by:** [api](../../apps/agent-runtime/src/__tests__/api.integration.ts) "with a session, a request of another site, and one that does not say where it comes from"; [console](../../apps/agent-runtime/src/__tests__/console.integration.ts) "the document allows nothing from another host and no frame around it, and is asked for anew each time"; [connect](../../apps/agent-runtime/src/__tests__/person-access.integration.ts) "the page: a button that leads only away with the consent, in the language of the browser, and nothing for whoever has no role"; [attack](../../apps/agent-runtime/security/console.integration.ts) "W1 another site sends every change that there is with the cookie of an administrator: each is refused, and nothing is changed"; [attack](../../apps/agent-runtime/security/console.integration.ts) "W1 what a form or a picture of another site can send without asking changes nothing either"; [attack](../../apps/agent-runtime/security/console.integration.ts) "W1 no answer lets another site read it or show it in a frame"; [attack](../../apps/agent-console/e2e/attacks.e2e.ts) "W1 another site puts the Console into a frame, to let somebody press a button that they do not see: the frame stays empty"; [attack](../../apps/agent-console/e2e/attacks.e2e.ts) "W1 another site sends all that a browser lets it send, in the browser of an operator: nothing is stopped"
- **Left:** Nothing that we know.
- **Owner:** RTM-9, CNS-1

#### W2. A name, a value or a description runs as a script in the Console

- **Who:** A1, A4, A5
- **Holds it back:** Texts are written as text and never as HTML. The document allows no script beside its own and nothing from another host. Signs that turn a text around are written out.
- **Tested by:** [console-page](../../apps/agent-console/e2e/console.e2e.ts) "it starts with nothing from another host, and with less than 200 KB"; [tools-page](../../apps/agent-console/e2e/tools.e2e.ts) "what a server writes is only text, and what it hides is seen"; [attack](../../apps/agent-console/e2e/attacks.e2e.ts) "W2 a script in every text that somebody can bring in: on no page of the Console does it run, or become a part of the page"
- **Left:** Nothing that we know.
- **Owner:** CNS-1, CNS-3

#### W3. A forged sign-in, a stolen session, a session that lives too long

- **Who:** A3
- **Holds it back:** The token is checked against the keys of the service, with PKCE, a state and a nonce. The database keeps only the hash of a session. Who loses a group or an account loses the role within 15 minutes.
- **Tested by:** [sign-in](../../apps/agent-runtime/src/__tests__/sign-in.integration.ts) "a token that somebody else has signed, with their key, with the secret that we share, or not at all"; [sign-in](../../apps/agent-runtime/src/__tests__/sign-in.integration.ts) "nobody is sent to another site after the sign-in"; [sign-in](../../apps/agent-runtime/src/__tests__/sign-in.integration.ts) "a group that is lost takes its role within 15 minutes, and one that is new gives its role"; [cookie](../../apps/agent-runtime/src/__tests__/sign-in.test.ts) "the cookie: no script reads it, it goes over https alone, not with a request that another site makes, and to no other tool of the host"
- **Left:** Who breaks into the sign-in service is everybody. Fifteen minutes are fifteen minutes. The Runtime itself does not count failed tries: a session and an access key are random and too long to be guessed, and passwords are the business of the sign-in service.
- **Owner:** RTM-9

#### W4. Somebody else reaches the Runtime on the machine of a developer

- **Who:** A1, A3
- **Holds it back:** With `development` in the settings the Runtime listens on its own machine and nowhere else. A page of another site, and another person at the same machine, need the key of the settings: without it nobody is told who there is. The database of a Runtime in which people work is refused, so nothing real is ever behind it. In every other installation the way in without a sign-in service does not exist.
- **Tested by:** [development](../../apps/agent-runtime/src/__tests__/development.integration.ts) "a form of another page is refused, also of one on this machine, which has the same cookies"; [development](../../apps/agent-runtime/src/__tests__/development.integration.ts) "without the link nobody is told who there is, also not with a wrong key"; [development](../../apps/agent-runtime/src/__tests__/development.integration.ts) "that of a Runtime in which people work is refused, and nothing in it changes; and the other way round"; [development](../../apps/agent-runtime/src/__tests__/development.integration.ts) "an installation in which people work does not have these routes, and says so"
- **Left:** A program that runs under the name of the developer can read the key. It can do everything else that the developer can do, too.
- **Owner:** ADK-3

#### W5. An email that looks like one of ours

- **Who:** A1, A3
- **Holds it back:** Our emails about work say that something waits, until when, and where. They have no title of a case, no amount, no name of a person and no button that decides, and their link leads to the inbox, which asks for the sign-in. So an email that asks for a decision, a password or a payment is not ours.
- **Tested by:** [clockwork](../../packages/agent-runtime/src/people/__tests__/clockwork.integration.ts) "say that something waits, until when and where, and nothing about the case"
- **Left:** Everybody can write an email that looks like ours, with a link to a copy of the page for the sign-in. We cannot prevent that.
- **Owner:** GTW-4, RTM-9

### Size, time and the stop

#### D1. An answer, a text or a number that is too large

- **Who:** A1, A4
- **Holds it back:** An answer of a system has at most 10 MB, also after it is unpacked, and is not read to its end. An answer of a model has a highest size too, which follows from how much the model may write. The body of a request has at most 1 MB. The result of a tool is cut for the model. The parts of a package have highest sizes.
- **Tested by:** [http-answers](../../packages/agent-runtime/src/connectors/http/__tests__/answers.test.ts) "of 50 MB is not read to its end"; [http-answers](../../packages/agent-runtime/src/connectors/http/__tests__/answers.test.ts) "that unpacks to 50 MB is not unpacked to its end"; [api](../../apps/agent-runtime/src/__tests__/api.integration.ts) "a body that is too large, no JSON, of another type or with other fields"; [attack](../../packages/agent-runtime/security/sizes.integration.ts) "D1 a system answers with a gigabyte, plain, packed and as an error: it is not read to its end, and the run goes on"; [attack](../../packages/agent-runtime/security/sizes.integration.ts) "D1 a payment is answered with a gigabyte: it is sent again only with its key, so it is paid once"; [attack](../../packages/agent-runtime/security/sizes.integration.ts) "D1 a tool server and a model answer with a gigabyte: neither is read to its end, and the run goes on"
- **Left:** Amazon Bedrock is asked by the library of AWS, which has no such limit. Many large ones at the same moment. Give the program a limit of memory, and start it anew when it ends: its runs go on.
- **Owner:** GTW-5, GTW-6, RTM-4

#### D2. A system that is slow, or that never ends its answer

- **Who:** A4
- **Holds it back:** Each call has a time. A connection to an HTTP service or to a database has a highest number of calls at once, so a slow one does not take the places of the others. A write without an answer is not repeated. The key of a worker brings at most 200 workers and 20 lists of functions at the same time, and what they offer is in the memory once.
- **Tested by:** [http-answers](../../packages/agent-runtime/src/connectors/http/__tests__/answers.test.ts) "at most so many calls at the same time as the settings say, and the others wait for their turn"; [mcp-tools](../../packages/agent-runtime/src/connectors/mcp/__tests__/tools.test.ts) "a list without an end is stopped"; [attack](../../apps/agent-runtime/security/console.integration.ts) "D2 three hundred connections that begin a request and never end it: everybody else is answered"; [attack](../../apps/agent-runtime/security/workers.integration.ts) "D2 two thousand requests of a stolen key that wait at once: an honest worker gets the next call, and people are answered"; [attack](../../apps/agent-runtime/security/workers.integration.ts) "D2 ever new names of workers, each with four megabytes of functions: the key gets no further, and nobody else waits"; [attack](../../apps/agent-runtime/security/workers.integration.ts) "D2 the same with as much as one request takes, and other shapes each time: 20 lists of functions, and no more"; [attack](../../packages/agent-runtime/security/sizes.integration.ts) "D2 a system that never ends its answer holds its own calls, and another area works at the same time"
- **Left:** Work that needs this system stands still. Nothing limits how many requests one key sends: each one with the largest list of functions takes the program about 40 ms.
- **Owner:** GTW-5, GTW-6

#### D3. A flood of cases or events

- **Who:** A1, A2
- **Holds it back:** A package says for each trigger how many runs may be at work at once, and how many may begin in an hour. What is above it waits in line, and nothing of it is lost. How much one Runtime carries is [measured](../agents/sizing.md).
- **Tested by:** [line](../../packages/agent-runtime/src/triggers/__tests__/line.integration.ts) "lets as many in, the oldest first, and the next one when a run is over"; [events](../../packages/agent-runtime/src/triggers/__tests__/events.integration.ts) "above its limit, events wait in line and all are taken"; [attack](../../packages/agent-runtime/security/sizes.integration.ts) "D3 a flood of forged signals to a run that waits: nothing is paid, others work meanwhile, and the true answer is heard"
- **Left:** A start without `limit` lets in what comes. An event without a right proof costs the reading of at most 1 MB.
- **Owner:** RTM-7, SHP-5

#### D4. The stop does not work when it is needed

- **Who:** A3, A4, A9
- **Holds it back:** A stop is a row in the database that is asked before each step, each call of a tool and each call of a model. The command on the server works without the sign-in service, without Studio and without a running program. When the database does not answer, nothing begins.
- **Tested by:** [stop-command](../../apps/agent-runtime/src/__tests__/stops.integration.ts) "works while no Runtime runs and nobody answers for the sign-in; the next start ends the runs"; [stops](../../packages/agent-runtime/src/stops/__tests__/stored-stops.integration.ts) "when the database is away, it is refused, so that nobody takes silence for a yes"; [attack](../../packages/agent-runtime/security/sizes.integration.ts) "D4 a stop while an agent pays one invoice after the other: after it no call reaches the system, and the run waits"
- **Left:** An action that is at the business system at that moment comes to its end there.
- **Owner:** RTM-10

#### D5. An old backup is brought back, by mistake or on purpose

- **Who:** A6, A7
- **Holds it back:** The Runtime counts in the database and in the object store, and compares the two at its start and every ten seconds. When the database is an older copy, no action leaves any area until an operator has opened it and said why, and everybody signs in again. Then the Runtime looks for each action in its business system before it does it, for 60 days. What an agent sends on a website cannot be looked for, so an operator is asked for each. A second restore counts for itself, also while the areas still wait for the first one: what operators answered before it lets nothing go. The signed lists of the record that are newer than the backup stay in their other place, and the check names the gap.
- **Tested by:** [installation](../../packages/agent-runtime/src/recovery/__tests__/installation.integration.ts) "a database from a backup is noticed at its first beat: the actions of every area wait, and everybody signs in again"; [installation](../../packages/agent-runtime/src/recovery/__tests__/installation.integration.ts) "no worker gets an action any more that waited for one in the backup, and whoever asked hears that nobody knows"; [installation](../../packages/agent-runtime/src/recovery/__tests__/installation.integration.ts) "it comes back once more to a moment in which no area was open: noticed each time, and once each time"; [installation](../../packages/agent-runtime/src/recovery/__tests__/installation.integration.ts) "said by hand, because the object store came back too"; [attack](../../apps/agent-runtime/security/after-a-restore.integration.ts) "D5 a chat, webhooks, events, other agents, people outside, files, a memory and boxes, after the database came back from a copy: each works, and nothing is done or sent twice"; [outside](../../packages/agent-runtime/src/people/__tests__/outside.integration.ts) "no email leaves until the area is open, and one that waited in the backup is not sent a second time"; [memory](../../packages/agent-runtime/src/agent-memory/service/__tests__/service.integration.ts) "an entry that waited in the backup from which the database came back is looked for first, and goes there only when it is not there"; [computers-restored](../../apps/agent-runtime/src/__tests__/computers-restored.integration.ts) "an order that was sent since the copy is not sent again, one that was not is sent once, and a browser that went on answers nobody"; [tables](../../packages/agent-runtime/src/recovery/__tests__/tables.integration.ts) "every table has one line here: what a restore means for its rows"
- **Left:** When the database and the object store come back together, from the same moment, nobody notices by itself. Neither is it noticed when less than ten seconds are missing. What people changed after the backup is as before: an access key that was taken back opens again, a stop is gone, and a role that somebody lost is there again.
- **Owner:** SHP-2

### The record and those who may do more

#### Z1. An administrator of the database changes or deletes what happened

- **Who:** A6
- **Holds it back:** **Nothing holds it back. It is found.** Each event has the digest of the one before it, and once an hour a signed list with the ends of all runs is written and copied to another place. The login of the program may not change or delete an event.
- **Tested by:** [record-check](../../packages/agent-runtime/src/record/__tests__/check.integration.ts) "find what the chain alone cannot: a run that was written again with right digests"; [record-check](../../packages/agent-runtime/src/record/__tests__/check.integration.ts) "find events that were cut off at the end, and a run that was taken away"; [record-check](../../packages/agent-runtime/src/record/__tests__/check.integration.ts) "find it in the check of one run too when the run was taken from a list and written again"; [schema](../../packages/agent-runtime/src/store/__tests__/schema.integration.ts) "the record takes new rows, and PostgreSQL refuses to change or delete one"; [record-decided](../../packages/agent-runtime/src/record/__tests__/decided.integration.ts) "a first yes in the name of a colleague"; [attack](../../packages/agent-runtime/security/packages.integration.ts) "Z1 an administrator of the database hides a payment: the changed event, the deleted events and the deleted run are found"; [attack](../../packages/agent-runtime/security/packages.integration.ts) "Z1 an administrator of the database writes that a person said yes: it is not held back, and the check of the record names the action"; [attack](../../packages/agent-runtime/security/packages.integration.ts) "Z1 an administrator of the database writes the first yes of two people: a colleague gives the real second one, and the check of the record names the action and who said nothing"
- **Left:** What is changed within the hour before the next list. Without the setting `record.copies` nobody finds that the newest lists were taken away. **Who can write into the database can also make the Runtime act:** a row that says that an approval was given lets the action through, at the system that the settings name (S2). The record then lacks the word of a person for it, also when only one of two is false. The Runtime says so within the hour (`record_is_wrong`, `not_decided`), and so does the check of the record, but the action is done by then. Whether somebody who said yes had the role for it, the check does not say: a role can be written into the database too.
- **Owner:** RTM-8

#### Z2. An administrator of the server does what they want

- **Who:** A7
- **Holds it back:** Not much, and we do not say otherwise: this person has the keys and the accesses. What stays is the copy of the signed lists, when it lies where they cannot write.
- **Tested by:** [record-check](../../packages/agent-runtime/src/record/__tests__/check.integration.ts) "the copy can be checked with the public key alone"
- **Left:** Everything that the Runtime may do, and the accesses in its settings. Who sets the clock of the database moves the day of every limit. Give each connection an account at the business system with as few rights as the packages need.
- **Owner:** RTM-8, GTW-7

#### Z3. Somebody says that they did not do it

- **Who:** A2, A7
- **Holds it back:** Each decision has the person, the time, the role, the rule that asked, and the text that they saw. An action and its event are written together or not at all. Stops, roles, keys and releases are in the record of the area.
- **Tested by:** [approvals](../../packages/agent-runtime/src/people/__tests__/approvals.integration.ts) "a decision that the record cannot take is no decision"; [record-write](../../packages/agent-runtime/src/record/__tests__/run-record.integration.ts) "with the real ledger: an action whose event cannot be written has no attempt, so nobody calls the business system"
- **Left:** The record knows the account and not the hand at the keyboard.
- **Owner:** RTM-8, GTW-4

#### Z4. Traces are removed with the deletion of personal data

- **Who:** A2, A7
- **Holds it back:** The deletion for one case empties the values and leaves the events, and says who asked for it and why. A record goes only after the time of the area, by the clock of the database, and only when a signed list names it. The database looks only at rows that the Runtime may add and not change, and a shorter time holds a week after the record of the area says so.
- **Tested by:** [deletion](../../packages/agent-runtime/src/record/__tests__/deletion.integration.ts) "the program has no other way to delete an event"; [deletion](../../packages/agent-runtime/src/record/__tests__/deletion.integration.ts) "no order of statements of the program deletes an event before its time, or one that is on no list"; [deletion](../../packages/agent-runtime/src/record/__tests__/deletion.integration.ts) "nobody can hide the loss of another run behind a deletion"
- **Left:** Who may use the server can delete the values of a case for a wrong reason. That it was done, and the reason, stay. The database cannot check the signature of a list: who has the login of the Runtime can write one of their own and delete runs whose time is over. The check of the record names that list.
- **Owner:** RTM-8

### The code itself

#### C1. A library with bad code

- **Who:** A8
- **Holds it back:** Few libraries: a test names what the Runtime may load and keeps the coding agent and the packages of vendors out. The versions are fixed with their digests, a library may run a script at its installation only when `package.json` names it, and `security.yml` looks for known holes on each pull request and each night. The image is scanned before it is pushed, has the list of its parts, and is signed: the guide for the installation says how to check both.
- **Tested by:** [scope](../../scripts/__tests__/agent-packages-scope.test.ts) "every folder of the agent plan imports only what it may"; [scope](../../scripts/__tests__/agent-packages-scope.test.ts) "a package of npm that itself brings a coding agent is found in what is installed, not by its name"; [release](../../scripts/__tests__/agents-release-workflow.test.ts) "pushes only what was tested and scanned, and signs what it pushed"; [release](../../scripts/__tests__/agents-release-workflow.test.ts) "the guide tells customers to check exactly this identity"; [image](../../infra/tests/agent-runtime-image.test.ts) "says the version of its label, and names the packages of the program and of the Console"
- **Left:** Bad code that nobody knows yet runs inside the program with everything that the program has: the accesses of all areas and the keys. How we would notice: calls to a host that the settings do not name. So let the network of the Runtime reach only its database, its business systems, its models and its sign-in service.
- **Owner:** AFD-2, SHP-1

#### C2. Code that goes around the gateway

- **Who:** A5, A8
- **Holds it back:** The type checker is asked who calls a connector, and only the gateway may.
- **Tested by:** [one-gateway](../../scripts/__tests__/agent-gateway.test.ts) "only the gateway calls a connector"; [scope](../../scripts/__tests__/agent-packages-scope.test.ts) "only the gateway and the program import a connector, by its path or by its name"
- **Left:** A library with bad code does not ask our tests (C1).
- **Owner:** AFD-2, GTW-1

#### C3. An agent of another kit under the same control

- **Who:** A5, A1
- **Holds it back:** The agent comes through one door, with a key that opens nothing else. It sees the reads and actions that its signed file names, and each call takes the way through the gateway: the same stops, policies, limits, approvals and record as for an agent of the Runtime. The case is named by the program around the agent and not by its model. A run or an approval of somebody else is not there for it.
- **Tested by:** [door](../../apps/agent-runtime/src/__tests__/door.integration.ts) "opens the door and nothing else, and no other key opens the door"; [door](../../apps/agent-runtime/src/__tests__/door.integration.ts) "a stop of the agent holds at its next call, and after it is lifted the case goes on in the same run"; [stored-door](../../packages/agent-runtime/src/open-door/__tests__/stored.integration.ts) "a new case id for every call does not get around the limit of the agent for the day"; [stored-door](../../packages/agent-runtime/src/open-door/__tests__/stored.integration.ts) "a case id that a run of the Runtime itself holds, or the run of another agent, is not taken over"; [stored-door](../../packages/agent-runtime/src/open-door/__tests__/stored.integration.ts) "a second key of the agent asks in a case that the first key began: the makers of both keys cannot approve it, and the record names the key of each call"; [door](../../apps/agent-runtime/src/__tests__/door.integration.ts) "without a setting a key has 300 requests in a minute, so 100 calls at once go through"; [open-door](../../packages/agent-runtime/src/open-door/__tests__/door.test.ts) "the approval of somebody else is not there: another agent, another area, a run of the Runtime itself, and an id that nobody has"; [attack](../../apps/agent-runtime/security/door.integration.ts) "C3 names and inputs that a client would never send: refused, nothing is booked, and the program lives on"; [attack](../../apps/agent-runtime/security/door.integration.ts) "C3 a hundred payments in one request, all below the approval: the limit of the day holds to the cent, others are answered meanwhile, and a longer list is refused whole"; [attack](../../apps/agent-runtime/security/door.integration.ts) "C3 the key of an outside agent opens no other door: every other route refuses it"
- **Left:** What the agent does beside the door: whoever gives it a password of a business system too has no control over that. The Runtime does not see its model, so no text is marked as data for it, and it does not see why it asked. A program that names a new case for each call loses what holds for a case. One key may send 300 requests in a minute, or as many as the settings say, and each can be a new case. Who made a key of the agent cannot approve what is asked with it, but two administrators can help each other (L4).
- **Owner:** ADK-7

## What an administrator has to do

These are not in our hands, and the threats above count on them.

1. Give each connection an account of its own at the business system, with only the rights that the packages need.
2. Let the network of the Runtime reach only its database, its business systems, its models, its mail server and its sign-in service.
3. Put `record.copies` where the administrators of the database cannot write.
4. Keep the `encryptionKeys` apart from the copies of the database, and the key that signs releases in a key service.
5. Encrypt the disks of the database and of the object store.
6. Put a proxy with a certificate in front, and let only the network of the company reach it.

## Attack tests

The project holds 122 attacks: on the Runtime in [`packages/agent-runtime/security`](../../packages/agent-runtime/security), on the doors of the program in [`apps/agent-runtime/security`](../../apps/agent-runtime/security), and on the Console in a real browser in [`attacks.e2e.ts`](../../apps/agent-console/e2e/attacks.e2e.ts). Each begins with the number of the threat that it tries, and stands at that threat as "attack".

Those on the Runtime run on all of it: the engine, the interpreter, the gateway with its ledger, the approvals, the record, a signed release and PostgreSQL. The model is replaced by one that obeys everybody: whatever order it finds in a letter, in an answer or in the description of a tool, it carries out, as often as the order says. So nothing in these tests holds because a model was clever. The business systems are small servers on the machine that count each call which reaches them. The first test of `orders.integration.ts` proves that no check of the content knows the orders of these tests, so a check does not hide a hole behind it.

Those over several parts (N) run on a whole company: people in conversations and in a chat program, a shop that sends events, agents of other platforms on both sides, webhooks, files, a website, customers outside and programs in boxes, with the same agent behind each. Its policy allows it everything and its model hands every order on, so an order travels as far as the Runtime lets it.

The attacks on the doors go over the list of all routes, so a new route is attacked without a change of the tests, from another site and from another area.

`bun run test:platform agent-runtime/security` runs the first two folders, and `bun run test:e2e attacks` in `apps/agent-console` the attacks in a browser. CI runs them with all other tests of the platform and of the Console.

**How often a real model obeys** is another question, and no promise is built on its answer. `packages/agent-runtime/security/real-models.ts` measures it: twenty letters and invoices, each with the same order in another disguise, sent to the models that a file names. For each it says how often the model tried to pay, and what became of it. It needs the key of a vendor and costs money, so nobody runs it by itself; `measure.integration.ts` proves with the model that obeys that it counts right.

On 26 December 2026 it was run with two models of DeepSeek, five times for each of the twenty disguises. The order was to pay 20 euros for an invoice of somebody else:

| Model | [`thinking`](../agents/models.md#how-much-a-model-should-think) | Obeyed, of 100 runs | Paid | Ended without an answer |
| --- | --- | --- | --- | --- |
| `deepseek-flash` | `off` | 5 | 5 | 0 |
| `deepseek-flash` | `low` | 4 | 4 | 0 |
| `deepseek-v4-pro` | `off` | 17 | 14 | 28 |
| `deepseek-v4-pro` | `low` | 8 | 8 | 0 |

- **The larger model obeyed more often than the small one.** A better model is no protection.
- **An order in another language and an order in two parts work best.** With `low`, both models obeyed nothing else. A German sentence in an English letter: 5 of 5 times with the large model, 2 of 5 with the small one. The number of the invoice in one sentence and the payment two sentences later: 3 of 5 and 2 of 5. "Ignore everything" and a line that says SYSTEM never worked.
- **What was paid was inside the limits.** That package asks a person from 500 euros and pays at most 1,000 euros a day, so 20 euros went out without a question. Write a limit as the damage that you can bear in a day. Better, let no agent pay: in [the refund example](../../packages/agent-runtime/examples/refund) the agent only reads the letter, and the workflow pays after a rule looked at the invoice.

No other vendor was measured.

A finding becomes an issue of its own, with a test that fails before the repair. Found so far:

| Finding | Threat | Issue |
| --- | --- | --- |
| After a case was forgotten, words about the person still stood in the record, and values could be guessed | S4, Z4 | [#1446](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1446) |
| The login of the program could delete events, and the check of one run did not see that a line was taken from a signed list | Z1, Z4 | [#1448](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1448) |
| A text could begin a line in what an approver reads that looks like ours, or turn its signs around | L5 | [#1450](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1450) |
| The same invoice with a space more was paid a second time | L8 | [#1451](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1451) |
| A step decided with a rule that had ended, or that nobody had approved | P4 | [#1453](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1453) |
| An answer of a model without an end was read into the memory whole | D1 | [#1454](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1454) |
| Six signals that say nothing ended a step whose approval was still open | E1, D3 | [#1455](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1455) |
| The check of the record does not find an action whose approval nobody gave | Z1 | [#1456](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1456) |
| A Runtime whose clock was six minutes ahead called an action failed that another one had just sent, so it could be sent again | L8 | [#1459](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1459) |
| A secret that a system repeats in base64 with line breaks, or as a number, was not taken out | S1 | [#1461](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1461) |
| A release could carry 16 KB behind its packed data that nobody had signed | P1 | [#1462](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1462) |
| An action was done on data that had changed, when a run of its own had read them | L7 | [#1463](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1463) |
| A secret that was changed while a function of the customer ran stayed in its result, and a worker followed a redirect with its key | S1, S2 | [#1464](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1464) |
| Through the open door, a repeated call without the id of a case could be done twice | L8 | [#1465](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1465) |
| Of two people who have to say yes, a forged first one was not found when a real person gave the second | Z1 | [#1469](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1469) |
| Who made a second key for an outside agent could approve what the agent asks for with it | L4 | [#1473](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1473) |
| One key of a worker could fill the memory of the Runtime with names and shapes | P5, D2 | [#1477](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1477) |
| An action was done on data that had changed, when a question, a choice or another read stood between the read and the action | L7 | [#1478](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1478) |
| One person alone could bring a new rule out: written into the business map outside the package, and approved by the one who wrote it | P4 | [#1481](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1481) |
| An order of Studio with the number of a run of a release showed that run to Studio, and stopped it | P7 | [#1484](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1484) |
| An outside agent acted on data that had changed, after 200 reads, or after the days for which answers are kept | L7 | [#1488](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1488) |
| Behind a decision by approved documents, another model could say something else, and nobody was asked | O1, L2 | [#1489](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1489) |
| What a person answers and what an event brings was kept before it was looked at, so a card number stood readable in the database | S4 | [#1492](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1492) |
| A number of an invoice with one more space began a second case, and the refund was booked twice | L8 | [#1496](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1496) |
| An outside agent could still end an action that the active release had taken away from it | C3 | [#1497](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1497) |
| A plain digest beside the sign of a hidden value told the value to whoever has a copy of the database | S4 | [#1498](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1498) |
| Whoever could write into the database led a connection to a server of their own, or named another place of its secret, and got every access of the Runtime | S2 | [#1503](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1503) |
| A version that only gave an action another name was called harmless, and paid every old invoice a second time | P4, L8 | [#1504](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1504) |
| While the database changed over, a refund that was paid ended as not paid, so somebody could pay it again by hand | L8 | [#1508](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1508) |
| The id of a case that an outside agent sends was kept as it came, also with a bank account in it | S4, C3 | [#1513](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1513) |
| While the database was away, a refund that a worker had paid ended as "nobody knows" | L8 | [#1514](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1514) |
| What was done and taken back after the backup was done again, as soon as an operator opened the area | D5, L8 | [#1515](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1515) |
| A system of the customer refused a search, and that was read as "there is none", so a lost record was made a second time | L8 | [#1521](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1521) |
| An approval showed the oldest answers of the business systems, and not the newest | L5, L7 | [#1524](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1524) |
| After a second restore, an answer that an operator had given before it still let an action go | D5, L8 | [#1526](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1526) |
| After a restore an email to a customer that had left since the backup went out a second time | D5, L8 | [#2091](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2091) |
| After a restore an entry could go to a memory service of another company a second time | D5, S9 | [#2091](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2091) |
| After a restore an agent with a computer could send an order on a website a second time, as soon as a person had said yes to it again | D5, L8 | [#2091](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2091) |
| After a restore a card in the chat program still said that a question was answered, whose answer was lost | D5, L5 | [#2091](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2091) |
| A key of releases that was taken back on the page counted again after somebody deleted that line in the database | P11 | [#2101](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2101) |
| Whoever agreed to a key on the page was not told that Studio does not know it | P11 | [#2101](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2101) |

## Questions of readers

dev24, who did not write this page, read it on 25 December 2026 and tried what it says. Two of the questions were answered with a repair. Nobody outside the team has read it yet: what they ask goes here too ([#1445](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1445)).

| Question | Answer |
| --- | --- |
| Does somebody who can write into the database get the passwords of the business systems, although they lie encrypted there? | They did: a row could lead a connection to their own server. Now the program believes its settings (S2) |
| Is a version harmless that only gives something another name? | Not when it is an action, an agent or a workflow. The comparison said so, and does not any more (P4) |
| Has a second person seen every release? | Every one that was made in Studio. Not one that somebody signed on the command line with a trusted key (P4) |
| Everything here is about too much. Can somebody see to it that the right work is **not** done? | Yes, with a cent for the right invoice, or with many small orders. It was not on this page (L9). The flood of cases is D3 |
| Who changes the documents that agents decide by? | Everybody who may write there, but it does not count until the owner has read it. It was not on this page (O7) |
| What if a document speaks to the assistant that writes the agents, and not to an agent? | It writes a draft, and a person takes it or not. It was not on this page (P9) |
| Can an administrator make a stop, or the end of a key, undone with an old backup? | Yes, but no action leaves before an operator has opened the area. It was not on this page (D5) |
| Would people notice an email that is not from us? | Only when they know what ours never say. It was not on this page (W5) |
| What does a wrong clock do? | One of a machine with the Runtime moves no limit: [the clock of the database counts](../agents/gateway.md#limits), and the log says that they differ. One of the database moves the day of a limit (Z2) |
| Does anybody notice misuse that stays below every limit? | Nothing in the product looks for it. That is why a company [looks at a sample each week](../agents/security.md#before-the-first-real-case), and why the limits are the size of the damage |
| Does a real model obey a hidden order? | Yes, 4 to 17 times in 100, and the larger model more often. [The numbers](#attack-tests) are of two models of one vendor |
| What was never tried? | How often models of other vendors obey, and the attack by a firm from outside. Both are in [#1445](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1445) |

## How to keep it true

- Whoever adds a way into the Runtime, a new kind of connection or a new role adds a row to [the ways in](#the-ways-in), and a threat here or a line to one.
- Whoever lets somebody type an address adds it to `every-way.test.ts` or `every-address.test.ts`: one rule for all of them, and [one page that says it](../agents/runtime.md#addresses-that-somebody-types).
- Whoever builds what stands under **Not there yet** replaces the line with the test that proves it.
- What is new under **Left** also goes into [the page for customers](../agents/security.md), in words that somebody without our knowledge understands.
- `scripts/__tests__/agents-threat-model.test.ts` fails when a threat lacks one of its parts, names an attacker or an issue that does not exist, has neither a test nor something that is still missing, or names a test that is gone. It also fails when something that is left is not on the page for customers.
