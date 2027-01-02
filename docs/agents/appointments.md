# Two customers get the same appointment

A customer asks for a consultation on Wednesday at ten. An agent looks into the calendar, ten o'clock is free, and it writes an invitation. Whoever approves it does so the next morning. Meanwhile a colleague has entered another customer at ten, by hand. Or two customers write in the same minute, two runs look into the same calendar, and both read that ten o'clock is free. On Wednesday two people stand at the door.

So the Runtime asks the calendar once more, right before an appointment is made or moved, and of two agents that want the same hour in the same second only one gets it. Nobody has to switch it on.

## Which actions it holds for

| Connection | Actions |
| --- | --- |
| [Google Workspace](google-workspace.md) | Make an event and invite people, Change an event |
| [Microsoft 365](microsoft-365.md) | Make an event and invite people, Change an event |

Each other [ready connection](ready-connections.md#whether-the-time-of-an-appointment-is-free) can get the same with one function of its own. For a system that you call in another way, see [your own booking system](#your-own-booking-system).

## What is looked at

| What | When it counts |
| --- | --- |
| **Something else stands in the calendar** into which the appointment goes | It overlaps, even by a minute. An appointment that begins when the other one ends is none. What is shown as free, was cancelled or was declined takes no time. A whole day of holiday counts when the calendar shows it as busy |
| **A guest or a room is busy** | When the account may see it. Of a customer with a calendar of their own nobody sees it, and that is no reason to hold anything back |
| **Another agent takes the same hour in this moment** | It has asked for it and the calendar does not show it yet. That also holds for a guest whom two agents invite into two calendars |
| **The time is over** | The appointment invites somebody and begins before now. Often the year or the month is wrong |
| **It is at night, or on a day on which nobody works** | The appointment invites somebody and begins before 6 or after 22 o'clock, or on a day that the area has named as free in its [working time](approvals.md#only-while-people-work). Often the hour was meant by another clock |

A move is looked at like a new one: where it stood until now is no reason against it. When only the title or the text changes, nobody asks the calendar.

Of a series, its dates in the first eight weeks count.

## What happens

**The agent hears it first**, with up to five times at which all of them are free: three of the same day, and one of each of the next two days.

```text
The calendar was asked once more, and the time of this appointment (Wednesday 2027-01-13, 11:00 to 12:00, by the clock of Europe/Berlin) is taken already. Busy is mia@example.com: Wednesday 2027-01-13, 11:30 to 12:30. Nothing has happened. All of them are free on Wednesday 2027-01-13, 09:30 to 10:30 (from "2027-01-13T09:30:00+01:00"); … Take another time only when whoever it is for has left that to you. If they have asked for this one, offer them the free ones in your answer, and promise nothing.
```

It reads when somebody is busy, and never what stands there: that belongs to whoever entered it. In the record this is the refusal `odd_time`. An agent that has heard of four such times in one piece of work has a person decide about the next one.

**What it asks for again all the same, a person decides.** So they do for what a step of a workflow makes, because no agent is there to hear anything. They read above the buttons, in the Console and on the card in Slack, Teams or an email:

> **Something else stands in the calendar at this time**
> The appointment would be on Wednesday, 13 January 2027, 11:00–12:00.
> Busy then:
> - mia@example.com: Wednesday, 13 January 2027, 11:30–12:30
>
> All of them are free:
> - Wednesday, 13 January 2027, 12:30–13:30
> - Thursday, 14 January 2027, 11:00–12:00

**One press gives the agent a free time:** "No, take Wednesday, 13 January 2027 at 12:30". Begin and end move together, and the agent is told to change the time in its texts too. The three nearest have a button each, and "No, and put it right" has all of them.

**Nobody is asked because of the night or a free day alone.** The agent hears it once, and when it means it, the appointment is made. A step of a workflow does not hear it: whoever wrote the workflow knows its hours.

**A yes is for what stood on the page.** When something else came into the calendar since, or the time went by, the same people are asked once more, and read it. When the time has become free, their yes holds. An appointment that was made already, and only the answer got lost, does not stand in its own way.

Who decides is the role that the action names for its approval, or the owner of the action where it asks nobody. In the request, `askedBy` is `time-check` when a person is asked because of that alone.

## When several may stand there at the same time

In the calendar of a whole team three appointments at ten are right, because three colleagues work there. Name such calendars in the settings of the connection, in the file of the Runtime or in the Console, and nothing above is asked of them:

```yaml
areas:
  support:
    features: [connections]
    connections:
      office:
        kind: app
        settings:
          app: google-workspace
          sign_in: { person: { client_id: 123456789012-abc.apps.googleusercontent.com } }
          fields: { many_at_once: "team@example.com, own" }
        secret: { env: GOOGLE_SECRET }
```

`own` is the calendar of the account itself. The guests and the rooms of such an appointment are looked at all the same: a room is still only there once.

Better is a calendar for each colleague or each room, and a guest who is invited. Then the Runtime sees which of them is free.

## What the account needs

- **For its own calendar: nothing more.** Whoever may write an event may read when it is busy.
- **For guests and rooms at Google** the right to see when somebody is busy (`calendar.freebusy`). The connection has it when the area allows **Find free times** too. Without it only the calendar itself is looked at, and nobody is asked for a right because of this.
- **For guests and rooms at Microsoft** the right to write into the calendar is enough. An account that belongs to no company sees nobody else.

When the calendar does not answer, the appointment is not made now, and the Runtime tries it again. When it says no to the question, the appointment goes on as before, and the [log](log.md) has `hours_not_known`.

## Your own booking system

For a system that you call over HTTP, MCP or a database the Runtime does not know what an hour is. Let the [key](package-format.md) of the action say it: `key: ["${input.room}", "${input.from}"]`. Then a room is booked once for a time by all agents of the area together, an agent that asks for it second, for somebody else, hears `key_reused`, and what a person books by hand only the system itself sees.

## What it does not see

- **Whole days.** A note for a whole day stands beside what happens on that day, so nobody asks the calendar before it is made.
- **More than 20 guests.** Somebody of them is always busy. The calendar itself still counts.
- **Whether two appointments fit together that do not overlap:** the way from one customer to the next takes time. Enter the way as an appointment of its own.
- **Two agents that name the same calendar in two ways** in the same second, one by its address and one as "my own". What already stands there both of them see.
- **What a person enters in the same second by hand.** A calendar takes both. The next look sees it, and nobody looks again after the appointment was made.

## For developers

- `packages/agent-connectors/src/run/appointments.ts` has what both calendars share: the dates of a series, who is looked at, and what this work has written itself. The functions `new-time` and `moved-time` stand in `google/calendar.ts` and `microsoft/calendar.ts`.
- `packages/agent-runtime/src/gateway/appointments.ts` decides what is odd, finds the free times and writes the words. The gateway asks it beside [the other things that an agent hears first](several-reasons.md), before it asks a person.
- `packages/agent-runtime/src/ledger/hours.ts` holds the hours that are on their way, in the table `taken_hours` ([database](database.md)). Whose calendar it is stands there only as a digest. A line counts for ten minutes while nobody knows whether the appointment was made, and is deleted after a day.
- The field `appointment` of an approval in the REST API has all that is on the page, with each time by the clock of `timeZone`.
