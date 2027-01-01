# Rules sent to the people who know

"400 rules were read out of the old system. Who says which of them are right?" An editor sends the rules of some
features to the people who know them, and each of them says of one rule after the other whether it is right (RUL-3). An
answer confirms the rule, or corrects it with a suggestion in the document.

What nobody has written down cannot be sent for a check. The agent asks a person about it: [expert-interviews.md](expert-interviews.md).

How far a rule can be relied on before anybody was asked: [read, concluded or
confirmed](rule-evidence.md#read-concluded-or-confirmed).

## Sending

Who may edit the project's documents sends rules: for each **feature** (an area) one to ten people, or one person for a
branch of the feature tree. By default these are the rules that were only concluded and those without evidence; the
rules that were read in the code can be added, or single rules be named.

- **People** can be asked who may suggest in the project's documents: a Commenter and above. For each feature up to three
  people are proposed who may know it: they answered or confirmed rules of it before, approved or reviewed a spec that
  changed it, or decided its suggestions. Whoever owns code that the feature links to counts as well
  ([code-owners.md](code-owners.md)), and comes before somebody who only accepted the suggestions, however many there were.
- **A confirmed rule is never sent** (it comes back only [when the software has changed](#when-the-software-has-changed)), and one that is confirmed meanwhile waits for nobody any more.
- **The same rule and person again adds nothing.** A person is asked once more only when the rule has other words since
  their answer, or when the confirmation was taken back.
- **Two people** can be asked to confirm a rule before it counts as confirmed (`needed`).
- At most 2,000 rules wait for one person, in all projects of the organisation together. A send that goes above that is
  refused as a whole and names who has how many.

**Send rules for checking** is on the page [Progress of the checks](#progress-of-the-checks), and **Send for checking** in
the section **Rules** of a feature, for that feature alone, where single rules can be left out. The dialog asks two things:
which rules, by how far they can be relied on, and who knows them. A person chosen at **All features**, or at a feature
with others under it, gets everything below that has no choice of its own; so 400 rules go to six people with six choices.
**Take the people who may know** fills in those who are proposed. The button says how many rules go to how many people.

Each person gets one notice for a send, whatever the number of rules, and a reminder after 5 and after 10 working days
while rules wait.

## Answering

The page **Rules to check** (`/specs/<project>/checks`) is for people who know the work and may never have seen Specs. The
notification leads there, the project's home has an entry under **Waits for you** with the number of rules that wait, and
the **Features** page a link.

- **One rule at a time**, in large letters, between the rule before it and the one after it, in the order of the features.
  Above it: how many are to go. If the rule was changed since it was sent, the page says what it was; if it was only
  concluded, it says why.
- **The code is hidden** until somebody asks for it with **Show the code**: the lines, the file's name, the commit.
- **Four buttons**, also the keys 1 to 4. A key works only while nobody types and no form is open, and not in the first
  0.3 seconds after a rule appeared, so that a key pressed twice is not an answer to the next rule. The checkbox below
  turns the keys off for this browser.
- **The next rule is there at once**, while the answer is stored. It is counted once the server has it; one that was not
  stored comes back with what the person wrote and the reason. Who closes the page before that is warned.
- **The place is kept by the server**: the queue is what is not answered yet, so a person goes on another day, on a phone,
  or on two devices at the same time.
- **Your answers** lists what the person said, with what became of each correction. Each can be changed.

A rule waits only for the person who was asked. Nobody else reads or answers in their place, the sender neither.

This queue has the rules that somebody **sent** to the person. The rules of a [sample](#drawing-a-sample) wait on the old system's page. The
queue therefore names each sample that has rules for the person, with how many it can give them now and the button **Grade them**, above its own
rules or in place of "Nothing waits for you".

| Answer | What becomes of it |
| --- | --- |
| **Right** | The rule is confirmed in the person's name, with the date, as if they had confirmed it in the section **Rules** |
| **Not right**, with what is right | A suggestion in their name on the words of the rule that differ. Once somebody who decides suggestions accepts it, the new wording is confirmed in the name of the person who wrote it. The rule's id stays |
| **Not right**, without it | The sender sees it. The rule is not confirmed |
| **I do not know** | The same |
| **Not my area** | With "Who knows?" the rule goes to that person, who sees who passed it on. Without it the sender sees that nobody has it |

- With "Not right" a person can say that **the code does it wrong too**. Then the document is right about what the product
  does, so the rule gets no suggestion: it becomes a [rule that looks wrong](open-points.md#a-rule-that-looks-wrong), with
  the answer beside the rule, and whoever may edit the documents decides whether the code is fixed. When the rule has such a
  point already, the answer is a comment on it. Without open points (`specs.open_points` or `specs.rule_decisions` off) the
  answer is a suggestion as before.
- **An answer is about words.** It names the rule's words that the person saw; when somebody changed them meanwhile,
  nothing is stored and the person reads the new ones first. Spaces and capital letters do not count.
- **The code beside a rule is that of now.** When a push changes the lines, or somebody changes the words, while the rule is on the screen, the page shows it
  within a few seconds, here and while a sample is graded, and a press in that moment does nothing.
- **An answer can be changed.** The newest one counts, the earlier ones stay in the history. A correction that still
  waits is withdrawn with it; one that was accepted is not undone.
- **A correction is a suggestion like any other** ([suggestions.md](suggestions.md)): the document's rights and limits
  apply, and it stands beside the text. When the document takes no more suggestions, or another one is on the same words,
  the answer is stored all the same, says so, and the sender finds the correct wording in it.

### When the software has changed

A rule that somebody confirmed comes back into their queue when the agent finds that the code does something else by now
([feature-rechecks.md](feature-rechecks.md#rules-that-people-confirmed), RUL-7). The page asks **The software has changed.
Which is right now?** and shows the words they confirmed, with the date, and what the agent reads in the code, with the
reason. The words that differ are marked in both. This also reaches people nobody ever sent the rule to: whoever confirmed it is asked.

| Answer | What becomes of it |
| --- | --- |
| **The new words are right** | The person stands behind the agent's suggestion. Once it is accepted, the new words are confirmed in their name |
| **The old words are right** | The rule stays confirmed. The agent's suggestion is rejected when the person may decide suggestions, else it waits for somebody who may |
| **I do not know**, **Not my area** | As for any other rule: it is not confirmed any more by this person, and can be passed on |
| **Neither: say what is right** | A suggestion in their name, as with "Not right" |

When the agent says that the rule is **gone** from the software, "The new words are right" says that it does not hold any
more. As soon as somebody decides the suggestion, the rule waits for nobody. Nothing is confirmed or changed until then: a
rule a person confirmed is changed by a person's decision only.

### When people contradict each other

One says a rule is right and another that it is not, or two say different things are right: the rule is not confirmed, and
the project gets an [open point](open-points.md) with each wording as a side and who said what in the note. The person who
sent the rule owns it. A rule has one such point at a time, and none is added for the same answers after it was
decided.

## Progress of the checks

Who may edit the project's documents sees at `/specs/<project>/checks/progress` how far everybody is, for all rules that
were sent or only for their own: how many rules are confirmed, how many answers are still to come, by person and by
feature. The numbers change while people answer.

**Needs you** lists what does not go on by itself: rules that need somebody else to answer, rules that are not right and no
correction of them waits in the document (nobody wrote what is right, it could not be suggested, or an open point asks whether the code is wrong), rules on which people disagree, and rules that wait for somebody who can no longer answer. Each leads to
its rules, with every answer, its date and the words it was about. A rule whose open point is decided or dismissed
needs nothing more: it leaves the list, and leads to the decision. An answer given after that brings it back.

## How sure can we be

An old system can hold thousands of rules, and nobody can read them all. So chance picks some, experts grade them, and the page says how
many of **all** rules are right: "94 % are right, between 90 % and 97 %" (OLD-5). It stands in the step **Experts** of an
[old system](old-systems.md).

**What the figure means.** Think of a large pot of soup: a few spoons tell how the whole pot tastes, as long as it was stirred well. The rules that
are graded are the spoons, and drawing them by chance is the stirring. The first number is the share of right rules. The two others say how far off it can be:
if you did the same a hundred times, the true share would lie between them about 95 times. More graded rules bring the two numbers closer together. That is why
the page never shows the first number alone, and none at all before 20 rules are graded.

**What it does not mean.** It says nothing about one single rule, and nothing about rules that nobody wrote down
([the second look](second-look.md) searches for those). It is about the rules of the day of the draw.

### Drawing a sample

Who may edit the project's documents presses **Draw a sample** and says two things:

- **The goal**: "97 % right, sure within 3 points". The dialog says at once how many rules that takes, for example 151 of 8,420, and that
  it takes more when many of them are not right.
- **Who grades**: up to 100 people who may suggest in the project's documents. Those who know the most of the rules are proposed. Guests are not asked.
  Each gets one notice. Nobody has to be chosen: experts without an account give their [verdicts in Excel](#verdicts-in-excel).

A sample takes the words that stand in the documents. When a [check against the code](rule-verdicts.md) found new words for some of the rules and nobody
accepted them yet, the dialog says for how many, with the way to them: experts would grade the old words. Drawing all the same is possible.

The server draws, and nobody can put a rule in or take one out. Every business rule that rests on the system's code can be drawn, whether or not
somebody confirmed it before. The draw follows from a number that is kept with the sample, the seed: the same seed and rules give the same sample.

- **Every area has its share**, by its number of rules. Small areas share theirs.
- **Where money moves, twice as many are drawn**, because a mistake costs more there. A rule counts as one about money when it names an amount or a word for it,
  such as premium, fee or refund. The figure takes this into account: it is about all rules, not about money first of all.
- **A sample is never changed.** A new draw is a new sample, and the earlier ones can still be read. One sample of a system is graded at a time; a new one
  ends the one before, after a question.

### Grading

**One rule at a time**: its words in large letters, the lines of code it was read in and what calls them, and what the old handbook says of it, with the
[kind of difference](old-specs.md#where-code-and-handbook-differ). Five buttons, also the keys 1 to 5:

| Answer | For the figure | What becomes of it |
| --- | --- | --- |
| **Right** | Right | The rule is confirmed in the person's name, as in the queue |
| **Partly, let me correct it** | Not right, and shown apart | A suggestion in the person's name on the words that differ |
| **Wrong** | Not right | Whoever sent rules or drew the sample sees it under **Progress of the checks** |
| **The handbook is right** | Not right | An [open point](open-points.md#a-rule-that-looks-wrong): the code does it wrong, and this is how it is meant |
| **I do not know** | Does not count | The rule goes to somebody else. When nobody knows it, the next rule of the draw takes its place |

- **An answer is about the words of the draw.** When a rule was changed since, the page says so and shows both. The answer counts for the sample, and
  nothing happens to the rule in its document. New words of a check that nobody accepted yet are shown too. Who may draw a sample also reads how many of the
  rules that are still to be graded were changed after the draw: a new sample asks about the words of today.
- **Rules that are corrected do not improve the figure.** It says how good the rules were when they were drawn. The next sample shows what the corrections did.
- **One rule in ten goes to a second expert**, and neither is told. The first answer counts. How often the two agree is shown: when they often do not,
  the rules are hard to judge, and the figure is worth less.
- **Whoever comes first gets the next rule.** A rule is kept for a person for 15 minutes. Who stops leaves the rest to the others, and an answer that comes later
  still counts.
- **An answer can be changed** as long as the sample is graded. The earlier one stays in the history.
- **Without a connection** the answer is kept in the browser and sent as soon as there is one.
- **A sample waits for its people** under [**Waits for you**](getting-started.md#waits-for-you) on the project's home, one line for each sample, with the number
  of rules that it can give them now, and of how many ("40 of the 61 rules of a sample"). The card of the rule says
  the same: "22 of 61 · 40 left for you". Not counted are the ones that they answered, that others answered already, or that another person has in front of them.
  The line goes when nothing is left for them or the sample has ended.

### Verdicts in Excel

The person who knows whether a rule of 1994 is right may not want another account. The sample goes to them as an Excel file, and their verdicts come back with
it (EAS-6). On the page of the experts, whoever may grade presses **Send as Excel**, and whoever may draw samples presses **Bring verdicts back**. The file goes
out by hand: the platform sends no email.

**The file** has two sheets. The first one says in five lines what to do and has a place for the name. The second one has a row for each rule, in the order in
which chance drew them:

| No. | Part | Rule | In our words | An example | The handbook says | Verdict | What is right instead | How sure | Remark | Filled in by |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Orders | REQ-ORD-012 | An order below 15 euros costs 2.50 euros more. | An order of 12 euros → 14.50 euros | "…" (handbook.pdf, page 14) | *Partly right* | It is 3 euros since March. | *Sure* | | |

- **Verdict** and **How sure** are lists to choose from. The verdicts are those of the page: Right, Partly right, Wrong, The handbook is right, I do not know.
- A column that would be empty for every rule is left out: an example is a test case with numbers that a person accepted for the rule, and the handbook is quoted
  for who may read it. When a source is restricted, whoever takes the file out is asked first, as before every download.
- The **lines of the program** are in it only when somebody ticks that. Nothing says what others answered.
- **On paper** the table is one page wide with the headings on each page, so a verdict can be written beside its rule. With the lines of the program or many other
  columns it goes on beside that page, with the number of the rule again.
- The headings and the lists are in English, German or French. **Only what nobody graded yet** leaves out the rules that have an answer.

**What to write to the expert.** For example:

> Dear Kim, we read these 60 rules in the old program, and you know how it is really done. Could you choose a verdict for each one in the yellow column? If you do
> not know one, say so, that helps too. You may stop in the middle: the rules are in an order made by chance, so every row counts. It takes about an hour. Please
> save the file and send it back to me.

**Bringing it back** changes nothing at first. The page shows how many verdicts can be taken over, where two people disagree, which rules have changed since, what was
not understood and what is still empty, and for each row what will happen. **Take over** does all of it, and one press takes all of it back.

- **Who said it.** Whoever brings the file says who filled it in, or the name stands on the first sheet, or beside each row when several people shared the
  file. The verdict is there in the expert's name, "brought by" the person who took it over, with the file as its source.
- **What a verdict does** is what the same answer on the page does: Right confirms the rule, Partly right with other words makes a suggestion, The handbook is right
  makes an open point. The figure is the same as if the answers had been given on the page. When two experts disagree about a rule, that is an open point too.
- **Rows are found by a hidden key and by the words of the rule.** Sorting, filtering, moved or added columns, missing rows and other programs change
  nothing. An Excel file and a CSV file can be read. A CSV file has only one sheet: open the sheet with the verdicts before you save. `.xls` and `.ods`
  files, a file with a password and a photo are refused with a sentence that says what to do.
- **What is not clear is asked, with its sheet and row**: a word that is on no list ("ok" is understood, "hmm" is not), two verdicts of one person for a rule,
  words of a rule that somebody changed, "Right" beside something else that is right. You say what it means, or leave the row out.
- **How sure somebody is, in their own words** ("80 %", "I asked Kim"), is not asked. It stands in the remark of the verdict, as they wrote it.
- **A rule that has other words by now** keeps the verdict as one about the old words: it counts for the figure, and nothing happens to the rule.
- **The same file twice** changes nothing the second time. A newer file of the same expert takes the place of what they said before.
- **After the sample has ended** the verdicts still go to the rules, but the figure stays as it was. A file of another sample is refused with the way to that sample.
- **Taking it back** puts every verdict, confirmation, suggestion and open point back to what it was, and the sample is open again if this file had finished it. What
  somebody decided meanwhile, such as an accepted suggestion, stays, and the page says how many. When a newer file of the same expert was taken over, its verdicts stay; the
  rows of it that only said the same again count for nothing by themselves.
- A file that was not taken over, or was taken back, can be deleted, with every name in it.

### When it is enough

After each 20 grades the page works out again how many are still needed: "About 60 more rules to grade, chosen by chance, most of them where money moves." With
many wrong rules it takes more, with few of them it takes no fewer than the goal asked for in the beginning. Once it is more than the dialog said, the page
says why: "It was to be about 40 rules. Now it is 61, because 6 of the graded ones are not right", or because others take the place of those that nobody knows.

The sample ends by itself with **Enough** when the range is as narrow as the goal asks, or when all rules are graded. The page then says how
the goal lies to it: reached, still possible, or missed. It does not stop earlier because things look good, or bad: whoever stops at a lucky moment is wrong
more often than the range admits.

By area the page shows a figure where 20 rules or all of the area are graded.

**What was graded** stands below the rule. Everybody sees their own answers there; who may draw a sample also sees what was **Not right**, where two people
disagree, and what nobody knows. Once the sample has ended, the list begins with what was not right.

**What is kept**: the seed, the drawn rules with their words, and every answer with its person and time, also those that were changed since. All of it goes with the project.

## Who is asked and no longer there

A rule that needs somebody else to answer is listed as such: everybody who was asked does not know, or said that it is not
their area, only one of the two people it needs said that it is right, or somebody changed the rule after they answered: send it
to them again, for an answer is about words. So
are rules that wait for somebody who left the project, may not suggest there any more, or whose account is gone. The
sender passes them on to somebody else, or takes them back. Passing on moves what waits; what a person answered stays
theirs, and who has a rule already is not asked twice.

When somebody leaves the organisation, the rules that wait for them are in the list of what they looked after:
[handover.md](handover.md).

## What is kept

Each answer with the words it is about, the person and the time. The project's activity and the audit log say that rules
were sent, answered, passed on or taken back, with numbers and never with a rule's words. Everything goes with its rule: a
feature that is deleted takes its checks along. An export to a repository has the confirmations ([rule-evidence.md](rule-evidence.md#in-a-repository)),
not who was asked; a copy of a project has neither.

Guests of a project are not asked.

## API

A person's browser session only: no agent, automation or API token sends or answers.

| Route | Needs | |
| --- | --- | --- |
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/rule-checks` | `document.edit` | the progress of what one sent (`by=me`) or anybody (`by=everyone`): by person, by feature, and what needs attention |
| `POST …/rule-checks` | `document.edit` | sends: `{ areas: [{ documentId, personIds, ruleIds? }], states, needed }`. The answer says how many are new, and how many were there |
| `GET …/rule-checks/areas` | `document.edit` | the features with their number of rules in each state, the people proposed for each, and everybody who can be asked |
| `GET …/rule-checks/rules` | `document.edit` | the rules behind a number, each with everybody's answers |
| `POST …/rule-checks/pass-on` | `document.edit` | `{ from, to, documentId? }`: what waits for `from` (null: accounts that are gone) waits for `to`, or for nobody (null) |
| `GET …/rule-checks/mine` | `project.view` | one's own rules that wait, in the order of the Features page, each with its neighbours (`first`: the check somebody reads, in front while it waits), and with `proposal` what the agent reads in the code now, and `samples` (up to 20): the samples that have a rule for the person, each with its old system and how many; `show=answered` has the answers |
| `PUT …/rule-checks/:checkId/answer` | `document.suggest` | `{ answer: right, text }`, `{ answer: wrong, text, right?, codeWrong? }`, `{ answer: unknown }` or `{ answer: not_mine, passTo? }` |

The samples of [How sure can we be](#how-sure-can-we-be), all below `/api/v1/orgs/:orgId/spec-projects/:projectId/rule-samples`:

| Route | Needs | |
| --- | --- | --- |
| `GET …?system=&sample=` | `document.read` | the samples of an old system, and one of them (the newest) with its figure. Who grades is named only to who may edit |
| `GET …/plan?system=&share=&within=` | `document.edit` | how many rules a goal takes, and for how many of all rules new words wait to be accepted (`toAccept`) |
| `POST …` | `document.edit` | draws: `{ systemId, goal: { share, within }, personIds, instead? }` |
| `PATCH …/:sampleId` | `document.edit` | `{ personIds }`, or `{ end: true }` |
| `POST …/:sampleId/next` | `document.suggest`, and asked to grade | the person's next rule, kept for them for 15 minutes |
| `POST …/:sampleId/rules/:ruleId/grade` | the same, and the rule was given to them | `{ answer: right \| wrong \| unknown }` or `{ answer: nearly \| handbook, right }`. The answer has the next rule |
| `GET …/:sampleId/rules?show=&cursor=&limit=` | `document.read` | what was graded: one's own (`mine`), or for who may edit `all`, `not_right`, `differ`, `unknown` |
| `GET …/:sampleId/workbook?rules=&code=&language=&acceptRestricted=` | `document.suggest` | the Excel file. `rules=open`: only those without an answer; `code=true`: with the lines of the program. 409 `confirmation_required` when it rests on restricted sources |
| `GET …/:sampleId/files` | `document.edit` | the files that came back, the newest first |
| `POST …/:sampleId/files?name=&expert=` | `document.edit` | brings a file (its bytes are the body, at most 10 MB and 5,000 rows) and answers what it would do. 400 with `details.reason` `empty`, `unreadable`, `picture`, `not_verdicts`, `no_verdict_column`, `old_excel`, `open_document`, `locked`, `too_large`, `too_many_rows` or `other_sample` (`details.sampleId`, `details.sample`) |
| `GET …/:sampleId/files/:fileId?show=&cursor=&limit=` | `document.edit` | the file and its rows: `take`, `differ`, `changed`, `problem`, `empty`, `changes`, `same`, `left_out` or `all` |
| `PATCH …/:sampleId/files/:fileId` | `document.edit` | `{ expert }`, and `{ rows: [{ id, answer?, leftOut? }] }` for what unclear rows mean |
| `POST …/:sampleId/files/:fileId/take` | `document.edit` | takes it over: `{ seen }`, the mark of what was looked at. 409 `file_changed` when it would do something else by now |
| `POST …/:sampleId/files/:fileId/back` | `document.edit` | takes it back |
| `DELETE …/:sampleId/files/:fileId` | `document.edit` | deletes a file that does not count (204) |

409 `conflict` with `details.reason` `no_rules`, `sample_open`, `sample_ended` or `rule_not_given`; of a file `file_changed`, `file_expert` (say who filled it in),
`file_nothing`, `file_state`, `file_busy` or `file_many` (200 files of one sample).

For the checks: 409 `conflict` with `details.reason` `reworded` when the rule has other words by now, `not_in_text` when its line is gone;
404 for a check of somebody else; 422 `limit_reached` (`rule_checks_waiting` with `details.people`, `rule_checks_send`).

## For developers

- Screens: `apps/web/src/specs/rule-checks/`. `queue.ts` is the queue without React and requests (what is counted when, what
  comes back, what a read may change), `useRuleQueue.ts` reads and sends, `model.ts` decides who gets which rules of a send,
  `keys.ts` has the keys. Tests: `__tests__/` there and `apps/web/e2e/specs/specs-rule-queue.e2e.ts`.
- Code: `apps/platform-api/src/specs/rule-checks/`. `store.ts` has the rows and their locks, `service.ts` sending, passing on
  and answering, `correction.ts` the suggestion, `settle.ts` what the answers mean together, `read.ts` the lists,
  `reminders.ts` the job `specs.rule_checks.remind`. Tables `rule_checks` and `rule_check_answers`
  ([database.md](../cloud/database.md)).
- Whether a rule is confirmed is stored in one place only, the rule (RUL-2): `settleRule` writes it there and takes back
  only what somebody who was asked had confirmed.
- Samples: `apps/platform-api/src/specs/rule-samples/`. `packages/spec-model/src/rule-samples.ts` has the draw and the figure (Wilson's range for 95 %,
  weighted by layer) without a database, and its test draws 1,000 samples to see how often the range holds the true share. `turn.ts` says who
  gets which rule and when it is enough, `store.ts` has the rows. The tables `rule_samples`, `rule_sample_layers`, `rule_sample_rules`,
  `rule_sample_people` and `rule_sample_grades` are described in [database.md](../cloud/database.md). Kill switch `specs.rule_samples`; without
  `specs.rule_checks` or `specs.rule_certainty` there are no samples either.
- Verdicts in Excel: `apps/platform-api/src/specs/rule-samples/verdict-files/`. `send.ts` writes the table, `read-file.ts` finds its columns and rows again,
  `place.ts` says which rule a row is about and what it says (both without a database), `look.ts` what it would do now, `files.ts` keeps, takes over and takes back,
  `effects.ts` does what the verdicts do at their rules, row by row, so that a server that stops goes on where it was (job `specs.verdict_files.finish`). The words of the
  file in each language are in `packages/spec-model/src/verdict-words.ts`. Tables `rule_sample_files` and `rule_sample_file_rows`; the file itself is not kept. There is
  no switch of its own: with `specs.rule_samples` off there is no file either.
- The kill switch is `specs.rule_checks` ([kill-switches.md](../runbooks/kill-switches.md#specsrule_checks)); the limits are
  in [limits.md](../cloud/limits.md).
