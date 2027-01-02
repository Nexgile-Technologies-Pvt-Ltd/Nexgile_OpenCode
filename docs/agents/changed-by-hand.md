# Somebody has changed it by hand

On Monday an agent sets the credit limit of a customer to EUR 10,000. On Wednesday a colleague in finance hears that this customer pays late, and lowers it to 5,000 in the finance system. On Thursday the same letter is read again, or the nightly workflow runs, and the limit is 10,000 again. Nobody made a mistake, nobody hears of it, and what a person knew is gone.

So before an action is done, a program looks at two things: has the same been done at this record before, and does it still stand there? When it does not, somebody has changed it since. No model is asked about it. It is always on, and nobody has to switch it on for an area.

The change can also come from [another one of your own agents](#two-agents-that-do-not-agree). Then the program knows who it was.

## How it is noticed

Each action has a [`check`](package-format.md): the read that shows whether it has happened, and what is true then. That is all it needs.

```yaml
check: { read: get-customer, with: { customerId: "${input.customerId}" }, expect: "decimal(${output.credit_limit}) == decimal(${input.limit})" }
```

This action leaves a credit limit at a customer. When the same action wants to leave the same limit at the same customer again, the read is asked first. Another limit than last time is a new wish, and nobody is asked about it. A limit that stands there as it was left is no news either, and nothing is asked then.

It costs one more read, and only when the same was done at this record before.

## What happens then

| What the action leaves | An agent | A step of a workflow |
| --- | --- | --- |
| **A value** that it got: a credit limit, a delivery date, an address | hears it first. When it asks for the same again, a person decides | a person decides |
| **Money**: a refund that is booked | the same | a person decides |
| **A mere state**: a ticket is closed, somebody is on a list | hears it first. When it asks for the same again, it is done | it is done |
| Something that can be there **more than once** (`times`): a comment, a message | is not held back: that is one more, and changes nothing back | the same |

1. **The agent hears it first.** Nothing is done. It reads what stands there now and what would stand there again, when it was done, and whether a person took it back in the Console. It is told to look for the reason, such as a note at the customer, and to leave it when the change is to stay. In the record this is the refusal `changed_since`. It is told once in a run, also when a [helper](teams.md) goes on with it.
2. **Then a person decides.** The role is the one that the action names for its approval, or the owner of the action where it asks nobody.
3. **The person sees both values side by side:** "Credit limit, there now EUR 5,000.00, after a yes EUR 10,000.00", with the day on which it was done here, and a link to that run for whoever may open it. On a card in Slack, Teams or an email the same stands in words.

When a person is asked anyway, because the package wants it, the request says it too.

### A no holds

After a no, what stands there now is to stay. The next run that starts by itself does not ask again: the action is refused with `approval_refused`, and the refusal names the request in which somebody said no. This holds as long as the same stands there as when the person said no. When somebody changes it once more, a person is asked once more.

A person who wants it now can have a new reason. So when somebody writes to the agent, or starts the workflow by hand, a person is asked again, and the page says that there was a no before, with a link to it.

### When it was done by another request

Two requests can be one and the same, because they have the same [key](gateway.md#the-same-work-is-done-once). Then the second one is not done, and the agent gets the answer of the first: it is done. When what was done does not stand there any more, the agent hears that beside the answer, so that it does not tell a customer "your limit is 10,000".

## Two agents that do not agree

One agent of finance sets the credit limit of a customer to EUR 10,000 in the night, because the customer orders a lot. Another one, for late payers, sets it to 5,000 in the next night. Each of them does what its package says, each action is done without an error, and the limit goes to and fro for weeks.

So with each thing done the ledger also keeps which fields it has set, and whose run it was. When an action wants to set a field to what stood there before, and another agent or workflow of this area has set something else since, it is the other one that the program speaks of, and not "somebody". It does not matter whether the two use the same action, or are in the same package. One agent that works in two workflows, or also talks with people, counts as another one in each, because there it does other work. They need the same connection, and a read that asks for the record at the same address.

| How often it went to and fro in seven days | An agent | A step of a workflow |
| --- | --- | --- |
| Once | hears which agent has set something else, and when. When it asks for the same again, it is done | it is done |
| Twice or more, **a value or money** | hears it. When it asks for the same again, a person decides | a person decides |
| **A mere state**, or one of a few words, such as the status of a ticket | hears it. When it asks for the same again, it is done | it is done |

- **The page names both.** Whoever is asked reads who has set something else, how often it went to and fro, and who has set it lately, with a link to each run that they may open.
- **A yes holds for 30 days.** So long nobody is asked about this agent at this record again, and it is not held up, whatever the other one sets. The other one has its own question, and the page says that somebody has said yes to the first one.
- **A no holds** as it does [after a change by hand](#a-no-holds): what stands there is to stay, and the run is refused until something else stands there.
- **Operators see it too**, as the entry [`action.in_turns`](problems.md). It is there as soon as a person is asked, for a mere state after three times in seven days, and for one of a few words after five. So two workflows that hold and release the same order do not go on for weeks unseen.

Neither a yes nor a no ends it for good. Two agents that want different things go on wanting them. Let only one of the two set the field, or give both the same rule.

An action that says `do_it` is told nothing, and the others still hear that it was this one. With `ask`, a person is asked the first time.

## What the package can say

Nothing has to be written. Where the rule above does not fit, the check of the action says what happens instead:

```yaml
check:
  read: get-stock
  expect: "${output.stock} == ${input.stock}"
  changed_since: { then: do_it, reason: "The stock changes all day, and the count of the evening is right." }
```

| `changed_since` | What happens |
| --- | --- |
| nothing | The table above |
| `{ then: ask }` | A person always decides, also about a mere state, and about something that can be there more than once |
| `{ then: do_it, reason: … }` | It is done, and nobody hears of it, also when another agent sets something else each time. The reason is for whoever releases the package |

In TypeScript it is `changedSince: { then: 'ask' }` in `check`, and in Python `check(…, changed_since="do_it", because="…")`. Whoever releases a new version sees `do_it` as more risk than before, and `ask` as less.

## What was read with the access of a person

Where the check reads [with a person's own access](person-access.md), what it finds is for nobody else. The request says that it was changed, and not what stands there now. Whoever decides looks in the system themselves. Values that the [rules for the content](content-rules.md) hide stand there as signs, and whoever decides reads them when `content.shownToPeople` names their kind.

## What it does not see

- **What was never done here.** The first time that an action goes to a record, it is not compared with what a person has written there before.
- **Who has changed it**, and why. The system knows, and mostly shows it.
- **Two agents that set another value each time.** When each of them writes a new day of the last contact, neither sets anything back, and that is no quarrel.
- **Two agents that reach the record in different ways**, one by its number and the other one by its email address, or over two connections. To the first one the change of the second one looks like that of a person, and it says so.
- **A check that looks at something else** than what the action changes. Where `expect` only asks whether the customer is there, nobody can see that the limit is another one.
- **What is older than 397 days.** What was left is kept for so long, as a digest: no value of a customer stands in it. When the case is deleted sooner, it goes with it ([personal data](personal-data.md)).
- A read that cannot be asked right now. Where a person would be asked, the action waits and the read is tried again. Where only an agent would hear it, the action goes on.

## For developers

- `packages/agent-runtime/src/gateway/changed-back.ts` says from the check which fields an action leaves, what is a value, and what the agent hears. It is pure, apart from the look whether the agent has heard it before.
- The ledger keeps what was left in the table `left_there`, one row for each thing done, with [digests that have a key](database.md). `keepAsItIs` writes down a no, and `agreed_at` a yes for one of two that do not agree. `ledger/left-there.ts` counts the turns.
- The request of an approval has it as `putsBack`. `askedBy` is `changed-back-check` when this is the only reason. `inTurns` in it says which of ours has set what.
- A new function of the [expressions](expressions.md) that gives the same value in another shape, as `decimal()` does, belongs into `SAME_VALUE`.
