/** EVR-3: "Dictation" on Settings > AI (`DictationPanel.tsx`), rendered on the server with the real English strings. In the running app: e2e/dictation.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { OrgDictation } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { DictationPlaceView, type DictationPlaceViewProps } from '../DictationPanel'

const words = (key: string, values?: Record<string, unknown>) => en(`web.settings.ai.dictation.${key}`, values)
const speech = { connection: 'speech', name: 'Our speech service', model: 'whisper-1', isEverywhere: true }
const stored = (o: Partial<OrgDictation> = {}): OrgDictation => ({ place: { kind: 'any' }, isGone: false, connections: [speech], maySend: true, mayChange: true, version: 3, updatedAt: null, ...o })
const view = (now: OrgDictation, o: Partial<DictationPlaceViewProps> = {}) => render(<DictationPlaceView stored={now} place={now.place} busy={false} isSaved={false} problem={null} onChange={() => {}} onSave={() => {}} onReload={() => {}} {...o} />)
const saveButton = (html: string) => /<button[^>]*type="submit"[^>]*>/.exec(html)![0]

describe('who may change it', () => {
  test('three choices, the stored one checked; Save only after a change', () => {
    const html = view(stored())
    expect([...html.matchAll(/data-choice="dictation:(\w+)"/g)].map(([, kind]) => kind)).toEqual(['any', 'connection', 'browser'])
    expect(html).toMatch(/<input[^>]*checked=""[^>]*data-choice="dictation:any"|data-choice="dictation:any"[^>]*checked=""/)
    expect(saveButton(html)).toContain('disabled=""')
    expect(saveButton(view(stored(), { place: { kind: 'browser' } }))).not.toContain('disabled=""')
    expect(saveButton(view(stored(), { place: { kind: 'browser' }, busy: true }))).toContain('disabled=""')
  })

  test('no connection can listen: said, and only what works is offered', () => {
    const html = view(stored({ connections: [] }))
    expect([...html.matchAll(/data-choice="dictation:(\w+)"/g)].map(([, kind]) => kind)).toEqual(['any', 'browser'])
    expect(textOf(html)).toContain(words('none'))
    expect(textOf(view(stored({ connections: [], place: { kind: 'browser' } })))).not.toContain(words('none'))
  })

  test('the chosen connection is gone: said, still named, and it cannot be saved again', () => {
    const html = view(stored({ place: { kind: 'connection', connection: 'old' }, isGone: true }))
    expect(html).toContain('data-dictation-gone')
    expect(textOf(html)).toContain(words('goneOption', { name: 'old' }))
    expect(saveButton(html)).toContain('disabled=""')
  })

  test('one that only workspaces reach: said', () => {
    const place = { kind: 'connection', connection: 'inside' } as const
    const html = view(stored({ place, connections: [speech, { ...speech, connection: 'inside', name: 'Inside', isEverywhere: false }] }))
    expect(html).toContain('data-dictation-workspaces-only')
    expect(view(stored({ place: { kind: 'connection', connection: 'speech' } }))).not.toContain('data-dictation-workspaces-only')
  })

  test('somebody else was quicker: a way to read it again; saved: a line for screen readers', () => {
    const problem = { key: 'web.settings.ai.changedElsewhere', conflict: true } as unknown as DictationPlaceViewProps['problem']
    expect(view(stored(), { problem })).toContain('data-dictation-conflict')
    expect(view(stored(), { isSaved: true })).toMatch(/<p[^>]*role="status"[^>]*data-dictation-saved=""/)
    expect(view(stored(), { isSaved: true, place: { kind: 'browser' } })).not.toContain('data-dictation-saved')
  })
})

test('everybody else reads where speech is turned into text, and has nothing to press', () => {
  const read = (o: Partial<OrgDictation>) => view(stored({ mayChange: false, ...o }))
  for (const html of [read({}), read({ place: { kind: 'browser' } }), read({ place: { kind: 'connection', connection: 'speech' } })]) {
    expect(html).not.toMatch(/<(input|button|select)/)
    expect(textOf(html)).toContain(words('readOnly'))
  }
  expect(textOf(read({}))).toContain(words('any'))
  expect(textOf(read({ place: { kind: 'browser' } }))).toContain(words('browser'))
  expect(textOf(read({ place: { kind: 'connection', connection: 'speech' } }))).toContain(words('onlyAt', { name: 'Our speech service' }))
})
