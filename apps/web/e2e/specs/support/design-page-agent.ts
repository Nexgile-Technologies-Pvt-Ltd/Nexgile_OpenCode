/**
 * DGN-2: a scripted model that writes the page of the system's design that a long recovery run asks for, from its prompt alone: a new page is
 * proposed whole, one that the project has gets a suggestion for each line in italics. And (DGN-3) one that writes the designs of the features.
 */
import { asksForDesigns, designsAsked, designText } from '../../../../platform-api/test/helpers/design-answers.ts'
import type { FakeToolCall, FakeTurn } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { offeredToolName } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { promptOf, stepOfTurn, type Body } from './scripted-prompt.ts'

export interface AskedPage {
  kind: 'overview' | 'part' | 'piece'
  title: string
  /** Its first place, `owner/name//path`; null: it has none. */
  place: string | null
  sections: string[]
  /** The document that the project has. */
  document: string | null
  text: string
}

/** The page that a request asks for; null: it asks for something else. */
export function askedPage(body: Body): AskedPage | null {
  const text = promptOf(body, '## This answer writes one page of the system')
  if (text === null) return null
  const [, kind, title] = /<untrusted_page kind="(overview|part|piece)">\n(.*)/.exec(text)!
  return {
    kind: kind as AskedPage['kind'],
    title: title!,
    place: /<untrusted_page kind="\w+">\n.*\nIts code is in:\n- (\S+)/.exec(text)?.[1] ?? null,
    sections: [...(text.split('The page has exactly these sections')[1]?.split('\n\n')[1] ?? '').matchAll(/^- \*\*(.+?)\*\*: /gm)].map((m) => m[1]!),
    document: /suggest_spec_change \(document `([0-9a-f-]+)`\)/.exec(text)?.[1] ?? null,
    text,
  }
}

/** What the page of a part says in the section with this heading; `null`: the usual sentence. */
export type SaidInPage = (page: AskedPage, section: string) => string | null

/** The next step of an answer that writes designs of features (DGN-3), `null` when something else is asked: each design has its sections, and says something of each open point. */
export function designsTurn(body: Body, project: string): FakeTurn | null {
  const text = promptOf(body, '## This answer writes how some features work inside')
  if (text === null || !asksForDesigns(text)) return null
  const [skill, propose] = [offeredToolName(body as never, /read_skill$/), offeredToolName(body as never, /propose_document$/)]
  const step = stepOfTurn(body)
  const asked = designsAsked(text)
  if (step > 1 || asked.length === 0 || !skill || !propose) return { content: 'The designs are written.' }
  if (step === 0) return { toolCalls: [{ name: skill, arguments: { project, skill: 'design-writing-rules' } }] }
  return { toolCalls: asked.map(({ feature, name, open }): FakeToolCall => ({ name: propose, arguments: { type: 'system_design', title: `${feature} design`, name, summary: `How "${feature}" works inside`, markdown: designText(), ...(open.length > 0 ? { open } : {}) } })) }
}

/** The next step of the answer to such a request or to one for designs, `null` when it asks for something else. */
export function pageTurn(body: Body, project: string, say: SaidInPage = () => null): FakeTurn | null {
  const page = askedPage(body)
  if (!page) return designsTurn(body, project)
  const step = stepOfTurn(body)
  const tool = (name: string) => offeredToolName(body as never, new RegExp(`${name}$`))
  const [skill, propose, suggest] = [tool('read_skill'), tool('propose_document'), tool('suggest_spec_change')]
  if (step > 1 || !skill) return { content: 'The page is written.' }
  if (step === 0) return { toolCalls: [{ name: skill, arguments: { project, skill: 'design-writing-rules' } }] }
  const said = (section: string) => say(page, section) ?? `What only ${page.title} says of this${page.place ? ` #[[folder:${page.place.replace(/\/$/, '')}]]` : ''}.`
  if (!page.document) return propose ? { toolCalls: [{ name: propose, arguments: { type: 'system_design', title: page.title, summary: `How ${page.title} works`, markdown: page.sections.map((s) => `## ${s}\n\n${said(s)}\n`).join('\n') } }] } : { content: 'propose_document was not offered.' }
  const now = page.text.split('<untrusted_page_text>\n')[1]?.split('\n</untrusted_page_text>')[0] ?? ''
  const hints = [...now.matchAll(/^## (.+)\n\n(_.+_)$/gm)]
  if (!suggest || hints.length === 0) return { content: 'Nothing is wrong or missing.' }
  return { toolCalls: hints.map(([, heading, hint]): FakeToolCall => ({ name: suggest, arguments: { document: page.document, kind: 'replace', quote: { exact: hint }, text: said(heading!), note: 'What the page has to say.' } })) }
}
