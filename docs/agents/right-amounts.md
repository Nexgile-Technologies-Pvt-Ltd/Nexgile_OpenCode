# A right number that is the wrong amount

Anna has paid 100 euros for a lamp and sends it back. The agent reads her order, and the order says `net_amount: 84.03`, `tax_amount: 15.97`, `gross_amount: 100.00`. It writes: "You get 84.03 euros back." The number was really read, it stands in Anna's own order, and there is no sum in the letter that could be wrong. So no other check finds anything, and Anna writes back, or she says nothing and has lost 15.97 euros.

So a program looks at each amount in a letter, in an answer and in an action that pays: what is it where the agent has read it? No model is asked, so it costs nothing and takes no time. It is always on, and nobody has to switch it on for an area.

## What it finds

| What the agent has read | What it writes | What is wrong |
| --- | --- | --- |
| `net_amount: 84.03`, `gross_amount: 100.00` | "You get 84.03 euros back." | The tax is not in it |
| `amount_cents: 8403` | "You get 8,403 euros back." | The system counts in cents, so it is 84.03 |
| `total: 120.00`, `currency: CHF` | "You get 120 euros back." | It is another currency |

Whether the tax is in an amount, three things say:

- **the name of the field:** `price_excl_vat`, `Netto`, `total_ht`, `base_imponible`, `NETWR` in SAP;
- **the numbers beside it:** where a field and the tax beside it make a third one, the first is without the tax, whatever it is called. That is how `subtotal` and the lines of an order are known;
- **a text that the agent has read,** such as the text of an invoice: "Net 84.03 EUR, VAT 15.97 EUR, total 100.00 EUR".

For cents it is the name of the field (`amount_cents`, `amount_minor`, `preis_cent`), or the same amount that stands somewhere else in full.

## What it says nothing about

- A letter that says so itself. "84.03 euros plus VAT", "84,03 € zzgl. MwSt.", "84,03 € HT", "84,03 € sin IVA" and "All prices are without VAT" are right, and so is a table with the net amount, the tax and the total. The words are known in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish.
- An amount that also stands somewhere as the letter means it: in another field, in a text, in the agent's own instructions, or in the message of whoever wrote.
- An amount with a discount. 100 less 10 is 90, and that is what somebody pays, even where the field is called `net_amount`.
- An amount on which there is no tax, such as of something that was sold abroad.
- A salary, a weight, a number of pieces, and a payout after fees. "Net" means something else there.
- A letter to colleagues: they speak of amounts without the tax among themselves. Cents and another currency are told there too.

## What happens then

1. **The agent hears it first.** Nothing is done. It reads which amount it is, where it stood and how much it is rightly: `"text" says “84.03 euros”: you have read it in the field “net_amount”, and there the tax is not in it. With the tax it is 100.00 EUR`. It writes the right one, or says beside it that the tax comes on top. In the record it is the refusal `wrong_amount`.
2. **What it sends again all the same, a person reads.** The role is the one that the action names for its approval, or the owner of the action where it asks nobody.
3. **The person changes it, says no, or says yes.** The request says at the top "An amount is another one than it says", with the field and the right amount.

**Money that an action moves** is looked at in the same way: a refund of 8403 euros out of `amount_cents: 8403` is a hundred times too much. Cents and another currency are told for each action. Whether the tax is missing is asked only of an action that is called a payment or a refund, because an entry in the books is without the tax on purpose. An action that wants the amount without the tax, or counts in cents itself, says so in the name, the title or the description of its field: "The amount without VAT", "The amount in cents". Then nobody hears of it.

**An answer in a conversation** is looked at before anybody reads it, for visitors and for employees. While it is written, such an amount waits until its paragraph is over, because "plus VAT" can come behind it. The agent hears it once, and what it says again can be read. Whoever asks "How much is it net?" gets the amount without the tax.

**A step of the workflow** that sends what an agent has written, or pays what it has found out: the agent hears it at the end of its own step, when it can still write anew. What stays, a person is asked about before the step does it. What the workflow itself takes out of a system, no model has chosen, and nothing is said about it.

**Hidden values** stay hidden. What was read [with a person's own access](person-access.md) is for nobody else: the request says that the amount is without the tax, and neither the field nor the right amount.

## What it does not see

- An amount that the agent has worked out itself. Whether a sum is right, [another check](unfinished-letters.md) looks at.
- An amount of another line, of another order or of another day.
- A system that calls an amount only `amount`, has no tax beside it, and says nowhere that it is without one.
- Cents under a plain name, such as `amount: 8403`, when nothing else says 84.03. Name the field so in the `output` of the read, or write "in cents" into its description: the agent reads that too.

## For developers

- `AmountsRead` of `@nexgile/agent-spec/claims` finds it, each with `written`, `is` (`without_tax`, `in_cents` or `other_currency`), the `field` in which it stood, and what is `right`. The words for a tax in the names of fields stand in `packages/agent-spec/src/names/tax.ts`, where the [map of the company](business-map.md) reads them too, and the words of a letter in `packages/agent-spec/src/claims/amounts-read.ts`. A new word belongs there, with one letter that is found and one honest letter that is not.
- The gateway looks with `RightAmounts` in `packages/agent-runtime/src/gateway/right-amounts.ts`. What it found stands in `unfinished` of the request, as the kind `wrong_amount`, with `amountIs`, the field in `read` and the right amount in `is`. `askedBy` is `letter-check` when nothing else asks. Answers in a conversation are looked at by `TalkAmounts` in `packages/agent-runtime/src/agent-step/right-amounts.ts`.
