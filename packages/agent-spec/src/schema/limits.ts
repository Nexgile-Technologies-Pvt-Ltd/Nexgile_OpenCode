/**
 * How large each part of a package may be. Every text, list and map of the format has its maximum here, so that a page, a check and the
 * Runtime agree, and so that one file cannot take the memory of all of them.
 *
 * Texts are counted in characters as a person counts them (code points): an emoji of one code point is one, not two.
 */

export const PACKAGE_LIMITS = {
  /** Files in one package. */
  files: 2_000,
  /** Bytes of one file (1 MB). */
  fileBytes: 1024 * 1024,
  /** Bytes of all files together (20 MB). */
  packageBytes: 20 * 1024 * 1024,
  /** Levels of lists and maps inside each other in one file. */
  depth: 40,
  /** Values in one file, counted with everything inside them. */
  values: 200_000,

  agents: 50,
  workflows: 100,
  /** Objects, links, reads, rules, actions, numbers and examples, each. */
  entries: 1_000,
  policies: 500,
  /** Characters of one policy file. */
  policyText: 200_000,
  connections: 100,
  models: 20,
  skills: 100,
  /** Labels that the models of one agent must have. */
  modelLabels: 20,
  /** Prompts of servers in the instructions of one agent. */
  promptsOfAgent: 10,
  /** Skills whose text an agent reads at every call (LIB-3), and the characters of all these texts together: about 15,000 tokens. The check warns at half of it. */
  alwaysRead: 20,
  alwaysReadText: 60_000,
  /** Characters of the text of one skill. */
  skillText: 200_000,
  /** Files beside the text of one skill (LIB-2), all of them together in bytes (10 MB), and the characters of the path of one, below the folder of its skill. */
  filesOfSkill: 200,
  bytesOfSkill: 10 * 1024 * 1024,
  skillFilePath: 150,
  /** The words that stand for such a file in a model: a file of 1 MB that is no text has a third more of them. */
  skillFileText: 1_400_000,
  /** Templates of files that steps and agents write. */
  templates: 100,
  /** Those that one agent fills: each is a tool of its own. */
  templatesOfAgent: 20,
  /** Characters of a document that a step has itself, as Markdown. */
  writtenContent: 100_000,
  /** Characters of its licence and of what it needs, and entries of what its author keeps beside it. */
  skillNote: 500,
  skillMetadata: 50,
  /** Files with the rows of tables: each has 1 MB, and all of the package 20 MB. */
  tables: 200,
  /** Documents that agents search, and the characters of one of them: about 300 pages. */
  documents: 500,
  documentBody: 900_000,
  /** Documents that one step `keep-in-knowledge` brings, looks for or takes out: they are one change of the base. */
  keptDocuments: 200,
  /** Further keys of one step `protect`. */
  protectKeys: 20,
  /** Facts of all documents together, and those of one of them. Its things are as many at the most. */
  facts: 10_000,
  factsOfDocument: 2_000,
  /** Other names of one thing. */
  otherNames: 20,
  /** What a table says for questions: example values of a column, words for its values, values of one such word, and roles with rows of their own. */
  exampleValues: 20,
  valueWords: 100,
  wordValues: 100,
  roleRows: 50,
  /** An example of a right answer: the characters of its question, and how many other wordings it has. */
  exampleQuestion: 2_000,
  exampleWordings: 10,
  /** Characters of the unit of a number. */
  unit: 40,
  /** What one read of the facts gives, and how many links it goes from one thing to another. */
  factsOfRead: 200,
  factSteps: 4,
  /** Tables about which one read lets an agent ask. */
  askedTables: 60,
  /** Things of several sources about which it does, and the sources that it may ask beside its own connection. */
  askedThings: 20,
  askedSources: 9,
  tests: 1_000,

  /** Characters of an id. */
  id: 64,
  /** Characters of the name of a field. */
  fieldName: 64,
  title: 200,
  description: 2_000,
  /** Characters of an agent's role: who it is, in a few sentences. */
  role: 2_000,
  instructions: 20_000,
  /** Characters of a reason, a quote or a note. */
  reason: 1_000,
  quote: 4_000,
  /** Characters of an expression. */
  expression: 2_000,
  /** Characters of a text with `${…}` in it. */
  template: 10_000,
  /** Characters of a fixed value: a choice, a path, a name in another system. */
  value: 1_000,

  /** Characters of what one call sends as XML, before anything is filled in. */
  xmlText: 50_000,
  /** Characters of an answer that is read as a text. */
  textAnswer: 200_000,

  /** Steps of one workflow, with those inside other steps. */
  steps: 200,
  triggers: 20,
  /** Roles to which one start is open. */
  openTo: 20,
  /** Branches of one `choose` or `parallel` step. */
  branches: 60,
  /** Files in `scripts/` of one language, and the characters of one: a script is short, and what is longer is a worker. */
  scripts: 200,
  scriptText: 80_000,
  /** The most that a script may ask for. The server of the boxes can allow less. */
  scriptSeconds: 600,
  scriptMemoryMb: 4_096,
  scriptLeastMemoryMb: 64,
  /** Rounds of one `repeat` step. */
  rounds: 50,
  /**
   * Classes of one step `classify`: each has a letter of its own, because a model says its probability for one letter. Examples of one class, how
   * often a model is asked at most, and the points of a curve that sets the scores right.
   */
  classes: 26,
  classExamples: 20,
  votes: 9,
  scorePoints: 20,
  /** Entries that one step `rank` puts in order, and the characters of what counts. */
  ranked: 5_000,
  rankBy: 4_000,
  /** Answers that one step `improve` makes, and the judges that score each of them. */
  candidates: 50,
  judgesOfStep: 5,
  /** Characters of the goal of one step `plan`, its workers side by side, all that it sends to work, and how often it makes a plan. */
  goal: 4_000,
  planWorkers: 50,
  plannedJobs: 200,
  planRounds: 10,
  /** Sites that the browser of one step `computer` may open, and the controls that it presses without a question. */
  sitesOfComputer: 20,
  withoutAsking: 20,
  /** Files that its folder leaves in the case. */
  filesOfComputer: 20,
  /** What one workbench may reach, and the packages of one kind that may be installed on it, with the characters of one name. */
  sitesOfWorkbench: 50,
  packagesOfWorkbench: 200,
  nameOfPackage: 250,
  /** Its commands in one step, and the seconds of one. The server of the boxes can allow less of what it is made of. */
  commandsOfWorkbench: 1_000,
  commandSeconds: 7_200,
  workbenchProcessors: 16,
  workbenchLeastMb: 128,
  workbenchMemoryMb: 32_768,
  workbenchDiskMb: 32_768,
  /** Files that an agent hands out from it. */
  filesOfWorkbench: 50,
  /** Places in which one names repositories, all repositories that lie on it, and how often red checks may be repaired. */
  repositoriesOfWorkbench: 20,
  repositoriesAtOnce: 30,
  triesOfChecks: 10,
  /** Named results of one `data` step, and the fields that one of them writes into each item. */
  results: 50,
  resultFields: 100,
  /** Items or branches that run side by side. */
  atOnce: 100,
  /** Packages that may call one flow or ask one agent. */
  callers: 100,
  /** Levels of a team, with the agent that asks first: a helper may have helpers, and those have none. */
  teamLevels: 3,
  /** Attempts of one step, with the first. */
  attempts: 10,

  /** Tools of one agent. */
  tools: 100,
  modelCalls: 500,
  /** Tokens of one answer of a model. */
  answerTokens: 200_000,
  toolCalls: 1_000,
  tokens: 100_000_000,

  /** People outside the company whom one approval or one question asks, and the files that they may open. */
  outsidePeople: 20,
  /** Lines of an email that say what the question is about. */
  mailFacts: 10,
  outsideFiles: 20,

  /** Fields of one object, one input or one output. */
  fields: 200,
  /** Values of one list of choices. */
  choices: 500,
  /** Conditions of a read, columns of an order, parts of a key. */
  conditions: 20,
  /** Sites that a connection to the web names. */
  sites: 100,
  /** Knowledge bases that one connection names, to search in them as in one. */
  basesAsOne: 50,
  keyParts: 10,
  /** Who must not decide (`never_by`). Each of them can be a list out of the data. */
  neverBy: 10,
  /** Parts of one thing: the objects in which it lies. What a key rule takes off a key or compares, in characters, how long it fills a key up, and the lines of its table. */
  partsOfThing: 20,
  keyPiece: 50,
  keyZeros: 40,
  keyValues: 200,
  /** Limits of one action. */
  limitsOfAction: 5,
  /** What says which small actions belong together for an approval. */
  fieldsOfSame: 5,
  /** The longest time over which small ones are added up. */
  addedUpDays: 366,
  /** What says together where something goes, for an approval that asks about another place than before. */
  fieldsOfPlace: 3,
  /** The longest time in which a place where something went is a known one. */
  knownPlaceDays: 366,
  /** Sources of one entry. */
  sources: 20,
  /** Rows of one decision table. */
  rows: 1_000,
  /** Variants of one decision table, such as one for each country. */
  variants: 200,
  /** Rows that one read may ask for. */
  readRows: 1_000,
  /** Files that one read may ask for. */
  filesOfRead: 50,
  /** Expectations, answers and faults of one test, each. */
  expectations: 100,
  /** Rows that a test makes up for one table, or that have to come back for one question, and the values of such a row. */
  testRows: 1_000,
  testColumns: 50,
  /** Answers of business systems that stand in one test, as a real case recorded them. */
  recorded: 2_000,
  /** Characters of one text that a test brings along: a document with which it begins, a file that a person gives, a text of its input. */
  documentText: 100_000,
  /** Judges of one package, and what one of them has: the characters of its question, its points, its levels, its examples, words and pattern. */
  judges: 100,
  judgeQuestion: 4_000,
  /** Characters of one line of a judge: what a point or a level means, a word that has to be there. */
  judgeLine: 500,
  judgePoints: 20,
  judgeLevels: 10,
  judgeExamples: 20,
  judgeWords: 100,
  judgePattern: 500,
  /** A judge that is a program of the package: the values that can be set without changing it, and the seconds that it may have for one answer. Many answers wait for it one after the other. */
  judgeValues: 20,
  judgeSeconds: 60,
  /** Rules for texts in the head of a package: those of one list, its subjects, and the characters of a name, a word that is looked for and a pattern. */
  contentRules: 50,
  contentTopics: 20,
  contentRuleName: 80,
  contentRuleWords: 500,
  contentRuleWord: 200,
  contentRulePattern: 500,
  /** Topics that an agent speaks about, what people write about one of them, and what everybody else reads. */
  onlyTopics: 20,
  onlyTopicExamples: 10,
  onlyTopicExample: 300,
  fitWords: 2_000,
  /** Messages of a person in a test of a conversation. */
  talk: 50,
  /** Simulated users of one package, its wishes, and what one of them has: the characters of a text and of a line, and how many lines. */
  personas: 100,
  wishes: 200,
  personaText: 2_000,
  personaLine: 500,
  personaLines: 20,
  /** Tests that compare groups of people (SAF-8): what one of them compares, the groups in each of these, the made-up people of a group, the characters of what a case says of one, and all runs of one test. */
  groupsCompared: 10,
  wordsOfPerson: 500,
  peopleOfGroup: 200,
  runsOfComparison: 10_000,
  /** Notes that people write to each other on the pictures of a package, the characters of one, its answers, and how far it can lie from the corner. */
  notes: 500,
  noteText: 4_000,
  noteAnswers: 100,
  notePlace: 100_000,
  /** The longest text that an agent remembers as one entry, and the most entries about one subject. */
  memoryText: 2_000,
  memoryEntries: 200,
  /** Values that one workflow keeps from one run for the next one, characters of one of them as JSON, entries of a long list, and keys of one name. */
  keptValues: 50,
  keptText: 64_000,
  keptEntries: 1_000_000,
  keptKeys: 100_000,
  /** Messages of a person in one conversation with an agent. */
  chatTurns: 1_000,
  chatHistory: 50,
  /** Questions with which people can begin, and the characters of one. */
  chatExamples: 3,
  chatExample: 200,
  /** The characters of a message to an agent, and the files that come with it. */
  chatMessage: 100_000,
  chatFiles: 10,
  /** What somebody without an account reads in the window: its name, the first words, the text about data, and questions to begin with. */
  publicName: 60,
  publicGreeting: 500,
  publicData: 2_000,
  publicSentence: 300,
  publicQuestions: 4,
  publicSign: 20,
  memoryKinds: 10,
  memoryKind: 200,
  /** Characters of the question that an agent is asked from time to time. It goes to the model each time, so it is short. */
  signOfLife: 500,
  /** The longest duration, in days. */
  days: 3_650,
  /** The longest time for the answer of a person, in days. The shortest is a minute. */
  answerDays: 366,
  /** With `clock: working_hours`: about a year of them. */
  answerWorkHours: 2_000,
  /** Fields of the form of one question. */
  formFields: 30,
  /** Bytes of a file that a person gives as an answer. */
  answerFileBytes: 50 * 1024 * 1024,
  /** Bytes of a file that a run begins with, or that comes from a system. What an area takes is a setting of its own, and less without one. */
  fieldFileBytes: 100 * 1024 * 1024,
} as const

/**
 * Characters of one value of a run, written as JSON: what a step takes, what it gives, one text. It is twice the largest answer of a business
 * system (10 MB).
 */
export const VALUE_LIMIT = 20_000_000
