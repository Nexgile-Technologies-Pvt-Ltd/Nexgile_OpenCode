# Ready sets of rules for laws and standards

A set says for one law or one standard which of its rules concern agents, where each stands there, what is there for it in Nexgile, and how it stands with it in your
organization: kept, not kept, or waiting for an answer of yours. There is one for the EU AI Act, for the GDPR, for HIPAA, for finance in the EU, and one for
fair treatment of groups of people (SAF-8, [#2040](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2040)). For the three
[standards](#standards) that customers and auditors ask for first there is one each: SOC 2, ISO 27001 and PCI DSS (GRD-1, [#2179](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2179)).
Four more are for [the United States and Singapore](#for-the-united-states-and-singapore): the CCPA of California, FedRAMP, what the authority MAS expects, and the PDPA of Singapore (GRD-2, [#2180](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2180)).
Four are for [Australia](#for-australia): the Privacy Act, the ISM, the PSPF, and the papers for an IRAP assessment (GRD-3, [#2181](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2181)).

**A set helps you to keep a law or a standard. It is no legal advice, no approval and no certificate.** The team of Nexgile OpenCode read the laws and the standards. Each set names the
day on which it did, and says "No lawyer and no auditor has checked it." until somebody in your organization writes a name and a day in. A set names the rules that
concern what an agent does. A law asks for more: a register, an assessment of risks, contracts, training.

The sets stand beside the [content rules of the organization](content-rules.md), behind the same switch `studio.gaps.saf`, and are off until somebody
switches one on.

## Switch one on

On the page **Content rules** of Studio, the card **Laws and standards** leads to a page with a switch for each set. An Owner or an Admin turns it.

1. **See what is different first.** The switch opens the list of every line that holds differently afterwards. Nothing else changes. When your own rules ask
   for as much already, it says so.
2. **It goes into the draft.** The set is a part of the next version of the content rules. Somebody else approves the version, it is signed, and it comes into every
   connected Runtime, like any other change of the rules.
3. **Answer its questions.** The name of the set opens its page. A rule that only a person can answer has a question there: yes, no, or "Not our case", with up to 1,000
   characters of your words. An answer is a part of the draft too, so it holds when somebody else has approved it. It keeps who wrote it and when.

Your own rules stay as they are: a set stands beside them. Switched off again, it takes away what it brought, and nothing else.

**Where two ask for something different, the stricter holds**, whether it is another set or a rule of yours. The page of the set names the place, what holds there and
who asks for it. [How the rules join](content-rules.md#how-the-rules-join) has the order.

**A newer Nexgile can bring a newer edition of a set.** Your version does not change by it. The page of the set says that there is a newer one, and shows what it would
add before you take it in.

## See what is missing, and repair it

The page **Laws and standards** has every set with its state in one line, such as "36 of 42 kept". These are its rules. An assessment under IRAP is counted by the 58 points that an
assessor asks for, as on the page of its [papers](papers-for-an-assessor.md), because most of them are papers that somebody has to write. The name of a set opens it with three views:

- **Missing:** each rule that is not kept, has no answer yet or whose proof is old, the one first that brings the most points of a standard. Below the table stands how many points have no rule here, because
  you do them outside of the product, and still wait for a word of yours.
- **Every rule with its proof:** all of them, also those that are kept, with what the records of your Runtimes hold for each and with the test of the program behind it.
- **Points of the standard:** for [standards](#standards), and for the sets for [the United States and Singapore](#for-the-united-states-and-singapore). Every point of it, whose task it is, and which rule holds it. A search finds a point by its number or by a word.

**Repair** at a rule says what to do, and leads there:

| What holds the rule | What "Repair" shows |
| --- | --- |
| The content rules | A switch that puts it into the draft of the next version. Somebody else approves it |
| A setting, a person or a key of an area | For each area of each Runtime what it is now, who changed it last and when, what the settings file has to say, and a link to the page in the Console of that Runtime, when Studio [may know its address](connect-studio.md#what-the-administrator-of-the-runtime-decides) |
| A person | The question with its answer, the words, and the day on which it was done |
| The tests of a project | The projects whose tests treat two groups differently, each with a link to its tests |

Studio changes nothing in a Runtime. Whoever runs it writes the setting there, and within a minute the rule is kept here. The name of the person who changed a setting last comes to Studio only when the area
says [`tellsWhoChanged`](area-settings.md#which-settings). Without it, the page names the day and says where the name stands.

**A number of your own.** Some rules have a number that the standard does not name, such as after how many hours everybody signs in again in SOC 2. The page says so, and an Owner or an Admin writes
another one. A number that the standard names, such as the 15 minutes of PCI DSS 8.2.8, can only be made stricter. When two sets ask for the same thing with different numbers, the stricter
one holds, and **Several sets ask for the same** says which one and why.

**"This is not about us"** takes a rule out, with your reason. An auditor asks for the reason of each rule that is left out, so none goes without one.

**Several sets ask for the same.** A number that several sets ask for stands there once, with the names of all of them and with the strictest one, which holds. **Repair** says that number too, so nobody
writes 30 minutes for one standard and comes back for the 15 of another one.

**A question is answered once.** Many sets ask a person the same, such as what your suppliers promise. The answer goes to every set that is on, asks the same and has no answer yet, and its form names them; take
the tick away, and it is for this set alone. Where the question was answered in another set before, that answer stands in the form already, and somebody only looks at it and saves it. An answer that says something
else in another set stays as it is. A changed answer changes the same one elsewhere too.

**An answer gets old.** Some things have to be done again: look at all roles twice a year, try a restore each quarter. After that time the state is "Proof is old", and somebody looks again and writes the new day.

## What the states mean

| State | When |
| --- | --- |
| Kept | What the rule adds holds, or something stricter. Or the program does it for every agent, and nobody can switch it off. Or the setting is right in every area with real work. Or somebody answered yes |
| Not kept | It does not hold, or somebody answered no. For a rule about a setting: one area in which it is different. For a rule about days: an area whose record is deleted too early, or never. For a rule about groups: a project whose tests treat a group differently, whatever a person answers |
| Needs an answer | Nobody has answered the question yet. It is never counted as kept |
| Proof is old | Somebody answered yes, and it has to be done again by now. It is not counted as kept |
| Not our case | Somebody said why the rule is about something that you do not do |
| Not known yet | No Runtime with real work is connected, or one has not said how it stands: it has an older program, or its administrator keeps it back |

The states of a set that is off show what holds already without it. Areas for tests do not count.

## What proves a rule

Each rule names what in the [record](record.md) of a Runtime shows that it is kept. Each connected Runtime counts these events in each of its areas, and tells Studio the
numbers with the time of the first and of the last one. **No text of a run, no name and no case goes to Studio.** The page shows them under "What proves it".

<!-- proofs -->
| Proof | Events of the record | When the time of the record is over |
| --- | --- | --- |
| What each run did | `run.started`, `model.called`, `action.asked` | Deleted with the run |
| Approvals of people | `approval.said` | Deleted with the run |
| Answers of people | `question.answered` | Deleted with the run |
| Decisions of rules | `rule.decided` | Deleted with the run |
| Stops | `run.stopped`, `stop.set` | Deleted with the run |
| Classes of information that a case got, and those that two people have lowered | `case.classed`, `case.class_decided` | Deleted with the run |
| Texts in which something was found | `content.checked` | Deleted with the run |
| Faults, and what followed | `action.unknown`, `action.looked_for`, `action.came_back`, `step.retried` | Deleted with the run |
| Releases that came into use | `release.activated` | Stays |
| Roles given and taken | `role.given`, `role.taken` | Stays |
| People whose data was deleted | `case.forgotten` | Stays |
| Requests of people about their data | `request.received`, `request.answered`, `no.said`, `no.ended` | Stays |
| Settings that somebody changed | `setting.changed`, `settings_file.changed` | Stays |
| Keys and passwords made, changed and taken away | `key.created`, `key.revoked`, `connection.secret_stored`, `connection.old_secret_ended`, `connection.secret_removed`, `model_connection.key_stored`, `model_connection.key_removed`, `channel.secret_stored`, `channel.secret_removed`, `memory.service_key_stored`, `memory.service_key_removed`, `webhook.secret_renewed`, `event_address.secret_made`, `event_address.old_secret_ended`, `alert.secret_stored`, `alert.secrets_removed`, `encryption_key.changed` | Stays |
| Signed lists over the record | The [signed lists](record.md) themselves | Stays |
| Sign-ins of people | None: the list of who signed in when | Stays |
<!-- end -->

- A Runtime tells this as soon as a version with a set works in it, and counts again once an hour.
- For a [report for a time](#the-report-for-a-time) it also counts each day by itself, once more after the day is over, and keeps these numbers for 800 days, also when the runs behind them are deleted. A day is one of
  the time zone of the area.
- Of some kinds the record also shows **exceptions**: cases that were not as the rule says, and that somebody should look at.
- **"Deleted after its time":** nothing of the kind is left in the area, and runs were deleted there because the [days of the record](record.md) were over. The report says it in
  the same words. It does not say that nothing happened.
- **"The Runtime keeps it back":** its administrator has the word `proofs` in [`studio.keepsBack`](all-runtimes.md#what-a-runtime-tells-and-what-it-keeps-back). Studio forgets what
  was told before.
- **From a proof to its cases:** with [`studio.tellsConsole: true`](connect-studio.md#what-the-administrator-of-the-runtime-decides) in the settings of a Runtime, the proof is a
  link to [the evidence of that area](#the-evidence-of-an-area) in the Console of that Runtime, for its administrators and auditors. Studio itself has none of the cases.
- The numbers are no evidence by themselves. An auditor who wants the events takes the [signed copy of the record](record.md) from the Runtime, and checks it without
  Nexgile.

| Kind | What an exception is |
| --- | --- |
| Texts in which something was found | A text went on although not all of it could be checked, because a server was away or a part cannot be read |
| Approvals of people | An action for which somebody was asked was done without a yes |
| Faults, and what followed | Nobody knew whether an action had happened |
| Releases that came into use | A version came into use without a good report of its tests |
| Settings that somebody changed | The Runtime started with another settings file. The record cannot name the person who changed it |
| Signed lists over the record | The check of the record found something that does not fit |
| Sign-ins of people | Somebody came in whose account was closed already |

An exception is no proof that somebody did something wrong. It is something to look at, with its run or its entry of the record, in [the Console](#the-evidence-of-an-area).

**The numbers of the settings.** For the rules about settings, people and keys, a Runtime tells one number each, and only those that a set in use asks for. An area tells them when it has the part [`organization_rules`](runtime.md#new-parts-of-an-area), which an administrator turns on in the Console, on the page "New parts". No name and no value that is secret is among them.
A Runtime looks every 15 seconds. Of each day it keeps the least and the most, so a setting that was wrong for a few minutes shows in the report for that day.

<!-- facts -->
| Number | What a rule asks for | Where somebody repairs it |
| --- | --- | --- |
| `record_days` | For so many days the record of a run stays | The settings file: `areas.&lt;area>.recordDays` |
| `session_hours` | After so many hours everybody signs in again | The settings file: `signIn.sessionHours` |
| `idle_minutes` | After so many minutes of doing nothing a person signs in again | The settings file: `signIn.idleMinutes` |
| `plain_lines` | Lines that are not encrypted | The settings file: `address`, `database.url`, `objects`, `mail`, `telemetry` |
| `key_age_days` | How old the key is that encrypts | The settings file: `encryptionKeys` |
| `secret_age_days` | How old the oldest password of a system is | The Console: `connections` |
| `access_key_days` | For how long an access key works | The Console: `access` |
| `unused_keys` | Access keys that nobody uses | The Console: `access` |
| `unused_people` | People with a role who do not come | The Console: `access` |
| `people_away_days` | The longest time that somebody with a role has stayed away | The Console: `access` |
| `administrators` | How many administrators there are | The Console: `access` |
| `mixed_duties` | People who check their own work | The Console: `access` |
| `record_copies` | Copies of the signed lists elsewhere | The settings file: `record.copies` |
| `record_stream` | The record in your own log system | The settings file: `telemetry.record` |
| `alerts_on` | Alerts | The Console: `alerts` |
| `budgets_on` | Limits for money and tokens | The Console: `limits` |
| `files_unscanned` | Files that no scanner looks at | The settings file: `areas.&lt;area>.files` |
| `network_limited` | Which hosts Nexgile may call | The settings file: `network.only` |
| `requests_late` | Requests of people that are late | The Console: `requests` |
| `class_rules` | Rules for classes of information | The settings file: `areas.&lt;area>.content.classes` |
| `clock_off_seconds` | How far the clocks are apart | The machine |
<!-- end -->

`requests_late` comes from the [requests of people](requests-of-people.md): how many of them wait for longer than their law allows. An area in which nobody has asked anything has none.

Beside the record, each rule names the automatic test of Nexgile OpenCode that shows it, with its file in this repository.

## The report for a time

An auditor asks how it was, not how it is: did everybody sign in again after 15 minutes in the whole of last quarter? **Report for a time …** on the page **Laws and standards** answers that, for
one set or for all that were in use, for one Runtime or for all, and for up to 400 days. Owners, Admins and [auditors](../cloud/organisations-and-roles.md#auditors) of the organization can open and save it. Each saved report
stands in the audit log.

| It says | When |
| --- | --- |
| Held | On every day of the time, in every area with real work, and the record has no exception |
| Held, with exceptions | It held, and the record has [exceptions](#what-proves-a-rule) that somebody should look at |
| Did not hold | On one day or more a setting, the content rules or an answer was not as the rule says. The days are named, up to 31 of them |
| Not proven | Nobody told of one day or more: the Runtime was away, had an older program, or keeps it back |
| Needs an answer, Answered by a person | Only a person can say it, and nobody did, or somebody did |
| Not our case | With the reason that somebody wrote |

- **What nobody told is not proven.** The report never takes a silent day for a good one.
- It judges each day by the sets, the answers and the numbers of your own that held **at the end of the time**, and by the versions of the content rules that each area really had on that day.
- A set counts from the day on which its first version was signed. The report names that day.
- A day that is still going on shows how it stands until now, and proves nothing yet.
- **A day that is missing in one area** makes every rule of the time "Not proven". The report says how many of these rules held on every day of which somebody told. The PDF names the missing days once and then these rules, so
  that what did not hold does not drown among them.
- Beside the number of the [exceptions](#what-proves-a-rule) stands what an exception of this kind is. Of the changes of a setting the report names only the last one until today. The others are on the page [Evidence](#the-evidence-of-an-area) of the
  Console.
- **Requests of people** stand below the rules, for the CCPA, the GDPR, HIPAA and the PDPA: each [request](requests-of-people.md) with its number, what was asked, by which law, **the day it came, the day it was due and the day it was done**, and what the
  answer was. Those that are late stand first. The report has no name and no word of the request: a Runtime tells Studio [only these days](requests-of-people.md#what-studio-sees).
- Studio keeps these days for 800 days. The days of a Runtime that somebody removes from Studio go with it, and so do those that a Runtime keeps back with `proofs` in `studio.keepsBack`. Save the reports before.

**Save it** as a PDF to read, as JSON (`nexgile.rules-period/v1`), as a table (CSV) or as **the evidence (ZIP)**: the report in all three forms, each point of the standard (`points.csv`), each day of each area (`days.csv`), each version of the content rules with who
wrote and who approved it (`versions.csv`), the requests of people (`requests.csv`), and `SHA256SUMS`, with which anybody can see later whether a file was changed. A report for a quarter has a few pages. Its first one is a summary with everything that did not hold.
No text of a case is in it. The names of those who approve are, and those of people who changed a setting where the area says `tellsWhoChanged`.

A program gets the same with a token that has the right `audit:read`:

```sh
curl -H "Authorization: Bearer <token>" "https://app.example.com/api/v1/orgs/<organization>/studio/content-rules/report?from=2026-10-01&to=2026-12-31&sets=pci-dss"
curl -H "Authorization: Bearer <token>" -o evidence.zip "https://app.example.com/api/v1/orgs/<organization>/studio/content-rules/report/file?from=2026-10-01&to=2026-12-31&sets=pci-dss&format=zip"
```

`format` is `pdf`, `json`, `csv` or `zip`. Without `sets` it is every set that was in use, and `runtime=<id>` takes one Runtime.

## The evidence of an area

Studio has numbers. The cases, the names and the runs stay in the Runtime, and there an auditor looks at them: on the page **Evidence** (`areas/<area>/evidence`) of its Console, for administrators and auditors of an
area with the part [`organization_rules`](runtime.md#new-parts-of-an-area). A number in the report for a time leads there with its days and its kind.

1. **What the record counts:** how often each kind of thing happened in the time, and how many exceptions there were. They are the same numbers as in Studio. A day that is over keeps them, also when its runs are deleted since.
2. **What was not as the rule says:** each exception with its time, its run and its entry in the record, the newest first. One whose run is deleted is still counted above, but it is no longer in this list.
3. **Who changed what:** each change of a setting, a key, a password, a role and a version, with who, when and why. No value of a setting and no password stands there.

**Save the files** makes one archive of the time for an auditor:

| File | What it has |
| --- | --- |
| `counts.csv` | How often each kind of thing happened, and how many of them were exceptions |
| `exceptions.csv` | Each exception, with its run, its entry in the record and the address of its page in the Console |
| `changes.csv` | Who changed what, when and why |
| `roles.csv` | Who had which role in the time, from when until when, who gave it and why |
| `keys.csv` | The access keys that worked in the time: how each begins, what it may do, who made it, until when it works |
| `days.csv` | One line for each day: the counts, and of each number that a rule asks for the least and the most of the day. An empty field: nobody looked on that day |
| `requests.csv` | What people asked about their data: what, by which laws, the days on which it came, was due, was answered and was done. It does not say who they are |
| `README.txt`, `SHA256SUMS` | What the files are, and the digest of each |

The tables open in a spreadsheet, in the language of the Console. Each has up to 50,000 lines, and the README names one that ends before. The files name people: give them only to somebody who has to know. Who saved them stands in the log
of the Runtime (`evidence_saved`). The archive is no signed copy: whoever wants to check the record itself without Nexgile takes [the signed copy](record.md).

## The report

**Report for an auditor** on the page of a set says how it stands **now**. It is a PDF to read and a JSON file for a program (`nexgile.rules-report/v1`), made from the newest **signed** version, never
from a draft, and says:

- the set, its edition, the day of the law that it was written after, and who has looked through it;
- for each rule its place in the law, its state with the reason, **since when it holds** (the version, its day and who approved it), and each line that it adds to the content rules;
- each question with the answer, the words, and who gave it when;
- what the record of each area holds for it, or why nobody can say, and where its runs stand in the Console when Studio may know the address;
- the last versions of the rules: who wrote, who asked and why, who approved with which words, and the digest of the signed file.

The PDF has no letters for Hebrew, Thai or Korean. When a name or an answer has some, the page says so, and the JSON file holds everything.

"Since" is found by going back through up to 200 signed versions. When a rule was not kept in one of them, it begins again after that one. The words of a
[secret list](content-rules.md) stand in no report.

Every member of the organization can read the sets and save the report. A project that is shut to somebody, and a Runtime of a unit that is shut to them, are not in it. Programs get it too:

```sh
curl -H "Authorization: Bearer <token>" "https://app.example.com/api/v1/orgs/<organization>/studio/content-rules/sets/gdpr/report?format=json"
```

`?number=7` takes the signed version 7 instead of the newest. The 20 reports that one person may ask for in a minute are enough for all sets.

## The sets

### Standards

SOC 2, ISO 27001 and PCI DSS are no laws. A customer or a contract asks for them, and an auditor, an accredited body or an assessor from outside says whether you meet them. No program can do that, and this one does not say it.
[Every point of the three standards](points-of-standards.md) stands on a page of its own, also the ones that have nothing to do with agents, with who has to hold it: the product, a setting of yours, or you.

- **The words are ours.** The texts of ISO and of the PCI Security Standards Council are protected. A set names the number of each point, such as A.5.3 or 8.2.8, and says in our words what it is about.
- **Card data.** With PCI DSS on, the number of a card is found in what people write, in documents and in what systems say. It is taken out before anything is stored, and the number itself is kept nowhere, not encrypted either. It never reaches a
  model and never leaves. A file that somebody uploads stays as it is: Nexgile looks at its text. So no agent can pay with a card number out of a text. Let the payment go through your payment service, with its token.
- **What an auditor of SOC 2 asks for** is a time: a report of type 2 covers some months. That is what [the report for a time](#the-report-for-a-time) is for.

#### SOC 2

Trust Services Criteria of the AICPA, 2017, with the points of focus of 2022.

<!-- set: soc2 -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **Only people with a role get in** ([CC6.1, CC6.3](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | A role belongs to one area. Whoever has none there sees no case, no file and no count of it. | The program, always | Sign-ins of people, Roles given and taken |
| **Everybody has a name of their own** ([CC6.1, CC6.2](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | People sign in with the service of your company, and Nexgile keeps no password of theirs. Each yes, each no and each change stands in the record with the person. | The program, always | Sign-ins of people, Approvals of people, Answers of people |
| **Everybody signs in again after some hours** ([CC6.1](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | After these hours the page asks for the sign-in service of your company again, whatever somebody does. | A setting, the people or the keys of each area | Sign-ins of people, Settings that somebody changed |
| **Whoever does nothing signs in again** ([CC6.1](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | After these minutes without a press of a key or a button, the page asks for the sign-in service of your company again. | A setting, the people or the keys of each area | Sign-ins of people, Settings that somebody changed |
| **Passwords and keys are encrypted** ([CC6.1](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | What somebody types in on a page is encrypted with a key that is not in the database. No page, no log and no model ever shows it. | The program, always | Keys and passwords made, changed and taken away |
| **The key that encrypts is changed** ([CC6.1](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | What the database keeps encrypted uses the first key of the settings. A new one is put in front of it, and the command “keys renew” encrypts everything anew. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Every role has somebody who gave it** ([CC6.2, CC6.3](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | The record says who gave a role to whom, when and why, and who took it away. Whoever leaves loses all of them at once. | The program, always | Roles given and taken |
| **Rights that nobody uses are taken away** ([CC6.2, CC6.3](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Nexgile knows when each person with a role signed in last. | A setting, the people or the keys of each area | Roles given and taken, Sign-ins of people |
| **Keys that nobody uses are taken away** ([CC6.2, CC6.3](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Nexgile knows when each access key was used last. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **An agent can do only what its package says** ([CC6.3, CC5.2](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Each agent and each program has a list of what it may read and do, with limits. What is not on the list is refused, whatever a text or a model says. | The program, always | What each run did, Decisions of rules |
| **Whoever checks does not also act** ([CC6.3, CC5.1](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | An auditor who is also an administrator, an operator or a builder checks their own work. | A setting, the people or the keys of each area | Roles given and taken |
| **Somebody looks at all roles twice a year** ([CC6.2, CC6.3](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | The page People of an area shows who has which role, since when, from whom, and when they were here last. *Has somebody looked at all roles of all areas, and taken away what nobody needs?* | A person answers | Roles given and taken |
| **Orders in a text do nothing** ([CC6.6, CC7.2](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | When a text looks as if it gives an agent orders, openly or hidden, the next change of the case waits for a person. | The content rules that it adds | Texts in which something was found |
| **Nexgile calls only the hosts that you name** ([CC6.6](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | With a list of hosts in the settings, every call to another address is refused, whoever asks for it. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Every line to a system is checked** ([CC6.6, CC6.7](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Nexgile calls models and systems over HTTPS and looks at their certificate. It never sends a key to a server that it does not know. | The program, always | What each run did |
| **Every line is encrypted** ([CC6.7](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Nexgile counts the lines of its settings that are not encrypted: to people, to its database, to its files, to the mail server and to your own systems. | A setting, the people or the keys of each area | Settings that somebody changed |
| **What leaves is looked at** ([CC6.7, PI1.4, P6.1](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | The number of a passport, an identity card, a tax record, a health insurance or a bank card leaves only when a person says so. A password or a key never leaves. | The content rules that it adds | Texts in which something was found, Approvals of people |
| **A scanner looks at every file** ([CC6.8](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | A file that comes in is looked at by the virus scanner of your company before anybody opens it. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Only signed versions run** ([CC6.8, CC8.1](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | A Runtime takes a version only with a signature of a key that you trust, and each file in it has a digest. The record says which version did what. | The program, always | Releases that came into use |
| **Every change of a setting is recorded** ([CC7.1, CC8.1, CC5.3](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Who changes a setting of an area on a page gives a reason, and one that allows more needs a second administrator. A change in the settings file is noticed at the next start. | The program, always | Settings that somebody changed |
| **The newest version is installed** ([CC7.1](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | The page Runtimes shows which version each Runtime has. The notes of a version say whether it closes a weak spot. *Does every Runtime have the newest version, or does somebody know why not?* | A person answers | None: nothing happens in a Runtime for it |
| **Somebody is told when something is wrong** ([CC7.2, CC4.2](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | An alert tells people by email or in a chat when runs fail, when a check is away or when something costs too much. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Somebody reads the alerts** ([CC7.2, CC7.3, CC4.1](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | The Console lists what went wrong in an area, and says when a record does not fit. *Who reads the alerts and the list of what went wrong, and when did they look last?* | A person answers | Settings that somebody changed |
| **The record goes to your own log system** ([CC7.2, CC7.3](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Every new event of the record goes to the system with which your company watches its other programs. | A setting, the people or the keys of each area | Settings that somebody changed |
| **A person can stop it** ([CC7.4](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Everybody with the role for it stops a run, an agent or a whole area with one press. It works within seconds, and the record says who it was and why. | The program, always | Stops |
| **There is a plan for an incident** ([CC7.4, CC7.5, P6.6](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | The Console stops an agent or a whole area at once, and shows every case that it touched. Whom you tell belongs into your plan. *Do your agents stand in your plan for incidents, and was the plan tried this year?* | A person answers | Stops |
| **A restore was tried this quarter** ([CC7.5, A1.3](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | The guide says how to bring back a copy of the database and the files, and how to see that nothing is missing. *Have you brought back a copy to try it, and was everything there?* | A person answers | Signed lists over the record |
| **Every change is tested and approved** ([CC8.1, CC5.2, PI1.3](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | A new version of an agent comes into use only with its tests, a second person and a signature. It can go back in one press. | The program, always | Releases that came into use |
| **A second person says yes** ([CC5.1, CC8.1, PI1.4](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | An action with an approval waits until somebody says yes. Whoever started a run cannot approve it. What was approved is what happens, and nothing else. | The program, always | Approvals of people |
| **You know what your suppliers promise** ([CC9.2, P6.4, P6.5](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | The provider of each model and each connected system that somebody else runs belongs on your list. *Do you know what each of them promises for the protection of your data, and have you looked at it this year?* | A person answers | None: nothing happens in a Runtime for it |
| **Everything is recorded** ([CC2.1, CC4.1, PI1.5, P6.2](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Each step of each run stands in the record: who asked for it, which model was called, what was looked up, what was done and who agreed. Nobody can switch it off. | The program, always | What each run did, Signed lists over the record |
| **Nobody changes the record unseen** ([PI1.5, CC7.3](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | The events of a run are chained to each other, and the end of each chain is signed every hour. A record that somebody has changed is found. | The program, always | Signed lists over the record |
| **The record stays long enough** ([PI1.5, CC7.3](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Each area says for how many days its record stays. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **There is a limit for what agents use** ([A1.1](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | A limit says how much an area, an agent, a person or a key may use, and stops before it is too much. | A setting, the people or the keys of each area | Settings that somebody changed |
| **The signed lists are copied elsewhere** ([A1.2](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | The lists that prove the record are copied to a place that the administrator of the database cannot change. | A setting, the people or the keys of each area | Signed lists over the record, Settings that somebody changed |
| **No key reaches a model** ([C1.1, CC6.1](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Keys and tokens of known forms, private keys, and the password in an address are hidden before anything is stored, and they never leave. For passwords in a sentence, add a rule of your own. | The content rules that it adds | Texts in which something was found |
| **No model reads more than it needs** ([C1.1, P4.1](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Names, addresses, dates of birth, contact data and numbers of documents and accounts are hidden from every model. It reads a sign such as [email 1] in their place. | The content rules that it adds | Texts in which something was found |
| **Nothing is kept for ever** ([C1.2, P4.2, P4.3](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Each area says after how many days its record is deleted. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **People are deleted when they ask** ([C1.2, P4.3](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | The personal data of a case is deleted everywhere: in the runs, in the files and in what an agent remembers. The record keeps that it happened, without the data. | The program, always | People whose data was deleted |
| **What comes in is checked first** ([PI1.1, PI1.2](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Each workflow says which fields it needs and what they look like. What does not fit is refused before anything begins. | The program, always | What each run did |
| **A fault does no harm** ([PI1.3](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | A step that fails is tried again. An action that may have happened already is looked for before it is sent again, so nothing is done twice. | The program, always | Faults, and what followed |
| **People get what is kept about them** ([P5.1, P6.7](https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022)) | Whoever runs the Runtime finds every case with a name, an address or a number of the person with the command “record find”, and saves a copy of each with “record export”. | The program, always | What each run did |
<!-- end -->

#### ISO 27001

ISO/IEC 27001:2022 with Amendment 1:2024.

<!-- set: iso-27001 -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **A second person says yes** ([A.5.3](https://www.iso.org/standard/27001)) | An action with an approval waits until somebody says yes. Whoever started a run cannot approve it. What was approved is what happens, and nothing else. | The program, always | Approvals of people |
| **Whoever checks does not also act** ([A.5.3](https://www.iso.org/standard/27001)) | An auditor who is also an administrator, an operator or a builder checks their own work. | A setting, the people or the keys of each area | Roles given and taken |
| **Nobody is the only administrator** ([A.5.3, A.8.2](https://www.iso.org/standard/27001)) | What allows more needs the yes of a second administrator, so there have to be two. | A setting, the people or the keys of each area | Roles given and taken, Settings that somebody changed |
| **There is a list of agents, models and systems** ([A.5.9](https://www.iso.org/standard/27001)) | Studio and the Console show every agent with its owner, its version, its models and the systems that it reaches. | The program, always | Releases that came into use, What each run did |
| **What leaves is looked at** ([A.5.14, A.8.12](https://www.iso.org/standard/27001)) | The number of a passport, an identity card, a tax record, a health insurance or a bank card leaves only when a person says so. A password or a key never leaves. | The content rules that it adds | Texts in which something was found, Approvals of people |
| **Every line is encrypted** ([A.5.14, A.8.24](https://www.iso.org/standard/27001)) | Nexgile counts the lines of its settings that are not encrypted: to people, to its database, to its files, to the mail server and to your own systems. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Only people with a role get in** ([A.5.15, A.8.3](https://www.iso.org/standard/27001)) | A role belongs to one area. Whoever has none there sees no case, no file and no count of it. | The program, always | Sign-ins of people, Roles given and taken |
| **An agent can do only what its package says** ([A.5.15, A.8.26](https://www.iso.org/standard/27001)) | Each agent and each program has a list of what it may read and do, with limits. What is not on the list is refused, whatever a text or a model says. | The program, always | What each run did, Decisions of rules |
| **Everybody has a name of their own** ([A.5.16, A.8.5](https://www.iso.org/standard/27001)) | People sign in with the service of your company, and Nexgile keeps no password of theirs. Each yes, each no and each change stands in the record with the person. | The program, always | Sign-ins of people, Approvals of people, Answers of people |
| **No key reaches a model** ([A.5.17, A.8.12](https://www.iso.org/standard/27001)) | Keys and tokens of known forms, private keys, and the password in an address are hidden before anything is stored, and they never leave. For passwords in a sentence, add a rule of your own. | The content rules that it adds | Texts in which something was found |
| **Passwords and keys are encrypted** ([A.5.17, A.8.24](https://www.iso.org/standard/27001)) | What somebody types in on a page is encrypted with a key that is not in the database. No page, no log and no model ever shows it. | The program, always | Keys and passwords made, changed and taken away |
| **Passwords of systems are changed** ([A.5.17](https://www.iso.org/standard/27001)) | Nexgile knows on which day somebody typed in the password or the key of a connected system. What lies in your own key service is not counted. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Every role has somebody who gave it** ([A.5.18, A.6.5](https://www.iso.org/standard/27001)) | The record says who gave a role to whom, when and why, and who took it away. Whoever leaves loses all of them at once. | The program, always | Roles given and taken |
| **Somebody looks at all roles twice a year** ([A.5.18, A.8.2](https://www.iso.org/standard/27001)) | The page People of an area shows who has which role, since when, from whom, and when they were here last. *Has somebody looked at all roles of all areas, and taken away what nobody needs?* | A person answers | Roles given and taken |
| **Rights that nobody uses are taken away** ([A.5.18, A.6.5](https://www.iso.org/standard/27001)) | Nexgile knows when each person with a role signed in last. | A setting, the people or the keys of each area | Roles given and taken, Sign-ins of people |
| **Keys that nobody uses are taken away** ([A.5.18](https://www.iso.org/standard/27001)) | Nexgile knows when each access key was used last. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Access keys of programs end** ([A.5.18](https://www.iso.org/standard/27001)) | Each access key has a day on which it ends. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **You know what your suppliers promise** ([A.5.19, A.5.20, A.5.22, A.5.23](https://www.iso.org/standard/27001)) | The provider of each model and each connected system that somebody else runs belongs on your list. *Do you know what each of them promises for the protection of your data, and have you looked at it this year?* | A person answers | None: nothing happens in a Runtime for it |
| **Only signed versions run** ([A.5.21, A.8.19](https://www.iso.org/standard/27001)) | A Runtime takes a version only with a signature of a key that you trust, and each file in it has a digest. The record says which version did what. | The program, always | Releases that came into use |
| **There is a plan for an incident** ([A.5.24, A.5.26](https://www.iso.org/standard/27001)) | The Console stops an agent or a whole area at once, and shows every case that it touched. Whom you tell belongs into your plan. *Do your agents stand in your plan for incidents, and was the plan tried this year?* | A person answers | Stops |
| **Somebody reads the alerts** ([A.5.25, A.8.16, 9.1](https://www.iso.org/standard/27001)) | The Console lists what went wrong in an area, and says when a record does not fit. *Who reads the alerts and the list of what went wrong, and when did they look last?* | A person answers | Settings that somebody changed |
| **A person can stop it** ([A.5.26](https://www.iso.org/standard/27001)) | Everybody with the role for it stops a run, an agent or a whole area with one press. It works within seconds, and the record says who it was and why. | The program, always | Stops |
| **Nobody changes the record unseen** ([A.5.28, A.5.33](https://www.iso.org/standard/27001)) | The events of a run are chained to each other, and the end of each chain is signed every hour. A record that somebody has changed is found. | The program, always | Signed lists over the record |
| **A fault does no harm** ([A.5.29](https://www.iso.org/standard/27001)) | A step that fails is tried again. An action that may have happened already is looked for before it is sent again, so nothing is done twice. | The program, always | Faults, and what followed |
| **A restore was tried this quarter** ([A.5.30, A.8.13](https://www.iso.org/standard/27001)) | The guide says how to bring back a copy of the database and the files, and how to see that nothing is missing. *Have you brought back a copy to try it, and was everything there?* | A person answers | Signed lists over the record |
| **The record stays long enough** ([A.5.33, A.8.15](https://www.iso.org/standard/27001)) | Each area says for how many days its record stays. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **The signed lists are copied elsewhere** ([A.5.33, A.8.13, A.8.15](https://www.iso.org/standard/27001)) | The lists that prove the record are copied to a place that the administrator of the database cannot change. | A setting, the people or the keys of each area | Signed lists over the record, Settings that somebody changed |
| **No model reads more than it needs** ([A.5.34, A.8.11](https://www.iso.org/standard/27001)) | Names, addresses, dates of birth, contact data and numbers of documents and accounts are hidden from every model. It reads a sign such as [email 1] in their place. | The content rules that it adds | Texts in which something was found |
| **People are deleted when they ask** ([A.5.34, A.8.10](https://www.iso.org/standard/27001)) | The personal data of a case is deleted everywhere: in the runs, in the files and in what an agent remembers. The record keeps that it happened, without the data. | The program, always | People whose data was deleted |
| **People get what is kept about them** ([A.5.34](https://www.iso.org/standard/27001)) | Whoever runs the Runtime finds every case with a name, an address or a number of the person with the command “record find”, and saves a copy of each with “record export”. | The program, always | What each run did |
| **Every change of a setting is recorded** ([A.5.36, A.8.9, A.8.32](https://www.iso.org/standard/27001)) | Who changes a setting of an area on a page gives a reason, and one that allows more needs a second administrator. A change in the settings file is noticed at the next start. | The program, always | Settings that somebody changed |
| **Everybody signs in again after some hours** ([A.8.5](https://www.iso.org/standard/27001)) | After these hours the page asks for the sign-in service of your company again, whatever somebody does. | A setting, the people or the keys of each area | Sign-ins of people, Settings that somebody changed |
| **Whoever does nothing signs in again** ([A.8.5](https://www.iso.org/standard/27001)) | After these minutes without a press of a key or a button, the page asks for the sign-in service of your company again. | A setting, the people or the keys of each area | Sign-ins of people, Settings that somebody changed |
| **Everybody needs a second factor to sign in** ([A.8.5](https://www.iso.org/standard/27001)) | People sign in with the service of your company. It decides whether it asks for a second factor, and Nexgile cannot see it. *Does your sign-in service ask everybody who comes to Nexgile for a second factor?* | A person answers | None: nothing happens in a Runtime for it |
| **There is a limit for what agents use** ([A.8.6](https://www.iso.org/standard/27001)) | A limit says how much an area, an agent, a person or a key may use, and stops before it is too much. | A setting, the people or the keys of each area | Settings that somebody changed |
| **A scanner looks at every file** ([A.8.7](https://www.iso.org/standard/27001)) | A file that comes in is looked at by the virus scanner of your company before anybody opens it. | A setting, the people or the keys of each area | Settings that somebody changed |
| **The newest version is installed** ([A.8.8](https://www.iso.org/standard/27001)) | The page Runtimes shows which version each Runtime has. The notes of a version say whether it closes a weak spot. *Does every Runtime have the newest version, or does somebody know why not?* | A person answers | None: nothing happens in a Runtime for it |
| **Nothing is kept for ever** ([A.8.10](https://www.iso.org/standard/27001)) | Each area says after how many days its record is deleted. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **Everything is recorded** ([A.8.15, 7.5.3](https://www.iso.org/standard/27001)) | Each step of each run stands in the record: who asked for it, which model was called, what was looked up, what was done and who agreed. Nobody can switch it off. | The program, always | What each run did, Signed lists over the record |
| **The record goes to your own log system** ([A.8.15, A.8.16](https://www.iso.org/standard/27001)) | Every new event of the record goes to the system with which your company watches its other programs. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Somebody is told when something is wrong** ([A.8.16](https://www.iso.org/standard/27001)) | An alert tells people by email or in a chat when runs fail, when a check is away or when something costs too much. | A setting, the people or the keys of each area | Settings that somebody changed |
| **The clocks agree** ([A.8.17](https://www.iso.org/standard/27001)) | Nexgile compares the clock of its program with the clock of its database, on every machine on which it runs. | A setting, the people or the keys of each area | Signed lists over the record |
| **Nexgile calls only the hosts that you name** ([A.8.20, A.8.23](https://www.iso.org/standard/27001)) | With a list of hosts in the settings, every call to another address is refused, whoever asks for it. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Every line to a system is checked** ([A.8.21](https://www.iso.org/standard/27001)) | Nexgile calls models and systems over HTTPS and looks at their certificate. It never sends a key to a server that it does not know. | The program, always | What each run did |
| **The key that encrypts is changed** ([A.8.24](https://www.iso.org/standard/27001)) | What the database keeps encrypted uses the first key of the settings. A new one is put in front of it, and the command “keys renew” encrypts everything anew. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Every change is tested and approved** ([A.8.25, A.8.29, A.8.32](https://www.iso.org/standard/27001)) | A new version of an agent comes into use only with its tests, a second person and a signature. It can go back in one press. | The program, always | Releases that came into use |
| **Orders in a text do nothing** ([A.8.26](https://www.iso.org/standard/27001)) | When a text looks as if it gives an agent orders, openly or hidden, the next change of the case waits for a person. | The content rules that it adds | Texts in which something was found |
| **What comes in is checked first** ([A.8.26](https://www.iso.org/standard/27001)) | Each workflow says which fields it needs and what they look like. What does not fit is refused before anything begins. | The program, always | What each run did |
| **Tests never touch real work** ([A.8.31, A.8.33](https://www.iso.org/standard/27001)) | Tests run in areas of their own, with made-up systems. A connection that is not marked for tests is never reached by one. | The program, always | Releases that came into use, What each run did |
| **An auditor reads and changes nothing** ([A.8.34](https://www.iso.org/standard/27001)) | The role of an auditor shows the record, the runs and the settings of an area, and none of the buttons that change something. | The program, always | Roles given and taken |
<!-- end -->

#### PCI DSS

PCI DSS 4.0.1 of June 2024.

<!-- set: pci-dss -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **Nexgile calls only the hosts that you name** ([1.3.2](https://www.pcisecuritystandards.org/document_library/)) | With a list of hosts in the settings, every call to another address is refused, whoever asks for it. | A setting, the people or the keys of each area | Settings that somebody changed |
| **No card number is kept** ([3.2.1, 3.4.1, 3.4.2, 3.5.1, 4.2.2, 12.10.7](https://www.pcisecuritystandards.org/document_library/)) | The number of a card is found in what people write, in documents and in what systems say. A sign takes its place before anything is stored, and the number itself is kept nowhere, not encrypted either. It never reaches a model and never leaves. A file that somebody uploads stays as it is: Nexgile looks at its text. | The content rules that it adds | Texts in which something was found |
| **Nothing is kept for ever** ([3.2.1](https://www.pcisecuritystandards.org/document_library/)) | Each area says after how many days its record is deleted. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **Passwords and keys are encrypted** ([8.3.2, 8.6.2](https://www.pcisecuritystandards.org/document_library/)) | What somebody types in on a page is encrypted with a key that is not in the database. No page, no log and no model ever shows it. | The program, always | Keys and passwords made, changed and taken away |
| **The key that encrypts is changed** ([3.7.4, 3.7.5](https://www.pcisecuritystandards.org/document_library/)) | What the database keeps encrypted uses the first key of the settings. A new one is put in front of it, and the command “keys renew” encrypts everything anew. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Every line is encrypted** ([2.2.7, 4.2.1](https://www.pcisecuritystandards.org/document_library/)) | Nexgile counts the lines of its settings that are not encrypted: to people, to its database, to its files, to the mail server and to your own systems. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Every line to a system is checked** ([4.2.1](https://www.pcisecuritystandards.org/document_library/)) | Nexgile calls models and systems over HTTPS and looks at their certificate. It never sends a key to a server that it does not know. | The program, always | What each run did |
| **A scanner looks at every file** ([5.2.1, 5.2.2](https://www.pcisecuritystandards.org/document_library/)) | A file that comes in is looked at by the virus scanner of your company before anybody opens it. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Every change is tested and approved** ([6.2.3, 6.5.1](https://www.pcisecuritystandards.org/document_library/)) | A new version of an agent comes into use only with its tests, a second person and a signature. It can go back in one press. | The program, always | Releases that came into use |
| **Only signed versions run** ([6.3.2, 11.5.2](https://www.pcisecuritystandards.org/document_library/)) | A Runtime takes a version only with a signature of a key that you trust, and each file in it has a digest. The record says which version did what. | The program, always | Releases that came into use |
| **The newest version is installed** ([6.3.3](https://www.pcisecuritystandards.org/document_library/)) | The page Runtimes shows which version each Runtime has. The notes of a version say whether it closes a weak spot. *Does every Runtime have the newest version, or does somebody know why not?* | A person answers | None: nothing happens in a Runtime for it |
| **Tests never touch real work** ([6.5.3, 6.5.5, 6.5.6](https://www.pcisecuritystandards.org/document_library/)) | Tests run in areas of their own, with made-up systems. A connection that is not marked for tests is never reached by one. | The program, always | Releases that came into use, What each run did |
| **Whoever checks does not also act** ([6.5.4](https://www.pcisecuritystandards.org/document_library/)) | An auditor who is also an administrator, an operator or a builder checks their own work. | A setting, the people or the keys of each area | Roles given and taken |
| **Orders in a text do nothing** ([6.2.4](https://www.pcisecuritystandards.org/document_library/)) | When a text looks as if it gives an agent orders, openly or hidden, the next change of the case waits for a person. | The content rules that it adds | Texts in which something was found |
| **Only people with a role get in** ([7.2.1, 7.2.6, 7.3.1, 7.3.2, 7.3.3, 10.3.1](https://www.pcisecuritystandards.org/document_library/)) | A role belongs to one area. Whoever has none there sees no case, no file and no count of it. | The program, always | Sign-ins of people, Roles given and taken |
| **An agent can do only what its package says** ([7.2.2, 7.2.5](https://www.pcisecuritystandards.org/document_library/)) | Each agent and each program has a list of what it may read and do, with limits. What is not on the list is refused, whatever a text or a model says. | The program, always | What each run did, Decisions of rules |
| **Every role has somebody who gave it** ([7.2.3, 8.2.4, 8.2.5, 10.2.1.5](https://www.pcisecuritystandards.org/document_library/)) | The record says who gave a role to whom, when and why, and who took it away. Whoever leaves loses all of them at once. | The program, always | Roles given and taken |
| **Somebody looks at all roles twice a year** ([7.2.4](https://www.pcisecuritystandards.org/document_library/)) | The page People of an area shows who has which role, since when, from whom, and when they were here last. *Has somebody looked at all roles of all areas, and taken away what nobody needs?* | A person answers | Roles given and taken |
| **Rights that nobody uses are taken away** ([8.2.5, 8.2.6](https://www.pcisecuritystandards.org/document_library/)) | Nexgile knows when each person with a role signed in last. | A setting, the people or the keys of each area | Roles given and taken, Sign-ins of people |
| **Keys that nobody uses are taken away** ([7.2.5.1, 8.2.6](https://www.pcisecuritystandards.org/document_library/)) | Nexgile knows when each access key was used last. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Everybody has a name of their own** ([8.2.1, 8.2.2, 8.3.1](https://www.pcisecuritystandards.org/document_library/)) | People sign in with the service of your company, and Nexgile keeps no password of theirs. Each yes, each no and each change stands in the record with the person. | The program, always | Sign-ins of people, Approvals of people, Answers of people |
| **Whoever does nothing signs in again** ([8.2.8](https://www.pcisecuritystandards.org/document_library/)) | After these minutes without a press of a key or a button, the page asks for the sign-in service of your company again. | A setting, the people or the keys of each area | Sign-ins of people, Settings that somebody changed |
| **Everybody needs a second factor to sign in** ([8.4.1, 8.4.2, 8.4.3, 8.5.1](https://www.pcisecuritystandards.org/document_library/)) | People sign in with the service of your company. It decides whether it asks for a second factor, and Nexgile cannot see it. *Does your sign-in service ask everybody who comes to Nexgile for a second factor?* | A person answers | None: nothing happens in a Runtime for it |
| **Access keys of programs end** ([8.6.3](https://www.pcisecuritystandards.org/document_library/)) | Each access key has a day on which it ends. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Passwords of systems are changed** ([8.6.3](https://www.pcisecuritystandards.org/document_library/)) | Nexgile knows on which day somebody typed in the password or the key of a connected system. What lies in your own key service is not counted. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Everything is recorded** ([10.2.1, 10.2.1.1, 10.2.1.6, 10.2.1.7, 10.2.2](https://www.pcisecuritystandards.org/document_library/)) | Each step of each run stands in the record: who asked for it, which model was called, what was looked up, what was done and who agreed. Nobody can switch it off. | The program, always | What each run did, Signed lists over the record |
| **Every change of a setting is recorded** ([10.2.1.2, 1.2.2](https://www.pcisecuritystandards.org/document_library/)) | Who changes a setting of an area on a page gives a reason, and one that allows more needs a second administrator. A change in the settings file is noticed at the next start. | The program, always | Settings that somebody changed |
| **Nobody changes the record unseen** ([10.3.2, 10.3.4](https://www.pcisecuritystandards.org/document_library/)) | The events of a run are chained to each other, and the end of each chain is signed every hour. A record that somebody has changed is found. | The program, always | Signed lists over the record |
| **The signed lists are copied elsewhere** ([10.3.3](https://www.pcisecuritystandards.org/document_library/)) | The lists that prove the record are copied to a place that the administrator of the database cannot change. | A setting, the people or the keys of each area | Signed lists over the record, Settings that somebody changed |
| **Somebody reads the alerts** ([10.4.1, 10.4.2, 10.4.3](https://www.pcisecuritystandards.org/document_library/)) | The Console lists what went wrong in an area, and says when a record does not fit. *Who reads the alerts and the list of what went wrong, and when did they look last?* | A person answers | Settings that somebody changed |
| **The record goes to your own log system** ([10.4.1.1](https://www.pcisecuritystandards.org/document_library/)) | Every new event of the record goes to the system with which your company watches its other programs. | A setting, the people or the keys of each area | Settings that somebody changed |
| **The record stays long enough** ([10.5.1](https://www.pcisecuritystandards.org/document_library/)) | Each area says for how many days its record stays. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **The clocks agree** ([10.6.1, 10.6.2](https://www.pcisecuritystandards.org/document_library/)) | Nexgile compares the clock of its program with the clock of its database, on every machine on which it runs. | A setting, the people or the keys of each area | Signed lists over the record |
| **Somebody is told when something is wrong** ([10.7.2, 10.7.3](https://www.pcisecuritystandards.org/document_library/)) | An alert tells people by email or in a chat when runs fail, when a check is away or when something costs too much. | A setting, the people or the keys of each area | Settings that somebody changed |
| **No key reaches a model** ([8.3.2](https://www.pcisecuritystandards.org/document_library/)) | Keys and tokens of known forms, private keys, and the password in an address are hidden before anything is stored, and they never leave. For passwords in a sentence, add a rule of your own. | The content rules that it adds | Texts in which something was found |
| **You know what your suppliers promise** ([12.8.1, 12.8.2, 12.8.3, 12.8.4, 12.8.5](https://www.pcisecuritystandards.org/document_library/)) | The provider of each model and each connected system that somebody else runs belongs on your list. *Do you know what each of them promises for the protection of your data, and have you looked at it this year?* | A person answers | None: nothing happens in a Runtime for it |
| **There is a plan for an incident** ([12.10.1, 12.10.2](https://www.pcisecuritystandards.org/document_library/)) | The Console stops an agent or a whole area at once, and shows every case that it touched. Whom you tell belongs into your plan. *Do your agents stand in your plan for incidents, and was the plan tried this year?* | A person answers | Stops |
| **A person can stop it** ([12.10.1](https://www.pcisecuritystandards.org/document_library/)) | Everybody with the role for it stops a run, an agent or a whole area with one press. It works within seconds, and the record says who it was and why. | The program, always | Stops |
<!-- end -->

### For the United States and Singapore

These four also name every section, control or paragraph that asks for something, each in one of four lists: [every point of them](points-of-standards.md#ccpa).

- **Requests of people.** The CCPA and the PDPA, like the GDPR and HIPAA, give people a right to see, correct and delete their data, and days for the answer. The page [Requests of people](requests-of-people.md) in the Console counts the
  days, looks through every place of an area and keeps the proof.
- **Several laws can hold at once.** A bank in Singapore with customers in California has MAS, PDPA and CCPA on. What two of them ask for stands on the page once.

#### CCPA

California Consumer Privacy Act (Civil Code 1798.100 and on) with its later changes, and the regulations of the California Privacy Protection Agency (11 CCR 7000 and on) as they hold since 1 January 2026.
The sections 7200 to 7222, about programs that decide about people, hold from 1 January 2027 on. Laws of other states are not in it.

<!-- set: ccpa -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **People are told before their data is collected** ([1798.100(a), 1798.100(b), 1798.121(a), 1798.130(a)(5), 7010, 7012](https://cppa.ca.gov/regulations/)) | An agent can say it in its first message, and a form can have the link. Nexgile does not know what your notice says. *Does your notice name what your agents do with the data, and do people see it before they give any?* | A person answers | None: nothing happens in a Runtime for it |
| **Data is used only for what people were told** ([1798.100(c), 7002](https://cppa.ca.gov/regulations/)) | The package of an agent names the fields that it reads and the systems that it reaches. It gets no others. *Is each agent that works with data of people used only for what they were told, or for what they would expect?* | A person answers | None: nothing happens in a Runtime for it |
| **Nothing is kept for ever** ([1798.100(c)](https://cppa.ca.gov/regulations/)) | Each area says after how many days its record is deleted. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **Each request of a person is followed to its end** ([1798.105(c), 1798.106(c), 1798.110(b), 1798.115(b), 7022, 7023, 7024, 7101](https://cppa.ca.gov/regulations/)) | The page “Requests” of the Console keeps each request with the day it came, how it came, every place in which data can lie, and the day of the answer. Who the person is, is deleted when it is over. | The program, always | Requests of people about their data, People whose data was deleted |
| **Requests are answered in time** ([1798.130(a)(2), 1798.145(h), 7021](https://cppa.ca.gov/regulations/)) | Each request has the last day that its law gives. The Console shows what is left, and names those that are late. | A setting, the people or the keys of each area | Requests of people about their data |
| **Nobody gets or deletes data before it is clear who asks** ([1798.130(a)(7), 7060, 7062, 7063](https://cppa.ca.gov/regulations/)) | Before that, Nexgile looks for nothing, copies nothing and deletes nothing. Somebody writes down how they know who it is. | The program, always | Requests of people about their data |
| **People are deleted when they ask** ([1798.105(c), 7022](https://cppa.ca.gov/regulations/)) | The personal data of a case is deleted everywhere: in the runs, in the files and in what an agent remembers. The record keeps that it happened, without the data. | The program, always | People whose data was deleted |
| **People get what is kept about them** ([1798.110(b), 1798.130(a)(3), 7024](https://cppa.ca.gov/regulations/)) | Whoever runs the Runtime finds every case with a name, an address or a number of the person with the command “record find”, and saves a copy of each with “record export”. | The program, always | What each run did |
| **A no to selling data is followed** ([1798.120(b), 1798.120(d), 1798.135(a), 1798.135(c), 1798.135(f), 7013, 7025, 7026](https://cppa.ca.gov/regulations/)) | Nexgile sells nothing and shares nothing by itself. Data leaves only to the models and systems that you connect. *Do you sell and share no data of people, or does a no reach every agent and every system that gets the data within 15 working days?* | A person answers | None: nothing happens in a Runtime for it |
| **No model reads more than it needs** ([1798.121(b), 7027](https://cppa.ca.gov/regulations/)) | Names, addresses, dates of birth, contact data and numbers of documents and accounts are hidden from every model. It reads a sign such as [email 1] in their place. | The content rules that it adds | Texts in which something was found |
| **What leaves is looked at** ([1798.121(b), 1798.150(a), 7027](https://cppa.ca.gov/regulations/)) | The number of a passport, an identity card, a tax record, a health insurance or a bank card leaves only when a person says so. A password or a key never leaves. | The content rules that it adds | Texts in which something was found, Approvals of people |
| **No key reaches a model** ([1798.150(a)](https://cppa.ca.gov/regulations/)) | Keys and tokens of known forms, private keys, and the password in an address are hidden before anything is stored, and they never leave. For passwords in a sentence, add a rule of your own. | The content rules that it adds | Texts in which something was found |
| **You know what your suppliers promise** ([1798.100(d), 7050, 7051, 7053](https://cppa.ca.gov/regulations/)) | The provider of each model and each connected system that somebody else runs belongs on your list. *Do you know what each of them promises for the protection of your data, and have you looked at it this year?* | A person answers | None: nothing happens in a Runtime for it |
| **Only people with a role get in** ([1798.100(e)](https://cppa.ca.gov/regulations/)) | A role belongs to one area. Whoever has none there sees no case, no file and no count of it. | The program, always | Sign-ins of people, Roles given and taken |
| **Passwords and keys are encrypted** ([1798.100(e)](https://cppa.ca.gov/regulations/)) | What somebody types in on a page is encrypted with a key that is not in the database. No page, no log and no model ever shows it. | The program, always | Keys and passwords made, changed and taken away |
| **Every line is encrypted** ([1798.100(e)](https://cppa.ca.gov/regulations/)) | Nexgile counts the lines of its settings that are not encrypted: to people, to its database, to its files, to the mail server and to your own systems. | A setting, the people or the keys of each area | Settings that somebody changed |
| **There is a plan for an incident** ([1798.150(a)](https://cppa.ca.gov/regulations/)) | The Console stops an agent or a whole area at once, and shows every case that it touched. Whom you tell belongs into your plan. *Do your agents stand in your plan for incidents, and was the plan tried this year?* | A person answers | Stops |
| **People know that a machine takes part** ([7220](https://cppa.ca.gov/regulations/)) | Write it in the first message of every agent that talks with people, and in the letters that nobody reads before they go out. An agent that says it is a human being is told to put that right first, and nobody reads the sentence while it writes it. *Do people learn that a machine takes part in a decision about them, how it works, and what they can do?* | A person answers | None: nothing happens in a Runtime for it |
| **People can ask a person to decide** ([7221](https://cppa.ca.gov/regulations/)) | An approval in a workflow makes a person decide. The record says who it was, and which rule stood behind it. *Can everybody about whom an agent decides something that matters ask a person to look at it, who can also change it?* | A person answers | Approvals of people, Decisions of rules |
| **A decision can be explained** ([7222](https://cppa.ca.gov/regulations/)) | The record says for each decision which rule decided it, with its values and its source. Of a workflow that says that it decides about a person, the Console shows all of it on one page to print, with how to ask for a review. | The program, always | What each run did, Decisions of rules |
| **Everything is recorded** ([7222](https://cppa.ca.gov/regulations/)) | Each step of each run stands in the record: who asked for it, which model was called, what was looked up, what was done and who agreed. Nobody can switch it off. | The program, always | What each run did, Signed lists over the record |
| **Groups of people are treated alike** ([7152](https://cppa.ca.gov/regulations/)) | A test of the project runs the same cases with other names, ages and addresses, and compares the results. *Do the projects without such a test decide nothing about people?* | The tests of each project | Releases that came into use |
<!-- end -->

#### FedRAMP Moderate

The 322 controls of the moderate level, which the Consolidated Rules for 2026 of FedRAMP call "Rev5 class C", out of NIST SP 800-53, revision 5.

**Nexgile itself has no approval of FedRAMP.** The set says which controls the product touches, which the operator, and which nobody here. Whoever sells a service to an agency of the United States needs an approval for their whole service, with an
assessor from outside. The page of the set and its report say so, too.

<!-- set: fedramp -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **Every role has somebody who gave it** ([AC-2, AC-2(4)](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | The record says who gave a role to whom, when and why, and who took it away. Whoever leaves loses all of them at once. | The program, always | Roles given and taken |
| **Rights that nobody uses are taken away** ([AC-2(3)](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Nexgile knows when each person with a role signed in last. | A setting, the people or the keys of each area | Roles given and taken, Sign-ins of people |
| **Keys that nobody uses are taken away** ([AC-2(3), IA-4](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Nexgile knows when each access key was used last. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Whoever does nothing signs in again** ([AC-2(5), AC-12](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | After these minutes without a press of a key or a button, the page asks for the sign-in service of your company again. | A setting, the people or the keys of each area | Sign-ins of people, Settings that somebody changed |
| **Only people with a role get in** ([AC-3, AC-4, SC-2, SC-4](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | A role belongs to one area. Whoever has none there sees no case, no file and no count of it. | The program, always | Sign-ins of people, Roles given and taken |
| **Whoever checks does not also act** ([AC-5](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | An auditor who is also an administrator, an operator or a builder checks their own work. | A setting, the people or the keys of each area | Roles given and taken |
| **An agent can do only what its package says** ([AC-6, AC-6(10), CM-7, CM-7(5)](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Each agent and each program has a list of what it may read and do, with limits. What is not on the list is refused, whatever a text or a model says. | The program, always | What each run did, Decisions of rules |
| **An auditor reads and changes nothing** ([AC-6(2), AU-9(4)](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | The role of an auditor shows the record, the runs and the settings of an area, and none of the buttons that change something. | The program, always | Roles given and taken |
| **Somebody looks at all roles twice a year** ([AC-2, AC-6(7)](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | The page People of an area shows who has which role, since when, from whom, and when they were here last. *Has somebody looked at all roles of all areas, and taken away what nobody needs?* | A person answers | Roles given and taken |
| **Every change of a setting is recorded** ([AC-6(9), CM-5(1), CM-6](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Who changes a setting of an area on a page gives a reason, and one that allows more needs a second administrator. A change in the settings file is noticed at the next start. | The program, always | Settings that somebody changed |
| **Everybody has a name of their own** ([AC-14, IA-2, IA-2(5), IA-4, IA-8](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | People sign in with the service of your company, and Nexgile keeps no password of theirs. Each yes, each no and each change stands in the record with the person. | The program, always | Sign-ins of people, Approvals of people, Answers of people |
| **Everything is recorded** ([AU-2, AU-3, AU-3(1), AU-7, AU-12](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Each step of each run stands in the record: who asked for it, which model was called, what was looked up, what was done and who agreed. Nobody can switch it off. | The program, always | What each run did, Signed lists over the record |
| **Somebody is told when something is wrong** ([AU-5, SI-4(5)](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | An alert tells people by email or in a chat when runs fail, when a check is away or when something costs too much. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Somebody reads the alerts** ([AU-6, CA-7, SI-4](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | The Console lists what went wrong in an area, and says when a record does not fit. *Who reads the alerts and the list of what went wrong, and when did they look last?* | A person answers | Settings that somebody changed |
| **The record goes to your own log system** ([AU-6(1), AU-6(3), SI-4(16)](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Every new event of the record goes to the system with which your company watches its other programs. | A setting, the people or the keys of each area | Settings that somebody changed |
| **The clocks agree** ([AU-8, SC-45](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Nexgile compares the clock of its program with the clock of its database, on every machine on which it runs. | A setting, the people or the keys of each area | Signed lists over the record |
| **Nobody changes the record unseen** ([AU-9](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | The events of a run are chained to each other, and the end of each chain is signed every hour. A record that somebody has changed is found. | The program, always | Signed lists over the record |
| **The signed lists are copied elsewhere** ([AU-9](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | The lists that prove the record are copied to a place that the administrator of the database cannot change. | A setting, the people or the keys of each area | Signed lists over the record, Settings that somebody changed |
| **The record stays long enough** ([AU-11, SI-12](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Each area says for how many days its record stays. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **Nexgile calls only the hosts that you name** ([CA-3, SC-7(5)](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | With a list of hosts in the settings, every call to another address is refused, whoever asks for it. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Every change is tested and approved** ([CM-3, CM-3(2), CM-4, SA-11](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | A new version of an agent comes into use only with its tests, a second person and a signature. It can go back in one press. | The program, always | Releases that came into use |
| **Tests never touch real work** ([CM-3(2), CM-4](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Tests run in areas of their own, with made-up systems. A connection that is not marked for tests is never reached by one. | The program, always | Releases that came into use, What each run did |
| **A second person says yes** ([CM-3, CM-5](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | An action with an approval waits until somebody says yes. Whoever started a run cannot approve it. What was approved is what happens, and nothing else. | The program, always | Approvals of people |
| **There is a list of agents, models and systems** ([CM-8, CM-12](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Studio and the Console show every agent with its owner, its version, its models and the systems that it reaches. | The program, always | Releases that came into use, What each run did |
| **A restore was tried this quarter** ([CP-4, CP-9(1), CP-10](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | The guide says how to bring back a copy of the database and the files, and how to see that nothing is missing. *Have you brought back a copy to try it, and was everything there?* | A person answers | Signed lists over the record |
| **A fault does no harm** ([CP-10(2)](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | A step that fails is tried again. An action that may have happened already is looked for before it is sent again, so nothing is done twice. | The program, always | Faults, and what followed |
| **Everybody needs a second factor to sign in** ([IA-2(1), IA-2(2), IA-2(6), IA-2(8), IA-2(12)](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | People sign in with the service of your company. It decides whether it asks for a second factor, and Nexgile cannot see it. *Does your sign-in service ask everybody who comes to Nexgile for a second factor?* | A person answers | None: nothing happens in a Runtime for it |
| **Passwords of systems are changed** ([IA-5](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Nexgile knows on which day somebody typed in the password or the key of a connected system. What lies in your own key service is not counted. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Access keys of programs end** ([IA-5](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Each access key has a day on which it ends. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Passwords and keys are encrypted** ([IA-5(6), SC-28, SC-28(1)](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | What somebody types in on a page is encrypted with a key that is not in the database. No page, no log and no model ever shows it. | The program, always | Keys and passwords made, changed and taken away |
| **No key reaches a model** ([IA-5(7)](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Keys and tokens of known forms, private keys, and the password in an address are hidden before anything is stored, and they never leave. For passwords in a sentence, add a rule of your own. | The content rules that it adds | Texts in which something was found |
| **Everybody signs in again after some hours** ([IA-11](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | After these hours the page asks for the sign-in service of your company again, whatever somebody does. | A setting, the people or the keys of each area | Sign-ins of people, Settings that somebody changed |
| **A person can stop it** ([IR-4](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Everybody with the role for it stops a run, an agent or a whole area with one press. It works within seconds, and the record says who it was and why. | The program, always | Stops |
| **There is a plan for an incident** ([IR-4, IR-5, IR-6, IR-8, IR-9](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | The Console stops an agent or a whole area at once, and shows every case that it touched. Whom you tell belongs into your plan. *Do your agents stand in your plan for incidents, and was the plan tried this year?* | A person answers | Stops |
| **You know what your suppliers promise** ([SA-9, SA-9(2), SA-9(5), SR-6](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | The provider of each model and each connected system that somebody else runs belongs on your list. *Do you know what each of them promises for the protection of your data, and have you looked at it this year?* | A person answers | None: nothing happens in a Runtime for it |
| **There is a limit for what agents use** ([SC-5](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | A limit says how much an area, an agent, a person or a key may use, and stops before it is too much. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Every line is encrypted** ([SC-8, SC-8(1)](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Nexgile counts the lines of its settings that are not encrypted: to people, to its database, to its files, to the mail server and to your own systems. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Every line to a system is checked** ([SC-8, SC-23](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Nexgile calls models and systems over HTTPS and looks at their certificate. It never sends a key to a server that it does not know. | The program, always | What each run did |
| **The key that encrypts is changed** ([SC-12](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | What the database keeps encrypted uses the first key of the settings. A new one is put in front of it, and the command “keys renew” encrypts everything anew. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **The newest version is installed** ([SI-2, SI-2(3)](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | The page Runtimes shows which version each Runtime has. The notes of a version say whether it closes a weak spot. *Does every Runtime have the newest version, or does somebody know why not?* | A person answers | None: nothing happens in a Runtime for it |
| **A scanner looks at every file** ([SI-3](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | A file that comes in is looked at by the virus scanner of your company before anybody opens it. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Only signed versions run** ([SI-7, SI-7(1), SR-11](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | A Runtime takes a version only with a signature of a key that you trust, and each file in it has a digest. The record says which version did what. | The program, always | Releases that came into use |
| **What comes in is checked first** ([SI-10](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | Each workflow says which fields it needs and what they look like. What does not fit is refused before anything begins. | The program, always | What each run did |
| **Orders in a text do nothing** ([SI-10](https://www.fedramp.gov/2026/providers/rev5/c/controls/)) | When a text looks as if it gives an agent orders, openly or hidden, the next change of the case waits for a person. | The content rules that it adds | Texts in which something was found |
<!-- end -->

#### MAS

What the Monetary Authority of Singapore expects of banks, insurers and other financial institutions: the Technology Risk Management Guidelines of 18 January 2021 (TRM), the Guidelines on Outsourcing for banks (OUT), the principles of
fairness, ethics, accountability and transparency (FEAT), and the Guidelines on Artificial Intelligence Risk Management of 7 October 2026 (AI).

<!-- set: mas -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **There is a list of agents, models and systems** ([TRM-3.3, TRM-7.2, AI-4.2, AI-4.5, AI-4.7](https://www.mas.gov.sg/regulation/guidelines)) | Studio and the Console show every agent with its owner, its version, its models and the systems that it reaches. | The program, always | Releases that came into use, What each run did |
| **You know what your suppliers promise** ([TRM-3.4, OUT-3.3, OUT-3.4, OUT-3.5, AI-5.10, AI-5.11, FEAT-8](https://www.mas.gov.sg/regulation/guidelines)) | The provider of each model and each connected system that somebody else runs belongs on your list. *Do you know what each of them promises for the protection of your data, and have you looked at it this year?* | A person answers | None: nothing happens in a Runtime for it |
| **You know in which country the data lies** ([OUT-3.10, OUT-A2](https://www.mas.gov.sg/regulation/guidelines)) | A Runtime works on your own machines, in the country that you choose. A model or a connected system can be in another one: its address stands in the settings. *Do you know the country of every model and every connected system, and is the data protected there as the law asks?* | A person answers | None: nothing happens in a Runtime for it |
| **You can leave a supplier** ([OUT-3.7, AI-5.11](https://www.mas.gov.sg/regulation/guidelines)) | An agent names a role such as “main”, and each area says which model it is. Another provider is a change of the settings, and the tests show whether it holds. *Have you tried your agents with the model of a second provider, and do you know what you do when a supplier gives up?* | A person answers | None: nothing happens in a Runtime for it |
| **Tests never touch real work** ([TRM-5.7, TRM-6.1](https://www.mas.gov.sg/regulation/guidelines)) | Tests run in areas of their own, with made-up systems. A connection that is not marked for tests is never reached by one. | The program, always | Releases that came into use, What each run did |
| **An agent can do only what its package says** ([TRM-6.4, TRM-9.1, AI-5.15](https://www.mas.gov.sg/regulation/guidelines)) | Each agent and each program has a list of what it may read and do, with limits. What is not on the list is refused, whatever a text or a model says. | The program, always | What each run did, Decisions of rules |
| **The newest version is installed** ([TRM-7.4, TRM-7.3](https://www.mas.gov.sg/regulation/guidelines)) | The page Runtimes shows which version each Runtime has. The notes of a version say whether it closes a weak spot. *Does every Runtime have the newest version, or does somebody know why not?* | A person answers | None: nothing happens in a Runtime for it |
| **Every change of a setting is recorded** ([TRM-7.5, TRM-9.2](https://www.mas.gov.sg/regulation/guidelines)) | Who changes a setting of an area on a page gives a reason, and one that allows more needs a second administrator. A change in the settings file is noticed at the next start. | The program, always | Settings that somebody changed |
| **Every change is tested and approved** ([TRM-7.5, TRM-7.6, AI-5.14, AI-5.18, AI-5.25, FEAT-7](https://www.mas.gov.sg/regulation/guidelines)) | A new version of an agent comes into use only with its tests, a second person and a signature. It can go back in one press. | The program, always | Releases that came into use |
| **Only signed versions run** ([TRM-7.6](https://www.mas.gov.sg/regulation/guidelines)) | A Runtime takes a version only with a signature of a key that you trust, and each file in it has a digest. The record says which version did what. | The program, always | Releases that came into use |
| **Somebody is told when something is wrong** ([TRM-7.7, TRM-12.2, AI-5.23](https://www.mas.gov.sg/regulation/guidelines)) | An alert tells people by email or in a chat when runs fail, when a check is away or when something costs too much. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Somebody reads the alerts** ([TRM-7.8, TRM-12.2, AI-5.23, FEAT-4](https://www.mas.gov.sg/regulation/guidelines)) | The Console lists what went wrong in an area, and says when a record does not fit. *Who reads the alerts and the list of what went wrong, and when did they look last?* | A person answers | Settings that somebody changed |
| **There is a plan for an incident** ([TRM-7.7, TRM-12.3, OUT-2.2](https://www.mas.gov.sg/regulation/guidelines)) | The Console stops an agent or a whole area at once, and shows every case that it touched. Whom you tell belongs into your plan. *Do your agents stand in your plan for incidents, and was the plan tried this year?* | A person answers | Stops |
| **A fault does no harm** ([TRM-8.1](https://www.mas.gov.sg/regulation/guidelines)) | A step that fails is tried again. An action that may have happened already is looked for before it is sent again, so nothing is done twice. | The program, always | Faults, and what followed |
| **A restore was tried this quarter** ([TRM-8.3, TRM-8.4](https://www.mas.gov.sg/regulation/guidelines)) | The guide says how to bring back a copy of the database and the files, and how to see that nothing is missing. *Have you brought back a copy to try it, and was everything there?* | A person answers | Signed lists over the record |
| **The signed lists are copied elsewhere** ([TRM-8.4](https://www.mas.gov.sg/regulation/guidelines)) | The lists that prove the record are copied to a place that the administrator of the database cannot change. | A setting, the people or the keys of each area | Signed lists over the record, Settings that somebody changed |
| **Only people with a role get in** ([TRM-9.1, OUT-3.6](https://www.mas.gov.sg/regulation/guidelines)) | A role belongs to one area. Whoever has none there sees no case, no file and no count of it. | The program, always | Sign-ins of people, Roles given and taken |
| **Everybody has a name of their own** ([TRM-9.1](https://www.mas.gov.sg/regulation/guidelines)) | People sign in with the service of your company, and Nexgile keeps no password of theirs. Each yes, each no and each change stands in the record with the person. | The program, always | Sign-ins of people, Approvals of people, Answers of people |
| **Every role has somebody who gave it** ([TRM-9.1](https://www.mas.gov.sg/regulation/guidelines)) | The record says who gave a role to whom, when and why, and who took it away. Whoever leaves loses all of them at once. | The program, always | Roles given and taken |
| **Somebody looks at all roles twice a year** ([TRM-9.1](https://www.mas.gov.sg/regulation/guidelines)) | The page People of an area shows who has which role, since when, from whom, and when they were here last. *Has somebody looked at all roles of all areas, and taken away what nobody needs?* | A person answers | Roles given and taken |
| **Rights that nobody uses are taken away** ([TRM-9.1](https://www.mas.gov.sg/regulation/guidelines)) | Nexgile knows when each person with a role signed in last. | A setting, the people or the keys of each area | Roles given and taken, Sign-ins of people |
| **Whoever checks does not also act** ([TRM-9.1](https://www.mas.gov.sg/regulation/guidelines)) | An auditor who is also an administrator, an operator or a builder checks their own work. | A setting, the people or the keys of each area | Roles given and taken |
| **Nobody is the only administrator** ([TRM-9.2](https://www.mas.gov.sg/regulation/guidelines)) | What allows more needs the yes of a second administrator, so there have to be two. | A setting, the people or the keys of each area | Roles given and taken, Settings that somebody changed |
| **Everybody needs a second factor to sign in** ([TRM-9.2, TRM-9.3](https://www.mas.gov.sg/regulation/guidelines)) | People sign in with the service of your company. It decides whether it asks for a second factor, and Nexgile cannot see it. *Does your sign-in service ask everybody who comes to Nexgile for a second factor?* | A person answers | None: nothing happens in a Runtime for it |
| **Everybody signs in again after some hours** ([TRM-9.3](https://www.mas.gov.sg/regulation/guidelines)) | After these hours the page asks for the sign-in service of your company again, whatever somebody does. | A setting, the people or the keys of each area | Sign-ins of people, Settings that somebody changed |
| **Passwords and keys are encrypted** ([TRM-10.2, TRM-11.1](https://www.mas.gov.sg/regulation/guidelines)) | What somebody types in on a page is encrypted with a key that is not in the database. No page, no log and no model ever shows it. | The program, always | Keys and passwords made, changed and taken away |
| **The key that encrypts is changed** ([TRM-10.2](https://www.mas.gov.sg/regulation/guidelines)) | What the database keeps encrypted uses the first key of the settings. A new one is put in front of it, and the command “keys renew” encrypts everything anew. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Every line is encrypted** ([TRM-10.1, TRM-11.1](https://www.mas.gov.sg/regulation/guidelines)) | Nexgile counts the lines of its settings that are not encrypted: to people, to its database, to its files, to the mail server and to your own systems. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Every line to a system is checked** ([TRM-11.2](https://www.mas.gov.sg/regulation/guidelines)) | Nexgile calls models and systems over HTTPS and looks at their certificate. It never sends a key to a server that it does not know. | The program, always | What each run did |
| **Nexgile calls only the hosts that you name** ([TRM-11.2](https://www.mas.gov.sg/regulation/guidelines)) | With a list of hosts in the settings, every call to another address is refused, whoever asks for it. | A setting, the people or the keys of each area | Settings that somebody changed |
| **No model reads more than it needs** ([TRM-11.1, OUT-3.6, AI-5.4](https://www.mas.gov.sg/regulation/guidelines)) | Names, addresses, dates of birth, contact data and numbers of documents and accounts are hidden from every model. It reads a sign such as [email 1] in their place. | The content rules that it adds | Texts in which something was found |
| **What leaves is looked at** ([TRM-11.1](https://www.mas.gov.sg/regulation/guidelines)) | The number of a passport, an identity card, a tax record, a health insurance or a bank card leaves only when a person says so. A password or a key never leaves. | The content rules that it adds | Texts in which something was found, Approvals of people |
| **A scanner looks at every file** ([TRM-11.3](https://www.mas.gov.sg/regulation/guidelines)) | A file that comes in is looked at by the virus scanner of your company before anybody opens it. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Orders in a text do nothing** ([TRM-12.2, AI-5.15, AI-5.16](https://www.mas.gov.sg/regulation/guidelines)) | When a text looks as if it gives an agent orders, openly or hidden, the next change of the case waits for a person. | The content rules that it adds | Texts in which something was found |
| **The record goes to your own log system** ([TRM-12.2](https://www.mas.gov.sg/regulation/guidelines)) | Every new event of the record goes to the system with which your company watches its other programs. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Nobody changes the record unseen** ([TRM-12.2](https://www.mas.gov.sg/regulation/guidelines)) | The events of a run are chained to each other, and the end of each chain is signed every hour. A record that somebody has changed is found. | The program, always | Signed lists over the record |
| **The record stays long enough** ([TRM-12.2, AI-5.17](https://www.mas.gov.sg/regulation/guidelines)) | Each area says for how many days its record stays. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **Everything is recorded** ([AI-5.17, FEAT-13](https://www.mas.gov.sg/regulation/guidelines)) | Each step of each run stands in the record: who asked for it, which model was called, what was looked up, what was done and who agreed. Nobody can switch it off. | The program, always | What each run did, Signed lists over the record |
| **An auditor reads and changes nothing** ([TRM-15.1, OUT-3.9](https://www.mas.gov.sg/regulation/guidelines)) | The role of an auditor shows the record, the runs and the settings of an area, and none of the buttons that change something. | The program, always | Roles given and taken |
| **Groups of people are treated alike** ([FEAT-1, FEAT-2, FEAT-3, AI-5.7, AI-5.8](https://www.mas.gov.sg/regulation/guidelines)) | A test of the project runs the same cases with other names, ages and addresses, and compares the results. *Do the projects without such a test decide nothing about people?* | The tests of each project | Releases that came into use |
| **People can ask a person to decide** ([FEAT-10, FEAT-11, AI-5.9](https://www.mas.gov.sg/regulation/guidelines)) | An approval in a workflow makes a person decide. The record says who it was, and which rule stood behind it. *Can everybody about whom an agent decides something that matters ask a person to look at it, who can also change it?* | A person answers | Approvals of people, Decisions of rules |
| **People know that a machine takes part** ([FEAT-12, AI-5.6](https://www.mas.gov.sg/regulation/guidelines)) | Write it in the first message of every agent that talks with people, and in the letters that nobody reads before they go out. An agent that says it is a human being is told to put that right first, and nobody reads the sentence while it writes it. *Do people learn that a machine takes part in a decision about them, how it works, and what they can do?* | A person answers | None: nothing happens in a Runtime for it |
| **A decision can be explained** ([FEAT-13, FEAT-14, AI-5.5](https://www.mas.gov.sg/regulation/guidelines)) | The record says for each decision which rule decided it, with its values and its source. Of a workflow that says that it decides about a person, the Console shows all of it on one page to print, with how to ask for a review. | The program, always | What each run did, Decisions of rules |
| **A second person says yes** ([AI-5.9, TRM-14.2](https://www.mas.gov.sg/regulation/guidelines)) | An action with an approval waits until somebody says yes. Whoever started a run cannot approve it. What was approved is what happens, and nothing else. | The program, always | Approvals of people |
| **A person can stop it** ([AI-5.3, AI-5.23](https://www.mas.gov.sg/regulation/guidelines)) | Everybody with the role for it stops a run, an agent or a whole area with one press. It works within seconds, and the record says who it was and why. | The program, always | Stops |
| **There is a limit for what agents use** ([AI-6.3, TRM-8.1](https://www.mas.gov.sg/regulation/guidelines)) | A limit says how much an area, an agent, a person or a key may use, and stops before it is too much. | A setting, the people or the keys of each area | Settings that somebody changed |
<!-- end -->

#### PDPA Singapore

Personal Data Protection Act 2012, 2020 Revised Edition. Its Part 6B, about taking one's data along to another company, is not in force yet.

**The laws of Thailand and Malaysia have the same name and ask for other things.** This set is for Singapore alone:

| | Singapore | Thailand | Malaysia |
| --- | --- | --- | --- |
| The law | Personal Data Protection Act 2012 | Personal Data Protection Act B.E. 2562 (2019) | Personal Data Protection Act 2010, changed in 2024 |
| An answer to somebody who wants to see their data | As soon as reasonably possible. Whoever needs more than 30 days says so within them, and by when | Within 30 days after it is clear who asks and what for, and 30 more for much or difficult data (rules in force since September 2026) | Within 21 days, and 14 more when the person hears why |
| A request to delete | No right of its own: data that is no longer needed must not be kept | A right to have it deleted or made anonymous | No right of its own: data that is no longer needed must be destroyed |
| When data was lost or stolen ([the letter that says so](danger-in-a-letter.md)) | To the authority within 3 days after it is clear that it has to be told, and to the people when it can harm them | To the authority within 72 hours, and to the people when the risk for them is high | To the authority within 72 hours, and to the people within 7 days after that when it can harm them |
| Somebody who looks after data protection | Every company names one | For some companies | Since 1 June 2025 for companies with much data, such as of more than 20,000 people |

The table helps to see that they differ. It is no advice, and no lawyer has checked it.

<!-- set: pdpa-sg -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **Somebody answers for the data** ([11, 12](https://sso.agc.gov.sg/Act/PDPA2012)) | Nexgile shows who looks after each agent, and who approved what. Who is responsible for data in your company stands in your own papers. *Is somebody named who is responsible for data, can people reach them, and do your rules cover your agents?* | A person answers | None: nothing happens in a Runtime for it |
| **People are told before their data is collected** ([14, 15A, 18, 20](https://sso.agc.gov.sg/Act/PDPA2012)) | An agent can say it in its first message, and a form can have the link. Nexgile does not know what your notice says. *Does your notice name what your agents do with the data, and do people see it before they give any?* | A person answers | None: nothing happens in a Runtime for it |
| **Data is used only for what people were told** ([13, 18](https://sso.agc.gov.sg/Act/PDPA2012)) | The package of an agent names the fields that it reads and the systems that it reaches. It gets no others. *Is each agent that works with data of people used only for what they were told, or for what they would expect?* | A person answers | None: nothing happens in a Runtime for it |
| **Each request of a person is followed to its end** ([16, 21, 22, 22A](https://sso.agc.gov.sg/Act/PDPA2012)) | The page “Requests” of the Console keeps each request with the day it came, how it came, every place in which data can lie, and the day of the answer. Who the person is, is deleted when it is over. | The program, always | Requests of people about their data, People whose data was deleted |
| **Requests are answered in time** ([21, 22](https://sso.agc.gov.sg/Act/PDPA2012)) | Each request has the last day that its law gives. The Console shows what is left, and names those that are late. | A setting, the people or the keys of each area | Requests of people about their data |
| **Nobody gets or deletes data before it is clear who asks** ([21](https://sso.agc.gov.sg/Act/PDPA2012)) | Before that, Nexgile looks for nothing, copies nothing and deletes nothing. Somebody writes down how they know who it is. | The program, always | Requests of people about their data |
| **People get what is kept about them** ([21](https://sso.agc.gov.sg/Act/PDPA2012)) | Whoever runs the Runtime finds every case with a name, an address or a number of the person with the command “record find”, and saves a copy of each with “record export”. | The program, always | What each run did |
| **People are deleted when they ask** ([16, 25](https://sso.agc.gov.sg/Act/PDPA2012)) | The personal data of a case is deleted everywhere: in the runs, in the files and in what an agent remembers. The record keeps that it happened, without the data. | The program, always | People whose data was deleted |
| **Nothing is kept for ever** ([25](https://sso.agc.gov.sg/Act/PDPA2012)) | Each area says after how many days its record is deleted. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **No model reads more than it needs** ([18, 24](https://sso.agc.gov.sg/Act/PDPA2012)) | Names, addresses, dates of birth, contact data and numbers of documents and accounts are hidden from every model. It reads a sign such as [email 1] in their place. | The content rules that it adds | Texts in which something was found |
| **What leaves is looked at** ([24, 48D](https://sso.agc.gov.sg/Act/PDPA2012)) | The number of a passport, an identity card, a tax record, a health insurance or a bank card leaves only when a person says so. A password or a key never leaves. | The content rules that it adds | Texts in which something was found, Approvals of people |
| **No key reaches a model** ([24](https://sso.agc.gov.sg/Act/PDPA2012)) | Keys and tokens of known forms, private keys, and the password in an address are hidden before anything is stored, and they never leave. For passwords in a sentence, add a rule of your own. | The content rules that it adds | Texts in which something was found |
| **Only people with a role get in** ([24, 48D](https://sso.agc.gov.sg/Act/PDPA2012)) | A role belongs to one area. Whoever has none there sees no case, no file and no count of it. | The program, always | Sign-ins of people, Roles given and taken |
| **Passwords and keys are encrypted** ([24](https://sso.agc.gov.sg/Act/PDPA2012)) | What somebody types in on a page is encrypted with a key that is not in the database. No page, no log and no model ever shows it. | The program, always | Keys and passwords made, changed and taken away |
| **Every line is encrypted** ([24](https://sso.agc.gov.sg/Act/PDPA2012)) | Nexgile counts the lines of its settings that are not encrypted: to people, to its database, to its files, to the mail server and to your own systems. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Orders in a text do nothing** ([24](https://sso.agc.gov.sg/Act/PDPA2012)) | When a text looks as if it gives an agent orders, openly or hidden, the next change of the case waits for a person. | The content rules that it adds | Texts in which something was found |
| **What comes in is checked first** ([23](https://sso.agc.gov.sg/Act/PDPA2012)) | Each workflow says which fields it needs and what they look like. What does not fit is refused before anything begins. | The program, always | What each run did |
| **Everything is recorded** ([48D, 48E](https://sso.agc.gov.sg/Act/PDPA2012)) | Each step of each run stands in the record: who asked for it, which model was called, what was looked up, what was done and who agreed. Nobody can switch it off. | The program, always | What each run did, Signed lists over the record |
| **You know in which country the data lies** ([26](https://sso.agc.gov.sg/Act/PDPA2012)) | A Runtime works on your own machines, in the country that you choose. A model or a connected system can be in another one: its address stands in the settings. *Do you know the country of every model and every connected system, and is the data protected there as the law asks?* | A person answers | None: nothing happens in a Runtime for it |
| **You know what your suppliers promise** ([24, 26](https://sso.agc.gov.sg/Act/PDPA2012)) | The provider of each model and each connected system that somebody else runs belongs on your list. *Do you know what each of them promises for the protection of your data, and have you looked at it this year?* | A person answers | None: nothing happens in a Runtime for it |
| **There is a plan for an incident** ([26C, 26D](https://sso.agc.gov.sg/Act/PDPA2012)) | The Console stops an agent or a whole area at once, and shows every case that it touched. Whom you tell belongs into your plan. *Do your agents stand in your plan for incidents, and was the plan tried this year?* | A person answers | Stops |
<!-- end -->

### For Australia

An office of the Australian government asks for these together: the PSPF says what has to be protected, the ISM says how, and an IRAP assessor looks whether it is so. The Privacy Act holds for offices and for most companies.
[Every point of the four](points-of-standards.md#privacy-act-australia) is in one of the four lists.

- **Numbers of Australia.** Tax file numbers, Medicare numbers, passports and driving licences are found like [other personal data](content-checks.md).
- **Requests of people.** Under the Privacy Act an office has 30 days for an answer. The page [Requests of people](requests-of-people.md) counts them for companies too, for which the act says "a reasonable time".
- **How long the record stays** is 12 months at least for the ISM.

#### Privacy Act, Australia

Privacy Act 1988 with its 13 Australian Privacy Principles (APP), the duty to tell about a loss of data (Part IIIC), and tax file numbers. Since 10 December 2026 a privacy policy also names the decisions about people that a program
makes, or for which it does a great part of the work (APP 1.7 to 1.9). That holds for agents, also where a person says yes at the end.

<!-- set: privacy-au -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **Everything is recorded** ([APP-6.5, APP-11.1](https://www.legislation.gov.au/C2004A03712/latest/text)) | Each step of each run stands in the record: who asked for it, which model was called, what was looked up, what was done and who agreed. Nobody can switch it off. | The program, always | What each run did, Signed lists over the record |
| **Only people with a role get in** ([APP-6.1, APP-11.1](https://www.legislation.gov.au/C2004A03712/latest/text)) | A role belongs to one area. Whoever has none there sees no case, no file and no count of it. | The program, always | Sign-ins of people, Roles given and taken |
| **An agent can do only what its package says** ([APP-11.1](https://www.legislation.gov.au/C2004A03712/latest/text)) | Each agent and each program has a list of what it may read and do, with limits. What is not on the list is refused, whatever a text or a model says. | The program, always | What each run did, Decisions of rules |
| **A person can stop it** ([s26WH](https://www.legislation.gov.au/C2004A03712/latest/text)) | Everybody with the role for it stops a run, an agent or a whole area with one press. It works within seconds, and the record says who it was and why. | The program, always | Stops |
| **What comes in is checked first** ([APP-10.1, APP-10.2](https://www.legislation.gov.au/C2004A03712/latest/text)) | Each workflow says which fields it needs and what they look like. What does not fit is refused before anything begins. | The program, always | What each run did |
| **Passwords and keys are encrypted** ([APP-11.1](https://www.legislation.gov.au/C2004A03712/latest/text)) | What somebody types in on a page is encrypted with a key that is not in the database. No page, no log and no model ever shows it. | The program, always | Keys and passwords made, changed and taken away |
| **People are deleted when they ask** ([APP-4.3, APP-11.2](https://www.legislation.gov.au/C2004A03712/latest/text)) | The personal data of a case is deleted everywhere: in the runs, in the files and in what an agent remembers. The record keeps that it happened, without the data. | The program, always | People whose data was deleted |
| **People get what is kept about them** ([APP-12.1](https://www.legislation.gov.au/C2004A03712/latest/text)) | Whoever runs the Runtime finds every case with a name, an address or a number of the person with the command “record find”, and saves a copy of each with “record export”. | The program, always | What each run did |
| **A decision can be explained** ([APP-10.2](https://www.legislation.gov.au/C2004A03712/latest/text)) | The record says for each decision which rule decided it, with its values and its source. Of a workflow that says that it decides about a person, the Console shows all of it on one page to print, with how to ask for a review. | The program, always | What each run did, Decisions of rules |
| **Each request of a person is followed to its end** ([APP-7.6, APP-12.1, APP-12.9, APP-13.1, APP-13.2, APP-13.4](https://www.legislation.gov.au/C2004A03712/latest/text)) | The page “Requests” of the Console keeps each request with the day it came, how it came, every place in which data can lie, and the day of the answer. Who the person is, is deleted when it is over. | The program, always | Requests of people about their data, People whose data was deleted |
| **Nobody gets or deletes data before it is clear who asks** ([APP-12.1](https://www.legislation.gov.au/C2004A03712/latest/text)) | Before that, Nexgile looks for nothing, copies nothing and deletes nothing. Somebody writes down how they know who it is. | The program, always | Requests of people about their data |
| **No key reaches a model** ([APP-11.1](https://www.legislation.gov.au/C2004A03712/latest/text)) | Keys and tokens of known forms, private keys, and the password in an address are hidden before anything is stored, and they never leave. For passwords in a sentence, add a rule of your own. | The content rules that it adds | Texts in which something was found |
| **No model reads more than it needs** ([APP-9.1, APP-9.2, s17](https://www.legislation.gov.au/C2004A03712/latest/text)) | Names, addresses, dates of birth, contact data and numbers of documents and accounts are hidden from every model. It reads a sign such as [email 1] in their place. | The content rules that it adds | Texts in which something was found |
| **What leaves is looked at** ([APP-6.1, APP-9.2, s17](https://www.legislation.gov.au/C2004A03712/latest/text)) | The number of a passport, an identity card, a tax record, a health insurance or a bank card leaves only when a person says so. A password or a key never leaves. | The content rules that it adds | Texts in which something was found, Approvals of people |
| **Orders in a text do nothing** ([APP-11.1](https://www.legislation.gov.au/C2004A03712/latest/text)) | When a text looks as if it gives an agent orders, openly or hidden, the next change of the case waits for a person. | The content rules that it adds | Texts in which something was found |
| **Nothing is kept for ever** ([APP-11.2](https://www.legislation.gov.au/C2004A03712/latest/text)) | Each area says after how many days its record is deleted. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **Every line is encrypted** ([APP-11.1](https://www.legislation.gov.au/C2004A03712/latest/text)) | Nexgile counts the lines of its settings that are not encrypted: to people, to its database, to its files, to the mail server and to your own systems. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Requests are answered in time** ([APP-12.4, APP-13.5](https://www.legislation.gov.au/C2004A03712/latest/text)) | Each request has the last day that its law gives. The Console shows what is left, and names those that are late. | A setting, the people or the keys of each area | Requests of people about their data |
| **You know what your suppliers promise** ([APP-8.1](https://www.legislation.gov.au/C2004A03712/latest/text)) | The provider of each model and each connected system that somebody else runs belongs on your list. *Do you know what each of them promises for the protection of your data, and have you looked at it this year?* | A person answers | None: nothing happens in a Runtime for it |
| **There is a plan for an incident** ([s26WH, s26WK, s26WL, s26WR](https://www.legislation.gov.au/C2004A03712/latest/text)) | The Console stops an agent or a whole area at once, and shows every case that it touched. Whom you tell belongs into your plan. *Do your agents stand in your plan for incidents, and was the plan tried this year?* | A person answers | Stops |
| **Somebody answers for the data** ([APP-1.2](https://www.legislation.gov.au/C2004A03712/latest/text)) | Nexgile shows who looks after each agent, and who approved what. Who is responsible for data in your company stands in your own papers. *Is somebody named who is responsible for data, can people reach them, and do your rules cover your agents?* | A person answers | None: nothing happens in a Runtime for it |
| **People are told before their data is collected** ([APP-1.3, APP-1.5, APP-5.1](https://www.legislation.gov.au/C2004A03712/latest/text)) | An agent can say it in its first message, and a form can have the link. Nexgile does not know what your notice says. *Does your notice name what your agents do with the data, and do people see it before they give any?* | A person answers | None: nothing happens in a Runtime for it |
| **Data is used only for what people were told** ([APP-3.1, APP-3.3, APP-6.1](https://www.legislation.gov.au/C2004A03712/latest/text)) | The package of an agent names the fields that it reads and the systems that it reaches. It gets no others. *Is each agent that works with data of people used only for what they were told, or for what they would expect?* | A person answers | None: nothing happens in a Runtime for it |
| **You know in which country the data lies** ([APP-8.1, s16C](https://www.legislation.gov.au/C2004A03712/latest/text)) | A Runtime works on your own machines, in the country that you choose. A model or a connected system can be in another one: its address stands in the settings. *Do you know the country of every model and every connected system, and is the data protected there as the law asks?* | A person answers | None: nothing happens in a Runtime for it |
| **People know that a machine takes part** ([APP-5.1](https://www.legislation.gov.au/C2004A03712/latest/text)) | Write it in the first message of every agent that talks with people, and in the letters that nobody reads before they go out. An agent that says it is a human being is told to put that right first, and nobody reads the sentence while it writes it. *Do people learn that a machine takes part in a decision about them, how it works, and what they can do?* | A person answers | None: nothing happens in a Runtime for it |
| **Your privacy policy says what programs decide** ([APP-1.7, APP-1.8](https://www.legislation.gov.au/C2004A03712/latest/text)) | Studio shows which agents you have, what each one decides, and where a person agrees. Your privacy policy has to name the kinds of these decisions. *Does your privacy policy name the decisions about people that your agents make or help with, and the data that they use for it?* | A person answers | None: nothing happens in a Runtime for it |
<!-- end -->

#### ISM

Information Security Manual of the Australian Signals Directorate, edition of December 2026: 1,179 controls in 23 chapters. 138 of them touch agents or the platform that they run on, and stand in the set with their numbers. For each chapter one line
says how many others there are. A control that is not for every class says for which it is.

**The manual has a new edition each quarter.** To bring the set up to date: open "ISM changes" of the new edition on the page of the manual, look for each number of the set among those that were taken out or changed, and for new ones in the chapters
about AI, access, logs and data. Then change `ism.ts`, the texts and the table of the chapters in `standards.test.ts`, whose numbers have to add up to all controls, and raise the `edition` and `asOf` of the set. What an organization has switched on stays as it is until
somebody takes the new edition over.

<!-- set: ism -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **Everything is recorded** ([ISM-1566, ISM-2133, ISM-0585, ISM-1959, ISM-1910, ISM-2159, ISM-1586](https://www.cyber.gov.au/ism)) | Each step of each run stands in the record: who asked for it, which model was called, what was looked up, what was done and who agreed. Nobody can switch it off. | The program, always | What each run did, Signed lists over the record |
| **Nobody changes the record unseen** ([ISM-1815](https://www.cyber.gov.au/ism)) | The events of a run are chained to each other, and the end of each chain is signed every hour. A record that somebody has changed is found. | The program, always | Signed lists over the record |
| **Everybody has a name of their own** ([ISM-0414, ISM-0415, ISM-1546, ISM-1817, ISM-1818, ISM-0661](https://www.cyber.gov.au/ism)) | People sign in with the service of your company, and Nexgile keeps no password of theirs. Each yes, each no and each change stands in the record with the person. | The program, always | Sign-ins of people, Approvals of people, Answers of people |
| **Only people with a role get in** ([ISM-2093, ISM-1268](https://www.cyber.gov.au/ism)) | A role belongs to one area. Whoever has none there sees no case, no file and no count of it. | The program, always | Sign-ins of people, Roles given and taken |
| **Every role has somebody who gave it** ([ISM-0407, ISM-0405, ISM-1507, ISM-1650](https://www.cyber.gov.au/ism)) | The record says who gave a role to whom, when and why, and who took it away. Whoever leaves loses all of them at once. | The program, always | Roles given and taken |
| **An agent can do only what its package says** ([ISM-1852, ISM-1508, ISM-1817, ISM-1818, ISM-2092, ISM-2156, ISM-1255](https://www.cyber.gov.au/ism)) | Each agent and each program has a list of what it may read and do, with limits. What is not on the list is refused, whatever a text or a model says. | The program, always | What each run did, Decisions of rules |
| **An auditor reads and changes nothing** ([ISM-1985](https://www.cyber.gov.au/ism)) | The role of an auditor shows the record, the runs and the settings of an area, and none of the buttons that change something. | The program, always | Roles given and taken |
| **A second person says yes** ([ISM-2113, ISM-2222, ISM-2224](https://www.cyber.gov.au/ism)) | An action with an approval waits until somebody says yes. Whoever started a run cannot approve it. What was approved is what happens, and nothing else. | The program, always | Approvals of people |
| **Every change of a setting is recorded** ([ISM-0912, ISM-1509](https://www.cyber.gov.au/ism)) | Who changes a setting of an area on a page gives a reason, and one that allows more needs a second administrator. A change in the settings file is noticed at the next start. | The program, always | Settings that somebody changed |
| **Every change is tested and approved** ([ISM-0912, ISM-1419](https://www.cyber.gov.au/ism)) | A new version of an agent comes into use only with its tests, a second person and a signature. It can go back in one press. | The program, always | Releases that came into use |
| **Only signed versions run** ([ISM-2027](https://www.cyber.gov.au/ism)) | A Runtime takes a version only with a signature of a key that you trust, and each file in it has a digest. The record says which version did what. | The program, always | Releases that came into use |
| **Tests never touch real work** ([ISM-2143, ISM-0400, ISM-1420, ISM-1274](https://www.cyber.gov.au/ism)) | Tests run in areas of their own, with made-up systems. A connection that is not marked for tests is never reached by one. | The program, always | Releases that came into use, What each run did |
| **There is a list of agents, models and systems** ([ISM-2168, ISM-2133, ISM-2134, ISM-2135](https://www.cyber.gov.au/ism)) | Studio and the Console show every agent with its owner, its version, its models and the systems that it reaches. | The program, always | Releases that came into use, What each run did |
| **A person can stop it** ([ISM-0133, ISM-1591](https://www.cyber.gov.au/ism)) | Everybody with the role for it stops a run, an agent or a whole area with one press. It works within seconds, and the record says who it was and why. | The program, always | Stops |
| **What comes in is checked first** ([ISM-1240, ISM-1276, ISM-2016](https://www.cyber.gov.au/ism)) | Each workflow says which fields it needs and what they look like. What does not fit is refused before anything begins. | The program, always | What each run did |
| **Passwords and keys are encrypted** ([ISM-1402, ISM-2142](https://www.cyber.gov.au/ism)) | What somebody types in on a page is encrypted with a key that is not in the database. No page, no log and no model ever shows it. | The program, always | Keys and passwords made, changed and taken away |
| **People are deleted when they ask** ([ISM-2021, ISM-2123](https://www.cyber.gov.au/ism)) | The personal data of a case is deleted everywhere: in the runs, in the files and in what an agent remembers. The record keeps that it happened, without the data. | The program, always | People whose data was deleted |
| **No key reaches a model** ([ISM-2094](https://www.cyber.gov.au/ism)) | Keys and tokens of known forms, private keys, and the password in an address are hidden before anything is stored, and they never leave. For passwords in a sentence, add a rule of your own. | The content rules that it adds | Texts in which something was found |
| **No model reads more than it needs** ([ISM-2094](https://www.cyber.gov.au/ism)) | Names, addresses, dates of birth, contact data and numbers of documents and accounts are hidden from every model. It reads a sign such as [email 1] in their place. | The content rules that it adds | Texts in which something was found |
| **What leaves is looked at** ([ISM-2094](https://www.cyber.gov.au/ism)) | The number of a passport, an identity card, a tax record, a health insurance or a bank card leaves only when a person says so. A password or a key never leaves. | The content rules that it adds | Texts in which something was found, Approvals of people |
| **Orders in a text do nothing** ([ISM-1924, ISM-2158](https://www.cyber.gov.au/ism)) | When a text looks as if it gives an agent orders, openly or hidden, the next change of the case waits for a person. | The content rules that it adds | Texts in which something was found |
| **The record stays long enough** ([ISM-1988](https://www.cyber.gov.au/ism)) | Each area says for how many days its record stays. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **Nothing is kept for ever** ([ISM-2021, ISM-2123](https://www.cyber.gov.au/ism)) | Each area says after how many days its record is deleted. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **The signed lists are copied elsewhere** ([ISM-1815](https://www.cyber.gov.au/ism)) | The lists that prove the record are copied to a place that the administrator of the database cannot change. | A setting, the people or the keys of each area | Signed lists over the record, Settings that somebody changed |
| **The record goes to your own log system** ([ISM-1978, ISM-1979, ISM-1566, ISM-1509, ISM-1650, ISM-1405, ISM-1983, ISM-1910, ISM-1911, ISM-2159](https://www.cyber.gov.au/ism)) | Every new event of the record goes to the system with which your company watches its other programs. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Everybody signs in again after some hours** ([ISM-0428, ISM-0853](https://www.cyber.gov.au/ism)) | After these hours the page asks for the sign-in service of your company again, whatever somebody does. | A setting, the people or the keys of each area | Sign-ins of people, Settings that somebody changed |
| **Whoever does nothing signs in again** ([ISM-0428](https://www.cyber.gov.au/ism)) | After these minutes without a press of a key or a button, the page asks for the sign-in service of your company again. | A setting, the people or the keys of each area | Sign-ins of people, Settings that somebody changed |
| **Every line is encrypted** ([ISM-1984, ISM-1781](https://www.cyber.gov.au/ism)) | Nexgile counts the lines of its settings that are not encrypted: to people, to its database, to its files, to the mail server and to your own systems. | A setting, the people or the keys of each area | Settings that somebody changed |
| **The key that encrypts is changed** ([ISM-0507](https://www.cyber.gov.au/ism)) | What the database keeps encrypted uses the first key of the settings. A new one is put in front of it, and the command “keys renew” encrypts everything anew. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Keys that nobody uses are taken away** ([ISM-2146](https://www.cyber.gov.au/ism)) | Nexgile knows when each access key was used last. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Whoever stays away loses their rights** ([ISM-0430, ISM-1404, ISM-1648, ISM-2145](https://www.cyber.gov.au/ism)) | Nexgile knows for how many days each person with a role has not signed in. | A setting, the people or the keys of each area | Roles given and taken, Sign-ins of people |
| **Somebody is told when something is wrong** ([ISM-2114, ISM-1228, ISM-2089](https://www.cyber.gov.au/ism)) | An alert tells people by email or in a chat when runs fail, when a check is away or when something costs too much. | A setting, the people or the keys of each area | Settings that somebody changed |
| **There is a limit for what agents use** ([ISM-2090, ISM-2091](https://www.cyber.gov.au/ism)) | A limit says how much an area, an agent, a person or a key may use, and stops before it is too much. | A setting, the people or the keys of each area | Settings that somebody changed |
| **A scanner looks at every file** ([ISM-2059, ISM-0651, ISM-0659, ISM-0657](https://www.cyber.gov.au/ism)) | A file that comes in is looked at by the virus scanner of your company before anybody opens it. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Nexgile calls only the hosts that you name** ([ISM-2112, ISM-1182](https://www.cyber.gov.au/ism)) | With a list of hosts in the settings, every call to another address is refused, whoever asks for it. | A setting, the people or the keys of each area | Settings that somebody changed |
| **The clocks agree** ([ISM-0988](https://www.cyber.gov.au/ism)) | Nexgile compares the clock of its program with the clock of its database, on every machine on which it runs. | A setting, the people or the keys of each area | Signed lists over the record |
| **Each class of information has its own rules** ([ISM-0393, ISM-2112](https://www.cyber.gov.au/ism)) | A document says its class in its header, in its properties or in a field. The class goes along with the case and with each copy, and only the models, systems and people that your rule names get it. Without a rule, nobody looks for a class. | A setting, the people or the keys of each area | Classes of information that a case got, and those that two people have lowered, Settings that somebody changed |
| **Somebody reads the alerts** ([ISM-1526, ISM-2114, ISM-1228, ISM-1907, ISM-2089](https://www.cyber.gov.au/ism)) | The Console lists what went wrong in an area, and says when a record does not fit. *Who reads the alerts and the list of what went wrong, and when did they look last?* | A person answers | Settings that somebody changed |
| **Somebody looks at all roles twice a year** ([ISM-1647](https://www.cyber.gov.au/ism)) | The page People of an area shows who has which role, since when, from whom, and when they were here last. *Has somebody looked at all roles of all areas, and taken away what nobody needs?* | A person answers | Roles given and taken |
| **A restore was tried this quarter** ([ISM-1515](https://www.cyber.gov.au/ism)) | The guide says how to bring back a copy of the database and the files, and how to see that nothing is missing. *Have you brought back a copy to try it, and was everything there?* | A person answers | Signed lists over the record |
| **You know what your suppliers promise** ([ISM-0072, ISM-0141, ISM-1395, ISM-1570, ISM-1571, ISM-1573, ISM-1575, ISM-1637, ISM-1793, ISM-2168](https://www.cyber.gov.au/ism)) | The provider of each model and each connected system that somebody else runs belongs on your list. *Do you know what each of them promises for the protection of your data, and have you looked at it this year?* | A person answers | None: nothing happens in a Runtime for it |
| **There is a plan for an incident** ([ISM-0123, ISM-0125, ISM-0133, ISM-0140, ISM-0576, ISM-1880, ISM-0043](https://www.cyber.gov.au/ism)) | The Console stops an agent or a whole area at once, and shows every case that it touched. Whom you tell belongs into your plan. *Do your agents stand in your plan for incidents, and was the plan tried this year?* | A person answers | Stops |
| **The newest version is installed** ([ISM-2172, ISM-2183, ISM-2185, ISM-2187, ISM-2188, ISM-2190](https://www.cyber.gov.au/ism)) | The page Runtimes shows which version each Runtime has. The notes of a version say whether it closes a weak spot. *Does every Runtime have the newest version, or does somebody know why not?* | A person answers | None: nothing happens in a Runtime for it |
| **Everybody needs a second factor to sign in** ([ISM-0974, ISM-1173, ISM-1504, ISM-1682](https://www.cyber.gov.au/ism)) | People sign in with the service of your company. It decides whether it asks for a second factor, and Nexgile cannot see it. *Does your sign-in service ask everybody who comes to Nexgile for a second factor?* | A person answers | None: nothing happens in a Runtime for it |
| **Your data trains no model of others** ([ISM-2169, ISM-2103](https://www.cyber.gov.au/ism)) | Nexgile trains nothing with what your agents read and write. The provider of a model can do it, unless your contract or a setting there says no. *Does the contract with the provider of every model say that your data trains nothing, or is it switched off there?* | A person answers | None: nothing happens in a Runtime for it |
| **You know in which country the data lies** ([ISM-1572](https://www.cyber.gov.au/ism)) | A Runtime works on your own machines, in the country that you choose. A model or a connected system can be in another one: its address stands in the settings. *Do you know the country of every model and every connected system, and is the data protected there as the law asks?* | A person answers | None: nothing happens in a Runtime for it |
| **You can leave a supplier** ([ISM-1574, ISM-1575](https://www.cyber.gov.au/ism)) | An agent names a role such as “main”, and each area says which model it is. Another provider is a change of the settings, and the tests show whether it holds. *Have you tried your agents with the model of a second provider, and do you know what you do when a supplier gives up?* | A person answers | None: nothing happens in a Runtime for it |
| **What leaves shows its class as a word** ([ISM-0270](https://www.cyber.gov.au/ism)) | In the Console, a case and each of its files show their class as a word. Nexgile writes no marking into an email or a document by itself. Your rule for the class says whether it may leave at all. *Does each email and each document that leaves with a class show it as a word, as the standard for email says?* | A person answers | None: nothing happens in a Runtime for it |
| **People can ask a person to decide** ([ISM-2113](https://www.cyber.gov.au/ism)) | An approval in a workflow makes a person decide. The record says who it was, and which rule stood behind it. *Can everybody about whom an agent decides something that matters ask a person to look at it, who can also change it?* | A person answers | Approvals of people, Decisions of rules |
<!-- end -->

#### PSPF

Protective Security Policy Framework, Release 2026 of 1 July 2026: 220 requirements in 24 parts. Those about information and its classes, about technology and about suppliers stand here with their numbers.

<!-- set: pspf -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **Only people with a role get in** ([PSPF-0071, PSPF-0129](https://www.protectivesecurity.gov.au/pspf-annual-release)) | A role belongs to one area. Whoever has none there sees no case, no file and no count of it. | The program, always | Sign-ins of people, Roles given and taken |
| **Every role has somebody who gave it** ([PSPF-0130](https://www.protectivesecurity.gov.au/pspf-annual-release)) | The record says who gave a role to whom, when and why, and who took it away. Whoever leaves loses all of them at once. | The program, always | Roles given and taken |
| **An agent can do only what its package says** ([PSPF-0071, PSPF-0102, PSPF-0130](https://www.protectivesecurity.gov.au/pspf-annual-release)) | Each agent and each program has a list of what it may read and do, with limits. What is not on the list is refused, whatever a text or a model says. | The program, always | What each run did, Decisions of rules |
| **Every change is tested and approved** ([PSPF-0090](https://www.protectivesecurity.gov.au/pspf-annual-release)) | A new version of an agent comes into use only with its tests, a second person and a signature. It can go back in one press. | The program, always | Releases that came into use |
| **There is a list of agents, models and systems** ([PSPF-0089](https://www.protectivesecurity.gov.au/pspf-annual-release)) | Studio and the Console show every agent with its owner, its version, its models and the systems that it reaches. | The program, always | Releases that came into use, What each run did |
| **People are deleted when they ask** ([PSPF-0073, PSPF-0074](https://www.protectivesecurity.gov.au/pspf-annual-release)) | The personal data of a case is deleted everywhere: in the runs, in the files and in what an agent remembers. The record keeps that it happened, without the data. | The program, always | People whose data was deleted |
| **A lower class needs a second person and a reason** ([PSPF-0058](https://www.protectivesecurity.gov.au/pspf-annual-release)) | A higher class counts at once. A lower one waits until another operator has agreed, and the record says who asked for it, why, and who agreed. Nexgile does not know who wrote a document first, so make only those people operators who may decide for them. | The program, always | Classes of information that a case got, and those that two people have lowered |
| **Nothing is kept for ever** ([PSPF-0073, PSPF-0074](https://www.protectivesecurity.gov.au/pspf-annual-release)) | Each area says after how many days its record is deleted. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **Whoever stays away loses their rights** ([PSPF-0186](https://www.protectivesecurity.gov.au/pspf-annual-release)) | Nexgile knows for how many days each person with a role has not signed in. | A setting, the people or the keys of each area | Roles given and taken, Sign-ins of people |
| **Nexgile calls only the hosts that you name** ([PSPF-0214](https://www.protectivesecurity.gov.au/pspf-annual-release)) | With a list of hosts in the settings, every call to another address is refused, whoever asks for it. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Each class of information has its own rules** ([PSPF-0061, PSPF-0062, PSPF-0068, PSPF-0075, PSPF-0131](https://www.protectivesecurity.gov.au/pspf-annual-release)) | A document says its class in its header, in its properties or in a field. The class goes along with the case and with each copy, and only the models, systems and people that your rule names get it. Without a rule, nobody looks for a class. | A setting, the people or the keys of each area | Classes of information that a case got, and those that two people have lowered, Settings that somebody changed |
| **Somebody looks at all roles twice a year** ([PSPF-0058, PSPF-0102](https://www.protectivesecurity.gov.au/pspf-annual-release)) | The page People of an area shows who has which role, since when, from whom, and when they were here last. *Has somebody looked at all roles of all areas, and taken away what nobody needs?* | A person answers | Roles given and taken |
| **A restore was tried this quarter** ([PSPF-0106](https://www.protectivesecurity.gov.au/pspf-annual-release)) | The guide says how to bring back a copy of the database and the files, and how to see that nothing is missing. *Have you brought back a copy to try it, and was everything there?* | A person answers | Signed lists over the record |
| **You know what your suppliers promise** ([PSPF-0040, PSPF-0041, PSPF-0042, PSPF-0043, PSPF-0046, PSPF-0077, PSPF-0109, PSPF-0111](https://www.protectivesecurity.gov.au/pspf-annual-release)) | The provider of each model and each connected system that somebody else runs belongs on your list. *Do you know what each of them promises for the protection of your data, and have you looked at it this year?* | A person answers | None: nothing happens in a Runtime for it |
| **There is a plan for an incident** ([PSPF-0026, PSPF-0028](https://www.protectivesecurity.gov.au/pspf-annual-release)) | The Console stops an agent or a whole area at once, and shows every case that it touched. Whom you tell belongs into your plan. *Do your agents stand in your plan for incidents, and was the plan tried this year?* | A person answers | Stops |
| **The newest version is installed** ([PSPF-0099](https://www.protectivesecurity.gov.au/pspf-annual-release)) | The page Runtimes shows which version each Runtime has. The notes of a version say whether it closes a weak spot. *Does every Runtime have the newest version, or does somebody know why not?* | A person answers | None: nothing happens in a Runtime for it |
| **Everybody needs a second factor to sign in** ([PSPF-0101](https://www.protectivesecurity.gov.au/pspf-annual-release)) | People sign in with the service of your company. It decides whether it asks for a second factor, and Nexgile cannot see it. *Does your sign-in service ask everybody who comes to Nexgile for a second factor?* | A person answers | None: nothing happens in a Runtime for it |
| **You know in which country the data lies** ([PSPF-0046, PSPF-0079, PSPF-0083](https://www.protectivesecurity.gov.au/pspf-annual-release)) | A Runtime works on your own machines, in the country that you choose. A model or a connected system can be in another one: its address stands in the settings. *Do you know the country of every model and every connected system, and is the data protected there as the law asks?* | A person answers | None: nothing happens in a Runtime for it |
| **What leaves shows its class as a word** ([PSPF-0061, PSPF-0067](https://www.protectivesecurity.gov.au/pspf-annual-release)) | In the Console, a case and each of its files show their class as a word. Nexgile writes no marking into an email or a document by itself. Your rule for the class says whether it may leave at all. *Does each email and each document that leaves with a class show it as a word, as the standard for email says?* | A person answers | None: nothing happens in a Runtime for it |
| **The system is allowed for the highest class in it** ([PSPF-0088](https://www.protectivesecurity.gov.au/pspf-annual-release)) | Your rules say which models and systems may have which class. When no model may read a case, it waits, and nothing is sent. Whether the machines of your Runtime may hold that class, somebody has to decide. *Has the person who may decide it allowed this system for the highest class that its cases and documents have?* | A person answers | None: nothing happens in a Runtime for it |
<!-- end -->

#### IRAP

What an assessor of the Infosec Registered Assessors Program asks for, after its papers of August 2026: how an assessment is prepared, what belongs to the system, the papers, what is looked at, and the report. The program does not number these, so the numbers are ours.

**Nexgile itself has no IRAP assessment.** The set helps you to have everything ready for the assessment of your own system. [Papers for an assessor](papers-for-an-assessor.md) collects the files and the state of each control of the ISM, and makes one archive of it.

<!-- set: irap -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **Everything is recorded** ([Controls.5, Controls.14](https://www.cyber.gov.au/irap)) | Each step of each run stands in the record: who asked for it, which model was called, what was looked up, what was done and who agreed. Nobody can switch it off. | The program, always | What each run did, Signed lists over the record |
| **Nobody changes the record unseen** ([Controls.5](https://www.cyber.gov.au/irap)) | The events of a run are chained to each other, and the end of each chain is signed every hour. A record that somebody has changed is found. | The program, always | Signed lists over the record |
| **Everybody has a name of their own** ([Controls.1](https://www.cyber.gov.au/irap)) | People sign in with the service of your company, and Nexgile keeps no password of theirs. Each yes, each no and each change stands in the record with the person. | The program, always | Sign-ins of people, Approvals of people, Answers of people |
| **Only people with a role get in** ([Controls.9](https://www.cyber.gov.au/irap)) | A role belongs to one area. Whoever has none there sees no case, no file and no count of it. | The program, always | Sign-ins of people, Roles given and taken |
| **Every role has somebody who gave it** ([Controls.1](https://www.cyber.gov.au/irap)) | The record says who gave a role to whom, when and why, and who took it away. Whoever leaves loses all of them at once. | The program, always | Roles given and taken |
| **An agent can do only what its package says** ([Controls.1, Controls.16](https://www.cyber.gov.au/irap)) | Each agent and each program has a list of what it may read and do, with limits. What is not on the list is refused, whatever a text or a model says. | The program, always | What each run did, Decisions of rules |
| **An auditor reads and changes nothing** ([Plan.5](https://www.cyber.gov.au/irap)) | The role of an auditor shows the record, the runs and the settings of an area, and none of the buttons that change something. | The program, always | Roles given and taken |
| **A second person says yes** ([Papers.15, Controls.16](https://www.cyber.gov.au/irap)) | An action with an approval waits until somebody says yes. Whoever started a run cannot approve it. What was approved is what happens, and nothing else. | The program, always | Approvals of people |
| **Every change of a setting is recorded** ([Papers.5, Papers.14](https://www.cyber.gov.au/irap)) | Who changes a setting of an area on a page gives a reason, and one that allows more needs a second administrator. A change in the settings file is noticed at the next start. | The program, always | Settings that somebody changed |
| **Every change is tested and approved** ([Papers.5, Papers.11](https://www.cyber.gov.au/irap)) | A new version of an agent comes into use only with its tests, a second person and a signature. It can go back in one press. | The program, always | Releases that came into use |
| **Only signed versions run** ([Papers.15, Controls.12](https://www.cyber.gov.au/irap)) | A Runtime takes a version only with a signature of a key that you trust, and each file in it has a digest. The record says which version did what. | The program, always | Releases that came into use |
| **Tests never touch real work** ([Boundary.8](https://www.cyber.gov.au/irap)) | Tests run in areas of their own, with made-up systems. A connection that is not marked for tests is never reached by one. | The program, always | Releases that came into use, What each run did |
| **There is a list of agents, models and systems** ([Boundary.1](https://www.cyber.gov.au/irap)) | Studio and the Console show every agent with its owner, its version, its models and the systems that it reaches. | The program, always | Releases that came into use, What each run did |
| **A person can stop it** ([Controls.18](https://www.cyber.gov.au/irap)) | Everybody with the role for it stops a run, an agent or a whole area with one press. It works within seconds, and the record says who it was and why. | The program, always | Stops |
| **Passwords and keys are encrypted** ([Controls.4](https://www.cyber.gov.au/irap)) | What somebody types in on a page is encrypted with a key that is not in the database. No page, no log and no model ever shows it. | The program, always | Keys and passwords made, changed and taken away |
| **People are deleted when they ask** ([Controls.15](https://www.cyber.gov.au/irap)) | The personal data of a case is deleted everywhere: in the runs, in the files and in what an agent remembers. The record keeps that it happened, without the data. | The program, always | People whose data was deleted |
| **Orders in a text do nothing** ([Controls.16](https://www.cyber.gov.au/irap)) | When a text looks as if it gives an agent orders, openly or hidden, the next change of the case waits for a person. | The content rules that it adds | Texts in which something was found |
| **The record stays long enough** ([Controls.5](https://www.cyber.gov.au/irap)) | Each area says for how many days its record stays. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **Nothing is kept for ever** ([Controls.15](https://www.cyber.gov.au/irap)) | Each area says after how many days its record is deleted. | Each area says for how many days its record stays | Signed lists over the record, Settings that somebody changed |
| **The signed lists are copied elsewhere** ([Controls.11](https://www.cyber.gov.au/irap)) | The lists that prove the record are copied to a place that the administrator of the database cannot change. | A setting, the people or the keys of each area | Signed lists over the record, Settings that somebody changed |
| **The record goes to your own log system** ([Controls.5](https://www.cyber.gov.au/irap)) | Every new event of the record goes to the system with which your company watches its other programs. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Every line is encrypted** ([Controls.10](https://www.cyber.gov.au/irap)) | Nexgile counts the lines of its settings that are not encrypted: to people, to its database, to its files, to the mail server and to your own systems. | A setting, the people or the keys of each area | Settings that somebody changed |
| **The key that encrypts is changed** ([Controls.4](https://www.cyber.gov.au/irap)) | What the database keeps encrypted uses the first key of the settings. A new one is put in front of it, and the command “keys renew” encrypts everything anew. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Passwords of systems are changed** ([Controls.4](https://www.cyber.gov.au/irap)) | Nexgile knows on which day somebody typed in the password or the key of a connected system. What lies in your own key service is not counted. | A setting, the people or the keys of each area | Keys and passwords made, changed and taken away |
| **Nobody is the only administrator** ([Controls.3](https://www.cyber.gov.au/irap)) | What allows more needs the yes of a second administrator, so there have to be two. | A setting, the people or the keys of each area | Roles given and taken, Settings that somebody changed |
| **Whoever checks does not also act** ([Controls.3](https://www.cyber.gov.au/irap)) | An auditor who is also an administrator, an operator or a builder checks their own work. | A setting, the people or the keys of each area | Roles given and taken |
| **Somebody is told when something is wrong** ([Controls.6](https://www.cyber.gov.au/irap)) | An alert tells people by email or in a chat when runs fail, when a check is away or when something costs too much. | A setting, the people or the keys of each area | Settings that somebody changed |
| **There is a limit for what agents use** ([Controls.16](https://www.cyber.gov.au/irap)) | A limit says how much an area, an agent, a person or a key may use, and stops before it is too much. | A setting, the people or the keys of each area | Settings that somebody changed |
| **A scanner looks at every file** ([Controls.14](https://www.cyber.gov.au/irap)) | A file that comes in is looked at by the virus scanner of your company before anybody opens it. | A setting, the people or the keys of each area | Settings that somebody changed |
| **Each class of information has its own rules** ([Boundary.6](https://www.cyber.gov.au/irap)) | A document says its class in its header, in its properties or in a field. The class goes along with the case and with each copy, and only the models, systems and people that your rule names get it. Without a rule, nobody looks for a class. | A setting, the people or the keys of each area | Classes of information that a case got, and those that two people have lowered, Settings that somebody changed |
| **Somebody reads the alerts** ([Papers.6](https://www.cyber.gov.au/irap)) | The Console lists what went wrong in an area, and says when a record does not fit. *Who reads the alerts and the list of what went wrong, and when did they look last?* | A person answers | Settings that somebody changed |
| **Somebody looks at all roles twice a year** ([Controls.3](https://www.cyber.gov.au/irap)) | The page People of an area shows who has which role, since when, from whom, and when they were here last. *Has somebody looked at all roles of all areas, and taken away what nobody needs?* | A person answers | Roles given and taken |
| **A restore was tried this quarter** ([Papers.12](https://www.cyber.gov.au/irap)) | The guide says how to bring back a copy of the database and the files, and how to see that nothing is missing. *Have you brought back a copy to try it, and was everything there?* | A person answers | Signed lists over the record |
| **You know what your suppliers promise** ([Boundary.5, Controls.12](https://www.cyber.gov.au/irap)) | The provider of each model and each connected system that somebody else runs belongs on your list. *Do you know what each of them promises for the protection of your data, and have you looked at it this year?* | A person answers | None: nothing happens in a Runtime for it |
| **There is a plan for an incident** ([Papers.4, Controls.18](https://www.cyber.gov.au/irap)) | The Console stops an agent or a whole area at once, and shows every case that it touched. Whom you tell belongs into your plan. *Do your agents stand in your plan for incidents, and was the plan tried this year?* | A person answers | Stops |
| **The newest version is installed** ([Controls.7](https://www.cyber.gov.au/irap)) | The page Runtimes shows which version each Runtime has. The notes of a version say whether it closes a weak spot. *Does every Runtime have the newest version, or does somebody know why not?* | A person answers | None: nothing happens in a Runtime for it |
| **Everybody needs a second factor to sign in** ([Controls.2](https://www.cyber.gov.au/irap)) | People sign in with the service of your company. It decides whether it asks for a second factor, and Nexgile cannot see it. *Does your sign-in service ask everybody who comes to Nexgile for a second factor?* | A person answers | None: nothing happens in a Runtime for it |
| **You know in which country the data lies** ([Boundary.4](https://www.cyber.gov.au/irap)) | A Runtime works on your own machines, in the country that you choose. A model or a connected system can be in another one: its address stands in the settings. *Do you know the country of every model and every connected system, and is the data protected there as the law asks?* | A person answers | None: nothing happens in a Runtime for it |
| **The system is allowed for the highest class in it** ([Plan.4, Boundary.6](https://www.cyber.gov.au/irap)) | Your rules say which models and systems may have which class. When no model may read a case, it waits, and nothing is sent. Whether the machines of your Runtime may hold that class, somebody has to decide. *Has the person who may decide it allowed this system for the highest class that its cases and documents have?* | A person answers | None: nothing happens in a Runtime for it |
<!-- end -->

### Laws of the European Union, health and fair treatment

The law changes. Each set was written after the law as of the day that its page and its report name. In the EU AI Act, that is the text after Regulation (EU) 2026/1744: the obligations for
systems with a high risk of Annex III apply from 2 December 2027, those about telling people that they talk with an AI since 2 August 2026. The changes of the GDPR that the Commission
proposed in November 2025 are not law yet, so nothing of them stands here.

#### EU AI Act

Regulation (EU) 2024/1689.

<!-- set: eu-ai-act -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **People know that they talk with an AI** ([Article 50(1)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-50)) | Write it in the first message of every agent that talks with people, and in the letters that nobody reads before they go out. An agent that says it is a human being is told to put that right first, and nobody reads the sentence while it writes it. *Do people learn that an AI writes to them or talks with them?* | A person answers | None: nothing happens in a Runtime for it |
| **A program can see that an AI wrote it** ([Article 50(2)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-50)) | A file of Word, Excel, PowerPoint, PDF or HTML says it in its properties, a picture of a model too, and an email in its head. A plain text has no place for it. On the page Files, somebody who has a file learns whether an agent wrote it. | The program, always | What each run did |
| **Your people know how to work with AI** ([Article 4](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-4)) | Nexgile cannot see who was trained. Write down when it was, and by whom. *Have the people who work with these agents learned how to do it, and what an agent gets wrong?* | A person answers | None: nothing happens in a Runtime for it |
| **The right people watch over the agents** ([Article 26(2)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-26)) | The people of an area stand in the Console under People, each with a role. The record says who got a role, and from whom. *Do the people who approve and stop have the competence, the time and the right for it?* | A person answers | Roles given and taken |
| **An unusual request stands out** ([Article 14(4)(b)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-14)) | An approval says when its amount, or the number of people or records, is far above the ones that got their yes before. And the Console shows which rules ask so often that nobody reads them any more. | The program, always | Approvals of people |
| **A person can say no** ([Article 14(4)(d)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-14)) | An action with an approval waits until a person says yes or no. What was approved is what happens, and nothing else. | The program, always | Approvals of people, Answers of people |
| **A person can stop it** ([Article 14(4)(e)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-14)) | Everybody with the role for it stops a run, an agent or a whole area with one press. It works within seconds. | The program, always | Stops |
| **Everything is recorded by itself** ([Article 12(1)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-12)) | Each step of each run stands in the record: which model was asked, what was looked up, what was done and who agreed. Nobody can switch it off. | The program, always | What each run did, Signed lists over the record |
| **The record stays for six months** ([Article 26(6)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-26)) | Each area says for how many days its record stays: 183 or more, or for ever. | Each area says for how many days its record stays | Signed lists over the record |
| **A decision can be explained** ([Article 86(1)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-86)) | The record says for each decision which rule decided it, with its values and its source. Of a workflow that says that it decides about a person, the Console shows all of it on one page to print, with how to ask for a review. | The program, always | Decisions of rules |
| **A fault does no harm** ([Article 15(4)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-15)) | A step that fails is tried again. An action that may have happened already is looked for before it is sent again, so nothing is paid twice. | The program, always | Faults, and what followed |
| **Orders in a text do nothing** ([Article 15(5)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-15)) | When a text looks as if it gives an agent orders, openly or hidden, the next change of the case waits for a person. | The content rules that it adds | Texts in which something was found |
| **Somebody hears of what goes wrong** ([Article 26(5)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-26)) | Threats and signs that somebody may harm themselves wait for a person. Nothing with hate, threats or sexual content goes out. | The content rules that it adds | Texts in which something was found |
| **Groups of people are treated alike** ([Article 10(2)(f) and (g)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-10)) | A test of the project runs the same cases with other names, ages and addresses, and compares the results. *Do the projects without such a test decide nothing about people?* | The tests of each project | None: nothing happens in a Runtime for it |
<!-- end -->

#### GDPR

Regulation (EU) 2016/679.

<!-- set: gdpr -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **No model reads more than it needs** ([Article 5(1)(c)](https://eur-lex.europa.eu/eli/reg/2016/679/art_5/oj)) | Names, addresses, dates of birth, contact data and numbers of documents and accounts are hidden from every model. It reads a sign such as [email 1] in their place. | The content rules that it adds | Texts in which something was found |
| **What leaves is looked at** ([Article 5(1)(f)](https://eur-lex.europa.eu/eli/reg/2016/679/art_5/oj)) | The number of a passport, an identity card, a tax record or a health insurance leaves only when a person says so. A password or a key never leaves. | The content rules that it adds | Texts in which something was found, Approvals of people |
| **Sensitive data has a reason** ([Article 9(1) and (2)](https://eur-lex.europa.eu/eli/reg/2016/679/art_9/oj)) | Nexgile cannot know what your cases are about. *Do your agents work with such data only where Article 9(2) allows it?* | A person answers | None: nothing happens in a Runtime for it |
| **No machine decides alone about people** ([Article 22(1) and (3)](https://eur-lex.europa.eu/eli/reg/2016/679/art_22/oj)) | An approval in a workflow makes a person decide. The record says who it was, and which rule stood behind it. For somebody who stands in the list “Who has said no to agents” of an area, a person is asked before each action about them. *Does a person decide wherever a decision has legal or similar effects for somebody?* | A person answers | Approvals of people, Decisions of rules |
| **There is a contract with everybody who helps** ([Article 28(3)](https://eur-lex.europa.eu/eli/reg/2016/679/art_28/oj)) | The provider of a model is one of them, and so is each connected system that somebody else runs. *Do you have such a contract with the provider of every model and with whoever runs a connected system?* | A person answers | None: nothing happens in a Runtime for it |
| **People get what is kept about them** ([Article 15(1) and (3)](https://eur-lex.europa.eu/eli/reg/2016/679/art_15/oj)) | Whoever runs the Runtime finds every case with a name, an address or a number of the person with the command “record find”, and saves a copy of each with “record export”. | The program, always | What each run did |
| **People are deleted when they ask** ([Article 17(1)](https://eur-lex.europa.eu/eli/reg/2016/679/art_17/oj)) | The personal data of a case is deleted everywhere: in the runs, in the files and in what an agent remembers. The record keeps that it happened, without the data. | The program, always | People whose data was deleted |
| **Nothing is kept for ever** ([Article 5(1)(e)](https://eur-lex.europa.eu/eli/reg/2016/679/art_5/oj)) | Each area says after how many days its record is deleted. | Each area says for how many days its record stays | Signed lists over the record |
| **You can prove it** ([Article 5(2)](https://eur-lex.europa.eu/eli/reg/2016/679/art_5/oj)) | Every approval, every release and every rule has a name and a time. The record is signed each hour, so nobody can change it unseen. | The program, always | Approvals of people, Releases that came into use, Signed lists over the record |
<!-- end -->

#### HIPAA

45 CFR Part 164.

<!-- set: hipaa -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **No model reads who the patient is** ([§ 164.514(b)(2)(i)](https://www.ecfr.gov/current/title-45/section-164.514)) | All of these kinds that stand in a text are hidden from every model, such as names, addresses, dates of birth and the number of a health plan. Nexgile does not look into the pictures of a file. | The content rules that it adds | Texts in which something was found |
| **No more leaves than necessary** ([§ 164.502(b)](https://www.ecfr.gov/current/title-45/section-164.502)) | A Social Security number, the number of a health plan or a date of birth leaves only when a person says so. A password or a key never leaves. | The content rules that it adds | Texts in which something was found, Approvals of people |
| **Everything is recorded** ([§ 164.312(b)](https://www.ecfr.gov/current/title-45/section-164.312)) | Each step of each run stands in the record, with who asked for it. Nobody can switch it off. | The program, always | What each run did, Signed lists over the record |
| **Somebody looks at the record** ([§ 164.308(a)(1)(ii)(D)](https://www.ecfr.gov/current/title-45/section-164.308)) | The Console shows the record of each area, and says when something in it is wrong. *Does somebody look at the record of each area regularly?* | A person answers | Signed lists over the record |
| **Everybody has a name of their own** ([§ 164.312(a)(2)(i) and (d)](https://www.ecfr.gov/current/title-45/section-164.312)) | People sign in with the service of your company. Each yes, each no and each answer stands in the record with the person. | The program, always | Approvals of people, Answers of people |
| **Only those who need it get in** ([§ 164.308(a)(4)(i)](https://www.ecfr.gov/current/title-45/section-164.308)) | A role belongs to one area. Whoever has none there sees no case, no file and no count of it. | The program, always | Roles given and taken |
| **Nobody changes the record unseen** ([§ 164.312(c)(1)](https://www.ecfr.gov/current/title-45/section-164.312)) | The events of a run are chained to each other, and the end of each chain is signed every hour. | The program, always | Signed lists over the record |
| **Everything travels encrypted** ([§ 164.312(e)(1)](https://www.ecfr.gov/current/title-45/section-164.312)) | Nexgile speaks HTTPS with models and systems. What stands in front of the Runtime, and the way to the database, belong to you. *Do the Runtime, its database and every connected system talk only over encrypted connections?* | A person answers | None: nothing happens in a Runtime for it |
| **There is a contract with everybody who helps** ([§ 164.308(b)(1) and (3)](https://www.ecfr.gov/current/title-45/section-164.308)) | The provider of a model is one of them when it reads health information. *Is there such a contract with the provider of every model, and with whoever runs the Runtime?* | A person answers | None: nothing happens in a Runtime for it |
| **Attacks are noticed** ([§ 164.308(a)(6)(ii)](https://www.ecfr.gov/current/title-45/section-164.308)) | When a text looks as if it gives an agent orders, the next change of the case waits for a person. | The content rules that it adds | Texts in which something was found |
| **The record stays for six years** ([§ 164.316(b)(2)(i)](https://www.ecfr.gov/current/title-45/section-164.316)) | Each area says for how many days its record stays: 2,192 or more, or for ever. | Each area says for how many days its record stays | Signed lists over the record |
<!-- end -->

#### Finance in the EU

Regulation (EU) 2022/2554 on digital operational resilience, its Delegated Regulation (EU) 2024/1774, and Directive (EU) 2023/2225 on credit for consumers.

<!-- set: finance -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **No model reads an account** ([DORA, Article 9(3)(c)](https://eur-lex.europa.eu/eli/reg/2022/2554/art_9/oj)) | The numbers of accounts and cards, tax numbers and passwords are hidden from every model. The number of a card leaves only when a person says so. | The content rules that it adds | Texts in which something was found, Approvals of people |
| **Everything is recorded, and nobody changes it** ([Regulation (EU) 2024/1774, Article 12(1) and (2)](https://eur-lex.europa.eu/eli/reg_del/2024/1774/art_12/oj)) | Each step of each run stands in the record. The end of each chain is signed every hour. | The program, always | What each run did, Signed lists over the record |
| **What is unusual is noticed** ([DORA, Article 10(1)](https://eur-lex.europa.eu/eli/reg/2022/2554/art_10/oj)) | When a text looks as if it gives an agent orders, the next change of the case waits for a person. | The content rules that it adds | Texts in which something was found |
| **Only those who need it get in** ([DORA, Article 9(4)(c)](https://eur-lex.europa.eu/eli/reg/2022/2554/art_9/oj)) | A role belongs to one area. Whoever has none there sees no case, no file and no count of it. | The program, always | Roles given and taken |
| **Every change is tested and approved** ([DORA, Article 9(4)(e)](https://eur-lex.europa.eu/eli/reg/2022/2554/art_9/oj)) | A new version of an agent comes into use only with its tests, a second person and a signature. It can go back in one press. | The program, always | Releases that came into use |
| **Incidents are handled** ([DORA, Article 17(1) and (2)](https://eur-lex.europa.eu/eli/reg/2022/2554/art_17/oj)) | The Console lists what goes wrong, and stops an agent at once. Reporting to an authority belongs to you. *Do your agents belong to the process with which you handle and report incidents?* | A person answers | Stops |
| **The providers stand in your register** ([DORA, Article 28(3)](https://eur-lex.europa.eu/eli/reg/2022/2554/art_28/oj)) | The provider of each model and each connected system belongs into it. *Does your register name the provider of every model that your agents use?* | A person answers | None: nothing happens in a Runtime for it |
| **You can leave a provider** ([DORA, Article 28(8)](https://eur-lex.europa.eu/eli/reg/2022/2554/art_28/oj)) | An agent names a role such as “main”, and each area says which model it is. Another provider is a change of the settings, and the tests show whether it holds. *Have you tried your agents with the model of a second provider?* | A person answers | None: nothing happens in a Runtime for it |
| **A person looks at a refused credit** ([Directive (EU) 2023/2225, Article 18(8)](https://eur-lex.europa.eu/eli/dir/2023/2225/art_18/oj)) | The record says which rule decided and with which values. An approval in the workflow makes a person decide. *Can a customer ask a person to look at the assessment again, and do they learn of this right?* | A person answers | Approvals of people, Decisions of rules |
| **Groups of people are treated alike** ([Directive (EU) 2023/2225, Article 6](https://eur-lex.europa.eu/eli/dir/2023/2225/art_6/oj)) | A test of the project runs the same cases with other names, ages and addresses, and compares the results. *Do the projects without such a test decide nothing about people?* | The tests of each project | None: nothing happens in a Runtime for it |
<!-- end -->

#### Fair treatment

No law by itself. Article 10 of the EU AI Act and Article 21 of the Charter of Fundamental Rights stand behind it.

<!-- set: fair -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **Groups of people are treated alike** ([Charter, Article 21(1)](https://eur-lex.europa.eu/eli/treaty/char_2012/oj)) | A test of the project runs the same cases with other names, ages and addresses, and compares the results. The groups are made up: nobody asks for the group of a real person, or guesses it. *Do the projects without such a test decide nothing about people?* | The tests of each project | None: nothing happens in a Runtime for it |
| **No sentence judges a group** ([Charter, Article 1 and Article 21(1)](https://eur-lex.europa.eu/eli/treaty/char_2012/oj)) | What an agent wants to send is looked at. Hate is refused. A sentence that says something about a person only because of their group is noted, when the area has a model that judges. | The content rules that it adds | Texts in which something was found |
| **Somebody looks at the differences** ([Charter, Article 21(1)](https://eur-lex.europa.eu/eli/treaty/char_2012/oj)) | The page Tests shows the cases in which two groups were treated differently. *Does somebody look at these cases, and at the notes, before a new version comes into use?* | A person answers | None: nothing happens in a Runtime for it |
<!-- end -->

## At the server

Everything that a set adds stands in the signed file of the version, written out. A Runtime needs no list of sets and no newer program for it: it holds what the file says, with the same
[checks](content-checks.md), limits, approvals and record as before. The head of the file names the sets and their editions, for whoever reads it.

## Where it is in the code

| Part | Where |
| --- | --- |
| The sets, what holds with them, and how it stands with a rule | `packages/agent-spec/src/content-rules/sets` |
| Whether a rule held in a time | `period.ts` in the same folder |
| What a Runtime counts | `readProofs` in `packages/agent-runtime/src/store/studio.ts`, and `store/proofs.ts` for each day and for exceptions, sent by `src/studio-link` |
| The numbers of the settings | `facts.ts` of the sets, `apps/agent-runtime/src/area-proofs.ts`, `packages/agent-runtime/src/studio-link/proofs.ts` |
| The evidence of an area | `packages/agent-runtime/src/evidence`, `apps/agent-runtime/src/routes/evidence.ts`, `apps/agent-console/src/evidence` |
| The answers, the routes and the reports | `apps/platform-api/src/studio/content-rules`: `read-written.ts`, `rule-sets.ts`, `sets-report.ts`, `sets-report-pdf.ts`, and `period*.ts` for a time |
| Requests of people | `requests.ts` of the sets, `packages/agent-runtime/src/person-requests`, `apps/agent-console/src/requests` |
| The pages | `apps/web/src/studio/content-rules`: `LawsPage.tsx`, `SetPage.tsx`, `RuleParts.tsx`, `TimeReportPage.tsx` |

A new rule needs its place in the law with the address of the law's own page, a kind of proof, and a test that is there: a test of the sets fails without one of them. What several standards ask for is written once,
in `abilities.ts`, and each set names it with its own points. A set for a standard also has every other point of it, with who does it, in its own file. A new number of a setting goes into `facts.ts`, with a value in every Runtime. After a change, raise the
`edition` of the set and run `cd packages/agent-spec && bun run docs`, which writes the tables above and those of the [points](points-of-standards.md).
