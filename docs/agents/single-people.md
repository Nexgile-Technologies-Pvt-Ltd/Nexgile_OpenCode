# What the program shows of single people

Before a company brings in a program that can show what somebody does, how much and when, the people who speak for the employees have a say in many countries: a works council, a staff council, a union. This page is for them, for whoever talks with them, and for whoever looks after data protection. It says what Studio and the Runtime show of one person, who sees it, for how long, and how you switch it off.

**In short:**

- No page gives a person a mark, ranks people by how good they are, or measures hours worked.
- Some pages count what one person has used or done with agents. Each of them has a switch, and with the switch off they show the sum and no person.
- Who decided or changed something stands beside it. That has no switch: a yes without a name proves nothing.
- What somebody writes to an agent is read by nobody else, unless the area names who may. Each look is written down.

This page says what the program does. Whether that is allowed in your company, and who has to agree, it cannot say. Ask somebody who knows the law of your country.

## Switch it off

| Where | How | At the beginning |
| --- | --- | --- |
| An area of the Runtime | `usage.byPerson: false` in the settings file, or **Reports of what agents cost** on the page **Changes** of the Console, where the area has [settings that change there](area-settings.md) | On: administrators and auditors see it |
| An organisation in Studio | **Show what single people do**, below the [list of the members](members.md#show-what-single-people-do) | On: Owners and Admins see it |
| The list of people on the page [Benefit](../cloud/benefit.md) | On the page itself. When somebody switches it on, every member is told | Off |
| What a Runtime tells Studio for the [reports over all Runtimes](all-runtimes.md#what-a-runtime-tells-for-it) | `tellsUse: numbers`, and not `people` | Off: nothing about people leaves the Runtime |
| Who may read the talks of others | [`conversations.textsFor`](conversations.md#who-sees-what) | Nobody |

In the settings file it looks like this:

```yaml
areas:
  finance:
    usage: { byPerson: false }
    tellsUse: numbers
```

- **What the file says is meant for good.** No page of the Console can show single people again while the file says `false`. Somebody has to change the file and start the Runtime again.
- **Without the file,** an administrator can switch it off alone. To show single people again takes a second administrator, and both stand in the record.
- **It counts at once, and also for what was.** In the sums of the use, nobody can say any more who it was. In Studio, the days on which somebody was there are deleted.

## What is counted for one person

With the switch on, these pages can say how much one person did. With the switch off, each of them does what the last column says.

| In the Runtime | Who sees it | With `byPerson: false` |
| --- | --- | --- |
| [Reports of the use](usage.md): runs, tokens and cost of each person | Administrators, auditors, and a key for finance | All people are one line |
| [The numbers above the runs](console.md#finding-runs-by-everything), what these runs have used, and the charts, when the filter names a person | Every role that sees the runs of the area | Refused, also for two people and for “all but this one”. Everybody counts their own |
| [Questions about runs](run-questions.md) with such a filter | The same | Refused |
| [A recheck](rechecks.md), [judging runs](quality.md#judge-the-runs-that-you-choose) or [tests from real runs](test-sets.md#sets-of-real-runs), when such a filter chooses the runs. Each says first how many there are | The roles that may begin it | Refused. Single runs can still be ticked |
| [The list as a file](console.md#the-list-as-a-file), and [a sample by lot](console.md#a-sample-by-lot) | Whoever asked for the file | It says that a person has started a run, and not who. No file is made of the runs of one person. A file from before that names people does not open any more |
| [A limit for each person](budgets.md) | Administrators and auditors see the 20 who used the most. Builders and operators see only whom the limit holds back | Everybody sees only whom the limit holds back, and who got more |
| [Requests to the check of texts](checks-for-programs.md), when people send them and not programs | Administrators and auditors by name. Builders and operators see all people as one line | All people are one line for everybody. Nobody gets the numbers of one person but this person |
| [A recheck](rechecks.md): at how many runs somebody has looked | Every role of the area | Who takes part, by name, and no number. Everybody sees their own |
| When somebody signed in last, in the list **People and keys** | Administrators and auditors | The day, and not the time |

| In Studio | Who sees it | When the organisation shows nobody what single people do |
| --- | --- | --- |
| [Who builds](who-builds.md), and the columns of the [members](members.md) | Owners and Admins | The sums stay. Everybody sees themselves alone |
| What each person used this month, under **Usage and plan** | Owners and Admins | It lists nobody |
| [Who decided about a map](map-review.md), how much, and when somebody said yes to very many entries in two minutes | Everybody in the project | The sum of all, and how often that happened. Everybody sees themselves |
| [Benefit](../cloud/benefit.md) by person | Who sees the page, when the list is switched on | It cannot be switched on |

**Where only two people work together,** the sum and one's own number say what the other one did. That cannot be helped as long as there are sums.

A limit that somebody made for one person alone goes on showing what this person has used: it counts exactly that. Make it for each person in place of for one when nobody is to see it.

## Who did it

This has no switch, because it is the proof that a person decided and not the program.

| What | Who sees it | How long |
| --- | --- | --- |
| Who started a run, said yes or no, answered a question, stopped something, and when | Who sees the run | As long as the [record](record.md) of the area: `recordDays` |
| Who changed a setting, a role, a connection or a release, when and why | Administrators and auditors | As long as the area is there |
| Who changed, approved or released something in Studio | Who may open the project | As long as the project |
| Who wrote a line of code, when an agent asks why it is there | Nobody: [the answer has no names of authors](../cloud/code-history.md) | |
| The [audit log](../cloud/audit-log.md) of the organisation | Owners, Admins, and who may read it | As its page says |

Five things in it are about when and how somebody works, and it is good to know them:

- **A run can be found by who started it,** also with the switch off: somebody who helps a colleague has to find their run. The list then has 50 runs on a page and no sums. Whoever reads it page by page can count by hand. An agreement can say that this is done only when something went wrong.
- **The [changes of the settings](audit-overview.md)** are counted for each administrator: how many they made and how many were refused. That is the one place where the program adds up decisions of a person. It is about the people who can change what everybody works with, and administrators and auditors see it.
- **The file of a [recheck](rechecks.md#end-it-and-the-proof)** has who said what of each run, and when, because it is the proof that somebody has looked.
- **An approval has the time of the question and the time of the yes.** So one can see at each approval how long it waited. The numbers of the runs add up how long runs waited for people, and not for whom.
- **[Worth a look](audit-overview.md#worth-a-look)** names changes in the night, many refusals of one person, and a sign-in from a new country. It is there to find an account that somebody else uses. Administrators, auditors, Owners and Admins see it.

## What somebody writes

What somebody says to an agent, and what it answers, belongs to them. Operators and auditors see that there is a conversation, whose it is, with which agent, and what it costs, and not what was said. Only the roles in `textsFor` can read the text, one conversation at a time, and each look stands in the record with who looked at whose. Without `textsFor`, nobody can. [Who sees what](conversations.md#who-sees-what) has all of it, and how long it is kept.

**What agents remember** about somebody who signs in, this person sees themselves under [What is kept about me](memory.md#what-is-kept-about-me), and can put it right or delete it. Operators and auditors of the area see it too. An area says itself which field of an input names a person. Without that, nothing is kept about anybody who signs in.

Whoever decides an approval sees what they decide about.

## What leaves the program

- **Traces and numbers for your own monitoring** ([OpenTelemetry](telemetry.md#what-is-in-them)) never name a person.
- **The [record as a stream](telemetry.md#the-record-as-a-stream)** to a system of yours, when somebody sets it up, has who did what, by their numbers.
- **The log of the Runtime** has the number of whoever sent a request (`callerId`) and its time. Whoever runs the servers can read it. No page shows it. [How long you keep it](log.md) you decide yourselves.
- **Emails about a limit** go to whom the limit names in `tell`.
- **The [export of the record](record.md#export-it)** has who did what, by their numbers. Somebody with access to the server makes it.

## When somebody leaves, and when they ask

An administrator says that a person [has left](runtime.md#when-somebody-leaves). In the sums of the use they become “Gone: person 41” at once, and nobody can say later who it was. In the record their name stays with what they decided, for as long as the record is kept.

Everybody can ask what is stored about them and get it as a file: in Studio under their own account, in the Runtime [through an administrator](requests-of-people.md).

## For an agreement

These questions come in nearly every agreement about such a program:

| Question | Answer |
| --- | --- |
| What is it for? | You say that. The program has no purpose of its own for data about employees |
| Which data about employees is there? | Name, email address, roles, sign-ins, and the three parts above: what is counted, who did it, what somebody writes |
| Who can see it? | The tables above. [Roles and who has them](console.md#people-and-keys) can be read by administrators and auditors at any time |
| Is performance or behaviour evaluated? | Not with the switches off. Then a page with numbers of one person is refused, and a program that asks for them is refused too |
| Can somebody switch it on again in secret? | No. In the settings file it takes a start of the Runtime. In the Console it takes two administrators and stands in the record. In Studio it stands in the audit log |
| How do we check it? | Ask for the role **Auditor** for one of you. It reads everything and changes nothing. Filter the runs by any person: above the list stands that nobody counts them |

## For programs

These are all routes of the Runtime that can be asked about one person, and those that list people beside numbers. Each begins with `/api/v1/areas/{area}/`. A program that asks gets the same answers as a page.

| Route | With `byPerson: false` |
| --- | --- |
| `GET usage`, `GET usage/report` | By person, there is one line for all people |
| `GET runs/numbers`, `GET runs/uses` with `who` or `startedBy` | 403 with the reason `people`, except for the person who asks |
| `POST run-files`, `POST run-questions` with such a filter | 403 with the reason `people` |
| `POST rechecks/look`, `POST rechecks`, `POST quality/rounds/look`, `POST quality/rounds`, `POST case-sets/look`, `POST case-sets` with such a filter | 403 with the reason `people`. `runs` with single ids is taken |
| `GET start-lists`, `GET start-lists/{list}`, `GET runs/{run}/start-lists` | No change: the numbers are those of one [list of starts](start-lists.md), and who began it stands there as at a run |
| `POST run-views`, `PUT run-views/{view}` | No change: a name for a filter has no numbers |
| `GET runs`, `GET runs/rows` with `who` or `startedBy` | The list, without sums |
| `GET guard/use` | One line for all people. 403 with `by` and a person |
| `GET guard/calls` | For administrators and auditors: the single requests, without sums |
| `GET budgets` | Of a limit for each person: whom it holds back, and who got more. `unnamed` counts the others |
| `GET rechecks/{recheck}` | Who takes part. `decided` is null for others |
| `GET rechecks/{recheck}/runs` | No change: who said what came of a run is who did it |
| `GET people` | `lastSeenOn` has the day, `lastSeenAt` is null |
| `GET role-times`, `GET settings/changes`, `GET changes/overview`, `GET changes/not-done` | No change: they are about roles, and about who changed a setting |
| `GET all-conversations` | No change: whose, with which agent, and what it cost, and not what was said |
| `GET memory-entries`, `GET memory-entries-found` | No change: what is remembered about one person, for an access key that may read it |
| `POST knowledge-bases/{base}/search`, `POST knowledge-groups/search` | No change: `person` says for whom a program searches, so that it finds only what this person may read |

A test goes through all routes of the Runtime and turns red when one that can be asked about one person is not in this table (`apps/agent-runtime/src/__tests__/single-people-guide.test.ts`).
