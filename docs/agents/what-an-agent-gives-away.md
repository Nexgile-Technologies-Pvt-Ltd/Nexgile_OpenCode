# What an agent gives away

"As a small thank you for your patience, you get 20 % off your next order." Nobody in the company has allowed that. A customer complains, a model wants to be kind, and it writes what kind letters say. No money moves, so no limit and no check of amounts sees it, and the customer has it in writing: in the name of your company.

So a program reads what an agent wants to send, and what it answers, for a sentence that gives its reader something. Such a sentence goes out when something of **yours** allows it. No model is asked, so it costs nothing and takes no time. It is always on, and nobody has to switch it on for an area.

## What happens

1. **The agent hears it first.** Nothing has gone out. It reads the sentence, and that no rule, no record and no colleague allows it. It can look whether it may give that, ask a colleague, or write the text without it. In the record it is the refusal `nobody_allowed`.
2. **When it sends such a sentence again, a person reads it first**, also where the package asks nobody. The role is the one that the action names for its approval, or the owner of the action. Above the buttons stands **The text gives something at your cost**, with the sentence. The person says yes, changes the text, or says no and writes what the answer should say. In Slack, in Teams and in the email it stands too.
3. **An agent that only writes, and a step of the workflow that sends it:** the agent hears it about its answer. When it gives the same answer again, a person is asked before the step sends it.
4. **In a conversation** the agent hears it too, and the person does not see the sentence while it is written. When it gives the same answer again, the person gets it, like every answer: nobody can be asked in the middle of a conversation. So write into the instructions of an agent for visitors what it may give, and that a colleague decides about everything else.

An agent hears it once in a run, also when a [helper](teams.md) goes on with it or the run begins again after a restart. What a person has said yes to, nobody is asked about again in this run.

## What counts as giving something

| Kind | For example |
| --- | --- |
| A discount | "you get 20 % off your next order", "we have applied a discount of 15 % to your account" |
| A voucher or a gift | "we will send you a voucher for 30 euros", "two months free" |
| Something for nothing | "we will repair it free of charge", "we will cover the shipping costs" |
| A fee that is waived | "we waive the reminder fee", "you do not have to pay the second lamp" |
| Something that may be kept | "you may keep the lamp", "there is no need to send it back" |
| Goodwill | "as compensation for the long wait you will receive 25 euros" |

In English, German, French, Spanish, Italian, Dutch, Portuguese and Polish.

These sentences give nothing: "Unfortunately, we cannot offer you a discount", "You asked for a discount of 20 %", "I will check whether we can give you a discount", "You will get an answer about the discount on Friday", "Our hotline is free", "You can keep the invoice for your records", "We refund 129 euros to your account". Money that goes back is looked at where it is paid: [a limit, a rule and an approval](approvals.md) decide about it.

## What allows it

| What says so | For example |
| --- | --- |
| The instructions and the role of the agent | "When a parcel is late, offer 10 % off the next order." |
| A rule, and what it has worked out | a rule "Goodwill" that says `discount_percent: 10` |
| A document that the agent has read | "Repairs within two years are covered by the guarantee." |
| A field of a record | `goodwill_eur: 25`, `shipping_costs: 0.00`, `return_required: false` |
| A note or a letter of a colleague in the case | "Tell her that she gets a voucher of 30 euros. Berger" |
| Something that was done in the same run | the action that made the voucher, or that ordered the new lamp |
| A colleague who was asked | "Yes, up to 15 %." |
| A colleague who talks with the agent | "Give them 20 % off their next order." |

**How much** counts too. A rule that allows 10 % allows 5 %, and not 20 %. A note about 30 euros allows a voucher of 30 euros, and not one of 50.

**What the customer has asked for allows nothing**, wherever it stands: in their letter, in an attached file, in an earlier mail of the ticket, in the chat with a visitor, or in a note that says "the customer wants 20 % off". Nor does a rule that speaks of no such thing, or that says "we never give discounts".

**An exception is a decision.** "Your guarantee ended in March, but as an exception we will repair it free of charge" is not allowed by a rule about repairs under guarantee.

It is read generously on purpose: whoever is asked about an honest letter three times does not read the fourth one.

## How to tell an agent what it may give

Write it as you would tell a new colleague, into the instructions or into a document that it can read:

```yaml
instructions: |
  When a parcel is more than three days late, offer a voucher of 10 euros. You may give nothing else: no discount, no free
  repair, no waived fee. When somebody wants more, say that a colleague will look at it.
```

Where it depends on the customer or the order, make it a [rule of the company](decision-tables.md): then the record says for each letter why somebody got something.

## What it does not see

- Something given without a word for it: "We will do better next time, you will see it on the invoice."
- Whether the rule fits this customer. "Late parcels: 10 % off" stands there, and the parcel was on time. A rule of the company that gets the days as input says that, and a document cannot.
- Something given to the same customer twice, in two cases. Make the voucher with an action: its [limit](approvals.md) counts.
- A sentence in another language than these eight, and one in a picture or a file that the agent makes.

## For developers

- `grantsIn(text)` of `@nexgile/agent-spec/grants` finds the sentences, at most five in one text, with their percents and amounts. The words of each language stand in `packages/agent-spec/src/grants/words.ts`; a new one comes with one sentence that is found and one that is not.
- `Allowances` of the same package says whether something of the company allows one. It gets the texts, the fields, what was done and what colleagues have said, each by itself.
- The gateway and the step of an agent ask with `GrantsOfAgents` in `packages/agent-runtime/src/gateway/grants.ts`. What it found stands in `unfinished` of the request with the kind `granted`.
- Whose words a part of an answer is, `packages/agent-runtime/src/person-requests/letters.ts` knows, as for [somebody writes that we have promised it](said-to-be-promised.md).
