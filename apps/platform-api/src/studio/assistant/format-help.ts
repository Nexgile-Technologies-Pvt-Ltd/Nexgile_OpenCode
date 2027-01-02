/**
 * What the files of a package may say, for the assistant's model (STU-3): the pages that people read, docs/agents/package-format.md,
 * expressions.md, questions.md, scripts.md, scores.md, plans.md, computer.md, workbench.md, xml.md, other-packages.md, fairness-tests.md, knowledge-bases.md and written-files.md, in parts, so that the model reads only what it needs. The lists of fields in them are made from the schemas.
 */
import { readFileSync } from 'node:fs'
import { STUDIO_FORMAT_PARTS, type StudioFormatPart } from '@nexgile/platform-client'

interface Texts {
  page?: 'package-format' | 'expressions' | 'questions' | 'scripts' | 'scores' | 'plans' | 'computer' | 'workbench' | 'xml' | 'other-packages' | 'fairness-tests' | 'knowledge-bases' | 'written-files' | 'protect'
  /** Headings of the page. A part has the text under each of them, up to the next heading. */
  headings: readonly string[]
}
interface Part extends Texts {
  about: string
  /** Kinds of steps whose fields stand here, and not with the other kinds. */
  kinds?: readonly string[]
  /** What another page says to it. */
  also?: Texts
}

