# Something of another customer in a letter

"Dear Anna, we pay the money back to DE02 1203 0000 0000 2020 51." The letter goes to Anna, at her right address. The account is Ben's. The agent has looked at five orders to find the one that Anna means, and has taken this line from the wrong one. It has really read the number, so a check that [nothing is made up](unfinished-letters.md#what-the-agent-has-read-nowhere) finds nothing. Anna reads where Ben has his account, and the money goes to him.

So a program looks at each letter before an action sends it: does something in it stand in the record of somebody else, and nowhere else? No model is asked, so it costs nothing and takes no time. It is always on, and nobody has to switch it on for an area.

## What it finds

Names, addresses, email addresses, telephone numbers, bank accounts, numbers such as the one of an order or a parcel, and amounts.

Whose they are, the answers say that the agent has read:

| What was read | Whose it is |
| --- | --- |
| The record of a customer, of a supplier, or of another person | Their own |
| An order with `customerId`, `customer.email`, `customer_name` | The one of this customer, with all lines, parcels and invoices that stand in it |
| A parcel that names only its order | The one of whoever the order belongs to |
| What came back for a question with the number of one customer | Theirs, also when the answer itself names nobody |
| An email with its sender | The sender's |

Who gets the letter, the action says: an email address, a telephone number, the number of a customer, or the number of an order, an invoice or a ticket that belongs to somebody.

Then something is told only when it stands in the letter **and** in a record of somebody else of the same kind, a customer for a customer. Nothing is said about:

- what stands in a record of the reader too, such as a price that both have paid;
- what stands in the case itself: in the letter of the customer, in a file of theirs, in what a person has written to the agent. Whoever has written it knows it;
- what belongs to nobody: the telephone number of a shop, the price of a thing, whoever works on the order. What stands at three people or more is nobody's either;
- the supplier and the carrier in a letter to a customer, and the customer in a letter to a supplier;
- a name that two people have, when nobody can tell which one is meant.

Two addresses of one company are one reader, and so are two records with one email address or one number.

## What happens then

1. **The agent hears it first.** Nothing is done. It reads what it is and at whom it has read it: `"text" has the account “DE02 1203 …”, and you have read it at Ben Weber (K-1002) alone`. It can take the right one from the record of whoever gets the letter, or leave it out. In the record it is the refusal `of_somebody_else`.
2. **What it sends again all the same, a person reads.** The role is the one that the action names for its approval, or the owner of the action where it asks nobody. Each of them is told once in a run, also when a [helper](teams.md) goes on with it or the run begins again after a restart.
3. **The person changes the text, says no, or says yes.** The request says at the top "Something in the text belongs to somebody else", with whose it is. There are honest letters like that: a neighbour has taken the parcel. When the letter itself says that somebody writes for somebody else, such as a daughter for her father, [other rules hold](for-somebody-else.md).

**A step of the workflow** that sends what an agent has written is looked at in the same way. A step writes no text anew, so a person is asked at once. Of what the workflow itself puts into a letter, nothing is said: no model has chosen it.

**When a person is asked anyway**, because the package wants it, the request says it too, and it is never among those that people can [decide together](approvals.md#what-a-person-can-say). On a card in Slack, Teams or an email it stands as well.

**Hidden values** stay hidden. Where the [content rules](content-rules.md) put a sign in the place of a name or an account, the signs are compared, and the agent reads only signs. What was read [with a person's own access](person-access.md) is for nobody else, so the request says that it belongs to somebody, and not to whom. Who may not read the values of a request, such as an auditor, does not read them here either.

## What it does not see

- **An answer in a conversation.** Whoever asks there reads what they may read: the access of the reads decides that. What an action of a conversation sends out is looked at.
- **A letter to a colleague.** An employee may read about all customers. An address of the company's own domains or people is no stranger.
- **Drafts and notes.** An action that is called a draft, a note or internal goes to nobody yet.
- **An address that the package names itself**, such as a list for a daily report: there somebody has decided who reads what.
- Records that say nothing about whose they are, and a letter of which nothing says who gets it. To which address it goes, is [looked at too](who-gets-it.md).
- What stands in the running text of a document or a website, and not in a field of a record. Of a mail that somebody has sent, the addresses, telephone numbers and accounts in its text count as theirs.
- What the agent tells in its own words: "the other customer has lost her job".
- A letter with a file. What stands in the file nobody compares.

So a read that gives an agent only the records of one customer is better than any check behind it. When `list-orders` needs the number of the customer, the agent never sees the orders of somebody else.

What the letter says to a customer and is for colleagues, is [looked at too](for-colleagues.md).

## For developers

- `ofSomebodyElse({ texts, input, answers, began, said, ours })` of `@nexgile/agent-spec/claims` finds it, each with `written`, its `kind` and `whose` it is. The words by which it knows a customer, a supplier, a name or a number stand at the top of `packages/agent-spec/src/claims/of-others.ts`. A new word belongs there, with one example that is found and one honest letter that is not.
- The gateway looks with `LettersOfOthers` in `packages/agent-runtime/src/gateway/of-others.ts`. Its `goesOut` decides which actions are letters. What it found stands in `unfinished` of the request, as the kind `of_another`, with whose it is in `read`. `askedBy` is `letter-check` when nothing else asks.
