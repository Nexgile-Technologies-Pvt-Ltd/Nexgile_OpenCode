/** DGN-1: what the map says of a part that only an agent saw, and for whom it has the button. The press itself is in e2e/specs/specs-design-map-run.e2e.ts. */
import { expect, test } from 'bun:test'
import { createElement } from 'react'
import type { DesignMapBox } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { ConcludedNote } from '../ConcludedNote'
import { box } from './a-system'

const nothing = () => {}
const EVIL = '<img src=x onerror=alert(1)>'
const note = (b: DesignMapBox, mayChange = true) =>
  render(createElement(ConcludedNote, { box: b, at: { orgSlug: 'acme', projectKey: 'SHOP' }, orgId: 'o', projectId: 'p', client: { call: async () => ({}) as never }, onConfirmed: mayChange ? nothing : null, onStale: nothing }))
const place = (path: string, line: number | null, url: string | null = null) => ({ repository: 'acme/shop', path, line, url })

test('a part that only an agent saw shows the lines, each a link where the repository can be opened, and the button for whoever may change the map', () => {
  const b = box('Parcel carrier', { concludedFrom: [place('src/labels.ts', 12, 'https://git.example.test/acme/shop/labels.ts#L12'), place('jobs/totals.sql', null)] })
  const html = note(b)
  expect(textOf(html)).toContain(en('specs.designMap.box.concluded'))
  expect([...html.matchAll(/data-box-concluded-from="([^"]+)"/g)].map((m) => m[1])).toEqual(['src/labels.ts:12', 'jobs/totals.sql'])
  expect(html).toContain('href="https://git.example.test/acme/shop/labels.ts#L12"')
  expect(html.match(/<a /g)).toHaveLength(1)
  expect(html).toContain('data-box-confirm=""')
  expect(note(b, false)).not.toContain('data-box-confirm')
  expect(textOf(note(b, false))).toContain('src/labels.ts:12')
})
test('any other part has no such note, and a path is never read as a page', () => {
  expect(note(box('Orders'))).toBe('')
  expect(note(box('Orders', { concludedFrom: [] }))).toBe('')
  expect(note(box('Orders', { concludedFrom: [place(EVIL, 1)] }))).not.toContain('<img')
})
