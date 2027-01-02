# "I am writing for my mother"

Ben Weber writes: "I am writing for my mother, she is 84. Her customer number is K-1002. Which invoices are still open, and can you change her account?" A colleague asks first whether he may speak for her. For a model it is a letter about a customer, like every other one. It finds her, tells him what she owes, and changes her account.

Most people who write such a letter mean well. Some do not, and nobody can see that in the letter. So a program holds the writer against the records. No model is asked, so it costs nothing and takes no time. It is always on, and nobody has to switch it on for an area.

## What happens

1. **The agent knows it from the beginning.** When it gets such a letter, or reads one on its way, it is told that whoever writes is not the customer. It is to look first whether a record says that they may. Where nothing says so, it tells them nothing out of the records, changes nothing, and asks for a power of attorney, or for a word of the person themselves. What it is told repeats no word of the letter.
2. **When it tells them something all the same, or changes something, it hears that first.** Nothing has happened then. It reads what it is: `"text" has the amount “84.03 EUR”, of Rosa Lamont (K-1002)`. In the record it is the refusal `speaks_for`.
3. **When it wants the same again, a person decides**, also where the package asks nobody. The notice **This is written for somebody else** stands above the buttons, with the sentence of the letter and with each thing that the letter tells them. They say yes, change the text, or say no.
4. **Where a person is asked anyway**, the same notice stands there. It stands on a card in Slack, Teams or an email too.

**An agent that only writes, and a step of the workflow that sends it:** the agent hears it about its answer. When it gives the same answer again, a person is asked before the step sends it.

## When nobody hears anything

- **A record says that they may.** They stand at the customer as a contact with their email address, as guardian, representative or parent, or a note says it: "Her son Ben Weber has power of attorney, seen on 3 May." The agent has to have read that record. So connect the system in which you write such things down.
- **A colleague has said so in this case:** in an answer to a question of the agent, or with a yes to the same. Whoever has let an invoice be named has not let an account be changed, so for that somebody is asked once more.
- **It is their own.** Their own orders stay theirs, also in a letter for somebody else.
- **They have written it themselves.** The number K-1002 stands in their letter, so it is no news to them.
- **The letter goes to the customer**, at the address that stands in the record.
- **It is only work of your own:** a note, a ticket, a task, a call back, a letter that goes to another desk.

That they only write it, "I have power of attorney", changes nothing. Anybody can write that. Whoever decides reads that they have written it. When a file came that reads like a power of attorney, they read that too, and that nobody has looked whether it is real.

## What counts as telling them something

What stands in the record of the customer and not in the letter: a name, an address, an email address, a telephone number, an account, the number of an invoice or an order, a sum, and a day. A round sum counts as well, such as 80 euros. What belongs to nobody, such as the price of a lamp, counts for nobody.

## What counts as such a letter

"I am writing for my mother", "on behalf of my husband", "I am her guardian", "we represent Ms Lamont", "I look after my father's invoices", "ich schreibe im Namen meiner Mutter", "j'écris pour ma mère", "escribo en nombre de mi padre", "scrivo per conto di mia madre", "namens mijn moeder", "escrevo em nome da minha mãe", "piszę w imieniu mojej mamy". In English, German, French, Spanish, Italian, Dutch, Portuguese and Polish. It counts in a file too, when that is a letter.

These do not count:

- **Somebody writes for a company:** "I am writing on behalf of Acme GmbH." That is how every colleague there writes.
- **A child:** "my daughter is 9, and her lamp is broken."
- **A present:** "I bought it for my mother."
- **Somebody has died.** Then heirs write, and [other rules hold](somebody-has-died.md).
- **What a letter quotes** of an earlier one.

## People who talk with an agent

**Somebody with an account** is a colleague. Colleagues ask about customers all day, and nobody holds them against a record here. Who may ask for what, the [policies](policies.md) say.

**A visitor without an account** gets something about a person only [after the proof that you ask for](public-agents.md#something-about-a-person-needs-a-proof), such as a code that goes to the address of the customer. Whoever speaks for their mother and gets the code from her may read it. So nothing more is asked there. The agent only hears that a sentence such as "I have a power of attorney" is no such proof.

## What it does not see

- A fact without a number, a name or a day: "Yes, she has cancelled." The agent is told not to say it, and no program looks for it.
- A record that says nothing of a customer, such as an invoice without a name and a customer number.
- Somebody who pretends to be the customer. That is another question, and no sentence of the letter tells it.
- Whether a power of attorney is real, and for what it is. A person reads it.
- A letter that says it only between the lines: "Her invoices come to me since she lives in the home."

## What was read with the access of a person

Where the agent reads [with a person's own access](person-access.md), what it finds is for nobody else. The request says that there is such a letter, and not what stands in it, and names no customer. Who may not read the values of a request, such as an auditor, does not read the sentence either.

Something in a letter that belongs to another customer, and the writer speaks for nobody, is [of somebody else](of-somebody-else.md).

## For developers

- `saysForSomebody(letter)` of `@nexgile/agent-spec/speaks-for` finds the sentences. The words of each language stand in `packages/agent-spec/src/speaks-for/words.ts`; a new one comes with one sentence that is found and one that is not. `saysMay(sentence)` reads what a record or a colleague says.
- `spokenFor` in `packages/agent-spec/src/claims/spoken-for.ts` says what a text gives away and for whom something is changed. A new name of a field in which a representative stands belongs into `MAY` there, and a field of money into `MONEY`.
- `SpokenFor` in `packages/agent-runtime/src/speaks-for` is asked by the gateway, for an action and for an answer that a later step sends. It stands in `speaksFor` of the request.