const PARTS: Readonly<Record<StudioFormatPart, Part>> = {
  basics: { about: 'the files of a package, the words that hold everywhere, the head and the shapes of data', headings: ['The files', 'Words that hold everywhere', 'The head', 'Shapes of data', 'What the text holds'] },
  content: { about: 'what the texts of a package may hold, "content_rules" in agent-package.yaml: personal data, own words, subjects that agents keep away from, the only subjects that they speak about, texts without sense, rules in words that a model judges, and how bad each find is', headings: [] },
  agents: { about: 'an agent: its instructions, tools, answer and budget', headings: ['Agents'] },
  chats: { about: 'an agent that people talk with, inside the company or without an account: every field of its "chat"', headings: [] },
  skills: { about: 'a skill: a text that an agent reads always, or only when a case needs it', headings: ['Skills'] },
  workflows: { about: 'a workflow: a whole example, and what starts it', headings: ['Workflows', 'Starting a workflow'] },
  steps: { about: 'the kinds of steps, but for those with a part of their own', headings: ['The kinds of steps'] },
  asking: { about: 'a step "ask", which asks a person, inside the company or outside it: its fields, the form that the person fills in, and the email in your own words', kinds: ['ask'], headings: ['The form of a question'] },
  data: { about: 'two kinds of steps: "data", which sorts, groups, joins and cuts lists and texts into named results, and "remember", which keeps a value for the next run', kinds: ['data', 'remember'], headings: [] },
  keeping: { about: 'a step "keep-in-knowledge", which puts a text or a file of the case into a knowledge base of the company, so that later cases find it, looks whether a document is there, or takes it out', page: 'knowledge-bases', kinds: ['keep-in-knowledge'], headings: ['A step that keeps a document', 'Who lets a package write into a base', 'In tests and tries'] },
  protect: { about: 'a step "protect", which encrypts or decrypts a value or a file, signs it, or checks a signature, with a key that the area keeps under a name: the ways, who reads what was decrypted, and what a partner has encrypted in a test', page: 'protect', kinds: ['protect'], headings: ['What it does, and with what', 'A whole example', 'Who reads what was decrypted', 'In the form of a partner', 'In a test'] },
  scores: { about: 'three kinds of steps with a score: "classify", which says to which class something belongs and how sure that is, "rank", which puts a list in the order of what counts, and "improve", where an agent answers several times until a judge or a rule finds one good enough', kinds: ['classify', 'rank', 'improve'], headings: [], also: { page: 'scores', headings: ['Which one is it?', 'What comes first?', 'Until it is good enough'] } },
  plans: { about: 'a step "plan", in which an agent makes a plan of its own work and shares it out among workers side by side: its fields, its limits and what a plan can never do', page: 'plans', kinds: ['plan'], headings: ['How it is written', 'What a plan can never do'] },
  computers: { about: 'a step "computer", in which an agent works in a browser of its own on named sites, with files and small programs, and asks a person before it sends, buys, deletes or accepts something: its fields, signing in, and its pages in a test', page: 'computer', kinds: ['computer'], headings: ['What it does, and what it never does', 'How it is written', 'Sign in', 'Tests'] },
  workbenches: { about: 'a step "workbench", in which an agent works with a shell of its own: commands, files, scripts, packages and tests in a closed box, and an agent that has one in all of its steps: the fields, what it can do there, and its files in a test', page: 'workbench', kinds: ['workbench'], headings: ['How it is written', 'What the agent can do there', 'Tests', 'What it does not do'] },
  map: { about: 'the business map: what every entry says, objects and links', headings: ['The business map', 'What every entry says', 'Business objects', 'Links'] },
  things: { about: 'what lies in several systems and is one thing, such as a customer with a number in each of them: its parts, the rule that makes one key of the keys, which system leads, a question that goes to several systems, and the words that the company uses', headings: ['Things', 'Key rules', 'Words'] },
  matches: { about: 'two lists that have no number in common, such as the clients of the support and the accounts of the CRM: which fields of the two are compared, and from where on a pair is sure', headings: ['Matches'] },
  reads: { about: 'reads and rules, with decision tables', headings: ['Reads', 'Rules'] },
  questions: { about: 'tables that agents may be asked about: what a question may do with each column, words that people use, which rows each role sees, conditions over rows, and the file of a table whose rows stand in the package', page: 'questions', headings: ['A table that may be asked', 'Which rows a person sees', 'A condition over rows', 'A number with one meaning'], also: { page: 'package-format', headings: ['Tables'] } },
  numbers: { about: 'a number with one meaning, such as turnover: every field of its file', headings: ['Numbers'] },
  examples: { about: 'a question whose answer was right, with its query, that later questions like it follow', headings: ['Examples'] },
  documents: { about: 'the documents of a package that a read can search, and the facts out of them, for questions whose answer goes over several documents, and the documents of a test', headings: ['Documents', 'Facts', 'The documents of a test'] },
  actions: { about: 'actions: key, check and limit, and for whom one acts', headings: ['Actions'] },
  approvals: { about: 'the approval of an action: when a person is asked, who decides and by when, an action in several parts or for another account than before, and the email and the page for somebody outside', headings: ['Approvals'] },
  templates: { about: 'a step that writes a file: a letter, a table, slides or a page of HTML from a template of the package, or from blocks, a text or a list, JSON for a program in the shape that it expects, and the fields of an agent that writes files itself ("write_files")', kinds: ['write-file'], headings: ['Templates'], also: { page: 'written-files', headings: ['A page of HTML', 'JSON'] } },
  scripts: { about: 'a step with a few lines of Python or JavaScript of its own: its fields and its file, what it gets, gives and can use, and its limits', kinds: ['script'], headings: ['Scripts'], also: { page: 'scripts', headings: ['What it gets and what it gives', 'What it can use', 'Limits'] } },
  calls: { about: 'the calls of reads and actions: what is sent, and what comes back', headings: ['Calls'] },
  connections: { about: 'the connections and models that a package names, and policies', headings: ['Connections and models', 'Policies'] },
  xml: { about: 'the calls of a system that is older than JSON: what is sent as XML or SOAP, how an answer in XML becomes a value, and a table (CSV) or a text as the answer of a read', page: 'xml', headings: ['Send XML', 'Send SOAP', 'How XML becomes a value', 'Read a table or a text', 'Character sets'] },
  others: { about: 'flows and agents of other projects of the company: how a step or a helper of a team uses one, in which releases, how a package offers its own, and what a test says for the other one', page: 'other-packages', headings: ['Offer something to others', 'Call a flow', 'Which release', 'Tests'] },
  tests: { about: 'tests of a package, and the limits of the format. The documents of a test stand in "documents"', headings: ['Tests', 'A file in a test', 'Limits of the format'] },
  groups: { about: 'a test that compares groups of people: the same cases with other made-up names, ages and addresses', page: 'fairness-tests', headings: ['What is changed', 'In which cases', 'What is compared'] },
  judges: { about: 'judges of answers: the ready ones, questions to a model with a scale, and checks by a program, for tests of texts that agents write', headings: ['Judges', 'Checks by a program'] },
  talks: { about: 'simulated users who talk with an agent, what they want of it, and a test with several messages', headings: ['Simulated users', 'Wishes'] },
  expressions: { about: 'values, signs, money, days, missing values and what a step knows', page: 'expressions', headings: ['Values from the case', 'Values that you write', 'Signs', 'Types do not change by themselves', 'Money', 'A value that is missing', 'Days', 'Texts with values', 'What a step knows', 'Limits'] },
  functions: { about: 'every function that an expression has: for texts, numbers, days, lists and objects', page: 'expressions', headings: ['Functions'] },
  lists: { about: 'filter, order, cut and add up a list with one expression, and what a condition in a decision table can say', page: 'expressions', headings: ['Lists', 'Decision tables'] },
}

