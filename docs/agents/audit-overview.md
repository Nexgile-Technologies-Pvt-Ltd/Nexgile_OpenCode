# What is above the audit log

The audit log of an organisation is a long list. Before you read it line by line, the page **Settings**, **Audit log** tells you whether there is anything that you should look at: how much happened, what is unusual, and whether the log is whole.

It says what is unusual. It never says that somebody did something wrong: that is for people to decide.

It is there with the switch [**Large organisations**](new-parts.md) (`studio.gaps.org`), for everybody who [may read the log](../cloud/audit-log.md#who-can-read-it): owners, admins and auditors. Nobody else sees a number of it.

The settings of an area in a Runtime have the same above their list of changes: [In the Runtime](#in-the-runtime).

## Read it

1. **Choose the time** at the top: the last 7, 30, 90 or 365 days, or two dates in the filters below. Every filter of the list holds for the overview too, and the address of the page keeps them: send it to a colleague, and they see the same.
2. **The numbers.** How many events there were, how many of them went well, how many were refused or failed, and how many people, programs and tokens did something. Small below each one stands the change since the time before. The time before is as long, and ends at the same hour of the day as now, so that half a day is never beside a whole one.
3. **The charts**: by day, by kind of action, and by what it was done to. Press a part, and the list and all numbers show only that. Press it again to take the filter back, or go back in the browser.
4. **Worth a look**, the seven things below. Press what happened, and the list shows its events.
5. **The seal** says until when the log was checked.

The numbers are those of the list: each one is how many lines the list has with the same filters. Nexgile itself does things too, such as jobs in the night. They stand in the events, and not among the people and programs.

## Who changed that?

Each line of the list says who did something, what it means in a sentence, and what it was done to, by its name. The name stays when somebody deletes the thing: the line then says **deleted** beside it. When the thing got another name later, the line has the name of that day and says what it is called now. What you may not open has its number there, and no name: an auditor whom nobody let into a project reads that it was changed, and not what it is called.

To see the whole story of one thing, open any line about it and press **Show everything that happened to it**. Under the details stand the names of the people, groups and projects whose numbers are in them. The CSV file has the name of that day in its last column. Of what was deleted before this was there, only the number is known. [More about the names](../cloud/audit-log.md#what-an-entry-is-about).

## Worth a look

| What it says | When it comes |
| --- | --- |
| **Many refusals of one person** | 10 or more on one day, and more than three times as many as on the worst day of the 4 weeks before |
| **A sign-in from a new country** | A person did something from a country from which they never did before. The first country of a person is no news |
| **A token was used again** | An API token did nothing for 90 days or more, and then something |
| **A right was widened** | Somebody became an Editor, an Admin or an Owner, may now approve, read the log, or release or manage in a project or a unit, was invited as an Admin, or came into a group. More than five of one kind by one person on one day are one line. A right that is taken away is not here |
| **Data was taken out** | Somebody saved an export, a report or a whole project as a file, and had taken out none in the 4 weeks before |
| **Changes in the night** | A person changed something between 23:00 and 5:00, and did so on fewer than 3 nights of the 4 weeks before. Not in the first week of an organisation: nothing is usual there yet |
| **The sending has stopped** | A [monitoring system](../cloud/audit-log.md#following-it-from-a-monitoring-system) that follows the log has not asked for three times as long as it usually takes, and at least for 15 minutes. When it asks again, the line says from when until when it was silent |

Days and nights are those of the time zone of the organisation (**Settings**, **General**), so everybody sees the same. Of a time that is longer than 92 days, the last 92 days are looked through, and the page says so.

**Seen.** Press **Seen …**, and write what you found out, such as "Asked them, they were on a journey". Your name, the time and the note stand at the line for everybody. Of each kind of line the newest stands above, so that many of one kind do not hide another. Where there is room for a few lines only, those that nobody has seen are shown first. When two people do it at the same moment, the first one counts, and the second one reads what the first one wrote. You can take back your own; owners and admins can take back everybody's. Both stand in the log. When a day has more than twice as many refusals as when somebody saw it, the line is new again.

## The country

A country is looked up in a file that comes with the product. No address leaves it, and no other service is asked. The file is made from what the five registries of the internet publish about who holds which addresses (`apps/platform-api/scripts/ip-countries.ts`; [terms](../legal/third-party-terms.md)). So the country is the one in which a network is registered. Two things follow:

- A person who works through the network of a company, a mobile provider or a VPN of another country counts as there.
- An address inside a private network has no country, and nothing is said about it.

## The seal

Every event is chained to the one before it. Whoever changes or takes out a line breaks the chain, and a check finds the place. All chains are checked once a week.

| The card says | What it means |
| --- | --- |
| **Whole until …** | The last check found every line as it was written. How many events came since then stands below |
| **Broken at event …** | The number of the first line that is not right, when it happened, and what is wrong: it was changed, it is missing, it stands in the wrong place, or lines at the end are gone. Tell our support, and keep your last exports |
| **Never checked yet** | The organisation is younger than a week, or nobody asked |

**Check now** does it at once. It takes seconds, for millions of events some minutes, and the page shows the result by itself. If two people ask at the same moment, it is done once. What the chain proves and what it does not, stands in [the audit log](../cloud/audit-log.md#what-the-chain-proves-and-what-it-does-not).

## Save as PDF

**Save as PDF** makes a file of the time and the filters that you see: the numbers, the charts, what is worth a look with its notes, and the seal. On its first page stands who made it and when. That it was made stands in the log, like an export.

A program gets the same with an API token with `audit:read`: `GET /api/v1/orgs/<organisation>/audit-events/overview/file?from=…&to=…` ([the API](../cloud/rest-api.md)).

## In the Runtime

In the Console of a Runtime, the page [**Changes**](console.md#changes) shows what administrators have changed in an area. With the part `changes_overview` of the area ([New parts](new-parts.md)) the same stands above its list, for administrators and auditors of the area:

- **The time**: the last 7, 30, 90 or 365 days, the whole time, or from day to day. A link that asks for something alone, such as for all changes of one connection, means the whole time.
- **The numbers**: changes, how many of them were made, how many were refused by another administrator or overtaken (somebody else changed the setting before a second administrator had decided), and how many people and settings there were. **The charts**: by day, by what became of them, by setting. Press a part, and the list shows only its changes. What was not made has a list of its own: press **refused** or **overtaken**.
- **Worth a look** is about the whole record of the area, and not about the settings alone:

| What it says | When it comes |
| --- | --- |
| **Many refused requests of one person or key** | 10 or more on one day, and more than three times as many as on the worst day of the 4 weeks before. Only their number is kept, never what was asked for |
| **Many refused changes** | Other administrators refused 3 or more changes of one person on one day |
| **An access key was used again** | It did nothing for 60 days or more, and then something |
| **A right was widened** | Somebody got a role by hand, or the role administrator in any way; a new access key; a setting that allows more than before; somebody of Nexgile may look into the area. More than five of one kind by one person on one day are one line |
| **Runs were taken out as a file** | By somebody who had taken out none in the 4 weeks before |
| **Changes in the night** | Between 23:00 and 5:00 in the time zone of the area, by somebody who did so on fewer than 3 nights of the 4 weeks before. Not in the first week of an area |
| **What goes out by itself stands still** | A webhook is switched off, a report was not sent, or a system that takes the record, the traces or the numbers has taken nothing for 15 minutes |

- **The seal** reads every event of the record of the area, its [signed lists](record.md#who-can-change-it) and the seal of each change, for the page and again when you press **Prove it now**. It names the first line that is not right.
- **Save as PDF** opens a page for paper with everything in words. Your browser prints it, or saves it as a PDF.

**There is no line about a new country here**: the Runtime keeps no internet addresses of people, so it cannot know one.

**Seen** works as above. Who has seen what, and who took it back, are events of the record of the area (`look.seen`, `look.unseen`), and stand nowhere else.

A program gets the numbers, the lines and the seal with an [access key](runtime.md#access-keys) that may read the area as an auditor: `GET /api/v1/areas/<area>/changes/overview`, `…/changes/looks` and `…/changes/seal` ([all routes](area-settings.md#over-the-api)).

## For whoever runs the platform

- **Nothing to set up.** The job `audit.count` runs every 10 minutes and adds the days that are over to small tables, so that a year with 5 million events takes about a second. Until it has gone through the log of before, the page reads the log itself and says the same, only slower.
- **`audit.prove`** does the checks that people ask for. The weekly one stays `audit.verify`, and writes its result here too.
- What each table holds, and what happens to it when old events are deleted, stands in [the database](../cloud/database.md). When a person goes, their name goes; the counts keep an id that says nothing.
- **In code:** `apps/platform-api/src/audit/overview`. A new action of the log is counted by itself. Its kind follows from its name (`audit/kinds.ts`). When it gives somebody more than they had, it gets a line in `overview/rights.ts`: a test goes through all actions about rights and fails when one is in no list.
