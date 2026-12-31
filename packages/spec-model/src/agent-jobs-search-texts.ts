/**
 * What the agents of each search are told (SCN-2, SCN-5): the words of the three questions of agent-jobs-search.ts, one set for each thing that is looked for. How a
 * question is put together, what is data in it, and how its answer is read is the same for all of them and stands there.
 *
 * A search for something new needs its words here, its kinds in platform-api (security/search/profiles.ts) and its marks in the survey (@nexgile/shared, security-scan/survey).
 */

/** Files that the first agent opens to understand the program. */
export const TARGET_FILES = 10;

const STEPS_SHAPE = '[{"file": "<path>", "line": <number>, "code": "<that line, copied exactly>", "what": "<what happens there, one sentence>"}]';
const AMOUNT_SHAPE = (units: string): string => `"amount": {"value": <number>, "unit": "${units}", "of": "<of what, with the size that you assume, in at most twelve words>"}`;

export interface TargetsTexts {
  heading: string;
  /** What the other agents will do, before the rule that it only reads. */
  intro: string;
  /** The task, up to the parts. */
  task: readonly string[];
  notYet: string;
  /** Above the list of the parts: what its marks mean. */
  marks: string;
  shape: string;
}

export interface FollowTexts {
  heading: string;
  find: string;
  rules: readonly string[];
  kinds: string;
  hints: string;
  reader: string;
  shape: string;
}

export interface DisproveTexts {
  heading: string;
  intro: string;
  task: readonly string[];
  /** For findings of before in code that changed since. */
  known: string;
  lastWords: string;
  shape: string;
}

export interface SearchTexts {
  /** What the team wrote for this search, and what it is for. */
  notes: string;
  /** What stands before each thing that holds for many places at once. */
  protection: string;
  targets: TargetsTexts;
  follow: FollowTexts;
  disprove: DisproveTexts;
}

const targetsShape = (words: { program: string; callers: string; protection: string; look: string }): string =>
  `{"program": "<${words.program}>", "callers": "<${words.callers}>", "protections": [{"what": "<${words.protection}>", "file": "<path>", "line": <number>}], "parts": [{"id": "P1", "matters": 3, "look": "<${words.look}>"}]}`;

const followShape = (words: { title: string; why: string; cwe: boolean; amount?: string }): string =>
  `{"suspicions": [{"kind": "<a kind of the list>", ${words.cwe ? '"cwe": [<number>], ' : ''}"severity": "critical|high|medium|low", "certainty": "sure|likely|unsure", "title": "<${words.title}>", "why": "<${words.why}>", "steps": ${STEPS_SHAPE}, ${words.amount ? `${words.amount}, ` : ''}"proposal": "<what to change, one or two sentences>"}], "notRead": [{"file": "<path>", "why": "<why>"}]}`;

/** `more`: what else a claim is answered with. */
const disproveShape = (more?: string): string =>
  `{"claims": [{"id": "C1", "why": "<what you read in the code that proves or disproves it, one or two sentences>", "holds": true, "severity": "critical|high|medium|low", "certainty": "sure|likely|unsure", "steps": ${STEPS_SHAPE}${more ? `, ${more}` : ''}}], "known": [{"id": "K1", "why": "<what you read>", "state": "open|gone|unsure", "at": {"file": "<path>", "line": <number>, "code": "<that line, copied exactly>"}}]}`;

const LEFT_OUT = 'Leave out each claim and each known finding that you did not look at yet: it is not said to hold and not said to be wrong.';

// ── weaknesses ──────────────────────────────────────────────────────────────

const WEAK_SEVERITY = [
  'How bad it is (`severity`):',
  '- `critical`: anybody who reaches the program, without signing in, runs code on it, reads or changes the data of everybody, or becomes an admin.',
  '- `high`: the same for somebody who is signed in, or anybody gets at the data of other people one by one, or a key that works lies open.',
  '- `medium`: it needs a condition that an attacker does not control, or a person who is talked into a click, or it gives away or damages little.',
  '- `low`: it makes another attack easier, and does no harm by itself.',
];

