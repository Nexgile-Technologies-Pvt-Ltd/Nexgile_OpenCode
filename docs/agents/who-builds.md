# Who builds

"Who works in Studio, on what, and what comes of it?" Open `/o/<organisation>/studio/builders`. From **All Runtimes**, press **Reports for any days** and then the tab **Who
builds**. The tab beside it says [how much the agents are used](all-runtimes.md#reports-for-any-days); this one is about the people who make them.

The page is a [new part](new-parts.md) with the switch `studio.gaps.obs`.

## What it shows

Choose the time, what stands beside it, one or two groupings and the columns. The time is one with a name, or any two days, at most 400. You can group by person, project, [unit](units.md), day,
week or month. The address keeps everything but the columns, so a link shows the same report to somebody else, of what they may see. A file for a spreadsheet, with commas or for
Excel, has the same columns, and the [record](../cloud/audit-log.md) says who took it and for which days.

| Column | What counts |
| --- | --- |
| People, Projects | Each one once, also when a person works in five projects |
| Changes | One time that somebody saved. It counts for whoever saved it |
| Agents, Workflows, Documents | "2 new, 5 changed". New: the project never had one of this name. Changed: it was there. Each one counts once, however often somebody saved it |
| Business map | The same for the entries of the [map](business-map.md): words, objects, rules and the others |
| Releases | [Releases](releases.md) for real work, by who asked for them, on the day they were published. Releases for tests do not count, and neither does the same release for one more Runtime |
| Releases checked | How often somebody said yes or no as the second person |
| Tries, Cost of tries | [Tries](tries.md) of an agent or a workflow, and what their models cost |
| Runs of tests | How often somebody let the [tests](tests.md) of a project run |
| Last day of work | The last of these days on which any of it happened |

- **A day is one of the organisation**, in its time zone.
- **What two people worked on stands in the lines of both, and once in the sum.** So "Agents", "Workflows", "Documents" and "Business map" can be less at the end than all lines
  together. Changes, releases, tries and their cost add up.
- **A file counts for whoever wrote it.** When somebody [approves an entry](map-review.md) that somebody else proposed, or takes over the work of a [branch](branches.md), the
  change is theirs and the entry or the agent is the other person's.
- **A branch counts for its project.** That it begins with a copy of everything is no work, and neither is what comes with a ready project or a copy of one: only what
  people change in it afterwards.
- **"Without a person"** has what came by itself from a [Git server](git.md), and what people did whose account is deleted.
- **Tries are known from the day of the update on**, or from 30 days before it. The page says from which day. The numbers stay when a try itself is deleted.
- Knowledge bases of a Runtime are made in its Console, not in Studio, so they are not here. The documents that come with a project are.

These numbers say how much somebody saved, not how good it was. One careful change can be worth more than fifty.

## Who sees what

Every member who may open Studio can open the page. It counts the projects that they may see, and says so to everybody who is not an Owner or Admin.

| | By project, unit and time | By person |
| --- | --- | --- |
| Owners and Admins | Everything | Everybody |
| Everybody else | The projects that they see | Themselves alone, and the sum of all |

**An Owner or an Admin can switch off that single people show**: below the table, **Owners and Admins see what single people do in Studio**. Then everybody sees themselves alone, in the page, the
file and the route, Owners and Admins too, and the sums stay. It counts for the whole organisation at once, and each change of it stands in the audit log with who made it. It is the same switch
as the one below the [list of the members](members.md#show-what-single-people-do).

In some countries, a works council has to agree before a company looks at what single people do. Ask it first, or switch it off until it has agreed. [One page](single-people.md) has all that the program shows of single people. The report has no text of a project, no word of a
try, no times of day and no hours worked.

## For programs

The same report with an [API token](../cloud/api-tokens.md) of somebody who sees it:

```sh
curl -H "Authorization: Bearer ngp_…" \
  "https://app.example.com/api/v1/orgs/<organisation>/studio/builders/file?time=last_quarter&by=project&then=month"
```

`time`, or `from` and `to`; `beside` (`before`, `year_ago` or `nothing`), `by`, `then`; `as` (`csv` or `xlsx`). Without `separator`, the file is for a program and never changes its form: `from`, `to`, the
columns of `by` and `then`, then `people`, `projects`, `changes`, `agents_made`, `agents_changed`, `workflows_made`, `workflows_changed`, `documents_made`, `documents_changed`, `map_made`, `map_changed`,
`releases`, `checked`, `tries`, `try_cost_usd`, `tests` and `last_on`. The line without a person is `(nobody)`. A new column comes at the end. `/builders` instead of `/builders/file` answers JSON, with at
most 1,000 lines and 5,000 within them.
