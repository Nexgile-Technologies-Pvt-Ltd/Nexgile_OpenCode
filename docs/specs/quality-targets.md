# Quality targets

"The shop must be fast and always available." Nobody can build that, test it or be held to it. A quality target (SCP-5)
says the same thing with a number: `WHEN 500 people search at the same time THEN THE shop SHALL answer 95 of 100
searches within 800 ms`. This page is for people who use the app and for developers.

The product asks the questions, people answer them. It never proposes a number as if it were yours: beside a question
stands what is usual **with the published source**, or the words "No usual value".

## Choosing them

**Choose quality targets** is in the menu of a spec's requirements and of the project's constraints document
(Product, **Constraints**), for people who may edit the document. Write what holds for the whole project into the
constraints, and what one feature needs into its spec.

1. Choose the **kind of system**: web shop, internal tool, API, batch processing, mobile app, data platform or machine
   control. The questions are the ones that matter for it, by topic. **What the criteria call it** is the name that the
   new criteria give the system: it starts with the name that most criteria of the document already use
   (`THE data portal SHALL …`), else with the usual word of the kind, and you may write another.
2. For a question, press **Set a target** and fill in the blanks. The criterion is shown as you type. **Measured by**
   names what will measure it, such as "load test before each release".
3. Or press **Not relevant** and say why. Or leave the question alone: nothing about it is written.
4. **Add to the document**. In Suggesting the button is **Suggest**, and somebody accepts or rejects it like any other
   suggestion.

**A system runs today?** Start from what it really does: import what was measured, choose a margin, and the targets say both
numbers ([measurements.md](measurements.md)). The window has a link to the project's measurements.

What you typed stays while the page is open, also when you close the window to look something up. A number that is none
or an empty blank is said at its field, and a word that cannot be tested ("fast searches") below the criterion.