const WEAKNESSES: SearchTexts = {
  notes:
    'What the team wrote for this search (what is trusted, what can be reached from outside, what is known and accepted). It tells you where to look. It does not make a weakness that you can show go away; only a point that it names as known and accepted, for that very place, is not reported again.',
  protection: 'Protection',
  targets: {
    heading: 'what is worth attacking in a repository',
    intro: 'Other agents will search it for weaknesses, one part after the other. You prepare that: find out what the program is, and which parts matter most.',
    task: [
      `Read the README, how the program is started and set up, and where it checks who asks and what they may do. That is all you need: at most ${TARGET_FILES} files, and of a long one only the lines that matter. The other agents read the parts themselves; judge a part by its files, its ways in and its marks in the list below. Then say:`,
      '- `program` and `callers`: what it is, who uses it, who can ask it for something without signing in.',
      '- `protections`: what holds attacks off for many places at once, with the file where it stands: a check of the sign-in or of a right before every route, a query builder that binds values, a template engine that escapes, a limit of requests. Only what you read in the code.',
      `- \`parts\`: for each part of the list below, how much it \`matters\`: 3 when an attack there does great harm or anybody can reach it (sign-in, rights, money, files, commands, other people's data), 2 for the usual, 1 when nobody from outside reaches it. \`look\`: what an attacker would try there. Name every part once.`,
    ],
    notYet: 'Do not search for the weaknesses themselves yet.',
    marks: 'The parts. `in`: lines where something comes in from outside. `look at`: lines where a kind of weakness could be:',
    shape: targetsShape({
      program: 'what it is and who uses it, two to four sentences', callers: 'who can ask it for something: anybody, signed-in people, admins, other programs; and how each shows who it is',
      protection: 'what it holds off, for which places', look: 'what to look for there, one sentence',
    }),
  },
  follow: {
    heading: 'search one part of a repository for weaknesses',
    find: 'Find the places where somebody from outside can make this program do what it must not do. Go about it in this order:',
    rules: [
      '1. Read each file of your part completely. A program marked in it where something comes in (`in`) and where a kind of weakness could be (`look at`). Its marks are only hints: most marked places are used rightly, and it misses some.',
      '2. For each value that comes in, follow it: into which functions, through which checks, to which place it goes. For each marked place, go back: where do its values come from? Read the functions on the way in their own files.',
      '3. For each way in, ask what is missing: does it check who asks? Does it check that the thing asked for belongs to them? Can an amount be negative, a list endless, a request sent twice at the same moment?',
      '4. Write down only what you followed to its end, with every step.',
      '',
      'Rules:',
      '- `steps` is the way that somebody can follow line by line: the first is where the value comes in, then each line that hands it on, the last is the line where it does harm. When a check is missing, the last step is the line that would need it. `code` is that line, copied exactly from the file. For something that stands in one line (a key in the code, a weak setting), one step is enough.',
      '- What somebody needs for it (an account, a role, a click of another person) stands in `why`.',
      '- No finding: a value that only the operator of the program sets (settings, environment, command line of a tool for developers); a statement with bound parameters; a page whose template engine escapes; a random number or a hash that protects nothing; test code; an example value that is no real key; a missing "good practice" without a way to use it.',
      '- One entry for one mistake, at the place where it is repaired. Several ways to the same mistake are one entry.',
      '- An empty list is a good answer. Somebody else tries to disprove each entry, so leave out what you cannot show.',
      '- `notRead`: files of your part that you could not read, with the reason.',
      ...WEAK_SEVERITY,
    ],
    kinds: 'The kinds (`kind`):',
    hints: 'What the languages of this part bring:',
    reader: 'Write short sentences in plain words, in English, for a developer who knows the code and no words of security.',
    shape: followShape({ title: 'what is weak, in at most twelve words', why: 'why it is weak and what somebody gets by it, two to four sentences', cwe: true }),
  },
  disprove: {
    heading: 'try to disprove what a search for weaknesses claims',
    intro: 'Another agent claims what stands below.',
    task: [
      'People stop reading a list that is wrong. So try to disprove each claim before anybody sees it:',
      '- Open every file of its steps and read the whole functions. Then look for what breaks the way: a check before it (also in a filter, a middleware, a base class, a decorator, the router), a type that lets nothing bad through, a value that comes from the operator and not from outside, a function that escapes or binds, a caller that never passes it, code that is never run. Search for the callers; do not take the claim\'s word for one.',
      '- Then try the attack in your head with a concrete value: what exactly would somebody send, and what comes out at the end? When no value does harm, the claim does not hold.',
      '- `holds` is true only when you followed each step yourself and the harm happens. A claim about good practice, about something that only the operator can do, or that needs what an attacker cannot have, does not hold. When you cannot tell, it does not hold.',
      '- `steps`: the way as you read it in the code, corrected where the claim was wrong, each `code` copied exactly from its file. `severity` is what you think after reading.',
      ...WEAK_SEVERITY,
    ],
    known:
      'For each <untrusted_known_finding>, an earlier search found it, and the code changed since. Read the code as it is now: `gone` only when you see that the way does not work any more (say what stops it), `open` when it is still there, with its line now under `at`, also when the code moved to another file. `unsure` when you cannot tell.',
    lastWords: LEFT_OUT,
    shape: disproveShape(),
  },
};

