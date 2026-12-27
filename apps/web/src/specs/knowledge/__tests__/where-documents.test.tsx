/**
 * "Where are your documents?": every kind of connection that a place can be chosen from is one of the homes, the next step
 * under the one that is chosen, and an example that says that it is one. In a browser: `specs-knowledge-sharepoint.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_CHOOSABLE_KINDS } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { DocumentsNextStep, WhereDocumentsCard } from '../WhereDocuments'
import { connectionOf, DOCUMENT_HOMES } from '../where-documents-model'

const nothing = () => {}
const of = (id: string) => DOCUMENT_HOMES.find((home) => home.id === id)!

describe('Where are your documents?', () => {
  test('each place that files are copied from is there once, and the systems the agent asks', () => {
    const kinds: string[] = [...KNOWLEDGE_CHOOSABLE_KINDS, 'mcp']
    expect(DOCUMENT_HOMES.flatMap((home): string[] => [...home.kinds]).sort()).toEqual(kinds.sort())
  })

  test('one is chosen, and beside it is an example that says so', () => {
    for (const home of DOCUMENT_HOMES) {
      const html = render(<WhereDocumentsCard homes={DOCUMENT_HOMES} home={home} onHome={nothing} />)
      expect([...html.matchAll(/data-where="(\w+)"/g)].map((m) => m[1]!)).toEqual(DOCUMENT_HOMES.map((one) => one.id))
      expect([...html.matchAll(/<input[^>]*>/g)].filter(([input]) => input.includes('checked')).map(([input]) => /value="(\w+)"/.exec(input)![1]!)).toEqual([home.id])
      expect(textOf(html)).toContain('Example')
      expect(textOf(html)).not.toMatch(/specs\.|\{\{/)
    }
  })

  test('not connected: the form of its connection and the guide', () => {
    for (const home of DOCUMENT_HOMES) {
      const html = render(<DocumentsNextStep home={home} connection={null} orgSlug="acme" onChoose={nothing} />)
      expect(html).toContain(`href="/o/acme/settings/connections?connect=${home.kinds[0]}"`)
      expect(html).toMatch(/href="\/guides\/connect-[a-z-]+" target="_blank" rel="noopener"/)
      expect(html).not.toContain('data-knowledge-connect')
      expect(textOf(html)).not.toMatch(/specs\.|\{\{/)
    }
  })

  test('connected: what is read there is chosen; a system that is only asked has its switch further down', () => {
    for (const home of DOCUMENT_HOMES) {
      const html = render(<DocumentsNextStep home={home} connection={{ id: 'one', kind: home.kinds[0] }} orgSlug="acme" onChoose={nothing} />)
      expect(html.includes('data-knowledge-connect')).toBe(home.id !== 'other')
      expect(html.includes('data-documents-below')).toBe(home.id === 'other')
      expect(html).not.toContain('data-documents-connect')
      expect(textOf(html)).not.toMatch(/specs\.|\{\{/)
    }
  })

  test('a paused connection gives nothing now, and one that has expired says so in its dialog', () => {
    expect(connectionOf(of('confluence'), [{ kind: 'confluence_datacenter', state: 'paused' }])).toBeNull()
    expect(connectionOf(of('confluence'), [{ kind: 'sharepoint', state: 'ok' }, { kind: 'confluence_datacenter', state: 'expired' }])).toEqual({ kind: 'confluence_datacenter', state: 'expired' })
  })
})
