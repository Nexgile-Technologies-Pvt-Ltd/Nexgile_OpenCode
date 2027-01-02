# What stands below each email

An agent answers a customer, friendly and right. The email ends with "Kind regards". **It does not say which company has written it**, where that company has its seat, or who leads it. Many countries want exactly that in the emails of a company, whoever
writes them. In Germany it is § 35a of the law about companies of the kind GmbH ([the text](https://www.gesetze-im-internet.de/gmbhg/__35a.html), [what a chamber of commerce says about emails](https://www.ihk.de/osnabrueck/recht-und-fair-play/handel-und-gewerbe/handelsrecht/pflichtangaben-auch-in-geschaeftlichen-e-mails-1100948)).
In the mailbox of a person the mail program puts it there. What an agent sends does not go through this program.

You could write into the instructions of each agent that it shall name the company. Then a model writes it, each time anew, and one day a number in it is wrong. So you write it once, and **the program puts it below each email. No model writes these words, and none can leave them out.**
Nobody has to change a package for it, and it holds for releases of before as well.

Without the rule everything is as before. The area needs the part [`organization_rules`](runtime.md#new-parts-of-an-area).

## Switch it on

| Where | How |
| --- | --- |
| For the whole organization | Studio, **Content rules**, the card **What stands below each email**. It holds [once the version is released](content-rules.md) |
| For one area | The [settings](area-settings.md) of the area in the Console (`content`), or the [settings file](runtime.md) |

```yaml
areas:
  support:
    features: [organization_rules]
    content:
      belowEmails:
        text:
          any: |
            Example GmbH, Musterstadt, Germany
            Commercial register: Musterstadt, HRB 12345. Managing director: Erika Beispiel
          de: |
            Example GmbH, Sitz: Musterstadt
            Amtsgericht Musterstadt, HRB 12345. Geschäftsführerin: Erika Beispiel
        except: [acme.com]
```

| Word | What it says | Without it |
| --- | --- | --- |
| `text` | The words: one text for all emails, or one for each language by its short name, such as `de`. `any` is the one for every other language and has to be there. Each has 10 letters or digits at least, 2,000 characters and 30 lines at most | The rule needs it |
| `except` | Who gets emails without it, up to 100: a domain such as `acme.com` or an email address | Everybody gets it |

**Ask your lawyer what has to stand there.** It depends on the country and on the form of the company. The program does not know it, and does not tell you that something is missing.

**An area that belongs to another company of the group** writes its own text. It takes the place of the one of the organization. Nobody gets an email without words because of this: only those are left out whom both leave out. An area has one text. Where two companies
work in one area, give each an area of its own.

In the Console a text in place of another one holds at once. Without the text, or with somebody more in `except`, a [second administrator](area-settings.md) has to say yes.

## Which text an email gets

- **The language is that of the letter**, as the program reads it in the words of the agent. What the customer wrote and what stands quoted below the answer does not count. Where there is no text for this language, or nobody can tell the language, it is the one for every other language.
- **Not twice.** When the same letters and digits stand in the email already, because the package has them in its template, nothing is added.
- **Not to your own people,** when all who get the email are in `except`. As soon as one other person gets it too, it stands there.
- **Where the system alone knows who gets it**, such as the answer to a case, it always stands there.

## Which emails get it

| From | What |
| --- | --- |
| Gmail, Outlook ([ready connections](ready-connections.md) `google-workspace`, `microsoft-365`) | Each new email, each answer, each email that is passed on, and each draft |
| Salesforce | The answer to a case, and an email that the agent has written |
| Dynamics 365 | The answer to a case |
| Instantly | The answer to somebody who has written back |
| The Runtime itself | The email with a question to [somebody outside](outside-answers.md), its reminder, the one with the code, and the one that says that it is over. In a [design](mail-designs.md) it stands at the end, and not where the footer of the design has the same |

These do **not** get it. Most of them have a place of their own for it, which holds for what people send there too:

| Not in | Why |
| --- | --- |
| Zendesk, Freshdesk, Intercom, HubSpot and other systems in which the same action answers in a chat or by email | They send the email, in the design that you have set there. Write it into that design |
| An email from a template of the system, a campaign, a newsletter | The template is a text of your company already |
| Docusign and other systems that write their own emails | The agent gives them a line or two, and the email around it is theirs |
| A connection of your own over HTTP or MCP, a program in a [sealed box](sealed-box.md), an agent that [works on a screen](computer.md) | The Runtime does not know that it is an email. Let the service behind it write it |
| An invitation to an appointment, a file that is shared | The calendar or the file service writes this email |
| An invoice, a letter as a file | It belongs into the template of the [document](written-files.md) |
| What the Runtime writes to your own people: what waits for them, alerts, the report of the morning | It goes to nobody outside |

## What people see

- **Whoever is asked** about an email sees it beside the letter as **Below the email stands**: on the page of the approval, in Teams and Slack, and when somebody tries the step in Studio. The yes is for exactly these words. When the company writes others before
  the email has gone out, the person is asked again, and nobody gets an email with words that nobody has seen.
- **The record** of the run keeps with the action what stood below it, so you can say in a year what the customer has got.
- **A call that goes once more,** because the answer of the mailbox was lost, has the same words as the first one.
- **In the Console** the overview of the area shows the texts, and whether they come from the organization.

The agent does not see them while it writes. In the answer of the action it reads what was added, so it does not send it once more.

## Where it is in the code

| Part | Where |
| --- | --- |
| The rule and its words | `packages/agent-spec/src/content-rules/below-emails.ts` |
| Which text an email gets | `packages/agent-runtime/src/below-emails`, asked by the [gateway](gateway.md) before each action and by the emails to people outside |
| Who writes it into the email | The function of the system in `packages/agent-connectors/src/run`, with `texts/below.ts`. The field `below` of an action in `app.yaml` [says that it does](ready-connections.md) |
| The pages | `apps/web/src/studio/content-rules/BelowEmails.tsx`, `apps/agent-console/src/pages/ContentRules.tsx` |
