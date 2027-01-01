/** DGN-3: how a scripted agent writes the designs of an area's features, knowing nothing but its prompt. */
import { designPageSections } from '@nexgile/spec-model/design-pages'
import { PAGE_NOTE, works } from './page-agent.ts'
import type { Called, Turn } from './run-world.ts'

/** One feature as its prompt tells it. */
export interface AskedDesign {
  title: string
  /** The name that its design has to have; null when it has one. */
  name: string | null
  document: string | null
  /** The keys of what is open, in their order. */
  open: string[]
  /** Everything that the prompt says of this feature. */
  text: string
}

const inside = (text: string, tag: string) => text.split(`<${tag}>\n`)[1]?.split(`\n</${tag}>`)[0] ?? null
/** The features that the prompt asks for, in their order. */
export const askedDesigns = (t: Turn): AskedDesign[] =>
  t.req.prompt
    .split('### What the project has')[0]!
    .split(/^#### Feature \d+$/m)
    .slice(1)
    .map((text) => ({
      title: inside(text, 'untrusted_title')!,
      name: /^Propose its design with `name` (\S+);/m.exec(text)?.[1] ?? null,
      document: /^Its design is there: document `([0-9a-f-]+)`/m.exec(text)?.[1] ?? null,
      open: [...(inside(text, 'untrusted_open_flags') ?? '').matchAll(/^- `([0-9a-f]{8})`/gm)].map((m) => m[1]!),
      text,
    }))

/** The first line of code that the prompt names, as a link. */
const codeOf = (t: Turn) => {
  const [repository, path = ''] = (inside(t.req.prompt, 'untrusted_places')?.split('\n')[0]?.slice(2) ?? `${t.req.repositories![0]!}//`).split('//')
  return `#[[file:${repository}//${path}${path === '' || path.endsWith('/') ? 'package.json' : ''}#L1]]`
}
const HEADINGS = designPageSections('feature').map((s) => s.heading)
/** The text of a design; `without`: a section that it forgets. */
export const designText = (t: Turn, title: string, o: { without?: string; say?: Record<string, string> } = {}): string =>
  HEADINGS.filter((h) => h !== o.without)
    .map((h, i) => `## ${h}\n\n${o.say?.[h] ?? `Step ${i + 1} of ${title} ${codeOf(t)}.`}\n`)
    .join('\n')
export const openOf = (f: AskedDesign) => f.open.map((flag) => ({ flag, today: `The code goes on without asking about ${flag}.`, otherwise: `Takes one more condition in the part of ${flag}.` }))
export const proposeDesign = (t: Turn, f: AskedDesign, more: Record<string, unknown> = {}): Promise<Called> =>
  t.callWithRules('propose_document', { type: 'system_design', name: f.name, title: 'Whatever it calls it', scope: 'service', summary: 'From the code', markdown: designText(t, f.title), open: openOf(f), ...more })

/** A sentence of a design that is there: the last line of its text. */
export const sentenceOf = (f: AskedDesign) => inside(f.text, 'untrusted_design')!.trim().split('\n').at(-1)!

/** Writes the design of every feature that has none, and suggests one sentence in each that is there. */
export async function writeDesigns(t: Turn): Promise<string> {
  for (const f of askedDesigns(t)) {
    if (f.document === null) works(await proposeDesign(t, f))
    else works(await t.callWithRules('suggest_spec_change', { document: f.document, kind: 'insert', quote: { exact: sentenceOf(f) }, text: ` The code also does ${f.title}.`, note: PAGE_NOTE }))
  }
  return 'The designs are written.'
}