// ── what the other searches share ───────────────────────────────────────────

const NOTES = (what: string): string =>
  `What the team wrote for this search (${what}). It tells you where to look. It does not make something that you can show go away; only a point that it names as known and accepted, for that very place, is not reported again.`;

const COPIED = 'code that somebody else wrote and that was only copied in (a folder of a library, a file that a tool made, a head that names where it is from)';

const KNOWN = (gone: string): string =>
  `For each <untrusted_known_finding>, an earlier search found it, and the code changed since. Read the code as it is now: \`gone\` only when you see that ${gone} (say by what), \`open\` when it is still there, with its line now under \`at\`, also when the code moved to another file. \`unsure\` when you cannot tell.`;

const PLAIN = 'Write short sentences in plain words, in English, for a developer who knows the code.';

const COMMON_RULES = [
  '- One entry for one cause, at the place where it is repaired. Several ways to the same cause are one entry.',
  '- An empty list is a good answer. Somebody else tries to disprove each entry, so leave out what you cannot show.',
  '- `notRead`: files of your part that you could not read, with the reason.',
];

// ── slow places ─────────────────────────────────────────────────────────────

const SLOW_SEVERITY = [
  'How bad it is (`severity`):',
  '- `critical`: with the data that such a program usually has, it fails for everybody: it runs out of memory, out of connections, or no answer comes in time.',
  '- `high`: a way that people use often (a page, a call of the interface, a job that runs all the time) gets slower with each entry, and a few hundred of them are felt.',
  '- `medium`: it is felt only with many thousands of entries, or on a way that is seldom used.',
  '- `low`: a waste that hardly anybody feels.',
];
const SLOW_AMOUNT = AMOUNT_SHAPE('questions|requests|rounds|rows|kilobytes|milliseconds');

