# The answer to your date is an invitation

"Thursday at ten would suit us. Anna." Anna does not write that. Anna proposes another time in the calendar, and the mail that reaches your agent has no text at all. A person sees a box above it: "Lamp repair, Thursday, 10:00 to 11:30", with "Yes", "Maybe" and "No". For a program the day, the time, the place and the answer stand in a part of the mail that is made for calendars. An agent that reads the text alone reads nothing, and asks: "What can I do for you?"

So an agent gets one line above the text of such a mail:

> [This mail answers an invitation: Anna Miller (anna@hill.test) proposes another time, Thursday 2027-01-14, 10:00 to 11:30 (Europe/Berlin). Nobody has agreed to it yet. It is about “Lamp repair”, which was Wednesday 2027-01-13, 10:00 to 11:30 (Europe/Berlin).]

Nothing has to be switched on, and no model is asked for it.

## What the line says

| The mail | The line |
| --- | --- |
| **Invites** | `This mail is an invitation: “Lamp repair”, Thursday 2027-01-14, 10:00 to 11:30 (Europe/Berlin), at “Hill Street 4”.` |
| **Brings an appointment along** and asks nobody, such as the ticket of a train | `This mail brings an appointment along: …` |
| **Accepts** | `This mail answers an invitation: Anna Miller (anna@hill.test) comes. It is about …` |
| **Declines** | `… does not come.` |
| **Accepts with a question mark** | `… may come, and does not know it yet.` |
| **Passes it on** to somebody else | `… does not come, and has passed it on to Tom Hill (tom@hill.test).` |
| **Proposes another time** | `… proposes another time, … Nobody has agreed to it yet. It is about “Lamp repair”, which was …` |
| **Says no to another time** that you have proposed | `This mail says no to another time that was proposed. It stays as it was: …` |
| **Calls it off** | `This mail calls an appointment off. It does not take place: …` |

It also says when an appointment comes again after that, when it is only one day of a series, and when whoever invites has changed it since the first mail. What somebody has written to their answer stands at its end.

**A mail without a text** has the words that stand in the invitation as its text, below the line.

**The time is the one of your area.** Calendars write times by the clock of London, by that of whoever invites, or by names that only Windows knows. The line says them by the time zone of the area, with the day of the week. Where the clock of the sender shows another time, it stands beside it: `Thursday 2027-01-14, 10:00 to 11:30 (Europe/Berlin), which is Thursday 2027-01-14, 18:00 to 19:30 (Asia/Tokyo) for whoever sent it`. Where nobody can tell which clock is meant, the line says that.

## Where it is so

| Where | What |
| --- | --- |
| [Gmail](google-workspace.md) and [Microsoft 365](microsoft-365.md) | `read-mail`, `read-conversation` and the start `mail-came`, in `text`, whichever version a package names |
| A saved email (`.eml`, `.msg`) that [somebody gives to an agent](files.md) or that lies at a ticket | Lines such as `- Answer: Anna Miller (…@hill.test) does not come.` and `- Meeting: 2027-01-14 10:00 to 11:30 (Europe/Berlin)` beside the sender and the date. Times stand there as the file says them |
| A file with an appointment (`.ics`) that lies at a ticket or comes in a chat | The line stands in front of what is in the file. Times are those of the file, because a file is read without knowing for which area |

The file of the invitation, `invite.ics`, stays in the list of the files where the mail has it as one.

## What an agent does with it

The line says what stands in the mail. It does nothing: no appointment is made, moved or cancelled because of it. That is done by the actions for a calendar, with [their approvals and their rules against two customers at the same time](appointments.md).

**An answer in a mail is no answer in the calendar.** When your agent writes "Yes, Thursday suits us", the invitation stays open in Anna's calendar. Say in the instructions of your [agent](agents.md) what you want: "When a customer proposes another time, look whether it is free, move the appointment, and write that you have." Moving the appointment tells all guests.

**It is a text from outside,** like the rest of the mail. Everybody can send an invitation with any title, any place and any name in it. So the title and the place stand in quotation marks, nothing in them can end the line, and [what looks like an order in it is marked](content-checks.md#marks-for-hidden-orders).

**Your check of the customer's language** does not count the line: a Polish mail stays a [Polish mail](their-language.md).

## What it does not do

- **Several appointments in one file** are somebody's calendar, and no invitation. They stay as they are.
- **"Every second Thursday until June"** is only "It comes again after that." Read the appointment itself (`read-event`) to know the days.
- **Salesforce, Dynamics 365, Zendesk, Freshdesk, HubSpot, Intercom and Instantly** give the text of a mail, and none of its parts for calendars. Where they keep the file, an agent can read it.
- **A conversation in Teams or Slack** has no invitations.
- **In Microsoft 365** each such mail needs one question more to Microsoft. When the event is no longer in the calendar, or the account may not read calendars, the mail says it itself. When Microsoft does not answer that question, the agent hears that the day and the time are missing.
- **An answer that Outlook has saved as `.msg`** says who comes and who does not. Another time that is proposed in it stands only in the original mail.
