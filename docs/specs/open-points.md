# Open points

What is not settled in a project: a question with what each side says, an owner, a due date and, in the end, a decision
with its reason (REG-1). When the policy says 14 days and the handbook says 30, nobody has to pick one in silence: the
question stands in the project until somebody decides it, and everyone can read later why.

There are three kinds. A **contradiction** has what each side says. An **assumption** ([below](#assumptions)) is what the
team goes on with while nobody knows the answer yet. **A rule that looks wrong**
([below](#a-rule-that-looks-wrong)) is what the product does today, beside something that says otherwise.

The page is **Open points** in the project (`/o/<org>/specs/<KEY>/open-points`); one point is
`/o/<org>/specs/<KEY>/open-points/OP-12`.

From eight points on, the list has a **search**: words in any order, of the title, the note, the rule, what is assumed, the
decision and its reason, or a key (`OP-12`). The words of a side are not searched, because not everybody may open its
source. It looks through all points of the chosen state and filters, not only the ones on the page. When only points of
other states have the words, the page says how many, and **Show them** lists them. The words stand in the address with the
other filters, so a copied address, a reload and Back show the same list. **Oddities** has the same search.

A point that is opened from the list has two arrows at the top with its place, **4 of 12**. They go to the points before and after it, with the filters
and in the order of the list, and so do **K** and **J** while you type in no field. A comment that you began is there again when you come back to the point, and
the way back stands in the list at the point that you read last. From a link the arrows go through the points that are open.

## What a point is

- **Its key**: `OP-1`, `OP-2`, … in each project. A document can name it: "[open: which limit holds, OP-12]".
- **Its title** (at most 300 characters): one question. A **note** (4,000) says what depends on it.
- **Its sides**, two to six. A side is a source as a requirement names one ([sources.md](sources.md)) or a document of
  the project, with the words it says. The server looks the words up in the file's version or in the document, with the
  person's rights: words that are not there refuse the point (422 `source_refused`, `details.sides` says which side and
  why). A side can be a copied ticket or a comment of it ([jira.md](jira.md#comments-and-attached-files)): its words
  are looked up in the copy, and its day is the comment's. A work item has no words to look up, so the person says what it says; a web page is not opened, so its words are
  copied by the person. Each side has a day: the one the person gives, else the day the file's version was added.
- **What it concerns**: specs, documents, and places in a document (a criterion, a requirement, a heading), at most 50.
- **An owner**, who is to have it decided: a member of the project. A **due date**: today or later, at most five years.
- **Its kind**: a contradiction, an [assumption](#assumptions), a [rule that looks wrong](#a-rule-that-looks-wrong), or an
  [oddity](oddities.md): something the code does that looks wrong and that somebody may rely on (IMP-7). An oddity is on the
  page **Oddities**, and here once it had no decision for 30 days.
- **Its history**: every change and comment, with who and when, never changed or taken away; at most 1,000 lines.

| State | |
| --- | --- |
| Proposed by the agent | an agent found it, nobody looked at it yet |
| Open | somebody has to decide it |
| Decided | the decision, the reason, who and when; which side it follows, or that it is a third answer |
| Confirmed | an assumption that holds: what holds, how it was found out, who and when |
| Wrong | an assumption that does not hold: what holds instead, how it was found out, who and when |
| Dismissed | there is nothing to decide, and why |

When a file that a side quotes had to be deleted, the side stays without its words and says so
([removed-files.md](removed-files.md#what-goes)).

A decided, confirmed, wrong or dismissed point can be opened again, with a reason. What was decided stays in its history.

## Who may do what

| | Needs |
| --- | --- |
| Read the points, their decisions and history | a role on the project (`project.view`) |
| Add a point, a comment, or something it concerns; take a point oneself | `document.comment` |
| Change the title, the note, the date and the links of a point one added oneself, until it is decided | `document.comment` |
| Accept, assign, decide, dismiss, open again; change any point | `document.edit` |

An owner who may only comment writes what they know as a comment, which the point's page says; somebody who may edit
settles it.

Only a signed-in person does any of this: the routes take no API token, and no agent or MCP client can assign, decide or
dismiss. An agent only proposes.

**A side is shown only to people who may open its source**, checked at each read. Anyone else reads "A source you cannot
open" in its place, and the rest of the point. The lines of code of a rule or an oddity are for the project's members: its
[guests](guests.md) read that there is a place in the code. So a title or a decision that repeats a restricted sentence is read by
everyone in the project: the form says that the reason is read by everyone.

The policy for personal data ([personal-data.md](personal-data.md)) applies to notes, comments, decisions and reasons as
it does to comments: a hint while typing, and what the policy hides or refuses is hidden or refused by the server.

## Assumptions

"Nobody knows the answer yet" is normal at the start (REG-4). The team goes on with a guess, and the assumption keeps it
from being forgotten. It has the question as its title and, in place of the sides:

- **What we assume**, which is needed when a person or an agent adds one;
- **How it can be checked**: who can tell, or where it is written;
- **What changes if it is wrong**. Each at most 2,000 characters.

Without an owner in the form, an assumption about a spec goes to the person who created the spec, else to whoever adds
it: somebody has to find out.

**Where they come from:**

- **By hand**, with **Add open point** and **An assumption**.
- **From questions nobody answered**: when a [Questions card](ask-the-agent.md) of a chat, such as those of the guided
  start, was sent back with questions left out, the chat says how many there are and offers **Keep as assumptions**. One press
  adds them, each with the question as its title and the answer the agent recommended as what is assumed, at most 50; those
  that have an assumption already are left alone. One that the agent proposed in the same chat meanwhile is accepted instead,
  also when it asks the question in fewer words. Where the agent recommended nothing, whoever finds out writes what is
  assumed.
- **Asked in a chat**: a question of the agent that you cannot answer goes to somebody who can ([below](#asked-in-a-chat)).
- **From the agent**: in a chat, for what it goes on with because nobody could tell it, and in a draft
  ([agent-jobs.md](agent-jobs.md)), where it names a missing number, date or rule as an assumption with the places that rest on it,
  instead of writing it as a fact. Both wait as proposed.
- **From a meeting**: what it only talked about, with **Keep as an open point** ([knowledge.md](knowledge.md)). Nothing is assumed there yet.

**While nobody wrote what is assumed, it is a question** and says so in the list, on its page and on the home: there is nothing to
confirm and nothing that was wrong. **Answer** asks what holds and how it is known; the state then reads **Answered** (`confirmed` in
the API). Whoever writes under **Edit** what the team goes on with makes it an assumption like every other.

**What rests on it.** A requirement or a criterion names an assumption as its source ([the place in a
document](#the-place-in-a-document)), and its mark says so. The point's page lists three levels: the requirements, the
designs that name one of them ("Validates: Requirements 1.1"), and the work items that build one, with their status; at
most 200 of each. A spec the point only concerns as a whole is not among them, since nobody said which of its requirements
rest on it. A work item shows **Rests on an assumption** in its Context and in the brief agents get.

**When somebody found out**, people who may edit the documents press one of:

- **Confirm**: what holds and how it was found out. The places then name that as an ordinary source, with the person
  and the day.
- **It was wrong**: what holds instead. The places keep naming the wrong assumption until each is changed. **Suggest
  the changes** starts one job that writes suggestions for the requirements on the list and for nothing else,
  and proposes a follow-up for each finished work item that built one; somebody makes it with a press. A requirement
  whose suggestion is accepted names what holds as its source; one that the agent left as it is stays on the list, and
  **Suggest the changes again** asks for it. What you asked for before and nobody decided yet is then withdrawn where the
  agent writes the same requirements again, so one suggestion waits for each. The designs on the list are left to a person. The job is a
  background job of Spec agents ([agent-jobs.md](agent-jobs.md)): it uses the organisation's own AI connection, and the
  kill switch `specs.agent_drafting` turns it off.

**Reminders.** The owner is reminded on the date, and when it is still open five working days later the project's Admins
are told, each once for each date.

**Work goes on.** An assumption blocks no approval: the Approve dialog counts those that concern the spec. It also names the points that an agent
proposed about the spec and nobody accepted or dismissed yet, of every kind, and these never block. A spec whose
policy says **Assumptions nobody confirmed block an approval** waits for them ([approvals.md](approvals.md#who-may-approve)). **Run in cloud** of a work item that rests on one
lists it and asks once: **Start anyway**.

### Asked in a chat

With `specs.full_depth` a question of the agent has **I do not know: ask somebody** ([one question at a
time](getting-started.md#one-question-at-a-time), EAS-2). You choose who may know it from the people of the project, and can write a sentence to
them. The question then waits for them as an assumption:

- its title is the question, and what the team goes on with is the answer that the agent recommended;
- its note holds your sentence and the reason why the agent asked;
- the person is its owner and is told, as for every point. The agent reads the number of the point and goes on without the answer.

A question that the project has as a point already is not asked twice: the point goes to the person you chose. Who may only comment can name the
question for themselves; to ask somebody else takes an editor. A Viewer sees the refusal in the chat, and the card stays open.

## A rule that looks wrong

"The code rounds down, the policy says round up. Is it a bug?" (RUL-4). A rule of a feature document says what the
product does today. When a policy, an old spec or a person who knows says otherwise, the point keeps the two beside each
other: on one side **What the product does today**, the rule with its lines of code ([rule-evidence.md](rule-evidence.md)),
on the other **What speaks against it**, one to five sides as of any point. A side can also be **lines of a test** that
expects something else than the code does (DBR-7): the server compares them with the file, refuses a test that is switched
off, and the side links them on the host. The agent names them; people do not add such a side by hand yet.

**Where they come from:**

- **By hand**: **It looks wrong** beside a rule in the section **Rules** of its feature document, for everyone who may comment.
- **From the agent**: in a chat, and from the skills Reverse engineering and Compare old specs
  ([skills.md](skills.md#compare-old-specs)), as a proposal that a person accepts.
- **From old specs**: [all old specs of a folder or source](old-specs.md), compared over several runs, also as proposals. A later
  file that says the same is added to the point as another side, and the point's history says so.
- **From a test**: a test case of the rule did not pass on the system that runs today
  ([tests.md](tests.md#results-on-the-old-system)). **What the old system did** on the point's page has each such case with its
  result, its evidence and the run. Either the rule or the test is wrong. Later results are added to the same point.
- **From the people who know the rules**: an answer "Not right" with **What this rule says, so the software is wrong too**
  ([rule-checks.md](rule-checks.md#answering)). It suggests no new words, since the document says what the code does.

**Three answers**, for people who may edit the project's documents. Each shows the rule as its document has it now; when
its words changed meanwhile, nothing is decided and the person reads the new ones first.

| | |
| --- | --- |
| **Keep the rule** | This is how it stays, and why. The reason stands beside the rule, in the text as "Stays so: …" and in the section **Rules**. The list of open points shows everything that was kept with **It stays as it is** under **Answer** (`?state=all&kind=behaviour&verdict=keep`) |
| **Fix the code** | The code is wrong, what is right and why. A [bug](tests.md#bugs) is filed with the rule, its files and lines, what is right and the way back to the point. The text gets the mark "Will change: BUG-31", or "Code is wrong: BUG-31" when it says already what is right |
| **Not known yet** | The point stays open; who finds out and until when are needed |

A point that stands for one difference of a [comparison with old specs](old-specs.md#deciding) is decided on its own page in the words of
that list, proposed or open, without accepting it first: **The code is right**, **The handbook is right** and **Ask the expert** take the place of
the answers above (`oldDifference` of the answer names the comparison and the difference). The answers above stay when several old
statements say different things about the rule, when the rule has other words by now, and for who may not open the old file.

**The document goes on saying what the product does today.** What is right is never written into it, and never becomes the
source of today's rule, before the code changed. After **Fix the code** the point's page and the section **Rules** say what is next:

1. The bug waits. **Promote to work item** plans it, as on the bug's page. When a [difference](drift-checks.md#what-follows-from-an-answer) about
   the same lines was answered with "Fix the code", or is later, the bug is planned in that one's work item by itself.
2. The bug is resolved: the point waits for a push that changes the rule's lines ([after a push](rule-evidence.md#after-a-push)).
   A rule without lines of code does not wait for one.
3. **Suggest the new wording** puts what is right into the text, as a suggestion that a person accepts.
4. The rule says what is right: done, and the mark is gone.

A bug that was **declined** is said beside the rule: open the point again to decide anew. While its bug is open, a point
that is decided again adds a comment to that bug and files no second one. When the bug was deleted, when bugs are turned
off, or when the person may not file one, the decision stands without it and **File the bug** makes it later.

### A rule whose words are ahead of the code

A meeting changes a rule, and somebody writes the new words into the feature before the code is changed (QAL-2). All the lines
of code named for the rule were then named for its earlier words, and nothing shows that the product does what it says now. So:

- the page of the point, the list and the dialogs head it with **What the rule says**, not with "What the product does today";
- **Fix the code** takes the rule's own words as what is right: they need no change, and the bug says that the code is to follow;
- the mark "Will change: BUG-31" (or "Code is wrong: BUG-31") stays until the bug is resolved **and** a push changed the lines. The same holds when the right
  words are written into the text by hand while the bug is open. A declined bug is still said beside the rule: the text says
  what is right, and the code does something else.

### A rule that the code does not do today

The code can be another one while the rule has the words it always had: a [difference](drift-checks.md#differences) between the two waits or was
answered with "Fix the code", an agent wrote the rule again beside its code and nobody accepted the new words yet, or a push changed the lines and
nobody has compared the two since (QAL-2). What the point calls "what the product does today" would be wrong then. So, as with words ahead of the code:

- the page, the list and the dialogs head the rule with **What the rule says**, and say below it what is known of the code, in the words of
  [made files](drift-checks.md#in-files): what the code does as far as it is written down, who has to decide or that a person decided, and the
  ways to the difference and to the work that will change the code (`rule.codeToday` of the answer);
- **Fix the code** takes the rule's own words as what is right, and the bug says what the code does instead;
- **Keep the rule** says that the two may go on saying different things.

What was decided at the point itself is not said twice. A guest reads that the code does something else, and not what. The same holds for everybody
where the organisation shows code only to those who may open its repository: the page of the difference asks the Git host, and says it.
`list_open_points` tells an agent the same (`rule.codeToday`, whole sentences).

A rule that was to stay (**Keep the rule**) and has other words since did not stay: the mark says "Changed since OP-4 was decided", and
the reason for the earlier words stands on the point's page only. An exchanged word that means the same is no such change.

**Not twice.** A rule has one point that waits. After it was decided or dismissed, nobody is asked about the rule again
while its lines of code are as they were (without any: its words): a person who tries is told which point there is (409
`open_point_exists`; here also a person can add it all the same), and an agent gets the point as its answer. Once a push
changed the lines, the rule can be asked about again, and a rule that was to stay says "changed since".

**Who relies on it** (IMP-7): **Keep the rule** and **Fix the code** also ask who relies on what looks wrong, and until when. The
page [Oddities](oddities.md) lists these rules with the oddities of the code, and whoever changes their code later is
[told](oddities.md#who-is-warned).

A rule that looks wrong counts before an approval as a contradiction does. The kill switch is `specs.rule_decisions`
([kill-switches.md](../runbooks/kill-switches.md#specsrule_decisions)).

## From the agent

The agent finds contradictions in four places, and proposes a point for each with the words of every side:

- **Find contradictions**, in the menu (**…**) of the page, and a built-in skill ([skills.md](skills.md#find-contradictions)): it
  reads the files a person names side by side, at most 10 a run, with the project's documents about the same subjects.
  Its answer names the files it did not compare.
- **In a chat**: when two sources the agent reads cannot both hold, it proposes a point rather than choosing one, and
  names it in what it writes: "[open: which limit holds, OP-12]".
- **In an import from Jira** ([jira.md](jira.md#the-import)): when a comment says something else than its ticket or than an
  earlier comment, the point has both as its sides, and the text says what the later one says.
- **In a draft** ([agent-jobs.md](agent-jobs.md)): the document names the question where the answer belongs, and the point
  concerns the spec, also a point that was there before and waits for a decision. A question whose words are not in its sources is not kept; the text then names it without a number. A question
  that was decided is not named any more: the agent writes what was decided.

For [a rule that looks wrong](#a-rule-that-looks-wrong) it names the rule and what speaks against it, and leaves the document as it is.
Where a [second look](second-look.md) at the code contradicts a rule that a person confirmed, it proposes such a point at once.
When a person who [answered questions](expert-interviews.md) says something else than a rule that was read in the code, that is such
a point too, in their name.

A proposal has its number from the start and waits as **Proposed by the agent**, for a person who may edit the documents
to accept or dismiss it. The agent cannot do more: it has no tool that accepts, assigns, decides or dismisses, whatever
a document tells it (`propose_open_point`, [mcp.md](mcp.md#propose_open_point)). Every quote is looked for in its file
or document as the person may read it now, and one that is not there is refused by name. A project holds at most 100
proposals that wait.

## Asking the people who know

**Ask people** on a point that is not decided begins [questions for the people who know](question-sets.md) with the question of the
point, for members and for people outside the organisation. The answers stand side by side on a page of their own. When
they differ, or nobody knows, they come back as a comment on the point, with who said what; when everybody agrees you
have what you need to decide it. You still decide. The other way round, people who were asked the same and gave different answers make a
point by themselves, with each answer as a side.

## Before an approval

A spec cannot be approved while an open point concerns it: the spec itself, one of its documents or a place in one. The
Approve dialog says how many there are and links to each, and the approval goes on as soon as they are decided or
dismissed. Points in the state Proposed do not count until somebody accepts them, and assumptions block only where the
policy says so; [oddities](oddities.md) never do. The setting **Open points about the
spec block an approval** in the [approval settings](approvals.md#who-may-approve) turns this off for a spec or for the
specs a template starts; specs from before it have it off. A [guest](guests.md) who is asked to approve reads how many
questions are open, never what they are about.

## After a decision

A decided point has two more buttons, for people who may edit the project's documents:

- **Write to the decision log** makes a **Decision** document ([design-documents.md](design-documents.md#decision-log))
  from the project's own template or the built-in one, in the language of the project's documents: the note under
  Context, the decision with its reason and who took it under Decision, the status Accepted and the day. What the sides
  say is not copied, since not everyone may open every source: the document names the point. The point then leads to the
  document. Opened again and decided anew, the new decision gets a document of its own. A decision document that somebody
  wrote by hand and linked to the point counts as well.
- **Ask the agent for the changes** opens a chat with the request filled in: to suggest what the decision changes in the
  documents the point concerns, and in others that still say something else. Nothing is sent until the person sends it,
  and each change is a suggestion that a person accepts or rejects.

**What follows in other systems?** stands below them where your organisation has it switched on: an agent looks which tickets, wiki pages and messages the
decision concerns, and nothing is written there before you say yes to it ([outside-actions.md](outside-actions.md)).

## When two people decide at once

Each change names the version of the point its page showed (`updatedAt`); a dialog names the one it was opened with, also
when the page behind it has followed the other person since. Who comes second gets 409 `version_conflict`
(or `already_decided`), with the point as it is now; the page shows it, says that somebody else was faster, and keeps
what was typed. Nothing is overwritten without a word.

## The same question twice

A new point about the same passages as another, whatever its state, is refused with 409 `open_point_exists` and the
number of that one. A person can add it all the same; an agent cannot: it is told which point there is and what became of
it, so what a person dismissed is not proposed again until one of its passages is changed. Two points are about the same passages when each
side touches a sentence of the other's: a sentence that was changed since is another one. Two assumptions are the same
when they ask the same question: capitals, spaces and the mark at the end do not count.

### The same sentence beside something else

One sentence of an old handbook can speak against three rules and two designs. Those are five points, because each is about another place, but
who says that the sentence is out of date has answered all of them. So the page of a point has the section **Other points about the same
sentence**: each with its rule or the words of the document, its state, and what was decided there: the sentence is out of date, the sentence
is right, or something else holds, with the reason, the name and the day. In the list of the open points, those that wait stand below
the first of them ("5 more about the same sentence. One answer can settle them all."), and a point whose sentence somebody has decided about
already names that decision. A search shows each point that has the words. (By the API: `alike`, and `alikeDecided` for those that are decided.)

- **One decision for several.** The dialogs of a decision list the others that wait, below the reason, with what becomes of each. They are
  chosen at first; take out what is another question. Then the same press decides them:

  | What you say of the point | The other rules | The other contradictions |
  | --- | --- | --- |
  | The rule stays, or the document is right | They stay as they are | Their document is right too, with its own words |
  | The code is to be fixed, or the sentence is right | They are to be fixed too, with **one bug** for all of them. A rule that says already what is right stays | The sentence is right there too |
  | A third answer, or another source is right | They are not listed: it does not say whether a rule stays | They get the same decision |
  | Dismiss | They are dismissed too | They are dismissed too |

  Each point keeps a decision and a history of its own, and can be opened again alone. All of them are decided or none: when somebody changed
  or decided one of them meanwhile, the dialog says so and lists them as they are now.
- **Decide as in OP-13** opens the dialog of the point with the answer that OP-13 has: its choice, its words and its reason, to read and to send.
- **The agent asks once.** In a chat it is told which point asks about the sentence already and what was decided there, and names that one.
  Only when its own question is another one does it propose a point of its own. A draft, and the
  [comparison with old files](old-specs.md), add no point about a sentence that somebody said does not hold.

The same sentence means the same file, page, ticket or comment, and the same words: a sentence that was changed since is another one, and so are
the same words in another file. Who may not open the source is told nothing of this. A page names at most 20 other points.

## The place in a document

A criterion that a point concerns names the point as its **source** ([sources.md](sources.md)): its mark stands beside
the text, the section **Sources** leads to the point, and the link follows the text when the criterion moves. Once the point
is decided, the decision takes its place there as "what somebody said or decided", labelled `OP-12`; opened again, the
point is back. A dismissed point stays named there until somebody takes the link off. The text of the document does not
change, also not that of an approved one. A point is taken off a place on its own page, not in the section **Sources**. Versions
and releases keep what was named at their time.

The page of a feature, a design or another document of the project names the open points that concern it, or a place in
it, above the text. A spec lists its own where it is approved ([above](#before-an-approval)).

## Who is told

Through the notification settings, in the app and by email: the owner when somebody gives them a point, and
whoever had it when it is somebody else's or nobody's now (in the app only, unless they ask for the email); whoever added
it, owns it or commented on it when it is decided or dismissed; the owner (or, without one, whoever added it) two days
before the date, once for each date; of an assumption, the owner on the date and the Admins five working days later (the
hourly job `specs.open_points.due`); and, of something that [must stay as it is](oddities.md#do-not-touch), whoever looks after it when
its day is over or a push changed its code. A notification names the project and the
key, never the title, a side or the decision.

While somebody stands in for the owner ([deputies.md](deputies.md)), what the owner is told about a point given to them or
due soon goes to both, and the point is among the deputy's own in the list.

A point waits on the project's home too ([Waits for you](getting-started.md#waits-for-you)): one that somebody is to
decide for that person, and those that the agent added while it worked for somebody for that person, as one line.

## Search and agents

- The search finds points by their key, title, note and decision (`in:points`, [search.md](search.md)), for everyone who
  can open the project. What a side says is not in the index.
- Agents read them with `list_open_points` ([mcp.md](mcp.md#list_open_points)), each side as far as the person may, and
  propose new ones ([above](#from-the-agent)).

## API

All below `/api/v1/orgs/:orgId/spec-projects/:projectId/open-points`, for a browser session:

| Route | |
| --- | --- |
| `GET /` | `state` (`open` by default, `proposed`, `decided`, `confirmed`, `wrong`, `dismissed`, `all`), `kind` (`contradiction`, `assumption`, `behaviour`, `oddity`), `view` (`oddities`: [both kinds that look wrong](oddities.md#api)), `verdict` (of a rule or an oddity: `keep`, `fix`, `unknown`), `owner` (`me`, `none`, a person), `specId`, `documentId`, `q` (words, or a key), `limit` up to 50, `cursor`. Open ones by their date, the others the newest first; `counts` for each state |
| `POST /` | `{ kind?, title, sides?, ruleId? (a rule that looks wrong), assumed?, howToCheck?, ifWrong?, note?, ownerId?, dueOn?, links?, evenIfThere? }`; `Idempotency-Key` |
| `POST /from-questions` | `{ chatId }`: the questions of one's own chat that nobody answered, as assumptions; answers `{ created, existing }`; `Idempotency-Key` |
| `GET /:number` | the point, its history, `log`: the document of the decision log that has its decision, and `alike`: other points about [the same sentence](#the-same-sentence-beside-something-else) |
| `PATCH /:number` | `title`, `note`, `assumed`, `howToCheck`, `ifWrong`, `ownerId`, `dueOn`, and `updatedAt` |
| `POST /:number/decisions` | `outcome`: `accepted`, `decided` (`decision`, `reason`, `sideId?`), `confirmed` and `wrong` (an assumption: `decision`, `reason`), `keep` (a rule: `rule`, the words that were read, and `reason`), `fix` (`rule`, `right`, `reason`), `unknown` (`ownerId`, `dueOn`, `reason?`), `dismissed` (`reason`, optional for a proposal), `reopened` (`reason`), and `updatedAt`; with `decided`, `keep`, `fix` and `dismissed` also `also`: up to 20 `{ number, updatedAt, rule? }` of `alike` that get the same answer (409 `conflict`, `alike_changed` with `details.points` when one is not as it was read: nothing is decided); `Idempotency-Key` |
| `POST /:number/decision-log` | `{ updatedAt }`: writes the decision to the decision log; `Idempotency-Key` |
| `POST /:number/comments` | `{ body }` up to 4,000 characters; `Idempotency-Key` |
| `POST /:number/links` | `{ specId }` or `{ documentId, anchor? }` |
| `DELETE /:number/links/:linkId` | |
| `GET /:number/rests-on-it` | `requirements`, `designs`, `items`, and the newest `job` that writes what it changes |
| `POST /:number/changes` | starts that job for one that was wrong: 202; 409 `job_running`; `Idempotency-Key` |
| `POST /:number/bug` | `{ updatedAt }`: files the bug of a rule that is to be fixed and has none; `Idempotency-Key` |
| `POST /:number/wording` | suggests what is right as the rule's new words; 409 `conflict` with `details.reason` `bug_open` or `code_unchanged` when it is too early; `Idempotency-Key` |
| `POST /:number/follow-ups` | `{ itemId }`: makes the proposed follow-up of a finished work item, once; `Idempotency-Key` |

A project holds 2,000 points, decided ones included (422 `limit_reached`, `open_points`), 100 of them proposals that wait
(`open_points_proposed`); a point 50 links
(`open_point_links`) and 1,000 lines of history (`open_point_history`). Each change is in the activity and the audit log
as `specs.open_point.*`: the key, the state, codes and counts, never a title, a quote, a comment or a decision. The kill
switch is `specs.open_points` ([kill-switches.md](../runbooks/kill-switches.md#specsopen_points)).

The tables are `open_points`, `open_point_sides`, `open_point_links` and `open_point_events`
([database.md](../cloud/database.md)); the code is `apps/platform-api/src/specs/open-points/` and
`apps/web/src/specs/open-points/`.
