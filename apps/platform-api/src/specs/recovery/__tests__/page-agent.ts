/** DGN-2: how a scripted agent writes the page of the system's design that it is asked for, knowing nothing but its prompt. */
import { expect } from 'bun:test'
import { designPageSections } from '@nexgile/spec-model/design-pages'
import type { Called, Turn } from './run-world.ts'

/** Why it suggests something in a page that is there. */
export const PAGE_NOTE = 'What the page has to say.'
const REPO = (t: Turn) => t.req.repositories![0]!
/** Its first place, from the prompt. */
export const placeOf = (t: Turn) => /<untrusted_page kind="\w+">[\s\S]*?\n- (\S+)\n/.exec(t.req.prompt)?.[1] ?? `${REPO(t)}//`
export const block = (t: Turn, tag: string) => t.req.prompt.split(`<${tag}>\n`)[1]?.split(`\n</${tag}>`)[0] ?? null
export const headings = (t: Turn) => designPageSections(t.page!.kind).map((s) => s.heading)
const FILES: Record<string, string> = { 'services/ordering-api/': 'src/index.ts', 'services/orders/': 'index.ts' }
const codeOf = (t: Turn) => {
  const [repository, path = ''] = placeOf(t).split('//')
  return `#[[file:${repository}//${path}${FILES[path] ?? 'package.json'}#L1]]`
}
/** A whole page; `say`: the text of some sections; `without`: a section that it forgets. */
export function textOf(t: Turn, o: { say?: Record<string, string>; without?: string; empty?: string } = {}): string {
  return headings(t)
    .filter((h) => h !== o.without)
    .map((h, i) => (h === o.empty ? `## ${h}\n` : `## ${h}\n\n${o.say?.[h] ?? `Point ${i + 1} of what only ${t.page!.title} keeps ${codeOf(t)}.`}\n`))
    .join('\n')
}
export const propose = (t: Turn, markdown = textOf(t), more: Record<string, unknown> = {}): Promise<Called> =>
  t.callWithRules('propose_document', { type: 'system_design', title: 'A title of its own', scope: 'module', summary: 'From the code', markdown, ...more })
export const suggest = (t: Turn, document: string, exact: string, text: string) => t.callWithRules('suggest_spec_change', { document, kind: 'replace', quote: { exact }, text, note: PAGE_NOTE })
/** The document of a page that the project has. */
export const existing = (t: Turn) => /suggest changes with suggest_spec_change \(document `([0-9a-f-]+)`\)/.exec(t.req.prompt)?.[1] ?? null
export const hintsOf = (t: Turn) => block(t, 'untrusted_page_text')!.split('\n').filter((l) => /^_.+_$/.test(l))
export const works = (c: Called) => expect({ isError: c.isError, text: c.isError ? c.text : '' }).toEqual({ isError: false, text: '' })

/** Writes the page, or says in the one that is there what each line in italics asks for. */
export async function writePage(t: Turn): Promise<string> {
  const id = existing(t)
  if (id === null) works(await propose(t))
  else for (const [i, hint] of hintsOf(t).entries()) works(await suggest(t, id, hint, `Section ${i + 1} of the system.`))
  return 'The page is written.'
}