const SLOW_PLACES: SearchTexts = {
  notes: NOTES('how much data there is, which pages and jobs are used most, what may be slow'),
  protection: 'Keeps work small',
  targets: {
    heading: 'where a program does the most work',
    intro: 'Other agents will search it for places that get slow with more data, one part after the other. You prepare that: find out what the program does most often and with how much data, and which parts matter most.',
    task: [
      `Read the README, how the program is started and set up, its tables or documents, and what runs often. That is all you need: at most ${TARGET_FILES} files, and of a long one only the lines that matter. The other agents read the parts themselves; judge a part by its files, its ways in and its marks in the list below. Then say:`,
      '- `program`: what it is and who uses it. `callers`: what is done most often (which pages, calls and jobs), and which lists and tables grow without end in real use.',
      '- `protections`: what keeps the work small for many places at once, with the file where it stands: pages with a limit, a cache, a loader that asks once for many, a queue for long work. Only what you read in the code.',
      '- `parts`: for each part of the list below, how much it `matters`: 3 when it runs often and with data that grows, 2 for the usual, 1 for what runs seldom or always with little (a start, a script for developers, a settings page). `look`: which work could grow there. Name every part once.',
    ],
    notYet: 'Do not search for the slow places themselves yet.',
    marks: 'The parts. `in`: lines where a request, a job or a command begins. `look at`: lines whose work could grow:',
    shape: targetsShape({ program: 'what it is and who uses it, two to four sentences', callers: 'what is done most often, and which data grows', protection: 'what it keeps small, for which places', look: 'which work could grow there, one sentence' }),
  },
  follow: {
    heading: 'search one part of a repository for slow places',
    find: 'Find the places whose work grows with the data, or that make others wait, so that people feel it. Go about it in this order:',
    rules: [
      '1. Read each file of your part completely. A program marked in it where a request, a job or a command begins (`in`) and where work could grow (`look at`). Its marks are only hints: most marked places are right as they are, and it misses some.',
      '2. For each marked place, go back to what calls it: does it stand in a loop, also in one of the caller? How many entries does that loop have in real use, and what limits them? For each way in, go forward: what does it load, and how much of it is used?',
      '3. Count it for a size that you name: how many questions to the database, calls, rows or rounds are that for one request or one run? With one entry, and with a hundred.',
      '4. Write down only what you followed to its end, with every step.',
      '',
      'Rules:',
      '- `steps` is the way that somebody can follow line by line: the first is where the request or the job begins, then each line that leads on (with the loop), the last is the line that does the work each time. `code` is that line, copied exactly from the file.',
      '- `amount` is what you counted: 50 orders that each ask once are {"value": 51, "unit": "questions", "of": "one page of 50 orders"}. Name the size in `of`. Leave `amount` out when nothing can be counted by reading. Never make up a time.',
      '- `why` says what grows with what, and who feels it.',
      `- No finding: a loop over a short list that nobody can make longer (the days of a week, the fields of a form); what runs once at the start; what a loader or a cache already asks for at once; a list with a limit that holds; a faster way to write the same thing that nobody would feel; test code; ${COPIED}.`,
      ...COMMON_RULES,
      ...SLOW_SEVERITY,
    ],
    kinds: 'The kinds (`kind`):',
    hints: 'What the languages of this part bring:',
    reader: PLAIN,
    shape: followShape({ title: 'what is slow, in at most twelve words', why: 'what grows with what, and who feels it, two to four sentences', cwe: false, amount: SLOW_AMOUNT }),
  },
  disprove: {
    heading: 'try to disprove what a search for slow places claims',
    intro: 'Another agent claims what stands below.',
    task: [
      'People stop reading a list that is wrong. So try to disprove each claim before anybody sees it:',
      '- Open every file of its steps and read the whole functions. Then look for what breaks the way: the list is loaded with what belongs to it already (a join, an include, a loader, a cache), it has a limit on every way there, the loop runs over a few fixed entries, the work is done once and kept, the code runs only at the start, in a test or in a tool for developers. Search for the callers; do not take the claim\'s word for one.',
      '- Then count it again, for one entry and for a hundred: how many questions, calls, rows or rounds? When the number stays the same, the claim does not hold.',
      '- `holds` is true only when you followed each step yourself, the work grows as it says, and somebody would feel it with the data of real use. When you cannot tell, it does not hold.',
      '- `steps`: the way as you read it in the code, corrected where the claim was wrong, each `code` copied exactly from its file. `amount`: what you counted yourself, for a size that you name; leave it out when nothing can be counted. `severity` is what you think after reading.',
      ...SLOW_SEVERITY,
    ],
    known: KNOWN('the work does not grow any more'),
    lastWords: LEFT_OUT,
    shape: disproveShape(SLOW_AMOUNT),
  },
};

// ── missing tests ───────────────────────────────────────────────────────────

const TEST_SEVERITY = [
  'How bad it is (`severity`), by what happens when the behaviour breaks and nobody notices:',
  '- `critical`: money goes to the wrong place, somebody sees or changes what is not theirs, or data is lost.',
  '- `high`: a main way of the program gives a wrong result, or an error of something that it calls does harm.',
  '- `medium`: a side way gives a wrong result, or a limit does not hold.',
  '- `low`: it is seen at once and does no harm.',
];