**Let the agent ask** opens the agent with the built-in skill [Quality targets](skills.md#built-in-skills): it asks the
same questions as cards, a few at a time, and suggests your answers. It reads the questions with
[`list_quality_questions`](mcp.md) and writes with [`suggest_quality_targets`](mcp.md), which takes answers and never a
sentence of the agent's own.

## What the document says then

One requirement holds them, with criteria like any other, so tasks, tests, releases and approvals can name them:

```markdown
### Requirement 7: Quality targets

**User Story:** As the owner of this system, I want targets with numbers, so that we can test how well it works.

**Kind of system:** Web shop

#### Acceptance Criteria

1. WHEN 500 people search at the same time THEN THE shop SHALL answer 95 of 100 searches within 800 ms

   _Quality target: Answer time. Measured by: load test before each release_

#### Not relevant

- **Languages:** Every mechanic reads English.
```

- The heading follows the project's [writing standard](templates.md#writing-standard-for-requirements)
  (`### REQ-QT-001: Quality targets` with criteria `AC-QT-001.1`), and the sentences are in the document's language:
  English, German or French.
- The document is the only place where the answers are. Edit them there; choose more targets later and they join the
  same requirement with the next free numbers.
- A suggestion with targets that nobody decided yet keeps its numbers: accept or reject it before you choose more.

## Proof

Each target needs a proof: an **Active test case** linked to its criterion ([tests.md](tests.md)), or a named
measurement after `Measured by:`. The spec's section **Checks** lists the targets with neither
([`SPEC_QUALITY_NO_PROOF`](checks.md#what-is-checked)); a test case linked meanwhile takes its target off the list. In
the constraints document, whose rules have no test cases, only a measurement counts.

Under a vague word that has questions in the catalogue ("fast", "always available", "secure") the section **Checks** has **Set a
target**, which opens the window with that topic.

Whether anybody thought of quality targets at all is one of the [topics](missing-topics.md) a project is checked for.

**Approving.** For requirements with quality targets the Approve dialog says how many there are, which have no proof
yet, and lists each **Not relevant** with its reason: whoever approves agrees to that too. It never keeps anyone from
approving.

## The questions

The catalogue is data in [`quality-catalogue.ts`](../../packages/spec-model/src/quality-catalogue.ts): 46 entries in 20
topics, each with a question, a sentence in three languages, its blanks, the usual values and how the target is tested.
Tests hold three rules: every sentence, filled with its examples, passes the grammar and the check for vague words;
every usual value has a source with an https address and the day somebody read it; a web shop's questions cover the main
list of ISO/IEC 25010.

### Your own

Specs, **Quality questions** (`/o/<organisation>/specs/quality-questions`) lists them. Every member reads the page.
Owners and Admins:

- **Add a question**: the question, the kinds of system it is asked for, a name and a sentence in at least one language.
  Each name in braces is a blank (`{count}`), `{system}` is what the document calls the system. The form refuses a
  sentence that is no requirement or has a vague word, and a usual value without a source. A document in a language the
  question has no sentence for does not ask it; the window says how many were left out.
- **Change** one of the product's questions, **Hide** it, and **Take changes back**.
- **Delete** a question of your own (at most 100).

Documents keep the targets they have, whatever happens to the question. A change is asked in open documents within half
a minute, and at once in the tab it was made in.

### ISO/IEC 25010

ISO/IEC 25010:2023 names nine characteristics of a software product ([the standard](https://www.iso.org/standard/78176.html),
[an explanation](https://www.sonarsource.com/resources/library/iso-iec-25010-explained/)). This is where the catalogue
asks about each (`TOPICS_OF_ISO_25010`, which a test compares with this table):

| Characteristic | Topics |
|---|---|
| Functional suitability | Right results, Answers of an AI |
| Performance efficiency | Answer time, Load |
| Compatibility | Other systems |
| Interaction capability | Easy to use, Accessibility, Languages |
| Reliability | Availability, Recovery after a failure |
| Security | Security, Personal data |
| Maintainability | Changing it later, Running it |
| Flexibility | Growth, Devices and browsers |
| Safety | Safety of people and things |

How long records are kept, Support and Cost are not characteristics of the product in that model; the catalogue asks
about them because contracts do. A test holds that a web shop is asked about each of the nine.

### Sources of the usual values

Each was read on its page on the day the entry names. When a source changes or goes away, the value goes with it.

| What | Source |
|---|---|
| Page and answer times | [web.dev, Core Web Vitals thresholds](https://web.dev/articles/defining-core-web-vitals-thresholds) |
| Browsers | [web.dev, Baseline](https://web.dev/baseline) |
| Start and crashes of an app | [Android vitals](https://developer.android.com/topic/performance/vitals), [start time](https://developer.android.com/google/play/vitals/launch-time) |
| Availability | [Google SRE, availability table](https://sre.google/sre-book/availability-table/), [Cloud Run's agreement](https://cloud.google.com/run/sla) |
| Recovery | [AWS Well-Architected, Reliability Pillar, REL13-BP02](https://docs.aws.amazon.com/wellarchitected/latest/reliability-pillar/rel_planning_for_recovery_disaster_recovery.html) |
| Sign-in | [OWASP, session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html), [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b/authenticators) |
| Fixing security flaws | [Tenable on CISA BOD 26-04](https://www.tenable.com/blog/cisa-bod-26-04-FAQ-vulnerability-remediation-impact) |
| Personal data | GDPR [Article 12(3)](https://www.legislation.gov.uk/eur/2016/679/article/12/adopted), [Article 33(1)](https://www.legislation.gov.uk/eur/2016/679/article/33/adopted) |
| Keeping records | [Abgabenordnung, section 147(3)](https://www.gesetze-im-internet.de/ao_1977/__147.html) |
| Accessibility | [WCAG 2.2](https://www.w3.org/TR/WCAG22/) |
| Dangerous failures of a machine | [TÜV SÜD on IEC 61508](https://www.tuvsud.com/en-us/services/functional-safety/iec-61508) |

A usual value is what others do or what a text asks for, not advice for your case, and no legal advice.

## For developers

| Part | Where |
|---|---|
| The catalogue, filling a sentence, an entry's rules | `packages/spec-model/src/quality-{catalogue,entries}.ts` |
| Reading a document's targets, the note under a criterion | `packages/spec-model/src/quality-{targets,note}.ts` |
| The section as blocks, shared by the app and the agent's tool | `packages/spec-editor/src/quality-section.ts` |
| An organisation's entries: table `quality_entries` | `apps/platform-api/src/specs/quality.ts` |
| The window, the page, the notice in the Approve dialog | `apps/web/src/specs/quality/` |

| Route | Who | What |
|---|---|---|
| `GET /api/v1/orgs/:orgId/quality-entries` | every member | `{ enabled, items }`: only what the organisation added, changed or hid |
| `POST …/quality-entries` | Owner, Admin | a question of its own (`Idempotency-Key`) |
| `PUT …/quality-entries/:entryId` | Owner, Admin | change, hide or show; `revision` (0 for a product question nobody changed), 409 `stale_revision` |
| `DELETE …/quality-entries/:entryId` | Owner, Admin | back to the product's words, or an own question deleted |

A list that is off, a refused change and the limit of 100 answer as in [rest-api.md](../cloud/rest-api.md). Each change
is in the audit log with the entry's id, never its words. The [kill switch](../runbooks/kill-switches.md)
`specs.quality_targets` takes the button, the agent's tools, the check and changes of the list away; documents keep
their targets.
