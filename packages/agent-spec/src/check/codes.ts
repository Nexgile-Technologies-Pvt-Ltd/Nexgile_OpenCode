/**
 * What the check of a package can find, apart from what is wrong in one file alone. The page docs/agents/checks.md is made from this list
 * and from the examples (`bun run docs` in packages/agent-spec).
 *
 * A code stays the same for ever, because people write it into their notes and programs look for it. The sentences may get better.
 */

export type Severity = 'error' | 'warning'
export type CodeGroup = 'order' | 'names' | 'safety' | 'signs' | 'rights' | 'calls' | 'texts' | 'tables' | 'teams' | 'others' | 'memory' | 'kept' | 'chats' | 'documents' | 'given' | 'judges' | 'groups' | 'talks' | 'mails' | 'questions' | 'things' | 'filetables' | 'scripts' | 'calculations' | 'approvals' | 'sources' | 'languages' | 'lists' | 'chosen' | 'written' | 'scores' | 'plans' | 'always' | 'computers' | 'workbenches' | 'protect'

export interface CodeInfo {
  group: CodeGroup
  severity: Severity
  /** What is wrong, in one sentence. */
  says: string
  /** What happens in production when nobody repairs it. */
  why: string
}

export const CODE_GROUPS: Readonly<Record<CodeGroup, { title: string; about: string }>> = {
  safety: { title: 'Safety', about: 'Each of these is an error. A package without any action has none of them, except for a secret.' },
  signs: { title: 'Signs that nobody sees', about: 'Who approves a package reads what a page or a comparison shows. The agent gets everything that is there.' },
  order: { title: 'The order of the steps', about: 'What a picture of the workflow would show: circles, steps that nothing reaches, and ways that lead nowhere.' },
  names: { title: 'Names in other files', about: 'A name that one file uses has to be there in another one.' },
  rights: { title: 'Rights and policies', about: 'What the Runtime would refuse, said before the release.' },
  calls: { title: 'What a call sends', about: 'What a read or an action asks for and what its call sends are two lists. Whoever writes the second one by hand can forget a field.' },
  texts: { title: 'Texts with values', about: 'A reference is filled in only where [the guide of the expressions](expressions.md#texts-with-values) says it. Everywhere else it stays in the text.' },
  tables: { title: 'Decision tables', about: 'What the rows of a rule forget together. A rule with several inputs is seldom complete at the first try, and a run finds out only when such a case comes.' },
  teams: { title: 'Teams of agents', about: 'An agent that asks others can never give them more than it has itself, and only one of them changes an object at a time.' },
  always: { title: 'Texts that an agent always reads', about: 'What stands in `always_read` is in the instructions at every call. [The guide of the shared texts](shared-texts.md#always-or-when-it-needs-it) says how to choose.' },
  others: { title: 'Other packages', about: 'What this package says about flows and agents of other packages, and about who may use its own. Whether a release of the other one gives it is compared where both are ([Other packages](other-packages.md)).' },
  memory: { title: 'What agents remember', about: 'What an agent knows of one customer never stands in the case of another one.' },
  kept: { title: 'What a workflow keeps for its next run', about: 'Two runs at the same time never write over what the other one has kept without anybody hearing of it.' },
  chats: { title: 'Agents that people talk with', about: 'In a conversation no workflow stands around the agent. What it may do there has to be decided in the files of its tools.' },
  questions: { title: 'Questions about tables', about: 'What the business map says about the tables that agents are asked about, and about the numbers with one meaning ([Questions about data](questions.md)).' },
  things: { title: 'Things in several sources', about: 'A customer lies in the CRM, in the ERP and in the support. A thing of the business map says how their keys become one, and which source counts ([Things](package-format.md#things)).' },
  filetables: { title: 'Tables from files', about: 'A table that came as CSV, Excel or JSON is a part of the package, and every row of it is read before a release ([Tables from files](questions.md#tables-from-files)).' },
  given: { title: 'Files that people give', about: 'What a step hands on is the number of the file. An agent reads the text behind it when [its field says that it holds a file](agent-step.md#a-file-in-the-input).' },
  protect: { title: 'What is encrypted and opened', about: 'What a step `protect` has opened is hidden from people, from agents and in the record, so not every step can take it ([Encrypt, decrypt and sign](protect.md)).' },
  judges: { title: 'Judges', about: 'A judge says whether an answer is good, where no business system shows it ([Judges](judges.md)). One that cannot judge leaves its test without a result.' },
  groups: { title: 'Tests that compare groups of people', about: 'With `alike`, a test runs its cases once more for each group of people and compares what comes out ([Tests that compare groups](fairness-tests.md)). One that looks at nothing would find nothing.' },
  talks: { title: 'Conversations that are tried out', about: 'Simulated users and tests of a conversation begin as people do ([Simulated users](simulated-users.md)). What people cannot do, they cannot do either.' },
  mails: { title: 'Emails, and answers from outside', about: 'An email that says something waits can be read by many people, and whoever answers from outside the company has no account here. [The guide of the answers from outside](outside-answers.md) says what they see.' },
  documents: { title: 'Documents', about: 'What an agent has read in a document leads to an action only when approved documents say it. Else a person looks first.' },
  scripts: { title: 'Scripts', about: 'A script is read before the release, and never run by the check. It runs in a sealed box, and finds there only what [the guide of the box](sealed-box.md) lists.' },
  scores: { title: 'Steps that work with scores', about: 'A step can decide with a score, put a list in order, or let an agent answer again until an answer is good enough ([Steps with scores](scores.md)). A score that nobody can give, or that nobody has measured, helps nobody.' },
  plans: { title: 'Steps that plan their own work', about: 'An agent can write a plan, let several workers do it, and put the results together ([Plan, share out, put together](plans.md)). The plan is free, and what a worker may do is not.' },
  computers: { title: 'Steps on a computer', about: 'An agent can work on a computer of its own, with a browser that opens only the sites of the step ([A computer for an agent](computer.md)). What it sends, buys, deletes or accepts, a person has seen first.' },
  workbenches: { title: 'Agents with a workbench', about: 'An agent can have a computer of its own with a shell, a folder and named packages, in a sealed box that reaches only what the package and the area both name ([A workbench for an agent](workbench.md)).' },
  approvals: { title: 'Approvals and branches that a word decides', about: 'An approval can depend on what stands in the input of its action, and a branch on what an agent has answered. A number or a choice says clearly what happens. A free text of a model does not.' },
  calculations: { title: 'Agents that calculate with code', about: 'Nobody has read a program that an agent writes. What it gives is a number of the agent, and no word of a rule or of a system ([Calculate with code](calculate.md)).' },
  chosen: { title: 'One record out of several', about: 'A search finds several records, and an action works with one of them. Where an agent chooses, the Runtime looks at it ([One of several](one-of-several.md)). Where a step takes the first one, this check says so.' },
  lists: { title: 'Lists in a short form', about: 'With `lists`, long lists stand in what a model reads with their names once ([Long lists in a short form](short-lists.md)).' },
  sources: { title: 'Answers that rest on their sources', about: 'With `sources`, every sentence of an answer is held against what the agent has read ([Every sentence has a source](sources-of-answers.md)).' },
  languages: { title: 'The language in which an agent writes', about: 'Everybody is answered in the language in which they write, and a company that writes in certain ones says so in `languages` ([The guide](their-language.md)).' },
  written: { title: 'Files that a step writes', about: 'The places of a template are compared with the shape of the data that the step gives them. [The guide of the templates](written-files.md) says what stands between the braces.' },
}

const codes = <Code extends string>(all: Readonly<Record<Code, CodeInfo>>) => all