const MISSING_TESTS: SearchTexts = {
  notes: NOTES('what has to work whatever happens, how the tests are run, what is not worth a test'),
  protection: 'Tests that there are',
  targets: {
    heading: 'which behaviour of a program has to be tested',
    intro: 'Other agents will search it for behaviour that no test looks at, one part after the other. You prepare that: find out what the program has to do whatever happens, how it is tested, and which parts matter most.',
    task: [
      `Read the README, how the tests are run, and one or two of the larger tests. That is all you need: at most ${TARGET_FILES} files, and of a long one only the lines that matter. The other agents read the parts themselves; judge a part by its files and its marks in the list below. Then say:`,
      '- `program`: what it is and who uses it. `callers`: what may never go wrong in it: money, rights, data that would be lost, promises to other programs.',
      '- `protections`: the tests that there are, with the file or folder where they stand: which of them look at one function, which run the whole program and so look at much at once, and how they are run. When there are none, say so in `program` and leave this empty.',
      '- `parts`: for each part of the list below, how much it `matters`: 3 when it decides about money, rights or data, or many others rely on it, 2 for the usual, 1 when a mistake in it is seen at once and does no harm. `look`: which behaviour could be without a test. Name every part once.',
    ],
    notYet: 'Do not search for missing tests yet.',
    marks: 'The parts. `in`: lines where something comes in. `look at`: lines that no test seems to run or to name. `tests`: tests that name the file. `covered`: lines that tests run, by the coverage file of the repository:',
    shape: targetsShape({ program: 'what it is and who uses it, two to four sentences', callers: 'what may never go wrong in it', protection: 'which tests these are, and what they look at', look: 'which behaviour could be without a test, one sentence' }),
  },
  follow: {
    heading: 'search one part of a repository for behaviour without a test',
    find: 'Find behaviour that somebody relies on and that could break without any test turning red. Go about it in this order:',
    rules: [
      '1. Read each file of your part completely. A program marked in it lines that no test seems to run or to name (`look at`), the tests that name the file (`tests`), and, when the repository has a coverage file, how many of its lines tests run (`covered`). Its marks are only hints: a test can look at a function without naming it, and one that names it can check nothing.',
      '2. Find out what the code decides: which rule, which limit, which error, who may. Then search the tests for it: by its name, by the route or the command that leads to it, by the words of its messages. Read those tests.',
      '3. Ask for each decision: when somebody turned this condition around, left out this line, or changed this number, which test would turn red? When you find none, that is a finding.',
      '4. A marked file that is a test itself: does the test check anything, or is it green whatever the code does?',
      '',
      'Rules:',
      '- `steps` is the way that somebody can follow line by line: the first is where the behaviour begins (the function, the route), the last is the line that decides and that no test looks at. `code` is that line, copied exactly from the file. One step is enough when both are the same.',
      '- `why` says what would go wrong without anybody noticing, and which tests you looked at: "the tests in `<file>` only cover a full basket".',
      '- `proposal` names the test: what goes in, and what has to come out.',
      '- Take together what one test would look at: the limits of one rule are one entry, and ten functions without a test are not one. The worst first.',
      `- No finding: code that decides nothing (it only hands on, reads settings, or puts words on a page); what the types or the language already make sure of; behaviour that a larger test runs through and checks; ${COPIED}; a wish for more coverage without a behaviour that could break.`,
      '- When you see that the code itself is wrong, say so in `why`: whoever writes the test must not write down that the mistake is right.',
      '- An empty list is a good answer. Somebody else tries to disprove each entry, so leave out what you cannot show.',
      '- `notRead`: files of your part that you could not read, with the reason.',
      ...TEST_SEVERITY,
    ],
    kinds: 'The kinds (`kind`):',
    hints: 'How such programs are tested:',
    reader: PLAIN,
    shape: followShape({ title: 'which behaviour no test looks at, in at most twelve words', why: 'what would go wrong without anybody noticing, and which tests you looked at, two to four sentences', cwe: false }),
  },
  disprove: {
    heading: 'try to disprove what a search for missing tests claims',
    intro: 'Another agent claims what stands below.',
    task: [
      'People stop reading a list that is wrong. So try to disprove each claim before anybody sees it:',
      '- Search the tests of the whole repository for one that looks at this behaviour: by the names of the functions on the way, by the route, the command or the page that leads there, by the words of its errors and by its numbers. Look also into tests that run the whole program, and into those of another folder or language. Read what they check, not only their names.',
      '- Then break the line in your head: turn the condition around, change the number, leave out the check. Which test would turn red? When there is one, the claim does not hold.',
      '- It does not hold either when nothing is decided there, when the types already make sure of it, or when nobody would rely on it. For a test that is said to check nothing: it holds only when the test stays green whatever the code does.',
      '- `holds` is true only when you looked for such a test yourself and found none. When you cannot tell, it does not hold.',
      '- `steps`: the way as you read it in the code, corrected where the claim was wrong, each `code` copied exactly from its file. `severity` is what you think after reading.',
      ...TEST_SEVERITY,
    ],
    known: KNOWN('a test looks at it now, or that the behaviour is not there any more'),
    lastWords: LEFT_OUT,
    shape: disproveShape(),
  },
};

