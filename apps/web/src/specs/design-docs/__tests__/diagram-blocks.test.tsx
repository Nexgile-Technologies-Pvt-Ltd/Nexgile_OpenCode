/**
 * WRK-5: which blocks of an item, a comment or feedback are drawn, with the new screens and without them, and where `/` offers an
 * example. How one is drawn: `diagram.browser.test.ts`; in the running application: `e2e/specs/specs-diagrams.e2e.ts`.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import type { MySetupHandover } from '@nexgile/platform-client'
import { renderRawInlineMermaidSvg } from '@nexgile/ui/markdown/mermaid-raw-svg'
import { flagsStore } from '../../../shell/flags'
import { HandedOrg } from '../../../shell/OrgRoute'
import { en, render, textOf } from '../../__tests__/fixtures'
import { CommentMarkdown } from '../../comments/markdown'
import { parseCommentMarkdown } from '../../comments/read-markdown'
import { BodyDiagrams } from '../../feedback/quotes'
import { DIAGRAM_EXAMPLES, DiagramArea, slashOnEmptyLine } from '../DiagramArea'
import { previewOf } from '../mermaid-preview'

const FLOW = 'flowchart LR\n  A --> B'
const block = (language: string, text = FLOW) => `\`\`\`${language}\n${text}\n\`\`\``
const isDiagram = (body: string) => parseCommentMarkdown(body).flatMap((it) => (it.type === 'code' ? [it.isDiagram] : []))

const { isSetOn } = flagsStore
let isOn = true
beforeEach(() => {
  isOn = true
  flagsStore.isSetOn = () => isOn
})
afterEach(() => { flagsStore.isSetOn = isSetOn })
const inShop = (it: ReactElement) => render(<HandedOrg handover={{ orgId: '01890000-0000-7000-8000-000000000001', slug: 'a', orgName: 'A', step: 'ai' } as unknown as MySetupHandover}>{it}</HandedOrg>)
const comment = (body: string) => inShop(<CommentMarkdown body={body} mentionLabel={(name) => name} />)

describe('which blocks are drawn', () => {
  test('a block of mermaid, however its first line is written; no other language, and no text that only names it', () => {
    expect(isDiagram(block('mermaid'))).toEqual([true])
    expect(isDiagram(block('Mermaid'))).toEqual([true])
    expect(isDiagram(block(' mermaid'))).toEqual([true])
    expect(isDiagram(block('mermaid title="The way"'))).toEqual([true])
    expect(isDiagram([block(''), block('ts'), block('mermaidjs'), block('text mermaid')].join('\n\n'))).toEqual([false, false, false, false])
    expect(isDiagram(`mermaid\n${FLOW}\n\nand \`mermaid\``)).toEqual([])
  })

  test('its text is the one between the fences, as written, also without an end', () => {
    expect(parseCommentMarkdown(`Before\n${block('mermaid', 'flowchart LR\n\n  A["1 < 2"] --> B')}\nafter`)).toMatchObject([
      { type: 'paragraph' }, { type: 'code', isDiagram: true, text: 'flowchart LR\n\n  A["1 < 2"] --> B' }, { type: 'paragraph' },
    ])
    expect(parseCommentMarkdown(`\`\`\`mermaid\n${FLOW}`)).toEqual([{ type: 'code', isDiagram: true, text: FLOW }])
  })

  test('with the new screens it says that it draws, with the text under it; in a quote too', () => {
    for (const body of [block('mermaid'), `> Look:\n${block('mermaid').replace(/^/gm, '> ')}`]) {
      const html = comment(body)
      expect(html).toContain('data-diagram="drawing"')
      expect(html).toContain('aria-busy="true"')
      expect(html).toContain('flowchart LR\n  A --&gt; B')
      expect(textOf(html)).toContain(en('specs.designDocs.mermaid.drawing'))
    }
    expect(comment(block('ts'))).not.toContain('data-diagram')
  })

  test('without them it is code, as every other block', () => {
    isOn = false
    expect(comment(block('mermaid'))).toBe(comment(block('ts')))
    expect(comment(block('mermaid'))).not.toContain('data-diagram')
    expect(inShop(<BodyDiagrams body={block('mermaid')} />)).toBe('')
  })

  test('under feedback only what draws, because its text stands above', () => {
    const html = inShop(<BodyDiagrams body={`I would like:\n\n${block('mermaid')}\n\n${block('ts', 'const a = 1')}`} />)
    expect(html.match(/data-diagram=/g)).toHaveLength(1)
    expect(textOf(html)).toBe(en('specs.designDocs.mermaid.drawing'))
  })
})

describe('/ on an empty line', () => {
  /** The caret is where the | stands. */
  const at = (text: string) => slashOnEmptyLine(text.replace('|', ''), text.indexOf('|'))

  test('alone on its line, with what was typed after it', () => {
    expect(at('/|')).toEqual({ start: 0, query: '' })
    expect(at('/Fl|')).toEqual({ start: 0, query: 'fl' })
    expect(at('one\n/|\ntwo')).toEqual({ start: 4, query: '' })
    expect(at('one\n  /s|  \ntwo')).toEqual({ start: 4, query: 's' })
  })

  test('not in a line, before one, in an address or a path, or with the caret elsewhere', () => {
    for (const text of ['|', '|/', 'a/|', 'and /|', '/|x', '/a|b', 'https://|', '/two words|', '/\n|', `/${'x'.repeat(21)}|`]) expect(at(text)).toBeNull()
  })

  test('each example is drawn whole', () => {
    expect(DIAGRAM_EXAMPLES.map(({ id }) => id)).toEqual(['flow', 'sequence', 'states'])
    for (const { text } of DIAGRAM_EXAMPLES) expect(previewOf(text, renderRawInlineMermaidSvg)).toMatchObject({ kind: 'svg', unread: null })
  })

  test('the box says how, with the new screens only', () => {
    const area = () => inShop(<DiagramArea id="box" aria-describedby="other" value="/" onText={() => {}} />)
    expect(textOf(area())).toContain(en('specs.designDocs.mermaid.slash'))
    expect(area()).toMatch(/aria-describedby="other [^"]+-hint"/)
    isOn = false
    expect(area()).toBe('<textarea id="box" aria-describedby="other">/</textarea>')
  })
})