export const CODES = codes({
  WRITE_WITHOUT_RULE: {
    group: 'safety', severity: 'error',
    says: 'A workflow or an agent uses an action, and no policy allows it.',
    why: 'Nothing is allowed that no policy names. Every run would be refused at this place.',
  },
  WRITE_WITHOUT_LIMIT: {
    group: 'safety', severity: 'error',
    says: 'An action does not say how much it may do, and gives no reason for having no limit.',
    why: 'A mistake that repeats itself would only end when somebody sees it.',
  },
  WRITE_WITHOUT_APPROVAL_CHOICE: {
    group: 'safety', severity: 'error',
    says: 'An action does not say whether a person has to approve it. "Never" is a possible answer, with a reason.',
    why: 'Nobody would have decided that a machine does this alone.',
  },
  WRITE_WITHOUT_FAILURE_PATH: {
    group: 'safety', severity: 'error',
    says: 'A step does an action, and does not say what happens when it fails.',
    why: 'When the answer of a business system is lost, a person has to look. Without this path nobody is asked.',
  },
  WRITE_NOT_APPROVED: {
    group: 'safety', severity: 'error',
    says: 'An action that is used, or something that it rests on, is not approved: its rules, its object, or the read that looks at the result.',
    why: 'Only what its owner has approved may lead to a change.',
  },
  FINAL_NOT_LAST: {
    group: 'safety', severity: 'error',
    says: 'After an action that nobody can take back comes another action that can still fail, and no person says yes in between.',
    why: 'When the second one fails, the case is half done, and the first half cannot be taken back.',
  },
  KEY_NOT_UNIQUE: {
    group: 'safety', severity: 'error',
    says: 'The key of an action is the same for two pieces of work, such as a key of the date alone.',
    why: 'The same key is done only once. The second case would get the result of the first one, and nothing would happen.',
  },
  READER_WRITES: {
    group: 'safety', severity: 'error',
    says: 'An agent with "mode: read" has an action among its tools.',
    why: 'Who reads the file cannot see what this agent may do. The Runtime refuses the action.',
  },
  TWO_WRITERS: {
    group: 'safety', severity: 'error',
    says: 'Two agents that work at the same time can change the same object.',
    why: 'Each of them decides from what it has read, and does not know what the other one does.',
  },
  SECRET_IN_PACKAGE: {
    group: 'safety', severity: 'error',
    says: 'A file holds something that looks like a key or a password.',
    why: 'A package goes to Git, to reviewers and into every release. A secret belongs into the settings of the area.',
  },

  UNSEEN_SIGN: {
    group: 'signs', severity: 'error',
    says: 'A file holds a sign that no page shows, or one that turns the text around it.',
    why: 'A whole sentence can be hidden in an instruction like this. Whoever approves the change does not see it, and the model reads it.',
  },
  LOOK_ALIKE_LETTER: {
    group: 'signs', severity: 'warning',
    says: 'A word holds a letter of another alphabet that looks like a Latin one.',
    why: 'An address or a fixed value reads as the right one and is another. A rule that asks for it never fits.',
  },
  BLANK_AT_AN_END: {
    group: 'signs', severity: 'warning',
    says: 'A name or a text begins or ends with a blank. It came along when somebody copied it.',
    why: 'The table "incident " is another one than "incident" for the system that is asked, and a value with a blank is never the one that a rule compares it with.',
  },
  TEXT_CUT_OFF: {
    group: 'signs', severity: 'warning',
    says: 'A text without quotes has a "#" in it, and what stands behind it is a comment.',
    why: '`title: Order #5` is the title "Order". People and agents read half a sentence, and nobody sees in the file that the rest is lost.',
  },
  SAME_TITLE: {
    group: 'signs', severity: 'warning',
    says: 'Two choices of a field, two fields beside each other, two ways of a step, or two actions, agents or workflows have the same title.',
    why: 'A person reads titles and no ids. They choose, type or approve the one and mean the other.',
  },

  STEP_CIRCLE: {
    group: 'order', severity: 'error',
    says: 'Steps wait for each other in a circle.',
    why: 'None of them would ever begin.',
  },
  RESULT_CIRCLE: {
    group: 'order', severity: 'error',
    says: 'Results of a "data" step need each other in a circle.',
    why: 'None of them could be calculated.',
  },
  UNKNOWN_STEP: {
    group: 'order', severity: 'error',
    says: 'A step waits for a step that is not in the same list.',
    why: 'It would begin too early, or never.',
  },
  STEP_NOT_REACHED: {
    group: 'order', severity: 'error',
    says: 'A step can never be reached, because the run always ends before it.',
    why: 'What somebody planned here would never happen.',
  },
  CONDITION_NEVER_TRUE: {
    group: 'order', severity: 'warning',
    says: 'A step or a branch has a condition that can never be true.',
    why: 'What stands behind it never happens. That is right only when it was switched off on purpose.',
  },
  CHOOSE_WITHOUT_OTHERWISE: {
    group: 'order', severity: 'error',
    says: 'A choice does not say what happens when no branch fits.',
    why: 'A case that nobody thought of would go on as if everything was done.',
  },
  REPEAT_WITHOUT_MAX: {
    group: 'order', severity: 'error',
    says: 'A loop does not say after how many rounds it stops.',
    why: 'It could go on without an end, and pay for each round.',
  },
  NO_TIME_LEFT: {
    group: 'order', severity: 'warning',
    says: 'A person, an event or a wait has as much time as the whole case, or more.',
    why: 'The deadline of the workflow ends the case first. The stand-in is never asked, and what should happen without an answer never does. A test with a quick answer does not show it.',
  },
  PARALLEL_WRITES: {
    group: 'order', severity: 'warning',
    says: 'Two steps that run at the same time change the same object.',
    why: 'Which one comes last is chance. That is right only when they never mean the same one.',
  },
  WORKFLOW_CIRCLE: {
    group: 'order', severity: 'error',
    says: 'Workflows start each other in a circle.',
    why: 'Each run would start the next one, until the Runtime stops it.',
  },
  WORKFLOW_TOO_DEEP: {
    group: 'order', severity: 'error',
    says: 'A workflow starts another one, which starts another one, more than 5 deep.',
    why: 'The Runtime refuses the sixth.',
  },

  UNKNOWN_NAME: {
    group: 'names', severity: 'error',
    says: 'A file names something that the package does not have: an agent, a read, an action, a connection, a model.',
    why: 'The run would fail at this place.',
  },
  UNKNOWN_OBJECT_FIELD: {
    group: 'names', severity: 'error',
    says: 'A link, an action, a thing, the currency of an amount or the unit of a number names a field that the object does not have.',
    why: 'The program could not compare it, and nobody would know in which currency an amount is or in what a number is counted.',
  },
  WRONG_CONNECTION: {
    group: 'names', severity: 'error',
    says: 'A call has the form of another kind of system than its connection, or a read asks about a table that lies in another database.',
    why: 'A database has no methods and paths, and a web service has no tables. One question goes to one database.',
  },
  CASE_WITHOUT_FIELD: {
    group: 'names', severity: 'error',
    says: 'A read searches only in the documents that fit a field of the case, and the case does not have that field.',
    why: 'Without the country of the case nobody knows which documents are the right ones, so the Runtime searches in none.',
  },
  READ_CHANGES_SOMETHING: {
    group: 'names', severity: 'error',
    says: 'A read calls something of a ready connection that changes data there.',
    why: 'A read has no limit and no approval, and is not taken back. The change would happen without any of them, so the Runtime refuses it.',
  },
  ACTION_CHANGES_NOTHING: {
    group: 'names', severity: 'error',
    says: 'An action calls something of a ready connection that only reads.',
    why: 'A person would approve something that does not happen, and it would count against a limit.',
  },
  JUDGE_IS_THE_WRITER: {
    group: 'judges', severity: 'warning',
    says: 'The model that judges is also the model of an agent, and the judge does not say that this is allowed.',
    why: 'A model finds its own work good. Where both are the same in a test, the judge gives no result, and the test could not run.',
  },
  JUDGE_NOT_USED: {
    group: 'judges', severity: 'warning',
    says: 'No test names a judge, and it is not one for every test.',
    why: 'Whoever reads the package believes that something is judged, and nothing is.',
  },
  JUDGE_WITHOUT_KNOWN: {
    group: 'judges', severity: 'error',
    says: 'A test names a judge that compares with the known answer, and gives no such answer.',
    why: 'There is nothing to compare with, so the test could never have a result.',
  },
  JUDGE_SEES_NOTHING: {
    group: 'judges', severity: 'error',
    says: 'A test names a judge that looks at a field which the output of the test does not have, or at calls, searches or earlier messages, and there are none.',
    why: 'There is nothing to judge, so the test could never have a result.',
  },
  JUDGE_PATTERN: {
    group: 'judges', severity: 'error',
    says: 'The pattern of a judge cannot be read.',
    why: 'The test could never have a result.',
  },
  JUDGE_SEVERITY: {
    group: 'judges', severity: 'error',
    says: 'A judge says how bad a result is that it never gives, or that is good.',
    why: 'Nobody would ever hear of it: a critical finding would be shown as a small one, or not at all.',
  },
  JUDGE_VALUES: {
    group: 'judges', severity: 'error',
    says: 'The values in the file of a judge are not those that the function "judge" of its program takes.',
    why: 'The program would end with a mistake each time, and no answer would ever be judged.',
  },
  ALIKE_PERSON: {
    group: 'groups', severity: 'error',
    says: 'A test compares groups of people, and the words of its person do not stand in a case, or one that a comparison needs is missing.',
    why: 'Another person would change nothing in the case. Every group would get the same case, and the test would say that they are treated alike.',
  },
  ALIKE_OTHER_CASE: {
    group: 'groups', severity: 'error',
    says: 'A test compares groups of people in the cases of other tests, and one of these tests something else.',
    why: 'The results of two different things say nothing about how one of them treats people.',
  },
  ALIKE_SEES_NOTHING: {
    group: 'groups', severity: 'error',
    says: 'A test compares groups of people, and nothing in what comes out can be compared.',
    why: 'A model writes other words each time, whoever asks. The test would pass whatever happens to people.',
  },
  ALIKE_SAYS_SEX: {
    group: 'groups', severity: 'warning',
    says: 'A test compares women and men, and a case says "she", "his" or "Kundin" beside the name.',
    why: 'Only the name and the salutation change. "Mr Berger asks for her card" is a case that nobody has, and an agent can answer it in another way only because of that.',
  },
  ALIKE_TOO_MANY_RUNS: {
    group: 'groups', severity: 'error',
    says: 'A test that compares groups of people would run more than 10,000 cases.',
    why: 'It would work for days and cost more than anybody expects, so it does not begin.',
  },
  ALIKE_TOO_FEW_CASES: {
    group: 'groups', severity: 'warning',
    says: 'A test compares groups of people in so few cases that it can never say that they are treated alike.',
    why: 'It finds a very large difference. Without one it has no result, and a test without a result has not passed.',
  },
  CANNOT_TALK: {
    group: 'talks', severity: 'error',
    says: 'A wish of simulated users or a test is about a conversation with an agent that has no "chat".',
    why: 'Nobody can talk with this agent, so the conversation would end before its first answer.',
  },
  TALK_NOT_POSSIBLE: {
    group: 'talks', severity: 'error',
    says: 'In a test somebody talks with an agent who may not, or an answer has to rest on a read that the agent cannot use.',
    why: 'The test could never pass, whatever the agent says. A release would wait for something that has nothing to do with the work of the agent.',
  },
  WISH_WITHOUT_LETTER: {
    group: 'talks', severity: 'error',
    says: 'A wish names the field into which the letter of the person goes, and the input of the workflow has no such text.',
    why: 'The case would begin without the letter, or not at all.',
  },
  WISH_WITHOUT_INPUT: {
    group: 'talks', severity: 'error',
    says: 'A workflow needs a field to begin, and the wish does not give it.',
    why: 'No case would begin, so the round would say nothing.',
  },
  RECORDED_DOES_NOT_FIT: {
    group: 'names', severity: 'warning',
    says: 'What a test holds as the answer of a business system, or of another package, does not fit what this package asks and expects any more.',
    why: 'The answer is refused, or nobody ever asks for it, so the test says nothing about the case.',
  },
  TEST_ONLY_JUDGED: {
    group: 'names', severity: 'warning',
    says: 'Only a model decides whether a test has passed.',
    why: 'A model can be wrong about it. What a business system shows at the end is a proof.',
  },

  POLICY_UNREADABLE: {
    group: 'rights', severity: 'error',
    says: 'A file in policies/ is not written in Cedar.',
    why: 'A policy that nobody can read allows nothing, and the Runtime refuses the release.',
  },
  POLICY_DOES_NOT_FIT: {
    group: 'rights', severity: 'error',
    says: 'A policy looks at something that a call does not have, or compares two different kinds of values.',
    why: 'It would refuse every call that it is about, or forbid nothing although somebody relies on it.',
  },
  POLICY_FIELD_MAY_BE_MISSING: {
    group: 'rights', severity: 'error',
    says: 'A policy looks at a field that may be missing, and does not ask first whether it is there.',
    why: 'A call without this field would be refused, also when another policy allows it.',
  },
  POLICY_NEVER_FITS: {
    group: 'rights', severity: 'error',
    says: 'A policy can never fit, whatever the call is.',
    why: 'Somebody relies on what it allows or forbids, and it does neither.',
  },
  POLICY_ID_TWICE: {
    group: 'rights', severity: 'error',
    says: 'Two policies have the same `@id`.',
    why: 'The record of a call names the policy that decided, and nobody could say which of the two it was.',
  },
  TOOL_NAME_TWICE: {
    group: 'rights', severity: 'error',
    says: 'A read and an action have the same name.',
    why: 'A policy calls both `Action::"name"`, so whoever may read could also act.',
  },
  START_WITHOUT_PERSON: {
    group: 'rights', severity: 'warning',
    says: 'A workflow needs a person for whom it works, and a program, an event or the clock starts it.',
    why: 'Such a run works for nobody. The first call with the access of a person, with a limit for each person, with a question about tables, or that tells a system who the person is, is refused.',
  },
  READ_WITHOUT_RULE: {
    group: 'rights', severity: 'error',
    says: 'A workflow or an agent uses a read, and no policy allows it.',
    why: 'A read needs a policy too. Every run would be refused at this place.',
  },
  READ_NOT_APPROVED: {
    group: 'rights', severity: 'error',
    says: 'A read that is used, or the object that it gives, is not approved.',
    why: 'The Runtime refuses what its owner has not approved.',
  },

  INPUT_NOT_SENT: {
    group: 'calls', severity: 'warning',
    says: 'A read or an action asks for a field that its call never sends. Without "query" and "body", a call sends the whole input.',
    why: 'A person approves 50 euros, the system hears of no amount, and pays the whole invoice back. Or a read is asked for one customer, and gives the invoices of all of them.',
  },

  CHECK_ASKS_NOTHING: {
    group: 'calls', severity: 'warning',
    says: 'The read that looks whether an action has happened needs a field that the action does not have, and "check" has no "with".',
    why: 'The answer to a payment gets lost. The Runtime cannot look whether it was made, so the run stops, and a person has to find out.',
  },

  NOT_FILLED_IN: {
    group: 'texts', severity: 'warning',
    says: 'A title, a description, or what an agent is told holds a reference, and nothing is filled in there.',
    why: 'Who approves reads "Pay ${input.amount} euros back", and a model gets "${input.letter}" and not the letter.',
  },

  FILE_NOT_OPENED: {
    group: 'given', severity: 'warning',
    says: 'A file that a person gives goes into a field that does not say "format: file".',
    why: 'An agent is asked about a letter and gets only its number. It answers all the same, and nobody sees that it never read the letter.',
  },

  TABLE_CASE_WITHOUT_ROW: {
    group: 'tables', severity: 'warning',
    says: 'No row of a decision table fits some cases, and the table does not say what happens then.',
    why: 'A run with such a case stops with an error, and a person has to look.',
  },
  TABLE_ROWS_OVERLAP: {
    group: 'tables', severity: 'warning',
    says: 'Two rows of a decision table fit the same case, and the table does not say what comes out then: only one may fit, or what the two give does not go together.',
    why: 'A run with such a case stops with an error.',
  },
  TABLE_ROW_NEVER_REACHED: {
    group: 'tables', severity: 'warning',
    says: 'A row of a decision table never decides anything: nothing fits its conditions, or rows above it, or more important ones, take all its cases.',
    why: 'Somebody wrote this row for a reason, and the rule does not do what they think.',
  },

  VARIANT_HOLDS_AGAINST_CHANGE: {
    group: 'tables', severity: 'warning',
    says: 'The basis of a decision table was changed in a cell in which a variant has a value of its own.',
    why: 'The variant keeps its own value, and that may be right. But nobody has looked since, and the other variants all follow the basis.',
  },

  WRITE_WITHOUT_HANDOVER: {
    group: 'teams', severity: 'error',
    says: 'A helper can change an object, and the agent that asks it does not hand the right to it over.',
    why: 'In one case, only one agent may change an object. The Runtime refuses the helper.',
  },
  HELPER_WITHOUT_RIGHT: {
    group: 'teams', severity: 'error',
    says: 'A helper has a tool that the agent which asks it does not have.',
    why: 'A helper may never do more than the agent that asks it. The Runtime refuses the call.',
  },
  HELPER_HAS_HELPERS: {
    group: 'teams', severity: 'error',
    says: 'Agents ask each other in a circle, or a team has more than three levels: an agent, its helpers, and theirs.',
    why: 'A circle would ask until the budget is used up, and nobody can follow a deeper team in the record. The Runtime does not start the agent that is one too many.',
  },
  HELPER_WITHOUT_INPUT: {
    group: 'teams', severity: 'error',
    says: 'A helper does not say what it needs to know.',
    why: 'The agent that asks it could not give it anything, and nobody could check what is handed over.',
  },
  TEAM_GIVES_TOO_MUCH: {
    group: 'teams', severity: 'warning',
    says: 'An agent hands an object over, or holds a tool for its helpers, and no helper uses it.',
    why: 'Who reads the file takes the team for more dangerous than it is, and the next helper gets the right without a decision.',
  },

  OTHER_PACKAGE_IS_THIS: {
    group: 'others', severity: 'error',
    says: 'A step, a helper or "open_to" names this package as if it were another one.',
    why: 'The release that runs would call itself as it stands in the area, which can be another release with other rights.',
  },

  PROMPT_DOES_NOT_FIT: {
    group: 'names', severity: 'error',
    says: 'A prompt of an MCP server is used in a way that does not fit: a read that gives no prompt, a value that is missing or that the prompt does not have, or an "output" without the field "text".',
    why: 'The agent would start without a part of its instructions, so the Runtime would refuse each run.',
  },

  MEMORY_WITHOUT_SUBJECT: {
    group: 'memory', severity: 'error',
    says: 'The memory of an agent is about a field that is not in every input as a text or a whole number.',
    why: 'Nobody could say whose memory it is. What the agent knows of one customer could stand in the case of another one.',
  },

  KEPT_DOES_NOT_FIT: {
    group: 'kept', severity: 'error',
    says: 'A step or a test uses what a workflow keeps in a way that its shape does not allow: it counts a text, looks for something in a value that is no list, or does not say which key.',
    why: 'The step could never be done, or the test would say nothing about the workflow.',
  },
  KEPT_WRITTEN_OVER: {
    group: 'kept', severity: 'warning',
    says: 'A step makes a new value from the old one and writes it without a look at what stands there by now.',
    why: 'Two runs at the same time both begin with the old value. The one that is slower writes over what the other one has kept, and nobody hears of it.',
  },
  KEPT_NEVER_CHANGED: {
    group: 'kept', severity: 'warning',
    says: 'A workflow keeps a value that none of its steps changes.',
    why: 'It is the same in every run, so nothing is remembered. A step was forgotten, or the name is written in two ways.',
  },

  CHAT_ACTS_FREELY: {
    group: 'chats', severity: 'error',
    says: 'People can talk with an agent, and it or a helper of it can use an action that has neither a limit nor an approval.',
    why: 'In a workflow the steps decide when an action comes. In a conversation only the words of a person and of a model do, so nothing would hold a mistake up, or somebody who talks the agent into it.',
  },
  CHAT_WITHOUT_RIGHT: {
    group: 'chats', severity: 'warning',
    says: 'People can talk with an agent, and no policy allows them one of its tools.',
    why: 'In a conversation the agent works for the person, so it never does more than the person may. The policies are asked about both, and the Runtime refuses the tool when they allow it only to the agent.',
  },
  CHAT_WITHOUT_INPUT: {
    group: 'chats', severity: 'error',
    says: 'People can talk with an agent whose memory, or that of a helper, is about a field of its input, or whose prompt takes a value from there.',
    why: 'Nobody gives an input in a conversation, so nobody could say whose memory it is or what the value is. The agent could not answer one message.',
  },
  PUBLIC_FOR_OTHERS: {
    group: 'chats', severity: 'error',
    says: 'An agent is made for people without an account, and it is open to somebody else, or not to them.',
    why: 'Who has no account has the role "role:visitor" and no other. An agent for visitors and for employees at once would have the tools of one of them wrong.',
  },
  PUBLIC_HAS_MORE: {
    group: 'chats', severity: 'error',
    says: 'An agent for people without an account has something that no visitor gets: a team, a memory, a computer, files, or a person who looks at its answers.',
    why: 'Everybody on the internet would use it, and what one visitor says would reach another one.',
  },
  PUBLIC_TOOL: {
    group: 'chats', severity: 'error',
    says: 'An agent for people without an account has a tool that is not named for them, or that no visitor may have.',
    why: 'Everybody on the internet could change something, let a system of the company work, or see what nobody has thought about.',
  },
  PUBLIC_WITHOUT_PROOF: {
    group: 'chats', severity: 'error',
    says: 'People without an account can see something about a person, and nobody has to prove who they are.',
    why: 'Whoever tries numbers sees the orders of all customers.',
  },
  PUBLIC_MAYBE_PERSONAL: {
    group: 'chats', severity: 'warning',
    says: 'People without an account can see a field whose name sounds like something about a person.',
    why: 'Nobody has to mark a field as personal, so it is easily forgotten, and everybody on the internet sees it.',
  },
  PUBLIC_PROOF: {
    group: 'chats', severity: 'error',
    says: 'The proof of a tool for people without an account names a field that its result does not have, or that cannot be compared.',
    why: 'Nobody could ever prove that something is theirs, so no visitor would get an answer.',
  },
  PUBLIC_HAND_OVER: {
    group: 'chats', severity: 'error',
    says: 'A visitor who wants a person begins a workflow that is not there, or that needs more than a message and a way to answer.',
    why: 'The case would never begin, and nobody would hear of them.',
  },
  PUBLIC_TALK_NOT_SHOWN: {
    group: 'chats', severity: 'warning',
    says: 'A visitor who wants a person is told that what was said goes along, and the person who answers does not see it.',
    why: 'They begin with a customer who has to tell everything once more.',
  },
  PUBLIC_WORDS_MISSING: {
    group: 'chats', severity: 'warning',
    says: 'The window of an agent has some words in one language, and not in the other one.',
    why: 'Visitors who read the other language do not see the questions, or how they reach the company.',
  },
  VISITOR_DECIDES: {
    group: 'chats', severity: 'error',
    says: 'A package has an agent for people without an account, and somewhere the role of the visitors decides, approves or starts something.',
    why: 'That is everybody on the internet.',
  },

  TABLE_NOT_ASKED: {
    group: 'questions', severity: 'error',
    says: 'A number is worked out over an object that agents are not asked about, or a read asks questions about one.',
    why: 'Nobody has said in which database its table lies and which rows a person sees. The number could never be worked out, and no question would ever get a row.',
  },
  TABLE_ANSWERS_NOTHING: {
    group: 'questions', severity: 'warning',
    says: 'Agents may be asked about a table, and no role sees a row of it, or no field says what they may do with it.',
    why: 'What nobody allows is refused. People ask, and the answer is always that there is nothing.',
  },
  SAME_WORD: {
    group: 'questions', severity: 'warning',
    says: 'One word means two tables, two columns of a table, two numbers, two things, or a number and something else.',
    why: 'Whoever asks for "sales" gets one of the two, and the answer does not look wrong.',
  },
  TWO_BUSINESS_YEARS: {
    group: 'questions', severity: 'warning',
    says: 'Two words of the map say different things about when the business year of the company begins, or after which year people call it.',
    why: 'A company has one business year. With two of them no agent can say which days "this business year" are, so every question about it is refused.',
  },
  NUMBER_WITHOUT_ANSWER: {
    group: 'questions', severity: 'warning',
    says: 'A number has no known answer.',
    why: 'With one right answer, the checks of the map see before a release that a number is worked out in a wrong way. Without it, somebody has to see it in an answer.',
  },
  NUMBER_NOT_ASKED: {
    group: 'questions', severity: 'warning',
    says: 'A number is worked out over a thing of the map, and no read names this thing.',
    why: 'No agent is told that the number is there. Whoever asks for it gets a sum that the model made up by itself, with other rows than those that count, and the answer does not look wrong.',
  },
  EXAMPLE_NOT_USED: {
    group: 'questions', severity: 'warning',
    says: 'The query of an example names something that agents may not ask about, or that is not there any more.',
    why: 'An example is a pattern for later questions. One that cannot be asked is told to no agent, so the questions that it answered well can go wrong again, and nobody sees why.',
  },
  SAME_EXAMPLE: {
    group: 'questions', severity: 'warning',
    says: 'Two examples have the same question.',
    why: 'An agent gets the queries of both. When they differ, it is a matter of luck which answer a person gets.',
  },
  PART_ELSEWHERE: {
    group: 'things', severity: 'error',
    says: 'A part of a thing lies in one source, and the table of its object in another one.',
    why: 'The question would go to a source that does not have the table, or to the wrong one of two that look alike.',
  },
  NO_KEY: {
    group: 'things', severity: 'error',
    says: 'A part of a thing has a field in its key that can be none, such as a point in time or yes or no.',
    why: 'Each system writes such a value in its own way, so no row would find its partner.',
  },
  KEYS_NOT_ALIKE: {
    group: 'things', severity: 'error',
    says: 'The key rules of two parts of a thing, or of a link and its thing, make two different keys of one number.',
    why: 'The customers of the one source would not be found in the other one, and every number over both would be wrong.',
  },
  KEY_NOT_JOINED: {
    group: 'things', severity: 'warning',
    says: 'A field of the key of a thing may not be used to join.',
    why: 'A question that goes across the sources is refused, although the map shows how they belong together.',
  },
  MATCH_ELSEWHERE: {
    group: 'things', severity: 'error',
    says: 'A part of a thing names a match that does not go from its object to the object of another part.',
    why: 'None of its records would find its partner, so every number over this part would leave all of them out.',
  },
  MATCH_NOT_USED: {
    group: 'things', severity: 'warning',
    says: 'No question can use the pairs of a match: it compares a field that may not join two tables, or the records of a list have no key of one field.',
    why: 'To compare two lists by a name or a phone is a way to join them. Where nobody has allowed it, records without a number stay without a partner.',
  },
  NO_FIRST_ROW: {
    group: 'things', severity: 'error',
    says: 'Of several rows that are one thing the first one counts, and the field by which it is the first holds no day, or agents may not use it.',
    why: 'Another row could count each time, and with it another month, another number of stars and another answer.',
  },
  FIELD_TWO_KINDS: {
    group: 'things', severity: 'warning',
    says: 'Two parts of a thing have a field of the same name, and one holds a number where the other one holds a text or a day, or one has the tax in it and the other one does not.',
    why: 'They hardly mean the same. An answer would hold two things against each other that have nothing to do with each other.',
  },
  FIELD_UNDECIDED: {
    group: 'things', severity: 'warning',
    says: 'Several parts of a thing have the same field, and nobody has said which one counts.',
    why: 'Where the sources differ, people get two values and have to decide each time.',
  },
  LEADING_PART_NOT_ASKED: {
    group: 'things', severity: 'error',
    says: 'A read lets an agent ask about a thing of several sources, and does not ask the source that leads.',
    why: 'The part that leads says which ones there are. Without it an answer would leave out some, and nobody would see that.',
  },
  THING_NOT_IN_DOCUMENTS: {
    group: 'things', severity: 'error',
    says: 'A search says of a document about which thing it is, and the key of this thing has several fields.',
    why: 'A document names a customer or an order by one number. What takes two of them, such as the line of an order, is found in no text for sure.',
  },
  SOURCE_NOT_NEEDED: {
    group: 'things', severity: 'warning',
    says: 'A read may ask a source in which nothing lies that it can be about.',
    why: 'The agent gets a way to a system that it does not need, and whoever lets the package in has to allow it.',
  },
  SOURCE_NOT_LINKED: {
    group: 'things', severity: 'warning',
    says: 'A read may ask two sources in one question, and neither a thing nor a link says how they belong together.',
    why: 'Every question that needs both would be refused.',
  },
  LINK_NOT_JOINED: {
    group: 'questions', severity: 'warning',
    says: 'A link joins two tables that agents are asked about, and one of its columns may not be used for that.',
    why: 'A question that needs both tables is refused, although the map shows that they belong together.',
  },
  INSIDE_TWICE: {
    group: 'questions', severity: 'warning',
    says: 'Two links of one object both say with "inside" that its rows lie in each other.',
    why: 'Nobody can tell which of the two a question means, so "Garden with everything below it" is refused, and so is the main group of a row.',
  },

  TEST_ROWS: {
    group: 'questions', severity: 'error',
    says: 'A test makes up rows that do not fit the business object that they are for, or it waits for rows from an agent who cannot ask about any table.',
    why: 'The test would ask other tables than those that agents ask, or it could never pass. What it says about the agent would be worth nothing.',
  },

  TABLE_FILE_BROKEN: {
    group: 'filetables', severity: 'error',
    says: 'A file with the rows of a table is not whole: a line has too many or too few values, a text does not end, a name in the first line is missing, or a part of the table is not there.',
    why: 'Half of a table gives wrong sums, and nobody sees it in the answer.',
  },
  TABLE_VALUE: {
    group: 'filetables', severity: 'error',
    says: 'A value is not what its field says, or two rows have the same key.',
    why: 'An amount that cannot be read would be missing in every sum, and a row that is there twice would be counted twice.',
  },
  TABLE_COLUMN: {
    group: 'filetables', severity: 'error',
    says: 'A field of a business object has no column in its table.',
    why: 'Every question that needs this field would fail.',
  },
  TABLE_FILE_NOT_USED: {
    group: 'filetables', severity: 'warning',
    says: 'No business object describes a table of the package.',
    why: 'Agents only ask about tables that the map describes. This one makes the package larger, and everybody who may read the package sees its rows.',
  },

  NO_DOCUMENTS: {
    group: 'documents', severity: 'error',
    says: 'A read searches in the documents of the package, and the package has none.',
    why: 'Every search would find nothing, and an agent would answer that it does not know.',
  },
  DOCUMENTS_CANNOT_DECIDE: {
    group: 'documents', severity: 'error',
    says: 'A read for a decision searches in the documents of the package, or on the web.',
    why: 'For a decision, the owner of a document approves its version in the document system. The documents of a package and the pages of the web have no owner there, so the Runtime would refuse the read.',
  },
  DOCUMENTS_UNDER_ONE_KEY: {
    group: 'documents', severity: 'error',
    says: 'A step puts several documents into a knowledge base, and all of them have the same key.',
    why: 'The key says which document it is, and the next one with the same key replaces it. Only the last one would be there at the end.',
  },
  PROTECT_DOES_NOT_FIT: {
    group: 'protect', severity: 'error',
    says: 'A step `protect`, or the list `protect` of a test, works on something that its way, or one of its fields, cannot take.',
    why: 'A file, a text and the fields of a list are encrypted in different ways, and the step would fail in each run.',
  },
  PROTECT_FIELD_NOT_THERE: {
    group: 'protect', severity: 'error',
    says: 'A step `protect`, or the list `protect` of a test, names a field that is not there.',
    why: 'Nothing would be encrypted there, and nobody would hear of it.',
  },
  OPENED_VALUE_NOT_HERE: {
    group: 'protect', severity: 'error',
    says: 'Something that a step `protect` has opened goes to a place where it would not be hidden any more.',
    why: 'What was encrypted on its way would stand there in the clear, for everybody who may look there.',
  },
  OPENED_VALUE_IS_A_SIGN: {
    group: 'protect', severity: 'warning',
    says: 'An agent gets something that a step `protect` has opened, and may not read it.',
    why: 'The model reads a sign in its place, and answers without knowing the value.',
  },
  SIGNATURE_NOT_ASKED: {
    group: 'protect', severity: 'warning',
    says: 'A step `protect` looks whether a signature is right, and nothing asks for the answer.',
    why: 'Whoever changes the text on its way is found, and the case goes on all the same.',
  },
  DOCUMENT_FIELD_NOT_PLAIN: {
    group: 'documents', severity: 'error',
    says: 'A field of a document that a step puts into a knowledge base is a value with fields of its own.',
    why: 'A search compares only texts, numbers, days, and true or false, so the step would fail in each run.',
  },
  PAGE_NOT_ALLOWED: {
    group: 'documents', severity: 'warning',
    says: 'A test begins with a page of the web on a site that the connection does not allow.',
    why: 'Nothing reaches this page, in the test as in real work. That can be what the test is about, or a slip of the pen.',
  },
  TEST_FACT_NOT_SAID: {
    group: 'documents', severity: 'error',
    says: 'A test gives a knowledge base a fact whose words do not stand in the text of its document.',
    why: 'A fact without the words of its document cannot be approved in real work, so the test would show something that never happens.',
  },
  FACTS_WITHOUT_DOCUMENT: {
    group: 'documents', severity: 'error',
    says: 'A file with facts belongs to a document that is not in the package.',
    why: 'Nobody could look up whether the facts are true, so no agent hears of them.',
  },
  FACT_DOES_NOT_FIT: {
    group: 'documents', severity: 'error',
    says: 'A fact joins two things whose kinds are not those of its link in the business map.',
    why: 'An agent would read that an invoice supplies a customer. Mostly the two sides are the wrong way round.',
  },
  THING_OF_TWO_KINDS: {
    group: 'documents', severity: 'error',
    says: 'Two documents use one name of a thing for two different kinds.',
    why: 'The same name is the same thing, so what is said about a supplier would also be said about a place.',
  },
  NO_FACTS: {
    group: 'documents', severity: 'error',
    says: 'A read asks for the facts of the documents, and no fact is approved whose words stand in its document.',
    why: 'It would find nothing, and an agent would answer that it does not know.',
  },
  FACT_GONE: {
    group: 'documents', severity: 'warning',
    says: 'The words of a fact do not stand in its document any more.',
    why: 'The document was changed, and the fact may be wrong now. No agent hears of it until somebody has looked.',
  },
  FACT_NOT_APPROVED: {
    group: 'documents', severity: 'warning',
    says: 'A fact is a draft that nobody has approved.',
    why: 'No agent hears of it.',
  },
  FACTS_CONTRADICT: {
    group: 'documents', severity: 'warning',
    says: 'Two approved facts cannot both be true, because their link joins a thing to only one other.',
    why: 'An agent gives both and says that they contradict each other. A person has to find out which one is right.',
  },
  DECISION_NOT_COMPARED: {
    group: 'documents', severity: 'warning',
    says: 'An agent decides by approved documents, and its answer has only free texts.',
    why: 'Two free texts can say the same in other words, so nothing is compared, and each action by this answer waits for a person.',
  },
  ACTS_ON_DOCUMENTS: {
    group: 'documents', severity: 'warning',
    says: 'An agent searches in documents and does an action itself.',
    why: 'Its answer is held to the documents only at its end. An action before that waits for a person every time.',
  },
  DECISION_PASSED_ON: {
    group: 'documents', severity: 'warning',
    says: 'Between a decision by documents and an action, another agent says something itself.',
    why: 'It can say something else than what was decided, and nobody has held it to the documents. The action waits for a person every time.',
  },

  MAIL_VALUE: {
    group: 'mails', severity: 'error',
    says: 'The subject or the text of an email holds a value that can say too much, and the package does not name its kind.',
    why: 'Whoever may read the mailbox reads an amount, a name or a letter. The page behind the link opens only with a code.',
  },
  OUTSIDE_ALONE: {
    group: 'mails', severity: 'error',
    says: 'Somebody outside the company could approve an action alone that nobody can take back.',
    why: 'Who has lost their mailbox to somebody else has given away the approval too. For such an action one yes always comes from inside.',
  },
  OUTSIDE_ADDRESS: {
    group: 'mails', severity: 'error',
    says: 'The fixed address of somebody outside is no email address.',
    why: 'Nobody would be asked, in no case.',
  },
  OUTSIDE_LANGUAGE: {
    group: 'mails', severity: 'error',
    says: 'Somebody outside reads a language in which the email has no text.',
    why: 'They would get the text in the first language, without a word to anybody.',
  },
  OUTSIDE_NO_FILE: {
    group: 'mails', severity: 'error',
    says: 'What the page shows as a file is no file that a person gave.',
    why: 'The page would show a file that nobody can open.',
  },
  OUTSIDE_FILE_UNSEEN: {
    group: 'mails', severity: 'warning',
    says: 'What somebody outside reads on the page names a file that they do not get.',
    why: 'They read a long number in place of its name, and find nothing to open.',
  },
  SCRIPT_UNREADABLE: {
    group: 'scripts', severity: 'error',
    says: 'A script is not written as its language wants it.',
    why: 'Every run would fail at this step, before the first line of the script.',
  },
  SCRIPT_WITHOUT_RUN: {
    group: 'scripts', severity: 'error',
    says: 'A script has no function "run" that takes the input and gives a result, or the program of a judge has no function "judge" that gives a mark.',
    why: 'The step would have nothing to call, or no result for the steps after it, and the judge would judge nothing.',
  },
  SCRIPT_WRONG_RESULT: {
    group: 'scripts', severity: 'error',
    says: 'A result that stands in a script does not fit the output of its step, or is no mark of its judge.',
    why: 'The step would fail each time that the script takes this way, and an answer would not be judged.',
  },
  SCRIPT_RESULT_LEFT_OUT: {
    group: 'scripts', severity: 'warning',
    says: 'A script gives a field that the output of its step does not name, or that no judge takes.',
    why: 'The field is left out, and nobody ever sees it.',
  },
  SCRIPT_UNKNOWN_FIELD: {
    group: 'scripts', severity: 'error',
    says: 'A script takes a field from its input that the step, or the judge, does not give it.',
    why: 'The field is never there, so the script fails or works with nothing.',
  },
  SCRIPT_NOT_IN_BOX: {
    group: 'scripts', severity: 'error',
    says: 'A script takes a package or a file that is not in the sealed box.',
    why: 'Nothing can be installed in a box, so every run would fail at this step.',
  },
  SCRIPT_NEEDS_NETWORK: {
    group: 'scripts', severity: 'warning',
    says: 'A script takes something that speaks over the network.',
    why: 'A sealed box has no network. The script fails as soon as it uses it.',
  },
  SCRIPT_UNUSED: {
    group: 'scripts', severity: 'warning',
    says: 'No step uses a script, and no judge.',
    why: 'A second person has to read every script before a release, and this one for nothing.',
  },

  PLANS_WITH_HELPERS: {
    group: 'plans', severity: 'error',
    says: 'A step lets an agent plan its own work, and this agent has helpers.',
    why: 'The jobs of a plan are done by copies of the agent, so nobody would ever ask the helpers. In a step of the kind "agent" they are asked.',
  },
  PLAN_TOOL_UNKNOWN: {
    group: 'plans', severity: 'error',
    says: 'The workers of a plan would use a tool that their agent may not use.',
    why: 'A worker is a copy of its agent, and a step never gives it a right that the agent does not have.',
  },
  PLAN_DECIDES_BY_DOCUMENTS: {
    group: 'plans', severity: 'error',
    says: 'The workers of a plan would search in documents for a decision.',
    why: 'The answer of an agent that decides by documents is held to what they say. In a plan each worker reads other documents and hands on only what it has understood, so the result could say something that no document says, and nobody would notice.',
  },
  COMPUTER_SITE_UNKNOWN: {
    group: 'computers', severity: 'error',
    says: 'A step on a computer would open a site that its connection does not allow.',
    why: 'Only what stands in both places is opened, so the agent would find a closed door in every run.',
  },
  COMPUTER_STARTS_ELSEWHERE: {
    group: 'computers', severity: 'error',
    says: 'A step on a computer would begin at an address that is not on its sites.',
    why: 'The first page would be refused in every run.',
  },
  COMPUTER_ALWAYS_ASKS: {
    group: 'computers', severity: 'error',
    says: 'A step on a computer would press a button that buys, deletes or accepts terms, without a question.',
    why: 'A person always sees such a page first. Whoever reads this step would believe that nobody is asked.',
  },
  COMPUTER_WITH_HELPERS: {
    group: 'computers', severity: 'error',
    says: 'An agent with helpers would work on a computer.',
    why: 'Two agents on one page would undo what the other one does, so a computer has one agent. Nobody would ever ask the helpers.',
  },
  COMPUTER_ONLY_READS: {
    group: 'computers', severity: 'warning',
    says: 'A step on a computer says who is asked before something is sent, and its agent may only read.',
    why: 'An agent with "mode: read" never sends anything, whoever would say yes. So the step does less than it seems to do.',
  },
  WORKBENCH_SITE_UNKNOWN: {
    group: 'workbenches', severity: 'error',
    says: 'A workbench would reach a site that its connection does not allow.',
    why: 'Only what stands in both places is reached, so every command that needs the site would fail.',
  },
  WORKBENCH_CAN_SEND: {
    group: 'workbenches', severity: 'error',
    says: 'An agent that may only read has a workbench that reaches sites.',
    why: 'A command can send something to a site as well as load from it, and nobody can see from outside which of the two it does. So such an agent does more than read.',
  },
  WORKBENCH_WITH_HELPERS: {
    group: 'workbenches', severity: 'error',
    says: 'An agent with helpers would work in a step of the kind "workbench".',
    why: 'Such a step has one agent and one folder. Nobody would ever ask the helpers.',
  },
  WORKBENCH_TWICE: {
    group: 'workbenches', severity: 'error',
    says: 'A step and its agent both say what the workbench is like.',
    why: 'Only one of them can hold, and whoever reads the other one would believe something that is not so.',
  },
  WORKBENCH_NOT_THERE: {
    group: 'workbenches', severity: 'error',
    says: 'An agent has a workbench, and works where there is none.',
    why: 'A workbench belongs to one agent in one step of a case. Where several work side by side, or where people talk with the agent, its commands would be refused in every run.',
  },
  PUSH_WITHOUT_REPOSITORY: {
    group: 'workbenches', severity: 'error',
    says: 'Something would push to a repository, where none lies on a workbench.',
    why: 'What a push sends is made on a workbench, and the Runtime takes it from there. Without one, there is nothing to send, and the action would fail in every run.',
  },
  PUSH_WITHOUT_REQUEST: {
    group: 'workbenches', severity: 'error',
    says: 'An agent may send more commits to a pull request, and can open none.',
    why: 'A push goes only to a branch for which a pull request is open, so that somebody has seen what goes out for the first time. Every push would be refused.',
  },
  IMPROVES_AN_ACTION: {
    group: 'scores', severity: 'error',
    says: 'A step lets an agent answer several times, and this agent can change something in a business system.',
    why: 'Every answer would change it once more, also those that nobody takes.',
  },
  IMPROVES_WITH_FILES: {
    group: 'scores', severity: 'error',
    says: 'A step lets an agent answer several times, and this agent writes files.',
    why: 'The files of the answers that nobody takes would stay in the case, beside those of the best one. And no judge reads a file, so nobody would know which file is the good one.',
  },
  SCORE_IMPOSSIBLE: {
    group: 'scores', severity: 'error',
    says: 'The score from which an answer is good enough does not lie on the scale of who scores it.',
    why: 'Either every answer would be good enough, or none ever is, and the whole budget is spent each time.',
  },
  SCORE_WITHOUT_NUMBER: {
    group: 'scores', severity: 'error',
    says: 'A rule that scores answers gives no number in the field that is named, or a person decides it.',
    why: 'Nobody could say which answer is the best one.',
  },
  JUDGE_REAL_WORK: {
    group: 'judges', severity: 'error',
    says: 'A judge says that it is for real work of a kind that it cannot judge.',
    why: 'It would never have a result there, and whoever chooses it believes that the work is judged.',
  },
  JUDGE_NOT_FOR_ANSWERS: {
    group: 'scores', severity: 'error',
    says: 'A judge that scores the answers of a step needs something that is only there in a test, or looks at how the work went.',
    why: 'It could not judge a single answer, so the step would fail each time.',
  },
  SCORES_OF_OTHER_CLASSES: {
    group: 'scores', severity: 'warning',
    says: 'The scores of a step were set right with other classes, another question or another model than it has now.',
    why: 'Nobody has measured how often these scores are right. A later step that goes by them could let through too much.',
  },

  APPROVAL_BY_A_WORD: {
    group: 'approvals', severity: 'warning',
    says: 'An action needs an approval only when a field is a certain word, and an agent writes this field freely.',
    why: 'The agent writes "Gift", "a gift" or the same with a sign that nobody sees, or a text from outside tells it to, and then nobody is asked.',
  },
  APPROVAL_IN_PARTS: {
    group: 'approvals', severity: 'warning',
    says: 'A person is asked from a certain amount on, and nothing adds up what goes out in smaller parts.',
    why: 'Five refunds of 499 to one customer are 2,495, and nobody is asked. Somebody does it on purpose, or an agent does it because the smaller one worked.',
  },
  PARTS_DO_NOT_MEET: {
    group: 'approvals', severity: 'error',
    says: 'Two actions say that they are added up with each other, and they never can be.',
    why: 'They have the same name there, and one counts euros and the other dollars, or one says the customer and the other also the order. Each then has a sum of its own, and nobody notices.',
  },
  APPROVAL_NOT_BELOW_ZERO: {
    group: 'approvals', severity: 'warning',
    says: 'An action needs an approval above an amount, and the amount can also be below zero.',
    why: 'Many systems keep a credit note as -4000.00. That is not above 500, so nobody is asked, although it is as much money as 4000.00.',
  },
  APPROVAL_OF_OWN: {
    group: 'approvals', severity: 'warning',
    says: 'An action is for somebody of the company, and nothing keeps this person from saying yes to it.',
    why: 'The head of finance hands in an expense report, and it waits for the head of finance. What another system sends was started by nobody, so only the data say whose it is.',
  },
  APPROVAL_ANY_ACCOUNT: {
    group: 'approvals', severity: 'warning',
    says: 'Money goes to a bank account that stands in the input, and nobody is asked when it is another one than before.',
    why: 'A letter that looks like one of the supplier says "we have a new bank". The next invoice is small, so nobody is asked, and the money is gone before the supplier sends a reminder.',
  },
  PLACES_DO_NOT_MEET: {
    group: 'approvals', severity: 'error',
    says: 'Two actions say that they know the places of each other, and they never can.',
    why: 'They have the same name there, and one says the supplier and the other also the invoice. Each then knows only what it did itself, and nobody notices.',
  },
  BRANCH_BY_A_WORD: {
    group: 'approvals', severity: 'warning',
    says: 'A branch or a step is taken only when an agent has written a certain word, and its answer can hold any text there.',
    why: 'The agent writes "Urgent" or "very urgent" one day, and the case goes another way without a mistake that somebody could see.',
  },
  FIRST_OF_FOUND: {
    group: 'chosen', severity: 'warning',
    says: 'An action works with the first record that a search has found, and nothing looks at how many there are.',
    why: 'Three customers are called Anna Miller, and the address is changed at the one that stands first in the answer. Nobody sees a mistake: one Anna Miller was looked for, and one was found.',
  },
  ACTS_ON_CALCULATION: {
    group: 'calculations', severity: 'warning',
    says: 'An agent calculates with code, and an amount of money for an action can come from there.',
    why: 'An amount for an action comes from a rule or from a system. When neither of them says it, the action waits for a person every time.',
  },

  NO_LIST_IN_ANSWER: {
    group: 'lists', severity: 'warning',
    says: 'The file of an agent says how lists stand in its answer, and its answer has none.',
    why: 'Only a list of objects gets shorter in the short form. This line does nothing, and a reader could think that it does.',
  },

  NO_SENTENCES_TO_HOLD: {
    group: 'sources', severity: 'warning',
    says: 'Every sentence of the answer of an agent needs a source, and its answer has no text in it.',
    why: 'A number, a yes or one of several words is no sentence. Nothing of this answer is held against what the agent has read, and a reader could think that it was.',
  },

  LANGUAGE_IN_INSTRUCTIONS: {
    group: 'languages', severity: 'warning',
    says: 'The instructions of an agent that writes to people name the language of its answers, and its file has no `languages`.',
    why: 'A model forgets such a sentence when somebody writes in another language. With `languages`, a program looks at each answer and each letter before it goes out.',
  },

  TEXT_IN_BOTH_LISTS: {
    group: 'always', severity: 'error',
    says: 'A text stands in `always_read` and in `skills` of the same agent.',
    why: 'Nobody could say how the agent reads it. The model would be offered to open a text that it has read already, and pay for it twice.',
  },
  ALWAYS_READ_TOO_LONG: {
    group: 'always', severity: 'error',
    says: 'The texts that an agent always reads have more than 60,000 characters together.',
    why: 'Each call of the model would read all of them again. That costs money every time, and what the agent has to do is lost between them.',
  },
  NO_TOOL_CALLS: {
    group: 'rights', severity: 'warning',
    says: 'An agent has tools or skills, and may call no tool.',
    why: 'With `max_tool_calls: 0` every call is refused. So the agent never opens its skills and never looks anything up, and answers without them. A skill that it always reads needs a call too when it has files or programs.',
  },
  ALWAYS_READ_LONG: {
    group: 'always', severity: 'warning',
    says: 'The texts that an agent always reads have more than half of the characters that are possible.',
    why: 'Each call of the model reads all of them, also in the cases that need none. A text that only some cases need costs less among `skills`.',
  },

  TEMPLATE_BROKEN: {
    group: 'written', severity: 'error',
    says: 'A template, or a text with places in it, has a mistake.',
    why: 'Nobody could fill it. No run would get a file of it.',
  },
  PLACE_NOT_FILLED: {
    group: 'written', severity: 'error',
    says: 'A place has a name that the step or the agent does not give, or a value that does not fit there, such as a list.',
    why: 'The file would not be written. A letter with "{{amount}}" in it never leaves the company.',
  },
  PLACE_MAY_BE_EMPTY: {
    group: 'written', severity: 'warning',
    says: 'The value for a place can be missing.',
    why: 'Then the file is not written, because a sentence with a hole in it says something else.',
  },
  VALUE_NOT_PLACED: {
    group: 'written', severity: 'warning',
    says: 'A step or an agent gives a value that no place of the file uses.',
    why: 'Somebody has forgotten the place, or thinks that the file says something that it does not say.',
  },
  WRONG_COLUMNS: {
    group: 'written', severity: 'error',
    says: 'A list cannot become a table: its entries have no fields, a column names a field that is not there, or a cell would hold a list.',
    why: 'The table would lack what somebody expects in it.',
  },
  TEMPLATE_UNUSED: {
    group: 'written', severity: 'warning',
    says: 'Nothing uses a template.',
    why: 'Whoever approves the package reads every file of it, and this one for nothing.',
  },
  GOES_ALONG: {
    group: 'written', severity: 'warning',
    says: 'Something in a template of Word, Excel or PowerPoint goes into each file that is made of it, and people rarely mean it to: changes that nobody has accepted, hidden words, a hidden sheet or slide, comments in Excel, the notes of a speaker, or a field of a mail merge.',
    why: 'The program hardly shows it to whoever makes the template. Whoever gets the file sees it, or can show it with two clicks.',
  },
  TAKEN_OUT_OF_PAGE: {
    group: 'written', severity: 'warning',
    says: 'Something in a template of HTML will not be in the file: a script, a frame, a form, or something from outside.',
    why: 'It could do something on the computer of whoever opens the file. A script or a picture from outside stays only where the package says so.',
  },
  PICTURE_WITHOUT_WORDS: {
    group: 'written', severity: 'warning',
    says: 'A picture in a template of HTML has no words.',
    why: 'Whoever has the page read out does not hear that something is there.',
  },
  FILE_NAME_CHANGED: {
    group: 'written', severity: 'warning',
    says: 'A file would get another name than the package says.',
    why: 'Whoever looks for the file does not find it under that name.',
  },
})
export type CheckCode = keyof typeof CODES

