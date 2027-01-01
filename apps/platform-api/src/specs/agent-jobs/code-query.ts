/**
 * The code search of a design draft (SAG-07 step 6): what SAG-01's dispatcher asks the project's code index for.
 *
 * The query is the spec's name and the headings of its documents (the design document's own first, then the
 * requirements or bugfix document's), without the headings every spec has ("Introduction", "Acceptance Criteria",
 * "Requirement 3"...) and without a numbered label in front of one ("Requirement 1: Idle logout" is "Idle logout"),
 * each kept once, at most `CODE_QUERY_MAX_CHARS` characters. The index searches words and
 * identifiers (`tokenize`), so a heading like "Mention parser" meets `parseMentions`.
 *
 * What the project's terms say the code calls a thing (LNG-4) is searched for too: a design for the "Customer number"
 * gets the code of `KUNDNR`. The names have `CODE_NAMES_MAX_CHARS` of the query for themselves, so that a document with
 * many headings leaves room for them.
 */
import type { SpecAgentDocument } from '@nexgile/spec-model'
import { englishRequirementHeading, SPEC_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { starterHeadings } from '@nexgile/spec-model/starter-texts'
import { withCodeNames, type Term } from '@nexgile/spec-model/terms'

export const CODE_QUERY_MAX_CHARS = 500
/** What the headings leave for the code names, when a term has one. */
export const CODE_NAMES_MAX_CHARS = 120

/** Heading words that every spec has: a heading made of these (and numbers) says nothing about the code. */
const GENERIC = new Set([
  'acceptance', 'appendix', 'architecture', 'background', 'bug', 'bugfix', 'change', 'changes', 'component', 'components',
  'context', 'criteria', 'criterion', 'current', 'decision', 'decisions', 'description', 'design', 'detail', 'details', 'document', 'documents',
  'expected', 'feature', 'functional', 'glossary', 'goal', 'goals', 'high', 'interface', 'interfaces', 'introduction',
  'issue', 'level', 'low', 'non', 'note', 'notes', 'open', 'overview', 'plan', 'question', 'questions', 'reference',
  'references', 'requirement', 'requirements', 'reproduce', 'risk', 'risks', 'scope', 'spec', 'specification', 'steps', 'story', 'strategy',
  'summary', 'task', 'tasks', 'testing', 'tests', 'to', 'user', 'stories', 'and', 'the', 'of', 'a', 'an', 'for', 'in',
])

/** LNG-3: the headings a document in German or French starts with; one of them as it is says nothing either. */
const STARTER_HEADINGS = new Set(SPEC_LANGUAGES.filter((language) => language !== 'en').flatMap((language) => starterHeadings(language).map((heading) => heading.toLowerCase())))

const HEADING = /^#{1,6}\s+(?!\s)(.+?)(?<!\s)\s*(?:(?<!#)#+\s*)?$/gm
/** Fenced code blocks: a `# comment` in one is not a heading. */
const FENCE = /^(`{3,}(?!`)|~{3,}(?!~))[^\n]*\n[\s\S]*?^\1[^\n]*$/gm

/** A numbered label in front of a heading ("Requirement 1:", "Task 2.", "User story 3 -"): only what follows it says something. */
const LABEL = /^(?:requirement|req|user story|story|task|bug|issue|step|phase)\s*\d+(?:\.\d+)*(?:\s*[:.)-])?\s+(?=\S)/i

/** The words of a heading worth searching, or '' when every word is generic. */
function headingText(heading: string): string {
  const text = englishRequirementHeading(heading.replace(/[`*~[\]()<>]/g, ' ').replace(/\s+/g, ' ').trim()).replace(LABEL, '')
  // `Designdokument: Kasse` is its document's name and the spec's
  if (STARTER_HEADINGS.has(text.toLowerCase()) || STARTER_HEADINGS.has(text.split(/\s?:/)[0]!.toLowerCase())) return ''
  const words = text.split(' ').filter((w) => /[\p{L}]/u.test(w))
  return words.some((w) => !GENERIC.has(w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''))) ? text : ''
}

/**
 * The query of a design target: the spec's name, then the headings of the design document and of the other spec
 * documents (steering documents are left out), then what the code calls the terms in them. '' when there is nothing to
 * search with.
 */
export function codeQueryOf(specName: string, documents: readonly Pick<SpecAgentDocument, 'target' | 'markdown'>[], terms: readonly Term[] = []): string {
  const parts: string[] = []
  const seen = new Set<string>()
  const add = (text: string) => {
    const key = text.toLowerCase()
    if (!text || seen.has(key)) return
    seen.add(key)
    parts.push(text)
  }
  add(headingText(specName))
  const ordered = [...documents.filter((d) => d.target === 'design'), ...documents.filter((d) => d.target === 'requirements' || d.target === 'bugfix')]
  for (const doc of ordered) {
    const prose = doc.markdown.replace(FENCE, '')
    for (const m of prose.matchAll(HEADING)) add(headingText(m[1] ?? ''))
  }
  const room = terms.some((t) => t.codeName) ? CODE_QUERY_MAX_CHARS - CODE_NAMES_MAX_CHARS : CODE_QUERY_MAX_CHARS
  let query = ''
  for (const part of parts) {
    const next = query ? `${query} ${part}` : part
    if (next.length > room) break
    query = next
  }
  return withCodeNames(query, terms, CODE_QUERY_MAX_CHARS).query
}
