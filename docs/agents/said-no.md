# Somebody has said no to agents

"I do not want that a program decides about me." "Do not let your robot write to me." Laws such as the GDPR give people a right to say so, and some just do. One agent keeps to it, and the next one, built by somebody else a month later, knows
nothing of it. So the Runtime keeps one list for the whole area, and **asks it before each action that an agent or a step of a workflow wants to do**, whichever package wants it. Nobody has to think of it while building an agent.

The list is the page **Who has said no to agents** in the Console (`areas/<area>/requests/said-no`), which the page [Requests of people](requests-of-people.md) leads to. It is there in an area with the part
[`organization_rules`](runtime.md#new-parts-of-an-area). Operators write in it, auditors read it.

**It is a help and no legal advice.** Whether somebody has a right to it in their case, you decide.

## What somebody can say no to

| On the page | In the API | What happens |
| --- | --- | --- |
| No program decides about them alone | `decide` | Each action about them waits until a person has said yes, also one that agents otherwise do by themselves |
| No agent writes to them | `write` | An action that would go out to their address or telephone number is refused. Where they are only named in it, or a letter goes out in a case about them, a person is asked first |
| No agent does anything about them | `use` | Each action about them is refused. Where only an answer of a system or a conversation names them, a person is asked first |
| They have died | `died` | As for `write`: nothing goes to their address or telephone number any more, and what names them elsewhere is read by a person first. It is mostly noted [from a letter](somebody-has-died.md) |

Somebody can have said no to more than one of these. Then the strictest holds.

**Somebody who only gets too much** has not said no: [how many messages one person gets](messages-to-one.md) is a rule of its own.

**Which one for somebody who wants no advertising but still gets invoices?** "No program decides about them alone": a person sees each letter before it goes out. "No agent writes to them" would refuse the invoice too.

**"Please do not call me, I am at work"** is no such no. It is about one way, and mostly about this one matter, and it holds [without any entry](how-to-reach.md).

## Write it down

1. Open the [request](requests-of-people.md) of the person, and press **Hold agents back** under "What agents keep to". The address, telephone number and customer number that the request knows are filled in. Without a request: press
   **Somebody has said no** on the list.
2. Choose what they have said no to.
3. Write **everything by which your systems know them**, up to 10: email addresses, telephone numbers, and numbers such as the number of a customer. Agents find them by these alone. **A name is not enough**, because others are called the same.
4. **Add to the list.** It holds from the next action on, also in runs that are on their way.

| Entry | What is known as the same | What is not taken |
| --- | --- | --- |
| Email address | Capitals, `otto+news@…` beside `otto@…`, dots and `googlemail.com` in an address at Google, letters such as `ü` in a domain | What is no address |
| Telephone number | With `+49`, `0049` or only the `0` of the country, with `(0)`, spaces, dashes and brackets | A number without its country |
| Number or ID | Capitals, spaces, dashes, `_`, `/`, `#`, and zeros in front of digits: `K-4711` is `k 4711` | Fewer than 5 digits alone, fewer than 4 letters and digits together, or no digit at all |

Writing the same no a second time makes no second entry.

**They took it back** ends an entry. Then their addresses and numbers are deleted here, and agents may do it again. Nobody can undo that: should they say no once more, write it down again. What stays for 1,100 days is the number, what it was
about, and who wrote it and ended it, and when.

## Where the Runtime looks

Before each action it looks for the people of the list

- in what the agent wants to send to the system: every field, and every text in it;
- in what the run began with, and the runs above it;
- in the answers of systems on which the action rests;
- in what was written in the conversation.

**What stands in a list says nothing about one of its lines.** A case about the open invoices of a hundred customers is not about one of them. So a list counts only in the action itself: an email to twenty people of whom one has said no is refused.

**It looks at the true values.** [Hidden data](personal-data.md) is found too, and neither the agent nor the answer to it learns an address.

When it cannot look, such as while the database is away, nothing is done.

## What agents and people see

- **Refused** with the code `said_no`: the agent reads why, and the number of the entry, and that it must not get the same done in another way. The page of the run says the same.
- **Asked:** the [approval](approvals.md) says "Somebody whom this is about has said no to what agents do with them", and the number. Who may decide it is the same as for other checks of the Runtime.
- **Questions to somebody outside:** whoever has said that no agent writes to them gets [no email with a question](outside-answers.md) either. People of the area are asked in their place, and the run says so.

It does not hold for

- **what a person does:** somebody who presses the button themselves, or takes an action back, decides by themselves;
- **what somebody asks for about themselves:** when the person of the entry has begun the run with their own account, it is their own wish.
- **the answer in a conversation:** whoever writes to an agent, on a page or in a chat, gets its answer there.

## What it cannot do

- **It does not hold back reading.** An agent may still look somebody up. It cannot do anything with it.
- **An agent that works on a screen** ([computers](computer.md)) types and presses there, and no system says about whom. There only the questions before sending and buying hold.
- **Somebody whom nothing names** is not found: an action with an invoice number alone, in a case that names nobody, whose systems did not say who it is for. Write the numbers under which your systems know them.
- **A number that means something else.** When the number of a customer is also the number of an order, a person is asked or an action is refused although it is about somebody else. The entry says which one it was. Use the number as it is written
  with its letters, such as `KD-20417`.
- **Each area has its own list.** Write it in each area whose agents know the person.
- **While the part `organization_rules` is off,** the entries go on holding, and nobody sees the list or can change it.

## What is kept

The addresses and numbers are kept encrypted until somebody ends the entry. Beside them stand prints, made with a key of `encryptionKeys`, by which they are found again. No page and no route gives an address back: **the list tells by what kind of thing
somebody is known, and whoever has an address sees whether it stands there.** [Changing the key](change-secrets.md) encrypts them anew and makes new prints. Until the entry is ended, the object store has them too, encrypted, so that nobody's no gets lost when the database [comes back from a backup](restore.md#what-else-is-older-now).

When you [delete what you know about somebody](requests-of-people.md), the entry stays, or the next agent would write to them again. Say that in your answer, or end the entry.

The [record](record.md) of the area has `no.said` and `no.ended` with the number, what it is about, the request and who did it. It has no address and no number of the person.

## For programs

| Route | Who |
| --- | --- |
| `GET /api/v1/areas/<area>/said-no` | Roles `auditor` and `operator`, also with an access key. `search` finds a whole address or number, `request` the entries of a request, `what` and `state` (`open`, `over`) those of a kind |
| `POST /api/v1/areas/<area>/said-no` | Role `operator`, also with an access key: `{ "what": "write", "request": null, "marks": [{ "kind": "email", "is": "…" }] }`. So your shop can tell it when somebody presses "no automatic decisions". A second time answers `isNew: false` |
| `POST /api/v1/areas/<area>/said-no/<number>/end` | Role `operator`, and only a person |

A mark that cannot be taken is refused with the reason `not_one`, `no_country` or `too_short`, and the field names which one.

## Where it is in the code

| Part | Where |
| --- | --- |
| What is known as the same | `packages/agent-runtime/src/said-no/marks.ts` |
| The list | `said-no/desk.ts`, and the tables `said_no`, `said_no_marks` and `said_no_prints` ([database](database.md)) in `src/store/said-no.ts` |
| The look before an action | `said-no/look.ts`, asked by the [gateway](gateway.md) |
| The routes and the page | `apps/agent-runtime/src/routes/said-no.ts`, `apps/agent-console/src/requests` |
