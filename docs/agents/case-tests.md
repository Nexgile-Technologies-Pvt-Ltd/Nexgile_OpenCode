# From a real case to a test

An agent has paid back an invoice of somebody else. The best test for that is this very case, and it is full of the data of real people, which may not leave the company. So the Runtime makes a test out of the case with made-up data in the place of people, one person looks through it and says what would have been right, a second person agrees, and only then does it go to [Studio](connect-studio.md) as a proposal (QUA-3, #2043).

It is a [test from a real case](tests.md#from-a-real-case): what the business systems answered stands in it as `recorded`, so it reaches no system and runs anywhere.

It needs the part `quality` in the [`features`](runtime.md) of the area, a Runtime that is [paired with Studio](connect-studio.md), and no `testsFromCases: false`.

## What is replaced

| What | How it is found | What takes its place |
| --- | --- | --- |
| Names, email addresses, telephone numbers, postal addresses, accounts, cards, days of birth, numbers of a person | By the [content checks](content-checks.md), all of them and as strictly as they can, whatever the area does with them otherwise. Its own words and patterns count too | Something of the same form from ranges that nobody has: `nadia.sample@example.com` |
| The people of the company who had to do with the case | By their names and addresses | Other names |
| Ids: of a customer, an order, an invoice, a letter | Fields that are named so, and what stands behind a word such as "order". Then everything that looks the same: when a field holds `inv-1003`, `inv-1012` in a letter is one too, in every test of a set | Another id with the same form. In a list or a rule of the package the same value stays: there it is of the package and not of a person |
| Days and times | Everywhere | They move together, by whole weeks and about a year. The time between two days of the case stays, a Monday stays a Monday, and no day comes to the other side of one that the package names. A month alone, such as `2026-11`, moves with the days in it, and where the package adds months to a date it comes to the made-up one again. Only the last day of a month can come out another one. Where the days of the package leave no room for that, a letter that came a day after "three months before the end" still comes too late, and one that came in time still comes in time. Where there is no room at all, they stay |
| Keys and passwords | By their form | Something that opens nothing |

- **The same value gets the same made-up one**, in every field, every text and every answer of a system, also in another spelling. So a rule that compares the customer with the payer still does.
- **Amounts stay**, because the decision hangs on them.
- **A telephone number** counts here also where nothing says that it is one: `0170 5551234`.
- **What nobody can find by its form**, such as "the man with the red van", a person has to see. Whoever makes the test marks it, and it is replaced everywhere. So is a number of which nothing says that it is one, and that looks like no other number of the case or of the set. The same holds for names in letters without capitals, such as Arabic, Hebrew, Chinese, Japanese, Korean or Thai ones: [nothing finds them](personal-data.md#what-is-missed), so the page of such a test says that a person has to look for them. Numbers, accounts, addresses of mail and the like are found there too. When it asks for the second look, the Runtime looks through the whole text once more, and what still has the form of data of a person holds it back.
- **What came from outside** while a step waited for an [event](tests.md#events) stands in `events`, with made-up data as everywhere, and with the time that it took.
- **A file** comes as its text. One whose text nobody could read has its name alone, and the page says so.

What stood there is never shown and never leaves the Runtime: no answer of its API has it.

## The way to Studio

1. **Make a test.** An operator does so at a run that is over. Nothing leaves yet: it is a draft.
2. **Look through it.** Everything that is made up is marked. What is still of a person is marked and replaced.
3. **Say what would have been right:** with which result it had to end, which action had to be done or not to be done, with which values, or that a judge had to be content. Or that everything was right, and has to stay so.
4. **Ask for the second look.** Now the [servers of the company](company-checks.md) are asked, and the [rules for texts](content-checks.md) that say no hold.
5. **Another person agrees**, or sends it back and says why. Whoever asked cannot agree: the database refuses it too.
6. **It goes to Studio** as a proposal for the project of the package. There somebody who may edit takes it over into the package, or declines it.

Studio is away: it waits, and goes once when Studio is there. An answer that got lost has it come again with the same number, and Studio takes it once. The page says for what it waits:

| It waits because | What helps |
| --- | --- |
| `away` | Studio does not answer. It goes by itself |
| `off` | The area allows no tests of its cases any more |
| `stopped` | Somebody has [stopped](stops.md) the area. It goes when that is lifted |
| `studio_too_old` | This Studio does not know such messages, or the part is off there |
| `package_unknown` | No project of the organisation has made this package |
| `full` | Very many proposals wait there. Somebody has to look at them |

Until Studio has it, everybody who may make a test can take it back. After that it is Studio's: there it can be declined or deleted.

## Many at once

A good set of tests comes from the real work of a month, and nobody presses a button for each run of it. So the Runtime makes tests of up to 500 runs in one go (EVA-6, #2191): the ones that a filter of the [list of runs](console.md#runs) finds, the ones that somebody ticks, or those with a low mark of a [round of judging](quality.md#judge-the-runs-that-you-choose).

**Which of them.** When there are more than are wanted, a plan draws them:

| Plan | |
| --- | --- |
| By lot | Each has the same chance |
| Evenly over results | The rare endings are all there before the frequent one fills the set |
| Evenly over reasons | The same with the reasons for low marks. Only for a round of judging |
| One of each kind of case | One for each workflow, ending, and set of agents and tools |
| Only marked ones | Those about which a person has said something |
| Only corrected ones | Those in which a person has changed what the Runtime wanted to do |

All tests of a set are of one package. Out of a run that goes on, was a test itself, was canceled, is a [conversation](conversations.md), belongs to a case that is on [hold](record.md) or deleted, has a test already, or holds what you may not read, no test is made. The page counts each of them with its reason.

**Made-up data.** It is replaced as in a single test, with one difference: the same person, address and number has the same made-up one in all tests of the set, and the dates of all of them move by the same days wherever the package leaves room. So somebody who goes through the set recognises who is who, and so does a rule that compares two cases.

**Doubles.** Two cases that say the same with other names, numbers and dates, and that ended in the same way, are one test. The others are left out, and each says of which run it is the double. When the same came in and it ended in another way, both stay, and the page says so.

**What was right** comes from what people have said. A person found the run good, or approved what it wanted to do: "confirmed". A person changed it: "corrected", with their values in the test. A person found it bad: "wrong", with their sentence as a note. All others are "to be looked at": somebody goes through them in Studio. What a [judge](quality.md) wrote about a low mark is a note too, so that whoever looks reads what was wrong. A judge alone confirms nothing. The notes are made up like the rest, and stand below the case under **What was said of it, as a note for Studio**.

**What the set covers.** The page counts the rules, the reads and actions, and the results of the package that a test of the set touches, and names those that none touches.

**Two people** look at it before anything leaves the Runtime, as for a single test. Each of them opens ten of the tests, or all of a smaller set: whoever comes second gets others than the first one, and a test that a [server of the company](company-checks.md) wants a person to see is always among them. So is each test with [letters in which nothing finds names](#what-is-replaced), also when there are more than ten of these. What is still of a person is marked and replaced in all tests at once. A test that does not belong there is taken out. The second person sends the set back with a sentence, or agrees.

Then each test is looked through once more with the rules of that moment, the record of its run gets it word for word, and the set goes to Studio in parts. An answer that got lost has the same part come again, and Studio takes each test once. Studio is away, or somebody has stopped the area: the set waits for the same reasons as a single test.

A program makes the set in the background; 300 runs take it a few seconds. When it is killed, another one begins the same set again within a minute, and nothing of a half set is ever there. When the database is away for a moment, it goes on where it was.

## In Studio

A test that was made alone is proposed by itself, as this section says. A set of [many at once](#many-at-once) becomes a [test set of the project](test-sets.md#sets-of-real-runs), in which people go through the runs.

The project of the package has a section **Tests from real cases** on its page [Tests](test-sets.md), which says how many wait. It shows the made-up test alone: Studio never gets the real case, nor who asked and who agreed.

- **Which project it is.** The one that made the release with which the case ran, by the digest of the release. A release that was not made here goes to the project whose package has this name. A Runtime of a [unit](units.md) reaches the projects of that unit and those of the whole organisation, and no other.
- **One of them** shows the Runtime and the release, the file, and what does not fit in the newest version of the project: a workflow may have another name by now, or a field that is gone. That keeps nobody from taking it over: it is repaired in the project, as every other file.
- **Take over** saves a new version of the project with the test in `tests/`, under its own name or the next free one. From then on it runs with all others: at a [draft](try-a-draft.md), and before each release. It fails until the project does what should have happened. Whoever took it over counts as somebody who wrote this version, so somebody else [approves the release](releases.md).
- **Decline** keeps it out of the project. It stays in the list of the decided ones and can still be taken over.
- Two people at once: the first decision holds, and the second person reads who decided. A press whose answer got lost can be repeated: nothing is taken over twice.

| Who | |
| --- | --- |
| Whoever may see the project | Reads the proposals |
| Whoever may change the package | Takes over and declines |

200 can wait in a project. When there are more, the Runtime keeps them and sends them when some are decided. The last 500 decided ones stay in the list. Both decisions and each arrival are in the [audit log](../cloud/audit-log.md), without a word of the test. The page stands behind the switch `studio.gaps.qua`; while it is off, a Runtime hears `studio_too_old`, and its tests wait.

## In the Console

- **Where it begins.** The page [Quality](quality.md#the-page-quality) has the button **Make a test** at each run with a low score, and so has the page of any run that is over, under **How good was it?** Where a test is there already, the button is a link that says how far it is.
- **The draft** opens beside the list, or on a page of its own. It shows the case in the order in which it happened, what was replaced has a colour and the words "made up" for a screen reader, and below stands how many values of which kind it was.
- **Replace something by hand.** Mark it in the text, or write it into the field below. **Replace it everywhere** does so in the whole case, in other spellings too.
- **What would have been right** is a sentence or two, and below it stand the results and actions that this workflow can have. What you have written stays in this window until you send it, also when you look at the run in between or sign in again. It is not stored in the browser, so it is gone when the window is closed.
- **Send for a second look.** The Runtime writes to nobody about it. The page has the address of the test for whoever shall look through it, and the page Quality tells every operator how many tests wait for one.
- **Tests from real cases** (`areas/<area>/quality/tests`) lists all of them: who made each one, who agreed, whether Studio has it, and for what it waits. Look for one by its case, or by how far it is.

When two people work on the same test, the second one is told, and what they had written is still there when the test comes back.

Many at once:

- **Where it begins.** On the page **Runs**, **Make tests of these** takes what the filter finds, and the bar below ticked runs takes those. In a [round of judging](quality.md) that is over it stands beside the reasons for low marks: the box beside them makes a set in one press, and the button leads to the page with more to choose.
- **The page before** says how many of the runs can become a test and why the others stay out, with a choice of the package, the plan, how many at most, and the name. The name goes to Studio too, so an address or a name of a person in it is refused before the set is sent for a second look.
- **The page of the set** (`areas/<area>/quality/test-sets/<set>`) has the numbers, and each of them leads to its runs below; what the set covers; which kinds of values were replaced, how often, and what stands there now; and the ten tests to look at. One of them is open at a time, and **Look at the next one** goes through them. What you mark there is replaced in all tests of the set.
- **Send for a second look** waits until you have opened your ten. The second person opens the same address, and gets others.
- **Tests out of many runs** (`areas/<area>/quality/test-sets`) lists all sets, by name and by how far they are.

## Who may do it

| | Operator | Auditor | Builder, approver, administrator |
| --- | --- | --- | --- |
| See the list and what each test says | yes | yes | no |
| Make, change, agree, send back, take back | yes, signed in as a person | no | no |

An access key can read and never makes one. When something in the case was [read with the access of another person](person-access.md), nobody else reads it, so nobody else makes a test of it either. An answer in a [conversation](conversations.md) makes no test: a test begins with a workflow. An answer that an agent of [another package](other-packages.md) asked for makes none either: make the test of the run that asked.

## What the record says

The [record](record.md) of the run gets an event `case.given_out` with the second yes: who asked, who agreed, how many values of which kind were replaced, and the whole file with its note, word for word. `case.kept_back` says that somebody took it back before Studio had it, and whether it could have left by then.

[The tables](database.md) hold the draft and what stands behind each made-up value, encrypted with the key of the case. When the personal data of the case is deleted, a draft goes with it. Of a test that Studio has stays who gave it out and when. What is in Studio has no personal data. Whoever [looks for a person](record.md#when-a-person-asks-for-their-data) finds the drafts too, and a copy of the case has them (`case-test`).

## Switch it off

```yaml
areas:
  finance:
    testsFromCases: false      # no test of a case of this area leaves the Runtime
```

Without it an area allows it. On the page [Changes](area-settings.md) an administrator can switch it off, and never on where the file says no. On again needs a second administrator. What is on its way stays and waits.

## Over the API

All of them stand below `/api/v1/areas/<area>` and are in the [description of the API](runtime.md).

| Request | |
| --- | --- |
| `POST …/runs/<run>/case-test` | Makes a draft, or finds the one that is there |
| `GET …/case-tests?state=asked&search=88` | The list, 50 at a time, all or by state and a part of the case, and how many there are |
| `GET …/case-tests/<test>` | One, with its marks, and with what the caller may do |
| `POST …/case-tests/<test>/replace` | Replaces something by hand, everywhere |
| `POST …/case-tests/<test>/ask` | Says what would have been right, and asks for the second look. `left` names what still has the form of personal data |
| `POST …/case-tests/<test>/agree` | The second yes |
| `POST …/case-tests/<test>/return` | Sends it back, with the reason |
| `DELETE …/case-tests/<test>?revision=…` | Takes it back |
| `POST …/case-sets/look` | Of how many of these runs a test can be made, why not of the others, and how many each plan would take. The body has one of `filter`, `runs` and `round` |
| `POST …/case-sets` | Makes a set. The same `id` twice is one set |
| `GET …/case-sets?round=…&state=draft` | The sets, the newest first |
| `GET …/case-sets/<set>` | One: how far it is, what was replaced, what it covers, which tests the caller has to look at, and what they may do |
| `GET …/case-sets/<set>/runs?state=double` | What became of each run |
| `POST …/case-sets/<set>/tests/<test>/open` | One of its tests, with its marks. It counts as looked at |
| `POST …/case-sets/<set>/replace` | Replaces something by hand, in all of its tests |
| `POST …/case-sets/<set>/leave-out` | Takes tests out of it |
| `POST …/case-sets/<set>/ask`, `/agree`, `/return` | As for a single test |
| `PATCH …/case-sets/<set>` | Another name |
| `DELETE …/case-sets/<set>?revision=…` | Deletes it, as long as Studio does not have it |

Each change names the `revision` that the person has seen. When somebody else was faster, it answers 409 with the reason `changed`.

## For developers

`packages/agent-runtime/src/case-tests`: `seen.ts` reads the run with everything that belongs to its case, `build.ts` makes the test of it, `replace.ts` replaces, `desk.ts` is the way from the draft to Studio. For a set, `plans.ts` draws the runs, `shared.ts` holds what is the same in all of its tests, `doubles.ts` finds the doubles, `cover.ts` says what it covers, `set-maker.ts` makes it and `sets.ts` is its way. `apps/agent-runtime/src/routes/case-tests.ts` and `case-sets.ts` have the routes, and `apps/agent-console/src/case-tests` the pages. The messages to Studio are `StudioLinkCase` and `StudioLinkCaseSet` in `packages/agent-spec/src/studio-link`. In Studio `apps/platform-api/src/studio/case-tests` takes it, and `apps/web/src/studio/proposed` is the page.