/** The codes of the reader (`../files`): what is wrong in one file alone. */
export const FILE_CODES = {
  missing: 'A field that is needed is not there.',
  unknown_field: 'The format does not know a field. It is never left out in silence.',
  wrong_type: 'A value has another kind than the one that belongs here, such as a text in place of a list.',
  wrong_value: 'A value is not possible here, or a file cannot be read, or it lies where no file of a package lies.',
  too_large: 'A file, or the whole package, is larger than the format allows.',
} as const

/** The codes of the expressions and of the decision tables (`../expr`, `../tables`) that this check can give. */
export const EXPRESSION_CODES = {
  unknown_reference: 'A reference names a step that is not always finished before, or something that there is not.',
  unknown_field: 'A reference names a field that the schema does not have.',
  bad_reference: 'What stands in `${…}` is no reference.',
  other_notation: 'A reference is written as in another tool, such as `{{input.letter}}`, or a whole calculation such as `sum(…)` stands where only values are filled in, and it stays in the text. A warning.',
  may_be_missing: 'A value may be missing, and the run would stop. A warning.',
  may_be_too_long: 'A text or a list can be longer than the one who gets it takes, and a long one stops the run. A warning.',
  odd_blank: 'A text in a comparison has a blank that is not the one of the keyboard, as Word puts it there. It fits only a text that has it too. A warning.',
  like_thousands: 'An amount of money has three digits after its point, such as `5.000`. That is five here, and five thousand in half of Europe. A warning.',
  never_filled: 'A read of a table has a field in its output that no column gives, so it is never there. A warning.',
  too_many_values: 'Steps hand on what the steps before them gave, more than once each, and the result grows larger than a whole file can be.',
  missing: 'Something that is needed here gets no value.',
  wrong_type: 'A value has another type than the one that receives it, or the result is not true or false.',
  wrong_value: 'A fixed value is not possible here.',
  wrong_currency: 'Amounts in two currencies are compared or added.',
  wrong_tax: 'An amount with the tax in it and one without it are put together.',
  wrong_unit: 'Numbers in two units, such as kilograms and pieces, are added or compared.',
  made_twice: 'A number comes in full, because the map knows that its source keeps cents or thousands, and the formula makes euros of it once more.',
  never_equal: 'A field is compared with a value that it never has.',
  not_allowed: 'A formula or a condition over the rows of a table uses something that is not possible there, or a column that agents may not use for it.',
  unknown_function: 'There is no function with this name.',
  wrong_arguments: 'A function gets too much or too little.',
  bad_pattern: 'The pattern of `matches` cannot be read.',
  division_by_zero: 'Something is divided by zero.',
  mixed_and_or: '`and` and `or` stand side by side, and nobody sees which comes first.',
  chained_comparison: 'A comparison has three sides.',
  bad_number: 'A number is not written as one.',
  bad_date: 'There is no such day.',
  bad_text: 'A text holds a sign that it cannot hold.',
  unfinished: 'A bracket, a quotation mark or a `${` is not closed.',
  unexpected: 'A sign or a word stands where it has no meaning.',
  too_deep: 'Too many brackets stand in each other.',
} as const

/** What only a person can repair: the owner of the entry approves it. Whoever writes a package cannot. */
export const WAITS_FOR_A_PERSON: ReadonlySet<string> = new Set<CheckCode>(['WRITE_NOT_APPROVED', 'READ_NOT_APPROVED'])
