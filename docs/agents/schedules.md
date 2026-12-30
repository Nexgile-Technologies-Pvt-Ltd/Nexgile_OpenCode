# Schedules that people manage on a page

What the clock starts stands in the package: [a start of the kind `schedule`](starts.md#the-clock). With this part, an administrator changes when it starts, on which days it does not, and with what, without a new release. The area can also have schedules of its own, for a workflow that a package has. Operators pause a schedule, let it go on and start it now. Everybody who looks after the area sees what became of each time.

This part is off until an administrator [turns it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings file names it for an area:

```yaml
areas:
  finance:
    features: [schedules, settings]   # "settings": administrators change schedules in the Console
```

The package keeps its say about everything else: a schedule gives no right. Which workflow runs, its steps, its rights, limits, approvals and content checks are those of the release, and the record is the same as for every other run.

## The page

**Starts**, and there **By the clock**, lists each schedule: when it starts, when it comes next, what became of the last time, and its state.

| State | Means |
| --- | --- |
| On | It starts at its next time |
| Would not start | A new release asks for a value that nobody gives, or one that is there does not fit any more. The page says which one, as soon as the release is active and not only when the time comes. Fill it in, and the schedule starts again |
| Paused | Somebody has paused it. The page says who |
| Held by a stop | A [stop](stops.md) holds its workflow, its release or the area. It goes on when the stop is lifted |
| Its workflow is gone | No active release has the workflow any more, or the clock cannot start it there. It goes on by itself when a release has it again |

Press the title of a schedule, and what it says and its history open below the list. Times stand in the zone of the schedule. When your browser is in another zone, the page says beside it what that is for you.

- **Start now** begins one run at once, with the input that the clock would give it at this moment. The next time stays as it is. It works also while the schedule is paused.
- **Pause** holds the schedule until somebody lets it go on, also after a restart and with a new release. Runs that have begun go on.
- **Go on** starts it at its next time. What came in the meantime is over. When times were missed, the page asks whether one run should make up for the last of them.
- **The history** has a line for each time: the run and [its tries](tries.md), how it ended, how many other runs it has begun, and who started it when it was a person. A time without a run says why. It goes back 400 days. A day that the schedule leaves out has no line.

With more than ten schedules there is a search by title, workflow and package, and by state.

| Who | Can |
| --- | --- |
| Administrator | Everything here |
| Operator | See all, start now, pause, let go on |
| Approver, builder, auditor | See all |
| Whoever has only [a role of a package](starts.md#for-people-who-are-no-operators) | See nothing of it: no schedule is open to them |

## Change one, or make a new one

Below the title of a schedule stands its form, and **New schedule** opens an empty one. Nobody has to write cron text.

1. **What starts**: a workflow of an active release. One that begins only with events of other systems cannot be chosen, and neither can one that works with [the rights of a person](person-access.md), because nobody is there when the clock starts it. The list says which of the two it is.
2. **When**: every hour, day, working day (Monday to Friday), week, month, or on the last day of the month, at up to 24 times, in a time zone. **As text, for experts** has the same as [lines of five fields](starts.md#the-clock), and both follow each other. Several lines are one schedule, and a time that two of them name counts once. `L` in the third field is the last day of the month.
3. **What is left out**: the [public holidays](#public-holidays) of a country or a region, and up to 400 days of its own.
4. **What it begins with**: each field of the input is as the package says, always the same value, or a value that goes with the planned time, such as the day before or the first day of last month. A run that is late has the values of the time for which it was planned.
5. **Catch up after a break**: what becomes of times that nobody started because the program was off or a stop held them. None, the last one, or all of them up to a number between 1 and 100, the newest of them. A time that is not more than a minute over is no missed one.
6. **Start also when the last one still runs**: with **No**, the next one waits until it is over, or is left out. A run that waits for a person still runs, and so does one that failed and [is tried again](tries.md).
7. **When it fails, try again**: how often, with which pause, until when, and after which failures. [A run that failed is tried again as a whole](tries.md) says how a try begins and why nothing is done twice.

**The next five** shows the next five real starts and the days between them that are left out, with the name of the holiday, and what the first run would begin with. It changes with every key you press, and nothing is saved by it.

Press **Keep** and write a reason for the record. It holds at once. **As the package says** takes back everything that the area has said about a schedule of a package. **Take it away** ends one that the area has made. Its runs stay.

- **A new release** keeps what the area says. Other times in the package count only where the area says nothing about times.
- **A case.** Whether two starts are the same case is decided by the `case_key` of the workflow, and by the one of the start for a schedule of a package. For a schedule of the area you can say that each start is a case of its own. When the first two of the next five belong to one case, the page says so, because the second one would begin nothing.
- **When the package limits the start** with `at_once`, that holds too. An area can make the runs of a schedule wait for each other, and it cannot take away a limit of the package.
- **When somebody else was faster**, the page says who changed what and why. What you wrote stays, and you choose which of the two holds.

## When the workflow is gone

A new release may not have the workflow any more, or may let it begin only with events. Then its schedule stops, and nothing starts. The area hears it under [Problems](console.md) (`schedule.workflow_gone`), with a way to the page, where the schedule says it too. It goes on by itself when a release has the workflow again. Times that came in between are over.

A schedule of the package that the area has not changed is simply no longer there.

## Times, and when the clock changes

- 02:30 on the day on which it does not exist comes at 03:30. On the day on which it comes twice, it counts once, the first time. A schedule of every hour goes on through both hours.
- The 31st comes only in months that have one, and 29 February only in leap years. **Last day of the month** comes in each one.
- The day that is left out is the day in the zone of the schedule, whatever day it is in the zone of the area or of your browser.
- When every time is left out, nothing would ever start. The form says so and keeps nothing.

Several programs on one database start each time once, also when one of them is killed in the middle. Measured on 28 December 2026 with 500 schedules of the same minute, one program and PostgreSQL on a machine with 4 processors: the last of the 500 runs was there after 1.8 seconds.

## Public holidays

The days come from rules in the program (`packages/agent-runtime/src/schedules/holidays.ts`), not from a service: a Runtime may have no way out of its network, and a start must not depend on whether somebody else answers. A country whose regions have different days asks for the region.

| Country | Regions | Published at |
| --- | --- | --- |
| Austria, Belgium, Czechia, Denmark, Finland, Ireland, Luxembourg, Netherlands, Norway, Poland, Portugal, Sweden | The same everywhere | Finland: [almanakka.helsinki.fi](https://almanakka.helsinki.fi/en/). Netherlands: [rijksoverheid.nl](https://www.rijksoverheid.nl/documenten/vraag-en-antwoord/schoolvakanties/officiele-feestdagen) |
| Canada, United States | Only the days of the federation | United States: [opm.gov](https://www.opm.gov/policy-data-oversight/pay-leave/federal-holidays/) |
| France | Alsace and Moselle beside the rest | [service-public.gouv.fr](https://www.service-public.gouv.fr/particuliers/vosdroits/F2405) |
| Germany | The 16 states. Bavaria stands there twice, with Assumption Day and without it, because it is for each town to say | The laws of the states |
| Italy | South Tyrol beside the rest | [Legge 151/2025](https://www.normattiva.it/) for 4 October |
| Spain | Only the days of the whole country | |
| Switzerland | The 26 cantons | The list of the cantons of the [Federal Office of Justice](https://www.bj.admin.ch) |
| United Kingdom | England and Wales, Northern Ireland, Scotland | [gov.uk](https://www.gov.uk/bank-holidays.json) |

**What is not in it:** days that only one town keeps, days that a government names anew each year or for one event, and those that need a tariff or a contract. Write these under **Not on days of its own**. When a law changes, a new version of the Runtime has the new rule, and the years before stay as they were.

## For whoever runs the Runtime

A schedule is a [setting of the area](area-settings.md), `schedules.<name>`. The name is `<package>_<workflow>_<start>`, and for one that the area has made, `<package>_<workflow>__` with eight letters and digits. The settings file can hold it too:

```yaml
areas:
  finance:
    features: [schedules, settings]
    schedules:
      refunds_refund_nightly:                 # a start of the package
        at: ["0 7 * * 1-5"]
        leaveOut: { holidays: de-be, days: [2026-12-31] }
      refunds_report__k3f9a2xy:               # one of the area: title, at and timeZone have to be there
        title: Report of last month
        at: ["0 6 1 * *"]
        timeZone: Europe/Berlin
        input: { month: { time: last_month }, scope: { value: all } }
        catchUp: { all: 3 }                   # "none", "last", or a number
        whileRunning: wait                    # "start", "wait" or "leave_out"
        tryAgain: { times: 3, pause: 30m, longer: true, notAfter: "06:00" }   # see tries.md. "times: 0" is never
        case: each_time                       # "workflow" without it
    locked: [schedules.refunds_refund_nightly]   # no page changes this one
    twoPeople: [schedules]                    # each change needs a second administrator
```

The values of `time` are `day`, `day_before`, `week_start`, `last_week_start`, `last_week_end`, `month`, `last_month`, `month_start`, `last_month_start`, `last_month_end`, `year` and `moment`. An area can make up to 2,000 schedules.

- **Switched off**, the schedules are those of the packages again, as before, and those that the area has made start nothing. Its pages and routes are not there. What was said is kept, and holds again when the part is switched on. A schedule that somebody has paused stays paused, and the page Starts says so: let it go on before you switch the part off.
- **In the record of the area**: `schedule.paused` and `schedule.went_on`, with who it was, and `setting.changed` for a new time or input. A run says whether the clock or a person has started it.
- **In the database**: `triggers.by_area` is what the area says, and `schedule_starts` is the history. [database.md](database.md) has both.
- **In the log**: as for [every schedule](starts.md#in-the-log).

| Route | Who | Does |
| --- | --- | --- |
| `GET /schedules` | Everybody with a role of the area | All of them, with a search |
| `GET /schedules/{id}` and `/starts` | Everybody with a role of the area | One of them, and its history |
| `POST /schedules/{id}/pause`, `/go-on`, `/start` | Operator, administrator | As the buttons. `Idempotency-Key` lets `start` be sent twice |
| `GET /schedules/choices`, `POST /schedules/look` | Administrator | What a form offers, and what would come of a value. Both change nothing |
| `PUT /settings/schedules.<name>` | Administrator | Changes one or makes one, as [every setting](area-settings.md) |

All of them stand under `/api/v1/areas/<area>`, and [the API](runtime-openapi.json) has every field.

The code is `packages/agent-runtime/src/schedules` (what an area can say, holidays), `packages/agent-runtime/src/triggers` (`schedule.ts` for the times, `schedules.ts` for the clock, `schedule-desk.ts` for the page) and `apps/agent-console/src/schedules`.
