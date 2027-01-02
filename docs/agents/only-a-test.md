# A test writes to a real customer

Somebody tries a new agent. They copy a real letter into it, because that is the best test, and the area for tests has the real mailbox, because there was no other. The agent does its work well: it writes to anna@hill.example that her contract ends on Friday. Anna has never cancelled anything.

An area for tests [says so on each page](runtime.md#an-area-for-tests-says-so), and that is why people press lightly there. Nothing keeps such an area from using a real mailbox, a real telephone service or a real chat. So in an area with `forTests: true` a person decides before something goes to somebody outside of the company, also where the package asks nobody. Nobody has to switch it on, and in an area for real work nothing changes.

## What a person is asked about

| What | How the Runtime knows |
| --- | --- |
| **An email, a message, an invitation to an appointment** | An address of somebody outside stands in it: in "To", in "Cc", among the guests, or in any other field of an action that writes to people. Also when it stands in the package and not in the input |
| **A text message or a call** | Every telephone number counts, because nobody can say whose it is. So does a chat with one person |
| **An answer** whose field is a ticket, a conversation or another email | Only the other system knows who gets it. Who stands in the emails that the agent has read says whether that is somebody outside. When nothing does, a person decides |
| **Something that everybody can read**: an answer to a review, a post | It always counts |

Nobody is asked about:

- **Colleagues**, whose addresses are those of the company. Who they are is the same as [everywhere else](who-gets-it.md).
- **The person for whom the agent works**, with the address with which they signed in.
- **Addresses that belong to nobody**: `example.com` and its siblings, and all that end in `.test`, `.example` or `.invalid`. (On this page they stand for the addresses of real people.)
- **A draft**, and everything else that only the company sees. Whoever sends the draft is a person.
- **Somebody who knows that it is a test**, when [an administrator has said so](#who-may-get-something-from-tests).
- **Made-up systems**: [made-up apps](made-up-apps.md), and what is made for a single [try of a draft](try-a-draft.md).
- **What a person does themselves**: when they undo something, take it over, or [try one action alone](try-a-draft.md) with values of their own.

[The tests of a package](tests.md) are not asked either. They reach systems for tests only, and nobody would be there to answer.

## What the person reads

Above everything else, and on the card in Slack, Teams and the other chat programs as well:

> **After a yes this goes out for real**
> This area is for tests. But this would go to: anna@hill.example

"This area is for tests, not for real work" no longer stands beside the yes then. Where only the other system knows who gets it, it says "whoever is answered".

**One press sends it to themselves**: "No, send it to me (mia@acme.test)". The agent hears that this is only a test, and sends the same email to that address. Nobody is asked once more for it, because a colleague gets it. Whoever else of the company stood in it still does. There is no such button for a telephone number, for an answer, for a step of a workflow without an agent, and where somebody does not see the addresses.

Who decides is the role that the action names for its approval, and the operators of the area where it names none. Several of them are never decided with one press. In the request, `askedBy` is `test-check` when a person is asked because of that alone. In the record the check is called `a test for real people`, and it names the fields and no address.

A program that [asks this agent](asked-by-others.md) for its person reads `realPeople` beside the question: a list of who would get it.

## Who may get something from tests

An administrator says it on the page **People and keys**, under **Tests and real people**. The part stands there only in an area for tests.

| Field | What belongs there |
| --- | --- |
| **These people know that it is a test** | One on each line: an email address, a telephone number with its country, or a domain for everybody there, such as the agency that tests with you. A domain at which everybody can get an address, such as the one of a large mail service, is refused: your customers have theirs there too. Name each address |
| **Through these connections nobody gets anything for real** | A sandbox, or a mailbox that catches everything. Then nobody is asked about what goes there |

**A connection that is marked [for tests](connections.md) is asked about all the same.** The mark says that the system is no loss when something goes wrong in it. But a mailbox that is only there for tests still sends its emails to whoever stands in them. Tick it here when it does not.

A reason goes into the record with each change, and it holds for the next thing that goes out. What already waits for a person still waits. In the [settings](runtime.md) the same stands in the area:

```yaml
areas:
  finance-try-out:
    forTests: true
    testsReach:
      people: [agency.example, tester@hill.example, "+49 170 1234567"]
      connections: [mail-sandbox]
```

In an area without `forTests: true` the program does not start with `testsReach`, because there it would say something that nobody means.

## What it does not see

- **An action of your own system that sends to whoever stands in that system.** "Send the reminder for invoice 4711" has no address in it, and nothing says that somebody gets an email. Give the area the sandbox of that system. [Nothing says that this system is one for tests](runtime.md#an-area-for-tests-says-so) still stands beside the yes when a person is asked.
- **The guests who are in an appointment already**, when only its time changes: the calendar tells them, and the input does not name them.
- **Something that the other system sends by itself** because a record changed, such as the email of a shop when an order is set to "shipped".
- **A chat of a messenger** can be held, but not named on the list, because it has no number that somebody could write there. Tick the connection.

A Runtime for [development](dev.md) is for tests as a whole, so it asks in every area.
