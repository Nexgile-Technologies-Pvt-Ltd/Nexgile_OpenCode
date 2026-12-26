# Batch jobs: the order of the night

A business system does half of its work at night, in jobs that run one after another. Which job waits for which, which file
starts one, and until when one must have ended stand in a scheduler and not in the code. Export the plan, import it here
(DBR-6), and

- you see the jobs in their order, chain by chain, with the longest way through each chain;
- a circle, a job that ends too late by its usual duration, and a wait for a job that is not there are named;
- the plan is compared with the code: two jobs that share a file and do not wait for each other are found;
- **Write the map** makes a system design document of it, which later imports bring up to date by suggestions;
- the agent writes the rules of one chain at a time, and each job gets its own.

**Nexgile never connects to your scheduler and starts no job.** A person who may exports the plan there and uploads the file.

A plan is one of the project's [configuration tables](config-tables.md): the same people import, read and remove it, and the same rules
hold for personal data.

| | Needs |
| --- | --- |
| Import a plan, import it again, remove it, write the map, hand times to the measurements | an Editor, Admin or Owner of the project |
| See the jobs, the map, and the plan beside the code | everyone with a role on the project; for the code also access to the repository |

## Import the plan

1. Open **Design**, press **Open configuration tables** and then **Import a plan of batch jobs**.
2. Choose the file. Nothing is stored yet. The page says how many jobs and chains it holds, and what to look at.
3. Give the plan a name, and say **the day of the export**.
4. Press **Import**. The file itself is not kept.

At most 5,000 jobs and 5 MB. A plan with a circle is imported as it is: the circle is named, and nothing else stops.

### The file

| File | What is read |
| --- | --- |
| A table (CSV or `.xlsx`) with a row for each job | the columns below. A job may also have a row for each job that it waits for |
| JSON | a list of jobs, or jobs by their names, with the same fields |
| Control-M, XML | what `ctm exportdeftable` and `exportdeffolder` write: jobs, the conditions between them, days, `TIMEFROM`, `DUE_OUT` |
| Control-M, JSON | folders of the Automation API: jobs, flows, events, `When`, "does not end by" |
| A crontab | each line with its times and days. A crontab knows no waits: the order is only that of the clock |
| Windows Task Scheduler | the XML of `schtasks /query /xml`, or of one task: its triggers, and "after that task" where an event says so |

