# A second letter about the same case

A customer writes: "Please pay invoice 4711 back, 900 euros." A run begins. An hour later they write again: "I made a mistake, it is 90 euros." Meanwhile the run waits for somebody who says yes to 900.

Two runs for one invoice would pay twice. So the [key of the case](package-format.md) holds the second letter back, and there is still one run. But the second letter is not lost: it stands with the run, and whoever has to say yes reads it first.

Nothing has to be switched on for this.

## What happens with it

| What comes for a case that has its run | What becomes of it |
| --- | --- |
| The same once more: a system sends its event twice, or somebody presses twice | Nothing. It gives the same run |
| Something else: another amount, another date, a file that was not there | It is kept with the run. The run goes on with what it began with |
| [The same letter](the-same-letter.md), to another address of yours or over the form of your website as well | It is kept with the run, and nobody has to read it, also when it would be a case of its own |
| [Nothing but thanks](only-thanks.md): "Thank you so much for your quick help!" | It is kept with the run, and nobody has to read it: no run waits for it, and no yes is refused because of it |

What comes second is compared with what came last, field by field. So "900", "90" and "900" again are two things that came later. An amount or a time that is written in another way, such as `900` and `900.00`, is the same.

It goes through the same checks as the first one: the form of the input, the [checks of the content](content-checks.md), the [files](files.md), the class of the data. What does not pass is refused, as with every start. Its values are kept encrypted in the [record](record.md) of the run, and go with the data of the case.

It holds for every way in which a run begins: by hand, over an [access key](runtime.md#access-keys), by an [event](starts.md), from an [app](starts.md), and when the agent of another company [asks](asked-by-others.md). A [schedule](schedules.md) brings nothing for a case, a message in a [conversation](conversations.md) is a message, and somebody who [tries a workflow](dev.md) changes no other run.

## Whoever says yes reads it first

Above the buttons stands: "Something else came for this case", when and from whom, and each field that says something else, with what the run has and what came. The same stands on the cards in a conversation and in a [chat program](approvals.md#in-a-chat-program), and with a question that the run asks. The list of the inbox has a mark for it.

- **The yes is for what the run began with.** Nobody changes a run on its way. When the second letter is right, say no, give the reason, and start the case anew.
- **A yes that has not seen it does not count.** When something comes while the page is open, the page says so above the buttons. When the yes was faster, it is refused, and the page shows what came. A no always counts.
- **A yes that was said before** counts no more as long as the action has not gone out: when a second person has to say yes too, or when the yes was [for a later time](approvals.md#a-yes-for-later). Everybody is asked once more.
- **Nobody decides it together with others.** Where a package lets people decide equal small actions at once, this one is not among them.
- **People outside the company** who are [asked by email](outside-answers.md) read only that something came and when, and not what it says. Somebody of the company has to read that.

What has gone out already stays. Where the package says how, [an action is taken back](gateway.md#taking-an-action-back).

## What the package says about it

```yaml
case:
  key: ${input.invoiceId}
  again:
    open: wait
    over: begin
    ignore: [sentAt, mail]
```

| Field | What it says |
| --- | --- |
| `open: tell` | While the run is open, it stands with the run, and whoever says yes reads it. This is what happens when nothing is written |
| `open: wait` | The same, and the run waits before its next step until somebody has looked. For work that goes out without a yes |
| `open: nothing` | As if it had not come |
| `over: tell` | When the run is over, it stands with the run, and the page **Problems** counts it until somebody has read it. This is what happens when nothing is written |
| `over: begin` | A new run begins with it, which then has the case. For cases that are allowed to come back, such as another question about the same order |
| `over: nothing` | As if it had not come |
| `ignore` | Fields that say nothing new alone: when it was sent, the number of the email, who typed it |

A case is free again after the time in `keep`. Then the next letter begins a new run, whatever stands here.

Write the fields into `ignore` that are different each time. Otherwise an email that was sent twice is "something else", because its time is another one. `nexgile-agents check` names a field there that the input does not have.

**When to let a run wait.** `tell` is enough when a person says yes before something happens. Let it wait when the workflow books, sends or orders by itself.

## When nobody has looked

- **The page of the run** has the part **Came later for this case**: the last 20 things, each with what is different, and who has read them. Whoever looks after the runs presses **I have read it**. Their name stands in the record, and a run that waited goes on. Whoever says yes has read it too.
- **The page Problems** counts the cases for which something came that nobody has read, also when their run is over.
- **The list of runs** finds them with **Something else that came for its case, and nobody has read it**.
- **A program** gets `cameAs` with the answer to its start: so many things have come for this case. It is not there when a run began, and not when it was the same once more. `GET /api/v1/areas/{area}/runs/{run}/came-again` has all of it, and `GET /api/v1/areas/{area}/runs?has=came_again` finds the runs.
- **The log of an [address for events](event-addresses.md)** says at each event whether it brought something new for a run that was there.
- **The command line** writes a line when something comes, in [`nexgile-agents dev`](dev.md), and shows it above the place where you type your yes.

Over the REST API a yes says how much its person has read: `{ "answer": "yes", "cameAgain": 1 }`, with the number `cameAgain.came` of the approval. Leave it out when `cameAgain` is null. A program that says yes without it is refused with the code `came_again`, but only when something has come.

## What it does not do

- **It does not find the same case under another key.** A second email without the number of the invoice has no key that fits. Let a step read the number first, and start the workflow for the case from there.
- **It does not say which letter is right.** That is for a person.
- **It keeps 100 things for one case.** What comes after that is not kept, and the operators have the entry [`case.came_too_often`](problems.md). Then a system sends each change as an event of its own: give it `ignore`, or a key for each change.
- **Who sees only their own runs** and enters something for a case of somebody else hears that the case has its run already. Nothing of it reaches the run of the other person. They ask somebody who sees all of them.
- **After the data of a case was [deleted](personal-data.md)**, nobody can say any more what was different.
