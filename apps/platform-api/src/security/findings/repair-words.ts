/**
 * What an agent is told that repairs findings of one area (SCN-1, SCN-5): what to check first, how it is repaired, and what proves it. For everything but security the
 * proof is a number that a program counted before and after (`measure`, packages/shared/src/security-scan/measure.ts). Nothing that a scanner or a stranger may have
 * written stands here: that is all in the text that comes along.
 */
import { isQualityArea, type QualityArea } from '@nexgile/shared/security-scan/quality-kinds'

export interface AreaWords {
  /** "the finding", and of how many. */
  it: (count: number) => string
  steps: readonly string[]
  /** What stands above the steps of the finding itself. */
  way: string
  /** The end of the task: what the pull request says, and what does not belong in it. */
  ends: string
}

const COPIED =
  'When the lines were copied in from somebody else (a folder of a library, a file that a tool made, a head that names where it is from), do not change them there: raise that library, or change how this repository calls it. When neither is possible, change nothing, and say in your report who has to repair it.'
const NOT_SO = 'When it does not hold, or is repaired already, change nothing for it, and say why in your report.'
const ends = (says: string): string => `Change nothing else, and do not switch a check off. Keep the pull request small enough to be read at once. Its text names each finding, what was changed, ${says}. Put everything into one pull request into the branch that you started from.`

const QUALITY: Readonly<Record<QualityArea, AreaWords>> = {
  speed: {
    it: (n) => (n === 1 ? 'the slow place' : `the ${n} slow places`),
    steps: [
      'Look into the code first, and check whether it holds: how often do these lines run for one request or one run, and with how much data in real use? Look whether something above them already loads it at once or keeps it.',
      'Make it visible before you change it. The skill find-slow-places says how, for the usual databases and languages: read it first. Write a test, or a small script in a file where the repository has no tests, that does this work with made-up data of a size that you name. It counts what grows: the questions to the database, the calls, the rows or the rounds, by a wrapper or the log of the driver. Count time only when nothing else can be counted. It prints `MEASURED <number> <unit>` in a line of its own. Run it on the code as it is, and call measure with way "command" and moment "before".',
      'Repair the cause with the smallest change that does, in the way in which this repository does it elsewhere: ask once for all of them, load only what is shown, take work out of the loop, use an index that is there. The result stays the same, also its order, its rights and what happens with nothing and with an error. Whoever calls it goes on as before, with the same address, parameters and answer: when a new way of asking is needed, add it beside the old one, and say so in your report.',
      'Run the same command again, unchanged, and call measure with moment "after". Keep the test, with a limit on what it counts and never on the time, so that it fails when somebody brings the slow way back.',
      'Run the tests of the repository. Tests that failed before you began are not yours: say which ones they are.',
      COPIED,
      NOT_SO,
    ],
    way: 'Why it grows',
    ends: ends('the number before and after with what was counted, and the test that holds it'),
  },
  unused: {
    it: (n) => (n === 1 ? 'the code that nobody seems to use' : `the ${n} pieces of code that nobody seems to use`),
    steps: [
      'Check first, for each piece by itself, whether somebody uses it after all. Search the whole repository for its name and for the parts of its name, also in texts, settings, templates, scripts, documents, migrations and the files of the build: code can be called by a name in a text, by a framework from its place or its annotation, by reflection, by a job, or by somebody outside this repository through a package, an API or a command. Look into the history of it when that is quick.',
      'Run the build and the tests on the code as it is, and call measure with way "checks" and moment "before".',
      'Take out what is really not used, with what only it used: its imports, its helpers, its own tests, its texts and settings. When it is only tests that use it, take them out too. Leave every doubtful piece where it is, and name it in your report with what made you doubt.',
      'Never make a piece "used" to keep it, and do not turn it into a comment.',
      'Run the build and the same tests again, and call measure with moment "after". They have to be as green as before.',
      COPIED,
      NOT_SO,
    ],
    way: 'What was looked at',
    ends: ends('where you looked for users of each piece and how many lines went'),
  },
  tests: {
    it: (n) => (n === 1 ? 'the behaviour without a test' : `the ${n} places of behaviour without a test`),
    steps: [
      'Read the code and whoever calls it, and find out what it is meant to do: from its names, its documents, the callers and the other tests. When what it does looks wrong, do not write a test that says it is right: leave it out, and say so in your report.',
      'Run the tests with coverage as this repository does it, or with what its test runner brings along; add no new package for it. Call measure with way "coverage" and moment "before", with the coverage file and the file with this code. Without tests in the repository, add the smallest setup that its language has, and say so. When coverage cannot be had, use way "checks".',
      'Read the skill find-missing-tests first. Write the tests as it says, and in the way of the ones that are there: what goes in, what comes out and what is refused, with made-up values. They look at behaviour that a caller can see, and not at how it is done. Cover the limits: nothing, one, just below, at and just above a limit, an error of what it calls, and a person who may not.',
      'See each new test fail once: break the behaviour that it looks at, run it, and put the code back. A test that stays green then checks nothing.',
      'Do not change the program itself, but for what a test cannot reach otherwise, and then say what.',
      'Run the tests with coverage again, and call measure with moment "after". Do not commit the coverage file.',
      COPIED,
      NOT_SO,
    ],
    way: 'What can go wrong without anybody noticing',
    ends: ends('which behaviour each test looks at, and the coverage of the file before and after'),
  },
  accessibility: {
    it: (n) => (n === 1 ? 'the barrier' : `the ${n} barriers`),
    steps: [
      'Look at the code first, and find the page that shows it. Start the application as the repository says, with its made-up data, open that page with browser_tool, bring it into the state that the finding is about, and run check-accessibility on it. Call measure with way "page" and moment "before". When the page wants a sign-in, use a made-up account that the repository brings along; never ask for a real one. When there is none, or the program does not start, call measure with "missing", and go on with the code.',
      'Some barriers no checker sees: whether everything can be done with the keyboard alone, whether the focus is seen and goes to the right place, whether news are read out. Try these with the keys (Tab, Enter, Escape, the arrows) in the page. For one that the checker does not see, write a test that is red now, and use way "checks" before and after.',
      'Repair it with what HTML already has (a button, a label, a heading, a dialog) before you add roles and keys by hand, and with the building blocks of this repository. When the same building block is wrong, repair it there, once. Names and messages go to where this repository keeps its texts, in each language that it has.',
      'Nothing looks or works differently for whoever uses a mouse, but for a focus that is seen and colours that can be read.',
      'Load the same page in the same state again, run check-accessibility, go through it with the keys once more, and call measure with moment "after".',
      'Add a test, where the repository has tests for its pages: it finds the element by its role and its name, as a screen reader does.',
      COPIED,
      NOT_SO,
    ],
    way: 'Whom it stops, and where',
    ends: ends('what a person with a keyboard or a screen reader can do now, and the result of the checker before and after'),
  },
}

/** The words of an area that is not about security; null for everything else. */
export const wordsOf = (area: string): AreaWords | null => (isQualityArea(area) ? QUALITY[area] : null)
