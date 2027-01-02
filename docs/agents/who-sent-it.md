# An email says that it comes from Anna. Does it?

Anybody can write any address into an email. "We have a new bank account" with the address of your supplier is one of the oldest frauds, and an agent that reads the mail sees the same address as you.

The service that takes your mails in has looked at it. It asks the domain of the address whether it stands behind this mail, and writes what it found into the head of the mail. The [connection to Gmail](google-workspace.md) and the one to [Microsoft 365](microsoft-365.md) read that, and give each mail a word with it: `sender`.

| `sender` | What it means | What to do |
| --- | --- | --- |
| `proven` | The domain of the address stands behind the mail, or somebody of your own company sent it who was signed in | Go on. Read [what it does not say](#what-proven-does-not-say) |
| `not_proven` | Nobody can say. Many mails of honest people are like this | Do nothing that costs money or opens data because of the address alone |
| `failed` | The check has failed, and the domain wants such mails refused. Or the address is one of your own company, and the mail came from outside | Do nothing that it asks for |

Nothing has to be switched on. `read-mail` and `read-conversation` say it since version `"2"`, and the start `mail-came` since version `"3"`. An agent that reads such a mail also gets a sentence about it with the answer.

## Whoever says yes reads it

When a run was begun by such a mail or has read one, everybody who is asked for a yes reads it above the buttons: "Nothing proves who sent the email behind this. Before you say yes because of the name in it, ask the person another way, such as at a telephone number that you know already." The list of the inbox has a mark for it, and the cards in a conversation and in a [chat program](approvals.md#in-a-chat-program) say it too.

- **Which mails count.** The one that began the run, and each one that the run has read. Also those of the runs that belong together with it: the one that started it, the ones that it has started, the one that it repeats, and in a conversation all its messages. Of several, the worst is told.
- **It stays as it was** when somebody was asked, and it stands in the text that is kept with the decision.
- **It waits alone.** Where a package lets people decide equal small ones together, such a one is never among them.

**When the letter came through a form.** A website sends on what somebody has typed there. Its own domain stands behind that mail, so the mail is `proven`, and it says nothing about Anna. So whoever decides reads: "The letter behind this came through a form of a website. Nothing proves who has filled it in." How the Runtime knows such a mail stands in [The answer goes to noreply@](nobody-reads-it.md). Such a request does not have to wait alone: with a form, every letter is like this.

**When a colleague has passed the letter on.** Their own email is `proven`, and it says nothing about who has written the letter in it. So whoever decides reads: "A colleague has passed on the letter behind this. Nothing proves who has written it." More about such letters stands in [A colleague passes a customer's letter on](passed-on.md).

It is a help for whoever reads, and no limit. What must never happen because of such a mail belongs into the package.

Whether the mail is written to you at all is another question: [An email is written to somebody else, and we stand in the copy](only-in-copy.md).

## In a package

**Start only with proven senders.** Then all other mails stay in the mailbox and start nothing. Nobody is told about them, so use it where a person looks into the mailbox too:

```yaml
triggers:
  - id: order-came
    kind: app
    connection: mailbox
    start: mail-came
    version: "3"
    with: { onlyProven: true }
    input: { mail: "${output.mail}", from: "${output.from}", text: "${output.text}" }
```

**Or start with each, and let a person look at the others.** Give the word to the workflow, and let it choose:

```yaml
    input: { mail: "${output.mail}", from: "${output.from}", sender: "${output.sender}", text: "${output.text}" }
```

```yaml
  - id: who
    title: Is the sender proven?
    kind: choose
    branches:
      - id: nobody-knows
        title: Nothing proves it
        when: ${input.sender} != 'proven'
        steps:
          - { id: to-a-person, title: A person reads it, kind: end, result: to-a-person, message: "Nothing proves who sent ${input.mail}. A person reads it." }
    otherwise: { steps: [] }
```

A condition such as `from: example.org` of a start, or a list of addresses in a rule, compares what stands in the mail. Without `sender` beside it, anybody fits who writes that address.

## What "proven" does not say

- **It is about the address, and not about the name.** "Anna Miller" with the address `anna@exarnple.test` is proven when that domain stands behind it, and it is not `example`: look at the letters. So compare the address with the one that your own system has for this customer, and never with a name. An approver sees [letters of another alphabet](console.md#an-approval) that look like Latin ones.
- **It is about the domain, and not about the person.** At a large provider, everybody has an address of the same domain.
- **Somebody can have taken over the mailbox** of your supplier. Then the mail is proven, and it answers the last one that you wrote.
- **Answers can go elsewhere.** `answersTo` has the addresses that want the answer, when they are others than the one in `from`. In a mail that asks for money, that is a reason to look twice. When the mail comes [from an address that nobody reads](nobody-reads-it.md), it is the right one.

So for a new bank account, a new address for goods or a new password, ask the person another way: with a telephone number from your own system, and never with one from the mail. An agent can prepare all of it. The call is for a person. With `as_before`, a package makes sure that somebody is asked about [each other account than before](approvals.md#another-bank-account-than-before), also when the amount is small and whoever wrote the mail is proven.

## Honest mails that are not proven

- Mails that somebody passes on, and mails of lists that change the subject or the text.
- Mails of small companies that have never set up SPF, DKIM or DMARC.
- Mails of a printer, a scanner or an old program in your own house.

What helps is on the side of the sender: the administrator of the domain sets up DKIM and DMARC. [Google](https://support.google.com/a/answer/174124) and [Microsoft](https://learn.microsoft.com/en-us/defender-office-365/email-authentication-about) say how.

## When another service takes your mails in first

Many companies have a service against unwanted mails before Google or Microsoft. What Google or Microsoft sees then comes from that service, and the proof of the sender is often gone. So the word of that service counts. Open any mail from outside in its original form, look for the line `Authentication-Results`, and take the name at its beginning:

```yaml
          fields:
            mail_checked_by: mx.gateway.example
```

Only this name counts then, and where it has written nothing, the word of Google or Microsoft. Let that service remove lines with its own name from mails that come from outside. Most do. Otherwise somebody can write such a line into a mail.

## How it is read

The line is called `Authentication-Results` ([RFC 8601](https://www.rfc-editor.org/rfc/rfc8601)). Whoever sends a mail can write one into it too, so only the word of your own service counts, and only the one at the top: a service writes above everything that came with the mail. Google calls itself `mx.google.com`. Microsoft writes no name, and its word counts when it stands first.

- `proven`: DMARC has passed for the address that people see. Without DMARC, DKIM or SPF has passed for the same domain or for one above it. Or Exchange says that somebody of the company sent it who was signed in.
- `failed`: DMARC has failed, and the domain asks to reject such mails or to put them aside. Or Microsoft says that somebody uses an address of your company.
- `not_proven`: everything else, and each mail with two senders or without one.

Nothing is asked of anybody else for it, and nothing is guessed from the text. A mail that stands in the folder of sent mails has no `sender`.

## Where it is not said

- **Packages with an older version** of these actions and of the start. They work as before, and nobody reads anything about the sender. [Take the newest version](ready-connections.md#choosing-it-in-studio) to have it.
- **Mails that arrive in another system**, such as a case in Salesforce or a ticket in Zendesk. These systems have taken the mail in themselves, and the connections do not say what they found.
- **Events of other systems.** They prove who they are [with a signature or a key](starts.md#with-a-signature).