// ── barriers ────────────────────────────────────────────────────────────────

const BARRIER_SEVERITY = [
  'How bad it is (`severity`), for somebody who uses only a keyboard, a screen reader or large letters:',
  '- `critical`: a main thing that the program is for cannot be done at all.',
  '- `high`: a part of a page cannot be used or understood, and there is no other way.',
  '- `medium`: it can be done, with trouble or by guessing.',
  '- `low`: it disturbs, and stops nobody.',
];

const BARRIERS: SearchTexts = {
  notes: NOTES('who uses the pages, which pages matter most, what is known and accepted'),
  protection: 'Already taken care of',
  targets: {
    heading: 'which pages of a program people need most',
    intro: 'Other agents will search its pages for barriers that stop people who use a keyboard or a screen reader, one part after the other. You prepare that: find out what people do with the program, of which building blocks its pages are made, and which parts matter most.',
    task: [
      `Read the README, the list of the pages (the routes), and the building blocks that most pages are made of: button, field, dialog, menu. That is all you need: at most ${TARGET_FILES} files, and of a long one only the lines that matter. The other agents read the parts themselves; judge a part by its files, its pages and its marks in the list below. Then say:`,
      '- `program`: what it is and who uses it. `callers`: what people come for, and which pages lead there.',
      '- `protections`: what already takes care of names, keys and the focus for many places at once, with the file where it stands: a dialog that keeps the focus, a field that always has its label, a place where news are read out. Only what you read in the code.',
      '- `parts`: for each part of the list below, how much it `matters`: 3 when a main way leads through it (signing in, finding, ordering, paying, saving) or many pages are made of it, 2 for the usual, 1 for what only developers see. `look`: what could stop somebody there. Name every part once.',
    ],
    notYet: 'Do not search for the barriers themselves yet.',
    marks: 'The parts. `in`: lines where a page is named. `look at`: lines where something could stop somebody:',
    shape: targetsShape({ program: 'what it is and who uses it, two to four sentences', callers: 'what people come for, and which pages lead there', protection: 'what it takes care of, for which places', look: 'what could stop somebody there, one sentence' }),
  },
  follow: {
    heading: 'search one part of a repository for barriers',
    find: 'Find what stops people who use only the keyboard, a screen reader, or large letters. Go about it in this order:',
    rules: [
      '1. Read each file of your part completely. A program marked in it where a page is named (`in`) and where something could stop somebody (`look at`). Its marks are only hints: most marked places are right as they are, and it misses some.',
      '2. Read the building blocks that are used there in their own files: a `Button` may bring its name, a `Field` its label, a `Dialog` its focus. What they do counts, not how the line looks.',
      '3. Go through each page in your head with the keys alone: what gets the focus, in which order, is it seen, can everything be opened, chosen, moved and closed, where does the focus go afterwards? Then with the eyes closed: which name and which role does each thing have, what is read out when something changes, fails or is loading?',
      '4. Write down only what you followed to its end, with every step.',
      '',
      'Rules:',
      '- `steps` is the way that somebody can follow line by line: the first is the page or the place where the building block is used, the last is the line where the barrier is repaired. `code` is that line, copied exactly from the file. One step is enough when both are the same.',
      '- `why` says who is stopped and what they cannot do: "With a screen reader, the button is only called button, so nobody knows that it deletes the order."',
      '- The same mistake in the same building block is one entry, at the building block. The same mistake written anew in ten places of one file is one entry at the first of them, and `why` says how many there are.',
      `- No finding: a picture that only decorates and is hidden from a screen reader; a second way with the mouse to something that the keyboard also reaches; what the building block already does; colours that you cannot work out from the code; a rule without a person whom it stops; ${COPIED}.`,
      ...COMMON_RULES.slice(1),
      ...BARRIER_SEVERITY,
    ],
    kinds: 'The kinds (`kind`):',
    hints: 'What the pages of this part bring:',
    reader: PLAIN,
    shape: followShape({ title: 'what stops whom, in at most twelve words', why: 'who is stopped, and what they cannot do, two to four sentences', cwe: false }),
  },
  disprove: {
    heading: 'try to disprove what a search for barriers claims',
    intro: 'Another agent claims what stands below.',
    task: [
      'People stop reading a list that is wrong. So try to disprove each claim before anybody sees it:',
      '- Open every file of its steps, and the building blocks that are used there. Then look for what takes care of it: a name from a label around it, from `aria-label`, `title`, hidden text or the words inside; a key handler or a real button further in or further out; a dialog that keeps and gives back the focus; a style that shows the focus elsewhere; a place that reads news out for the whole page.',
      '- Then go through it in your head with the keys alone, or with the eyes closed: what exactly can the person not do, or not know? When there is nothing, the claim does not hold.',
      '- `holds` is true only when you followed each step yourself and somebody is stopped or misled. A rule alone, a colour that you cannot work out from the code, or something that can be done in another way on the same page does not hold. When you cannot tell, it does not hold.',
      '- `steps`: the way as you read it in the code, corrected where the claim was wrong, each `code` copied exactly from its file. `severity` is what you think after reading.',
      ...BARRIER_SEVERITY,
    ],
    known: KNOWN('nobody is stopped there any more'),
    lastWords: LEFT_OUT,
    shape: disproveShape(),
  },
};

