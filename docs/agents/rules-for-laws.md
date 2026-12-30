# Ready sets of rules for laws

A set says for one law which rules concern agents, where each stands in the law, what is there for it in Nexgile, and how it stands with it in your
organization: kept, not kept, or waiting for an answer of yours. There is one for the EU AI Act, for the GDPR, for HIPAA, for finance in the EU, and one for
fair treatment of groups of people (SAF-8, [#2040](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2040)).

**A set helps you to keep a law. It is no legal advice.** Nobody who wrote the sets is a lawyer. Each set says "Checked by a lawyer: No, not yet" until
somebody in your organization writes a name and a day in. A set names the rules that concern what an agent does. The law asks for more: a register, an
assessment of risks, contracts, training.

The sets stand beside the [content rules of the organization](content-rules.md), behind the same switch `studio.gaps.saf`, and are off until somebody
switches one on.

## Switch one on

On the page **Content rules** of Studio, the card **Ready sets of rules** has a switch for each set. An Owner or an Admin turns it.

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

## What the states mean

| State | When |
| --- | --- |
| Kept | What the rule adds holds, or something stricter. Or the program does it for every agent, and nobody can switch it off. Or somebody answered yes |
| Not kept | It does not hold, or somebody answered no. For a rule about days: an area whose record is deleted too early, or never. For a rule about groups: a project whose tests treat a group differently, whatever a person answers |
| Needs an answer | Nobody has answered the question yet. It is never counted as kept |
| Not our case | Somebody said that the rule is about something that your agents do not do |
| Not known yet | No Runtime is connected, or one has not said for how many days its record stays |

The states of a set that is off show what holds already without it.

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
| Texts in which something was found | `content.checked` | Deleted with the run |
| Faults, and what followed | `action.looked_for`, `step.retried` | Deleted with the run |
| Releases that came into use | `release.activated` | Stays |
| Roles given and taken | `role.given`, `role.taken` | Stays |
| People whose data was deleted | `case.forgotten` | Stays |
| Signed lists over the record | The [signed lists](record.md) themselves | Stays |
<!-- end -->

- A Runtime tells this as soon as a version with a set works in it, and counts again once an hour.
- **"Deleted after its time":** nothing of the kind is left in the area, and runs were deleted there because the [days of the record](record.md) were over. The report says it in
  the same words. It does not say that nothing happened.
- **"The Runtime keeps it back":** its administrator has the word `proofs` in [`studio.keepsBack`](all-runtimes.md#what-a-runtime-tells-and-what-it-keeps-back). Studio forgets what
  was told before.
- **From a proof to its cases:** with [`studio.tellsConsole: true`](connect-studio.md#what-the-administrator-of-the-runtime-decides) in the settings of a Runtime, the proof is a
  link to the runs behind it in the Console of that Runtime, for whoever has a role there that sees them, such as an auditor. That area needs the part
  [`runs`](console.md), which finds runs by **In its record**. Studio itself has none of them. What belongs to no run, such as roles, releases and lists, leads nowhere.
- The numbers are no evidence by themselves. An auditor who wants the events takes the [signed copy of the record](record.md) from the Runtime, and checks it without
  Nexgile.

Beside the record, each rule names the automatic test of Nexgile OpenCode that shows it, with its file in this repository.

## The report

**Report for an auditor** on the page of a set saves a PDF to read and a JSON file for a program (`nexgile.rules-report/v1`). It is made from the newest **signed** version, never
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

The law changes. Each set was written after the law as of the day that its page and its report name. In the EU AI Act, that is the text after Regulation (EU) 2026/1744: the obligations for
systems with a high risk of Annex III apply from 2 December 2027, those about telling people that they talk with an AI since 2 August 2026. The changes of the GDPR that the Commission
proposed in November 2025 are not law yet, so nothing of them stands here.

### EU AI Act

Regulation (EU) 2024/1689.

<!-- set: eu-ai-act -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **People know that they talk with an AI** ([Article 50(1)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-50)) | Write it in the first message of every agent that talks with people, and in the letters that nobody reads before they go out. *Do people learn that an AI writes to them or talks with them?* | A person answers | None: nothing happens in a Runtime for it |
| **Your people know how to work with AI** ([Article 4](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-4)) | Nexgile cannot see who was trained. Write down when it was, and by whom. *Have the people who work with these agents learned how to do it, and what an agent gets wrong?* | A person answers | None: nothing happens in a Runtime for it |
| **The right people watch over the agents** ([Article 26(2)](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-26)) | The people of an area stand in the Console under People, each with a role. The record says who got a role, and from whom. *Do the people who approve and stop have the competence, the time and the right for it?* | A person answers | Roles given and taken |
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

### GDPR

Regulation (EU) 2016/679.

<!-- set: gdpr -->
| Rule | What is there for it | Who holds it | Proof in the record |
| --- | --- | --- | --- |
| **No model reads more than it needs** ([Article 5(1)(c)](https://eur-lex.europa.eu/eli/reg/2016/679/art_5/oj)) | Names, addresses, dates of birth, contact data and numbers of documents and accounts are hidden from every model. It reads a sign such as [email 1] in their place. | The content rules that it adds | Texts in which something was found |
| **What leaves is looked at** ([Article 5(1)(f)](https://eur-lex.europa.eu/eli/reg/2016/679/art_5/oj)) | The number of a passport, an identity card, a tax record or a health insurance leaves only when a person says so. A password or a key never leaves. | The content rules that it adds | Texts in which something was found, Approvals of people |
| **Sensitive data has a reason** ([Article 9(1) and (2)](https://eur-lex.europa.eu/eli/reg/2016/679/art_9/oj)) | Nexgile cannot know what your cases are about. *Do your agents work with such data only where Article 9(2) allows it?* | A person answers | None: nothing happens in a Runtime for it |
| **No machine decides alone about people** ([Article 22(1) and (3)](https://eur-lex.europa.eu/eli/reg/2016/679/art_22/oj)) | An approval in a workflow makes a person decide. The record says who it was, and which rule stood behind it. *Does a person decide wherever a decision has legal or similar effects for somebody?* | A person answers | Approvals of people, Decisions of rules |
| **There is a contract with everybody who helps** ([Article 28(3)](https://eur-lex.europa.eu/eli/reg/2016/679/art_28/oj)) | The provider of a model is one of them, and so is each connected system that somebody else runs. *Do you have such a contract with the provider of every model and with whoever runs a connected system?* | A person answers | None: nothing happens in a Runtime for it |
| **People get what is kept about them** ([Article 15(1) and (3)](https://eur-lex.europa.eu/eli/reg/2016/679/art_15/oj)) | Whoever runs the Runtime finds every case with a name, an address or a number of the person with the command “record find”, and saves a copy of each with “record export”. | The program, always | What each run did |
| **People are deleted when they ask** ([Article 17(1)](https://eur-lex.europa.eu/eli/reg/2016/679/art_17/oj)) | The personal data of a case is deleted everywhere: in the runs, in the files and in what an agent remembers. The record keeps that it happened, without the data. | The program, always | People whose data was deleted |
| **Nothing is kept for ever** ([Article 5(1)(e)](https://eur-lex.europa.eu/eli/reg/2016/679/art_5/oj)) | Each area says after how many days its record is deleted. | Each area says for how many days its record stays | Signed lists over the record |
| **You can prove it** ([Article 5(2)](https://eur-lex.europa.eu/eli/reg/2016/679/art_5/oj)) | Every approval, every release and every rule has a name and a time. The record is signed each hour, so nobody can change it unseen. | The program, always | Approvals of people, Releases that came into use, Signed lists over the record |
<!-- end -->

### HIPAA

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

### Finance in the EU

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

### Fair treatment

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
| What a Runtime counts | `readProofs` in `packages/agent-runtime/src/store/studio.ts`, sent by `src/studio-link` |
| The answers, the routes and the report | `apps/platform-api/src/studio/content-rules`: `read-written.ts`, `rule-sets.ts`, `sets-report.ts`, `sets-report-pdf.ts` |
| The page | `apps/web/src/studio/content-rules`: `Sets.tsx`, `SetPage.tsx` |

A new rule needs its place in the law with the address of the law's own page, a kind of proof, and a test that is there: a test of the sets fails without one of them. After a change, raise the
`edition` of the set and run `cd packages/agent-spec && bun run docs`, which writes the tables above.
