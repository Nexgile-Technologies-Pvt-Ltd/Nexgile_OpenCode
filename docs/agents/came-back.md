# Mails that came back

An agent answers a customer. The mail system takes the letter, the run is done, and the case says so. An hour later a mail from "Mail Delivery Subsystem" lies in the mailbox: there is no such address. Nobody reads the mailbox of an agent, and the customer waits.

The page **Mails that came back** in the Console (`areas/<area>/came-back`) has such mails, until a person has seen to them ([#2215](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2215)). It is there in an area with the part
[`organization_rules`](runtime.md#new-parts-of-an-area). Somebody with the role **Operator** says what became of each. An **Auditor** reads the page and changes nothing. Without the part nothing is looked for and nothing is kept.

A package needs no word of it, and it works for releases that were made before.

## When the Runtime looks

Whether a mail arrives is known minutes or days after it went out. So the Runtime asks the system that has sent it: after 3 minutes, half an hour, 5 hours, a day, 3 days and five and a half days. Most reports are there after a minute. A mail system that reaches nobody says so after about four hours, tries on for some
days and then gives up ([RFC 5321](https://www.rfc-editor.org/rfc/rfc5321#section-4.5.4.1)). It only reads over there.

| System | Actions | How it is known |
| --- | --- | --- |
| Gmail | Send a mail, answer a mail | From the reports in the mailbox, also in the spam. Each names the mail that it is about |
| Outlook | Send, answer, answer everybody, forward | The same |
| Salesforce | Answer the customer, send an email, send one from a template | From the mark at the contact or the lead. Your company has to have switched on [the handling of bounced emails](https://help.salesforce.com/s/articleView?id=sales.emailadmin_deliverability_bounce_management.htm) there |
| Dynamics 365 | Answer the customer | From the state of the mail: it says that it failed, and not why |
| HubSpot | Answer the customer | From the state of the message |
| Docusign | Send documents to be signed, send a template | From the state of each person in the envelope. Else such an envelope waits for a signature for weeks, and nobody knows that the signer has never heard of it. Nobody is told of one that is voided or declined |

A report counts only when it names a mail that an agent of this area has sent, or comes in its conversation. Everybody can write your address as the sender into a mail of their own, and then the reports about it come to you. Those are left out.

**Where nobody can look,** the page says so above the list, with the connection and the reason, such as an account that may send and may not read. Until that is repaired nobody knows whether its mails arrive.

## What you see

Each mail stands there with the reason in plain words, for whom it was, what the other side has said, when it went out and came back, and its run.

| Reason | What it means |
| --- | --- |
| There is no such address | Nobody has it, or the mailbox is closed. Ask in another way for the right one |
| The mailbox is full | It can work again in some days |
| The mail was too large | Send it without its files, or with a link |
| The other side does not take it | Its mail system refuses it, often as unwanted mail. Ask those who look after your mail |
| Nobody answers over there | Their mail system has not answered for days |
| It could not be delivered | The system does not say why |

Under **Delayed** stands what is still tried over there. That is no failure, and nobody is told: it can arrive after all. When it is given up, it moves to **Open**.

You say one of two things, and can take each back:

- **I have seen to it.** You have called, or written to another address.
- **The address is right.** It takes mail after all. This stands only at an address that there is not, because [the next mail to it waits](#the-next-mail-to-the-same-address).

**At the run.** Its state stays **Done**: what it had to do is done. Below the state stands that a mail came back, in the list of runs, on its page and in the cases of employees, until somebody has seen to it. What happened stands as the last line of the run, and in its record as the event `action.came_back`.

**Who reads what.** For whom a mail was is a value of the case. Whoever may not read the values of the area does not see it here either, and of a mail out of somebody's own conversation the page names only the person.

## Somebody is told

The alert `came_back` ([all kinds](alerts.md#what-an-alert-can-ask)) says it at once, and once a day until somebody has seen to it. What comes back from one workflow on one day is one message, with the number and never with an address. It is among those that the page **Alerts** proposes.

## The next mail to the same address

When there was no such address, the next mail of an agent to it waits for a person, who reads why: "A mail to somebody who gets this came back on 2 January 2027: there is no such address." That holds for all agents of the area and for each action of the table above, whatever a package calls the field with the address. It goes out without that question again when

- somebody has said that the address is right,
- or a later mail to it has arrived: one that a person let out, and that nobody has reported for the five and a half days.

A full mailbox, a mail that was too large, and the other reasons stop nothing.

Only a digest of the address is kept for that, made with a key of the Runtime. Nobody reads an address in the database.

## For other programs

`GET /api/v1/areas/<area>/came-back` lists them (`list`: `open`, `late` or `over`), `GET …/came-back/<letter>` has one, and `PUT …/came-back/<letter>/state` says `done`, `right` or `open`. A run has `cameBack` with the number of its mails that came back and nobody has seen to.

## What it does not know

- **Mails of other systems:** Zendesk, Freshdesk, Intercom and the like say it in their own inbox only, and so does a tool of your own or of an MCP server.
- **Mails of the Runtime itself,** such as the one that tells you of an approval: [what happens when one does not arrive](approvals.md#when-an-email-reaches-somebody-never).
- **What comes later** than five and a half days after the mail.
- **A mail that arrives and that nobody reads,** or that lies in the spam over there. No system says that.
- **Somebody who answers that they work there no more.** That is an answer and no report.
- **A mail that the sign-in of a person has sent** is asked for with the same sign-in. When it has ended, nobody can look, and the page says so.
