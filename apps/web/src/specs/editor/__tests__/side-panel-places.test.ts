/**
 * PGE-3: where each panel of a document stands in its frame. The tabs are the same for every document, so a panel that is
 * registered somewhere needs a line in `side-panel-places.ts`: one without it fails here, and so does a line for a panel that is gone.
 */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { SPEC_DOCUMENT_KINDS, type SpecDocumentKind } from '@nexgile/spec-editor'
import type { SpecDocumentContext } from '../registries'
import { PANEL_PLACES, panelsOfTab, placeOfPanel, type SideTab } from '../side-panel-places'

const WHOLE_PROJECT: readonly SpecDocumentKind[] = ['product', 'steering', 'skill', 'knowledge', 'feature', 'system_design']
const ctx = (kind: SpecDocumentKind, more: Partial<SpecDocumentContext> = {}): SpecDocumentContext => ({
  orgId: 'o1',
  projectId: 'p1',
  specId: WHOLE_PROJECT.includes(kind) ? null : 's1',
  documentId: 'd1',
  kind,
  editor: null,
  selection: null,
  allowed: ['document.read', 'document.edit', 'document.comment'],
  mode: 'editing',
  ...more,
})

const CASES = {
  ...Object.fromEntries(SPEC_DOCUMENT_KINDS.map((kind) => [kind, ctx(kind)])),
  guest: ctx('requirements', { shared: true, guest: true, allowed: ['document.read', 'document.comment'], mode: 'suggesting' }),
  shared: ctx('requirements', { shared: true }),
  part: ctx('requirements', { part: true }),
  reader: ctx('requirements', { allowed: ['document.read'], mode: 'viewing' }),
} as Record<SpecDocumentKind | 'guest' | 'shared' | 'part' | 'reader', SpecDocumentContext>
type Shown = Record<SideTab | 'all', string[]>

/** What the app registers does so only where there is a window, so it is asked for in a process of its own. */
const app = (() => {
  const { stdout, stderr, success } = Bun.spawnSync([process.execPath, join(import.meta.dir, 'fixtures/registered-actions.ts')], { stdin: Buffer.from(JSON.stringify(Object.values(CASES))) })
  if (!success) throw new Error(stderr.toString())
  const { panels, shownPanels } = JSON.parse(stdout.toString()) as { panels: string[]; shownPanels: Shown[] }
  return { panels, shown: Object.fromEntries(Object.keys(CASES).map((name, index) => [name, shownPanels[index]!])) as Record<keyof typeof CASES, Shown> }
})()
const tabsOf = (name: keyof typeof CASES) => {
  const { all: _, ...tabs } = app.shown[name]
  return tabs
}

describe('the place of each panel', () => {
  test('every panel that is registered has one, and every place has its panel', () => {
    expect(app.panels.length).toBeGreaterThan(15)
    expect(app.panels.filter((id) => !Object.hasOwn(PANEL_PLACES, id)), 'a new panel needs a line in side-panel-places.ts').toEqual([])
    expect(Object.keys(PANEL_PLACES).filter((id) => !app.panels.includes(id)), 'a place whose panel is gone').toEqual([])
  })

  test('for every kind of document each panel of before is in exactly one tab', () => {
    for (const kind of SPEC_DOCUMENT_KINDS) {
      const { all } = app.shown[kind]
      // the chats are the tab Agent itself
      expect(Object.values(tabsOf(kind)).flat().toSorted(), kind).toEqual(all.filter((id) => id !== 'agent-chat').toSorted())
      expect(all, kind).toContain('agent-chat')
    }
  })

  test('each tab has something for every kind of document', () => {
    for (const kind of SPEC_DOCUMENT_KINDS) for (const tab of ['comments', 'connections', 'history'] as const) expect(app.shown[kind][tab].length, `${tab} of ${kind}`).toBeGreaterThan(0)
  })

  test('a requirements document has them by what a person asks', () => {
    expect(tabsOf('requirements')).toEqual({
      // SOU-3: it is there only while something changed, and draws its own panel
      value: [],
      depth: ['depth'],
      agent: ['agent'],
      comments: ['comments', 'suggestions', 'checks', 'agent-analyze'],
      connections: ['spec-rule-changes', 'sources', 'design-docs.links', 'design-docs.backlinks'],
      history: ['approvals', 'history'],
    })
  })

  test('the panels that belong to one kind of document only', () => {
    expect(app.shown.skill.connections[0]).toBe('skill')
    expect(app.shown.steering.connections[0]).toBe('front-matter')
    expect(app.shown.feature.connections.slice(0, 2)).toEqual(['feature-rules', 'feature-connected'])
    expect(app.shown.feature.history).toEqual(['history', 'feature-changes', 'feature-came-to-be'])
    expect(app.shown.design.connections).toContain('design-docs.feature')
  })
})

describe('who sees what', () => {
  test('a guest has the comments and no other panel', () => {
    expect(tabsOf('guest')).toEqual({ value: [], depth: ['depth'], agent: [], comments: ['comments'], connections: [], history: [] })
  })

  test('somebody the document was shared with has what is about the document alone', () => {
    expect(tabsOf('shared')).toEqual({ value: [], depth: ['depth'], agent: [], comments: ['comments', 'suggestions'], connections: ['sources'], history: ['history'] })
  })

  test('somebody with a role on a part of the project has every tab', () => {
    for (const tab of ['comments', 'connections', 'history'] as const) expect(app.shown.part[tab].length, tab).toBeGreaterThan(0)
  })

  test('a person who may only read has every tab', () => {
    for (const tab of ['comments', 'connections', 'history'] as const) expect(app.shown.reader[tab], tab).toEqual(app.shown.requirements[tab])
  })
})

/** What stands under one of the four tabs, and the places of a project, which the menu has. */
const NO_TAB = /\b(Checks|Links|Suggestions|Connected|Rules|Rule changes|Front matter|Skill|Standards|Sources|Changes|Approvals|Analysis|Specs|Work items|Product|Design|Features|Tests|Feedback|Knowledge|Automations|Skills|Repositories) tab\b/

test('no sentence sends a person to a tab that is not one of the four', () => {
  const wrong = Object.entries(en as Record<string, string>).filter(([key, words]) => key.startsWith('specs.') && NO_TAB.test(words))
  expect(wrong).toEqual([])
  expect(NO_TAB.test('The Checks tab shows the errors.')).toBe(true)
  expect(NO_TAB.test('The text before it stays in the History tab.')).toBe(false)
})

describe('a panel without a place', () => {
  const at = (ids: string[]) => ids.map((id) => ({ id }))
  test('is shown all the same, at the end of Connections', () => {
    expect(placeOfPanel('made-up')).toEqual({ tab: 'connections' })
    expect(panelsOfTab(at(['made-up', 'design-docs.links', 'sources', 'comments']), 'connections').map(({ id }) => id)).toEqual(['sources', 'design-docs.links', 'made-up'])
  })

  test('a name that every object has is no place', () => {
    expect(placeOfPanel('constructor')).toEqual({ tab: 'connections' })
  })
})