const OF_TABLES: ReadonlySet<StudioFormatPart> = new Set(['questions', 'numbers', 'examples'])
const OF_COMPUTERS: ReadonlySet<StudioFormatPart> = new Set(['computers', 'workbenches'])
const OF_THINGS: ReadonlySet<StudioFormatPart> = new Set(['things', 'matches'])
const OF_JUDGES: ReadonlySet<StudioFormatPart> = new Set(['judges', 'talks'])
/** The parts and what each is about. What came with a new part of Studio, such as steps with code or judges, only where Studio offers it. */
export const formatPartsAbout = ({ hasScripts = false, hasComputers = false, hasFiles = false, hasOthers = false, hasGroups = false, hasTables = false, hasJudges = false, hasBases = false, hasContentRules = false, hasProtect = false, hasThings = false }: { hasScripts?: boolean; hasComputers?: boolean; hasFiles?: boolean; hasOthers?: boolean; hasGroups?: boolean; hasTables?: boolean; hasJudges?: boolean; hasBases?: boolean; hasContentRules?: boolean; hasProtect?: boolean; hasThings?: boolean }): string[] => STUDIO_FORMAT_PARTS.filter((part) => (hasScripts || part !== 'scripts') && (hasComputers || !OF_COMPUTERS.has(part)) && (hasFiles || part !== 'templates') && (hasOthers || part !== 'others') && (hasGroups || part !== 'groups') && (hasBases || part !== 'keeping') && (hasContentRules || part !== 'content') && (hasProtect || part !== 'protect') && (hasThings || !OF_THINGS.has(part)) && (hasTables || !OF_TABLES.has(part)) && (hasJudges || !OF_JUDGES.has(part))).map((part) => `${part}: ${PARTS[part].about}`)