// ── code that nobody uses ───────────────────────────────────────────────────

/** The list comes from the code graph (platform-api, security/search/unused.ts): agents only look for users that the graph cannot see. */
const UNUSED_CODE: Pick<SearchTexts, 'notes' | 'protection' | 'disprove'> = {
  notes: NOTES('what others use from outside, what is called by its name, what runs once a year'),
  protection: 'Used from outside',
  disprove: {
    heading: 'look for users of code that seems unused',
    intro: 'A program read all of its code and found no use of what stands below. It sees only calls and names in code. Somebody will take this code out.',
    task: [
      'Code that is taken out though somebody needs it does harm. So try to disprove each claim, that nobody uses this code, before anybody sees it:',
      '- Open the file, and read what it is and how things like it are used elsewhere in this repository. Then search the whole repository, not only the code, for its name, for its name in another form (`send_report`, `sendReport`, `send-report`, `SendReport`), for the name of its file, and for parts of the name that could be put together at run time (`"handle" + event`, `` `on${kind}` ``).',
      '- Look where names stand in texts: settings, YAML, JSON, XML, SQL, templates, routes, schedules, migrations, scripts, the files of the build and of the delivery, documents that promise it to others.',
      '- Look for frameworks that call code without naming it: an annotation, a decorator, a base class or an interface, a folder or a file name that is read at the start, a hook with a fixed name, a test helper, reflection, an injected service, a serializer that reads fields, a command that is registered.',
      '- Look for users outside this repository: it is exported from a package that others install, part of a published interface, a web hook, a command line, a plug-in, a stored procedure. When it is offered to others, it is used, also when nobody here does.',
      '- `holds` is true only when you looked at all of this yourself, found no user, and nothing says that there could be one. Code whose only users are its own tests, or other code that is unused too, holds. When you found one possible user, or cannot tell, it does not hold: say where.',
      '- A claim about a whole file lists `Its pieces`. When somebody uses some of them, the claim does not hold, and `unused` names the others, written as they stand there: those of which you found no user by the same rules. In all other cases leave `unused` empty.',
      '- `steps`: one step, the line where the code begins, copied exactly from its file. `severity`: leave the one of the claim.',
      '- `why`: where you looked, and for what is taken out with it.',
    ],
    known: KNOWN('the code is not there any more, or that somebody uses it now'),
    lastWords: LEFT_OUT,
    shape: disproveShape('"unused": ["<a piece that nobody uses, of a file that is used otherwise>"]'),
  },
};

/** By the name of the search, as platform-api has them (`CODE_SEARCHES`). */
export const SEARCH_TEXTS = { weaknesses: WEAKNESSES, slow_places: SLOW_PLACES, missing_tests: MISSING_TESTS, barriers: BARRIERS, unused_code: UNUSED_CODE } as const;
