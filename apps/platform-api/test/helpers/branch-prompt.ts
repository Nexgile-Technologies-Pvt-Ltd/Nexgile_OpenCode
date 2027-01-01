/**
 * What the prompt of a branch of a long run says (WHL-3, WHL-7; docs/specs/recovery-runs.md, "Branches"), and the one of the row that writes
 * the designs of a branch's features (DGN-3), for the programs and tests that play its agent: branch-world.ts, and the walk through a very large
 * product (infra/load/specs).
 */
import { asksForDesigns, designsAsked } from './design-answers.ts'

export type PageKind = 'feature' | 'system_design' | 'product'

/** What a prompt says of a page that is left. */
export interface LeftPage {
  title: string
  code: string
  kind: PageKind
  /** The titles that an answer before this one planned and did not write; null: nobody began it. */
  missing: string[] | null
  /** WHL-7: a feature for later. */
  isLater?: true
  /** Of a design: the name that its prompt gives it. WHL-7: of a page of the product itself, with the document that the project has of it. */
  name?: string
  documentId?: string
}

export interface SaidInPrompt {
  kind: 'branch' | 'designs'
  /** The titles of its features, in the order of the prompt. None: it writes the pages of a new product. */
  features: string[]
  left: LeftPage[]
  /** What the prompt names besides them: the features next to these, and all others. */
  others: string[]
}

const FEATURE = /^\d+\. (.+?)((?: \[(?:later|idea)\])*)\n {3}To write: (.*)(?:\n {3}The ids of its rules: REQ-(.+?)-001)?/gm
const PRODUCT_PAGE = /(?:Write the rest of it, with goesOn, from (.*?) on.*\n)?<untrusted_page name="([^"]+)" title="([^"]+)"(?: document="([^"]+)")?>/g
const quoted = (words: string): string[] => [...words.matchAll(/"([^"]*)"/g)].map((m) => m[1]!)

/** What the prompt of an answer says that is left, and which other pages it names. */
export function saidIn(prompt: string): SaidInPrompt {
  const features: string[] = []
  const left: LeftPage[] = []
  if (asksForDesigns(prompt)) {
    left.push(...designsAsked(prompt).map(({ feature, name }): LeftPage => ({ title: feature, code: '', kind: 'system_design', missing: null, name })))
    const others = [...(/<untrusted_features>([\s\S]*?)<\/untrusted_features>/.exec(prompt)?.[1] ?? '').matchAll(/^- \[(.+)\]\(\S+\)/gm)].map((m) => m[1]!)
    return { kind: 'designs', features: left.map((p) => p.title), left, others }
  }
  for (const [, missing, name, title, documentId] of prompt.matchAll(PRODUCT_PAGE)) left.push({ title: title!, code: '', kind: 'product', missing: missing === undefined ? null : quoted(missing), name: name!, ...(documentId ? { documentId } : {}) })
  for (const [, title, marks, words, code = ''] of prompt.matchAll(FEATURE)) {
    features.push(title!)
    const of = (kind: PageKind, word: string): LeftPage[] => {
      const rest = new RegExp(`the rest of its ${word}, with goesOn, from (.*?) on(?:,|$| \\()`).exec(words!)
      if (rest) return [{ title: title!, code: code!, kind, missing: quoted(rest[1]!), ...(marks!.includes('later') ? { isLater: true as const } : {}) }]
      return new RegExp(`\\bits ${word}(?! is there| and its design are there)`).test(words!) && !words!.startsWith('nothing') ? [{ title: title!, code, kind, missing: null, ...(marks!.includes('later') ? { isLater: true as const } : {}) }] : []
    }
    left.push(...of('feature', 'page'), ...of('system_design', 'design'))
  }
  const inside = (tag: string) => (new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(prompt)?.[1] ?? '').split('\n').flatMap((line) => /^- (.+?)(?: \[later\])?(?: \| |$)/.exec(line)?.[1] ?? [])
  return { kind: 'branch', features, left, others: [...inside('untrusted_neighbours'), ...inside('untrusted_pages')] }
}
