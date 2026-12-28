/**
 * What the files of a package may say, for the assistant's model (STU-3): the pages that people read, docs/agents/package-format.md,
 * expressions.md and questions.md, in parts, so that the model reads only what it needs. The lists of fields in them are made from the schemas.
 */
import { readFileSync } from 'node:fs'
import { STUDIO_FORMAT_PARTS, type StudioFormatPart } from '@nexgile/platform-client'

interface Part {
  about: string
  page?: 'package-format' | 'expressions' | 'questions'
  /** Headings of the page. A part has the text under each of them, up to the next heading. */
  headings: string[]
}

const PARTS: Readonly<Record<StudioFormatPart, Part>> = {
  basics: { about: 'the files of a package, the words that hold everywhere, the head and the shapes of data', headings: ['The files', 'Words that hold everywhere', 'The head', 'Shapes of data', 'What the text holds'] },
  agents: { about: 'an agent: its instructions, tools, answer and budget', headings: ['Agents', 'Skills'] },
  workflows: { about: 'a workflow: a whole example, and what starts it', headings: ['Workflows', 'Starting a workflow'] },
  steps: { about: 'the kinds of steps, and the form of a question to a person', headings: ['The kinds of steps', 'The form of a question'] },
  map: { about: 'the business map: what every entry says, objects and links', headings: ['The business map', 'What every entry says', 'Business objects', 'Links'] },
  reads: { about: 'reads and rules, with decision tables', headings: ['Reads', 'Rules'] },
  questions: { about: 'tables that agents may be asked about: what a question may do with each column, words that people use, which rows each role sees, and conditions over rows', page: 'questions', headings: ['A table that may be asked', 'Which rows a person sees', 'A condition over rows', 'A number with one meaning'] },
  numbers: { about: 'a number with one meaning, such as turnover: every field of its file', headings: ['Numbers'] },
  documents: { about: 'the documents of a package that a read can search, and the facts out of them, for questions whose answer goes over several documents', headings: ['Documents', 'Facts'] },
  actions: { about: 'actions: key, check, limit and approval', headings: ['Actions'] },
  calls: { about: 'the calls of reads and actions, connections, models and policies', headings: ['Calls', 'Connections and models', 'Policies'] },
  tests: { about: 'tests of a package, with their documents, and the limits of the format', headings: ['Tests', 'The documents of a test', 'A file in a test', 'Limits of the format'] },
  judges: { about: 'judges of answers: the ready ones, questions to a model with a scale, and checks by a program, for tests of texts that agents write', headings: ['Judges', 'Checks by a program'] },
  expressions: { about: 'values, signs, money, days, missing values and what a step knows', page: 'expressions', headings: ['Values from the case', 'Values that you write', 'Signs', 'Types do not change by themselves', 'Money', 'A value that is missing', 'Days', 'Texts with values', 'What a step knows', 'Limits'] },
  functions: { about: 'every function that an expression has: for texts, numbers, days, lists and objects', page: 'expressions', headings: ['Functions'] },
  lists: { about: 'filter, order, cut and add up a list with one expression, and what a condition in a decision table can say', page: 'expressions', headings: ['Lists', 'Decision tables'] },
}

export const FORMAT_PARTS_ABOUT = STUDIO_FORMAT_PARTS.map((part) => `${part}: ${PARTS[part].about}`).join('\n')

/** The sections of a page by their headings, each without the sections below it. Lines in an example never are headings. */
function sectionsOf(page: string): Map<string, string> {
  const text = readFileSync(new URL(`../../../../../docs/agents/${page}.md`, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
  const sections = new Map<string, string>()
  let [heading, lines, inExample] = ['', [] as string[], false]
  const close = () => sections.set(heading, lines.join('\n').replace(/\n{3,}/g, '\n\n').trim())
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) inExample = !inExample
    const next = inExample ? null : /^#{1,3} (.+)$/.exec(line)
    if (next) {
      close()
      heading = next[1]!
      lines = [line]
    } else if (inExample || !/^<!-- .* -->$/.test(line)) {
      // a link leads nowhere for a model
      lines.push(inExample ? line : line.replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1'))
    }
  }
  close()
  return sections
}

const pages = new Map<string, Map<string, string>>()

/** One part of the guide. The files are read once. */
export function formatHelp(part: StudioFormatPart): string {
  const { headings, page = 'package-format' } = PARTS[part]
  if (!pages.has(page)) pages.set(page, sectionsOf(page))
  return headings
    .map((heading) => {
      const section = pages.get(page)!.get(heading)
      if (section === undefined) throw new Error(`docs/agents/${page}.md has no section "${heading}"`)
      return section
    })
    .join('\n\n')
}