The exports of schedulers are read by the elements that the documentation of
[Control-M](https://documents.bmc.com/supportu/9.0.22/en-US/Documentation/Utilities/defjob.htm), of
[its Automation API](https://documents.bmc.com/supportu/API/Monthly/en-US/Documentation/API_CodeRef_JobProperties.htm) and of
[Windows](https://learn.microsoft.com/en-us/windows/win32/taskschd/task-scheduler-schema-elements) name. They were not tried with a file of a
real installation. If yours is refused, export or write a table. For any other scheduler write a table too.

| Column | What stands in it | Also called |
| --- | --- | --- |
| `job` | the name. It tells the jobs apart | job name, name, task |
| `starts` | one or more times of a day: `22:00`, `10 pm`; or five fields of a crontab | start, not before, from time |
| `waits for jobs` | names with commas between them | after, depends on, predecessors |
| `waits for files` | files whose arrival starts the job | files, trigger file |
| `calendar` | the days, in your words | days, schedule |
| `usual duration (min)` | `35`, `1 h 20 min`, `1:20`; seconds or hours when the heading says so | duration, run time, elapsed |
| `latest end` | a time of a day | deadline, must end by, must be done by, due, SLA |
| `owner` | the team | team, responsible |
| `runs` | the program, script or JCL member; `-` for a job that runs nothing | program, script, command, member |
| `group` | the folder or application | folder, application, box |
| `remarks` | anything else | comment, description |

German and French headings are known too. Only `job` and one more column have to be there. The page names the columns that nothing is
read from, so that a deadline under a heading of your own is not missed.

A crontab entry that starts more often than six times a day is written as a rhythm beside the days: `*/5 * * * *` with the calendar `working days`
becomes `working days, every 5 minutes`.

**Of a command only the name of its program is stored**, never its arguments, variables or addresses: they hold passwords more often than
not. Who made a job and the user it runs as are never stored.

A time or a duration that cannot be read is left out, and the page names the rows. Rows that say different things of one job are
refused, with their numbers.

### Durations and owners from another file

Schedulers often keep the usual durations somewhere else. Import the plan first. Then press **Import again** with a table that has
only the jobs and, say, their durations: a file that says nothing of the order **adds** to the plan that is there. And when a newer export
of the scheduler has no durations, those of before stay.

A job that stands in several folders is called by its folder too, `NIGHT/CLOSE`. A table finds it by that name, or by `CLOSE` with
`NIGHT` in the column `group`. Jobs of the file that the plan does not have are left out, and the page names the first ten.

## The jobs in their order

Each job stands after those that it waits for. Jobs that wait for each other, or for a file that another one writes, are a **chain**;
the others stand under **On their own**.

- **Ends about** is worked out: from the time the chain begins, with the usual duration of each job, and no job before those that it waits
  for. It is an estimate and is as good as the durations.
- **Longest way** are the jobs that decide when the chain ends. Nothing else makes it faster. When some of them have no duration, the page
  says how many.
- **Must end by** is compared with that estimate. A job that ends later is marked with by how much.

**To look at** has the jobs that wait for themselves (alone or through others), that wait for a job which the plan does not have, or that end
too late. Choose a chain, or search for a job, a file or an owner.

## Beside the code

Below stands the plan beside the code of one repository. The code graph of the project's agent answers
([code-graph.md](../cloud/code-graph.md)), so the agent has to be awake: **Start the agent** when it sleeps. It reads JCL, with its procedures:
which data files each job reads and writes, and which programs it runs. Whether a job changes a file its COBOL programs say, where their
source is here, and otherwise the `DISP` of the DD card ([code-uses.md](code-uses.md#the-uses-page)).

| Part | What it names |
| --- | --- |
| **Waits that do not fit the files** | a job reads what another one writes, and nothing makes it wait; two jobs change one file, and nothing says which one goes first; or a job reads a file and runs before the one that writes it |
| **Jobs that are not in the code** | the repository has no JCL, script or program of what they run, and no service whose folder has that name |
| **Programs that are not in the code** | a job runs them, and nobody has their source here: neither a program of this name nor a file of source code that is called like it (`smf84fmt.c` for `SMF84FMT`, `timer.asm` for `TIMER`). Programs of the system, such as `SORT` and `IDCAMS`, are not named |
| **Jobs that are not in the plan** | the code has them, and this plan does not start them |
| **Files that no job writes** | a job waits for a file that comes from outside, or whose name is another one |

A plan has only the name of a script. Where two folders of the repository have a file of that name, such as `db/backup.sh` and
`files/backup.sh`, the map names both, because only the scheduler knows which one runs.

A job that waits for a file waits for the job that writes it, so with the code two chains can turn out to be one. Files that only one job
knows (`&&TEMP`), names that are only known at run time (`&HLQ..PAY`) and the libraries that programs are loaded from
(`STEPLIB`, `JOBLIB`) are left out. For a script the page says whether it is there, not
which files it reads.

## The map

**Write the map** makes a [system design document](design-docs.md) of the plan, and of the code of the repository that you choose:

- **At a glance** and **To look at**: circles, files that need an order, jobs that are late, and what only the plan or only the code has;
- for each chain a drawing with its jobs and a table with the number, the waits, the times, the owner, the code and the files. A long chain
  is drawn in parts of at most 40 jobs;
- **Latest ends**, sorted by the time.

After another import press **Suggest what is different**. The repository that the map was written with is chosen already. The map gets suggestions under its own headings, and what people wrote under other
headings stays. New suggestions come only after the last ones were decided, and an approved map has to be opened for editing first.
Delete the document, and the next one is made anew. A document holds 256 KB, which is about 1,000 jobs: import the chains of a
larger batch as several plans.

## The times as measurements

**Hand … times to the measurements** puts the usual durations and the latest ends into [Measurements](measurements.md), as `PAYCALC: usual
duration` and `PAYCALC: latest end`, with the day of the export. So a requirement such as "PAYCALC ends by 01:00" can rest on it, and the
next plan marks the requirement when the time is another one. At most 200 names, the latest ends first.

## The rules of the jobs

**Ask the agent for its rules** beside a chain opens a new chat with the request written and the skill
[Reverse engineering](reverse-engineering.md) (version 27) chosen. Read the request and send it. The run takes this chain as its one area, reads the
jobs in the order of the plan, and suggests for each job its own rules, with the lines of code and the plan as sources: what starts it,
what it needs, what it changes, and what happens when it fails. What the plan or the code does not say becomes a question. Any agent gets the plan
from the tool `read_config_tables` ([mcp.md](mcp.md#read_config_tables)).

## When something is wrong

| The page says | What to do |
| --- | --- |
| "No column or field with the names of the jobs was found" | Call the column `job` or `name`. |
| "The file has names of jobs and nothing else of them" | Add a column such as `starts`, `waits for` or `usual duration`. |
| "These rows of the file say different things of the same job" | Keep the row that is right. The numbers are the rows of the file, the heading being row 1. |
| "This XML is neither an export of Control-M nor a task of Windows" | Write the plan as a table. |
| "The file says nothing of the order, and this plan has none of its jobs" | It is a file of another scheduler, or the jobs are called otherwise there. |
| "The agent runs an older version that cannot look for jobs" | Stop the agent and start it again. |
| "The code of this repository does not answer now" | Start the agent under **Beside the code**, or choose **The plan alone, without the code**. |

## API

| Route | |
| --- | --- |
| `POST /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/check` with `jobs: {}` | what a file says: its format, jobs, chains, circles, and what was not read. Stores nothing |
| `POST …/config-tables` with `jobs: {}` | imports it as a table with `kind: "jobs"`; `key` is `["job"]` |
| `POST …/config-tables/:tableId/imports` with `jobs: {}` | a newer export, or a file that adds to it |
| `GET …/config-tables/:tableId/jobs?view=&chain=&search=&offset=` | 100 jobs in their order, the chains, the circles and the map; `view` is `all` or `look` |
| `GET …/config-tables/:tableId/jobs/code?repository=` | the plan beside the code, or why there is no answer |
| `POST …/config-tables/:tableId/jobs/document` with `version` and, when the code should be in it, `repository` | writes the map, or suggests what is different |
| `POST …/config-tables/:tableId/jobs/measurements` with `version` | hands the times to the measurements |

409 `conflict` has in `details.reason`: `not_jobs` (another kind of table), `changed_meanwhile` (imported again since `version`),
`code_not_answered`, `nothing_new`, `suggestions_open`, `document_locked`, `document_changed`, `nothing_measured`. A refused file is 422
`config_table_refused` with a reason of [configuration tables](config-tables.md#api) or `jobs_no_name`, `jobs_nothing_said`,
`jobs_unknown_xml`, `jobs_none_known`, `jobs_needs_column`.

## For operators

- **What is stored**: `config_tables.kind` = `jobs` and `document_id`, the map ([database.md](../cloud/database.md), migrations
  `0345_job_plans.sql` and `0346_job_plans_document_index.sql`). The rows have the eleven columns above, whatever the file was. The order, the
  chains and the estimates are worked out when they are asked for, and are not stored.
- **Names of jobs, files, owners and remarks are never logged**, and no audit entry has one. `specs.config_table.map_written` says that a map
  was written, how many suggestions it got, and whether the code was asked.
- **The kill switch** is `specs.job_plans` ([kill-switches.md](../runbooks/kill-switches.md#specsjob_plans)). While it is off no plan is
  imported, the page shows the rows of a plan as a plain table, and nothing is deleted. `specs.config_tables` turns off all configuration
  tables, and `cloud.code_graph` takes away only the code.
