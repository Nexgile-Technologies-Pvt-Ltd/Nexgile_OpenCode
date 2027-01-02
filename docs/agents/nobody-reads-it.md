# The answer goes to noreply@, and nobody ever reads it

Anna Miller opens your website and writes into the form: "My lamp is broken." The website sends that on to your service. The email comes from `noreply@shop.test`, and her address stands in the text. An agent reads it, writes a friendly answer, and sends it to the address from which the email came.

Nobody opens that mailbox. Nothing comes back either, so the run is done, and everything looks fine. Anna waits for two weeks and then writes that she has never heard from you.

So the Runtime looks at each address to which something goes. Nobody has to switch it on. No model is asked, so it costs nothing.

## Which address nobody reads

| How the Runtime knows it | For example |
| --- | --- |
| **The address says so** | `noreply@shop.test`, `no-reply+4711@…`, `orders.noreply@…`, `do-not-reply@…`, `nicht-antworten@…`, `ne-pas-repondre@…`, `no-responder@…`, `mailer-daemon@…`, `wordpress@…`, `ben@noreply.shop.test` |
| **The email says so** | "Please do not reply to this email.", "This mailbox is not monitored.", "Bitte antworten Sie nicht auf diese E-Mail.", "Merci de ne pas répondre à ce message." |
| **Your own website has sent it**, and its head says who wants the answer | from `website@shop.test` to `service@shop.test`, with `anna@hill.test` in the field for answers (`Reply-To`) |

In English, German, French, Spanish, Italian, Dutch, Portuguese and Polish. What stands in an older email that hangs below counts for nothing, and neither does a sentence with a condition: "If this email is not for you, please do not reply."

`norbert.reply@hill.test` is a person, and so is `snoreply@hill.test`.

## Who waits for the answer

1. **The address in the field for answers** of that email (`answersTo` in Gmail and Microsoft 365, `Reply-To` in others).
2. **The address in the form**, behind "E-mail:", "Your email", "Adresse e-mail :" or "From:", or in the line below it.
3. **Any other address in the text**, when it is not one of whoever has sent it and not the one to which it went.

Of several, all are told, and nobody has to guess. Of a whole mailbox, the email counts whose number the action names.

## What happens

1. **The agent hears it first.** Nothing has happened. It reads that nobody opens this mailbox, and who most likely waits for the answer. It writes to them. In the record this is the refusal `nobody_reads`.
2. **When it sends it there all the same, a person decides**, also where the package asks nobody. They read above the buttons, in the Console and on the card in Slack, Teams or an email:

   > **Nobody would read this**
   > To: nobody opens the mailbox "noreply@shop.test". Most likely anna@hill.test waits for the answer.
   >
   > Say yes only when you know that somebody reads it there, or a program does.

   With "No, take anna@hill.test" the agent writes to her. In the request, `askedBy` is `no-reply-check` when a person is asked because of that alone.
3. **For what a step of the workflow sends, a person decides at once.** `to: ["${input.from}"]` is the most common way to answer a form wrongly, and nobody can tell a step to look again. [Repair the workflow](#in-a-package).

It holds for the field that says who gets something, such as `to` and `cc`, and for the customer of a ticket, a contact or an order: their system would write to nobody. An answer to a ticket by its number is looked at too, when the system names the form as the one who has asked. Then the system itself writes to that address, so change there who has asked, or let the run write a new email.

Nobody is asked about an internal note, a draft, or an action that takes an address out of a list. What a person does themselves, they decide themselves.

## A mail to such an address on purpose

An order to a machine, such as the end of a subscription, can go to an address of this kind.

- **Write the address into the package**, into the action, the workflow or the instructions of the agent. Then it is right, and nobody is asked.
- **Or say yes once.** In the same run nobody is asked about this address again.

## Whoever has filled in the form is the sender

For the mail program, every letter through the form is from the same sender, and a program has written it. Both would be wrong here. So where an email comes from such an address and the form names one person from outside, the Runtime takes it as the letter of this person:

- **In the line, and for `limit.per_sender`**, each of them [counts for themselves](starts.md#one-sender-with-very-many). Otherwise the twenty-first customer of an hour is held because of the twenty before.
- **A danger, a wish for their own data or a day until which they want it** is found in their letter, also when the website marks its emails as [automatic](danger-in-a-letter.md). A newsletter from the same address stays what it is.
- **For the limit of messages to one person**, the first answer to them [is an answer](messages-to-one.md).
- **The language of the answer** is the one in which they have typed, and not the one of the fields of your form. [More on that](their-language.md).
- **Nothing proves who has filled it in.** Anybody can type any name there. So whoever is asked for a yes [reads that](who-sent-it.md) above the buttons.

With two addresses in the form, or with one that only stands somewhere in the text, nobody is sure, and the letter stays the one of the form. So it does with an address of your own company.

## In a package

Take the address for the answer from the field for answers, and let an agent or a rule take it from the text where it is empty:

```yaml
input: { mail: "${output.mail}", from: "${output.from}", answersTo: "${output.answersTo}", text: "${output.text}" }
```

Better still, have the website set the field for answers (`Reply-To`) to the address that somebody has typed. Nearly every form can do that, and then a colleague who answers the mail writes to the right person as well.

## What it does not see

- **A mailbox of a usual name that nobody opens**, such as `info@` of a company that is closed. When something [comes back](came-back.md), you hear of it.
- **An address that the form has asked for and that somebody has typed wrongly.** The Runtime tells an [address that stands nowhere](who-gets-it.md), and this one stands in the form.
- **Another address for the answers in an ordinary email.** A supplier that writes from one address and wants the answer at another one can be a fraud, so nothing is changed there. [Look twice](who-sent-it.md#what-proven-does-not-say).
- What an agent answers in a conversation, and the output of a step that no action sends.

## What was read with the access of a person

When the email was read [with a person's own access](person-access.md), others read that it names somebody, and not whom. Where the area hides addresses from its models, the agent reads the [signs](personal-data.md) for both addresses, and can write to the right one with its sign.

## The answer goes to a colleague

What is written for Anna can go to Eddie as well, when he has passed her letter on. That [is held in the same way](passed-on.md#the-answer-goes-to-the-colleague).

## For developers

- `takesNoMail(address)`, `saysNoReply(text)`, `answerTo(mail)`, `asWritten(value)` and `writerOf(mail)` of `@nexgile/agent-spec/no-reply` know all of it. A new word comes with one address or one sentence that is found and one that is not.
- The gateway asks with `MailboxesOfNobody` in `packages/agent-runtime/src/gateway/nobody-reads.ts`, and keeps what it found as `nobodyReads` of the request.