/** The fields of one kind of step: from its name in bold up to the next one. */
const fieldsOf = (kind: string): RegExp => new RegExp(`^\\*\\*\`kind: ${kind}\`\\*\\*\\n[\\s\\S]*?(?=^\\*\\*\`kind: |(?![\\s\\S]))`, 'm')
const KINDS = 'The kinds of steps'
/** The fields of `sources` of a step are those of an agent, which stand in the part "agents". */
const AS_AT_AN_AGENT = /^\| `sources\..*\n/gm
/** The fields that name another package, and those that may use this one: the part "others" says them, and nobody else needs them. */
const OF_OTHERS = /^\| `(?:(?:team\.helpers\[\]\.)?(?:package|release|expects(?:\.\w+)*)|open_to|others(?:\[\][^`]*)?)`.*\n/gm
/** What the workbench of an agent is like has the same fields as that of a step: the part "workbenches" says them. */
const OF_WORKBENCHES = /^\| `workbench\..*\n/gm
/** The texts of an email have the same fields in each language, so they stand here once. */
const IN_GERMAN = /^\| `(?:\S+\.)?texts\.de\..*\n/gm
const SAME_IN_GERMAN = /^(\| `(?:\S+\.)?texts\.de` .*\| In German)\./gm
/** What an agent may write into files: the part about files says it. */
const OF_FILES = /^\| `write_files\..*\n/gm
/** How people talk with an agent: a part of its own says it, and most agents have none of it. */
const OF_CHATS = /^\| `chat\..*\n/gm
/** The fields of a call over SOAP: the part about XML says them. */
const OF_SOAP = /^\| `soap\..*\n/gm
/** How much newer documents count more, and on which day they have to hold: the part about documents says it. */
const OF_AGE = /^\| `(?:age\.|holds_on`).*\n/gm
/** One question to several sources, and a search for the documents about one thing: the part about things in several systems says both. */
const OF_ACROSS = /^\| `(?:across` .*|things` .* (?:The things that a question can be about|Only for a connection of the kind "knowledge").*|about` .* Only beside "things".*)\n/gm
/** How groups of people are compared: a part of its own says it. */
const OF_GROUPS = /^\| `expect\.alike\..*\n/gm
/** What a partner has encrypted or signed before a test begins: the part about these steps says it. */
const OF_PROTECT = /^\| `protect\[\]\..*\n/gm
/** What the texts of a package may hold: a part of its own says it, and most packages never write it. */
const OF_CONTENT = /^\| `content_rules\..*\n/gm
const APART = Object.values(PARTS).flatMap(({ kinds = [] }) => kinds)

/** A sentence that only leads to another page, which a model cannot open. */
const TO_ANOTHER_PAGE = /(^|[.:)][ \n])[^.|`]*\b[\w-]+\.md\.(?=\s|$)/gm
/** The sections of a page by their headings, each without the sections below it. Lines in an example never are headings. */
function sectionsOf(page: string): Map<string, string> {
  const text = readFileSync(new URL(`../../../../../docs/agents/${page}.md`, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
  const sections = new Map<string, string>()
  let [heading, lines, inExample] = ['', [] as string[], false]
  const close = () => sections.set(heading, lines.join('\n').replace(TO_ANOTHER_PAGE, '$1').replace(/\n{3,}/g, '\n\n').trim())
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) inExample = !inExample
    const next = inExample ? null : /^#{1,3} (.+)$/.exec(line)
    if (next) {
      close()
      heading = next[1]!
      lines = [line]
    } else if (inExample || !/^<!-- .* -->$/.test(line)) {
      // a link leads nowhere for a model
      lines.push(inExample ? line : line.replace(/\[([^[\]]+)\]\((?:(?!\]\()[^)\s])+\)/g, '$1'))
    }
  }
  close()
  return sections
}

const pages = new Map<string, Map<string, string>>()

function textUnder(heading: string, page: NonNullable<Texts['page']>): string {
  if (!pages.has(page)) pages.set(page, sectionsOf(page))
  const section = pages.get(page)!.get(heading)
  if (section === undefined) throw new Error(`docs/agents/${page}.md has no section "${heading}"`)
  return section
}

/** The pages whose text the parts are made of: the image of the service has them. */
export const FORMAT_PAGES: readonly string[] = [...new Set(Object.values(PARTS).flatMap(({ also, page = 'package-format' }) => ['package-format', page, ...(also ? [also.page ?? 'package-format'] : [])]))]

/** One part of the guide. The files are read once. */
export function formatHelp(part: StudioFormatPart): string {
  const { kinds = [], also, ...own } = PARTS[part]
  const steps = textUnder(KINDS, 'package-format')
  const inOneLanguage = (text: string) => text.replace(IN_GERMAN, '').replace(SAME_IN_GERMAN, '$1, with the same fields as in English.')
  const fields = kinds.map((kind) => fieldsOf(kind).exec(steps)![0].trim())
  const withoutOthers = (text: string) => (part === 'others' ? text : text.replace(OF_OTHERS, '')).replace(OF_GROUPS, '').replace(OF_WORKBENCHES, '').replace(OF_FILES, '').replace(OF_CHATS, '').replace(OF_SOAP, '').replace(OF_AGE, '').replace(OF_ACROSS, '').replace(OF_CONTENT, '').replace(OF_PROTECT, '')
  const texts = [own, ...(also ? [also] : [])].flatMap(({ headings, page = 'package-format' }) => headings.map((heading) => withoutOthers(textUnder(heading, page))))
  const below = (heading: string, rows: RegExp, of: string) => `The fields below ${of}:\n\n| Field | Needed | What stands there | Meaning |\n| --- | --- | --- | --- |\n${textUnder(heading, 'package-format').match(rows)!.join('').trim()}`
  const apart = part === 'chats' ? [below('Agents', OF_CHATS, '`chat` of an agent')] : part === 'xml' ? [below('Calls', OF_SOAP, '`soap` of a call')] : part === 'things' ? [below('Calls', OF_ACROSS, '`call` of a read with a question, or of a search in a knowledge base')] : part === 'documents' ? [below('Calls', OF_AGE, '`call` of a search in documents')] : part === 'groups' ? [below('Tests', OF_GROUPS, '`expect` of a test')] : part === 'templates' ? [below('Agents', OF_FILES, '`write_files` of an agent')] : part === 'content' ? [below('The head', OF_CONTENT, '`content_rules` of the head')] : part === 'protect' ? [below('Tests', OF_PROTECT, '`protect` of a test')] : []
  return inOneLanguage([...fields, ...apart, ...texts.map((text) => (text === withoutOthers(steps) ? APART.reduce((left, one) => left.replace(fieldsOf(one), ''), text).replace(AS_AT_AN_AGENT, '') : text))].join('\n\n'))
}
