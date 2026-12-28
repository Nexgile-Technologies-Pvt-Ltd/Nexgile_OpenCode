/**
 * The page of a document (PGE-1): how much room each part gets, when one folds by itself, what is kept of a person's choice,
 * where F6 goes, and what a screen reader finds. Dragging, the focus, the layers and the scrolling need a browser:
 * `apps/web/e2e/specs/specs-document-frame.e2e.ts`.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { Schema } from '@tiptap/pm/model'
import { en, render } from '../../__tests__/fixtures'
import { openAgentDrawer, resetAgentDrawer, setAgentProject, setAgentSeat, toggleAgentDrawer, agentDrawerSnapshot } from '../../agent/chat/drawer-state'
import { chooseFrame, FIRST_CHOICE, fitFrame, PANEL_EDGE_PX, PANEL_FOLDS_UNDER_PX, PANEL_WIDTH, PHONE_UNDER_PX, readChoice, resetFrameChoice, stopAfter, TEXT_MIN_PX, TREE_FOLDS_UNDER_PX, TREE_WIDTH, type FrameChoice, type FrameFit } from '../document-frame'
import { DocumentFrame, InFrame } from '../DocumentFrame'
import { firstHeadingOf } from '../presence'

const choice = (tree: Partial<FrameChoice['tree']> = {}, panel: Partial<FrameChoice['panel']> = {}): FrameChoice => ({ tree: { ...FIRST_CHOICE.tree, ...tree }, panel: { ...FIRST_CHOICE.panel, ...panel } })
const places = (fit: FrameFit) => [fit.tree.place, fit.panel.place]
/** What is left for the text beside what stands beside it. */
const textOf = (page: number, fit: FrameFit) => page - (fit.tree.place === 'beside' ? fit.tree.width : 0) - (fit.panel.place === 'beside' ? fit.panel.width : fit.panel.place === 'edge' ? PANEL_EDGE_PX : 0)

describe('the room of each part', () => {
  test('a wide page starts with a tree of 206 and a panel of 296 pixels', () => {
    const fit = fitFrame(1440, FIRST_CHOICE, null)
    expect(places(fit)).toEqual(['beside', 'beside'])
    expect([fit.tree.width, fit.panel.width, textOf(1440, fit)]).toEqual([206, 296, 938])
  })

  test('the text keeps 480 pixels at every width of the page and of the parts', () => {
    for (let page = PHONE_UNDER_PX; page <= 2560; page += 10) {
      for (const tree of [0, TREE_WIDTH.initial, TREE_WIDTH.max, 9_999]) {
        for (const panel of [0, PANEL_WIDTH.initial, PANEL_WIDTH.max, 9_999]) {
          const fit = fitFrame(page, choice({ width: tree }, { width: panel }), null)
          expect(textOf(page, fit)).toBeGreaterThanOrEqual(TEXT_MIN_PX)
          for (const part of [fit.tree, fit.panel]) {
            expect(part.width).toBeGreaterThanOrEqual(part.min)
            expect(part.width).toBeLessThanOrEqual(part.max)
          }
        }
      }
    }
  })

  test('the panel gives way before the tree does', () => {
    const fit = fitFrame(1300, choice({ width: 400 }, { width: 640 }), null)
    expect([fit.tree.width, fit.panel.width]).toEqual([400, 420])
  })
})

describe('what folds by itself', () => {
  test('the tree under 1180 pixels, the panel under 860, and on a phone neither leaves an edge', () => {
    expect(places(fitFrame(TREE_FOLDS_UNDER_PX, FIRST_CHOICE, null))).toEqual(['beside', 'beside'])
    expect(places(fitFrame(TREE_FOLDS_UNDER_PX - 1, FIRST_CHOICE, null))).toEqual(['away', 'beside'])
    expect(places(fitFrame(PANEL_FOLDS_UNDER_PX, FIRST_CHOICE, null))).toEqual(['away', 'beside'])
    expect(places(fitFrame(PANEL_FOLDS_UNDER_PX - 1, FIRST_CHOICE, null))).toEqual(['away', 'edge'])
    expect(places(fitFrame(PHONE_UNDER_PX - 1, FIRST_CHOICE, null))).toEqual(['away', 'away'])
  })

  test('where people come for the tree, the panel goes first', () => {
    const at = (page: number, over: 'tree' | 'panel' | null = null) => places(fitFrame(page, FIRST_CHOICE, over, 'tree'))
    expect(at(TREE_FOLDS_UNDER_PX)).toEqual(['beside', 'beside'])
    expect(at(TREE_FOLDS_UNDER_PX - 1)).toEqual(['beside', 'edge'])
    expect(at(TREE_FOLDS_UNDER_PX - 1, 'panel')).toEqual(['beside', 'over'])
    expect(at(PANEL_FOLDS_UNDER_PX)).toEqual(['beside', 'edge'])
    expect(at(PANEL_FOLDS_UNDER_PX - 1)).toEqual(['away', 'edge'])
    expect(at(PHONE_UNDER_PX - 1, 'tree')).toEqual(['over', 'away'])
    for (const page of [860, 1000, 1179]) {
      const fit = fitFrame(page, choice({ width: 400 }), null, 'tree')
      expect(page - fit.tree.width - PANEL_EDGE_PX).toBeGreaterThanOrEqual(Math.min(TEXT_MIN_PX, page - TREE_WIDTH.min - PANEL_EDGE_PX))
    }
  })

  test('a part that the person folded stays folded, and leaves its edge', () => {
    expect(places(fitFrame(1440, choice({ isOpen: false }, { isOpen: false }), null))).toEqual(['away', 'edge'])
  })

  test('without room a part opens over the text, one at a time, and leaves some of the text in sight', () => {
    const tree = fitFrame(900, choice({ width: 400 }), 'tree')
    expect(places(tree)).toEqual(['over', 'beside'])
    const panel = fitFrame(700, choice({}, { width: 640 }), 'panel')
    expect(places(panel)).toEqual(['away', 'over'])
    expect(700 - panel.panel.width).toBeGreaterThanOrEqual(96)
  })

  test('on a phone the open part is as wide as the page', () => {
    for (const page of [320, 390]) {
      expect(fitFrame(page, FIRST_CHOICE, 'tree').tree).toMatchObject({ place: 'over', width: page })
      expect(fitFrame(page, FIRST_CHOICE, 'panel').panel).toMatchObject({ place: 'over', width: page })
    }
  })
})

describe('what is kept of a choice', () => {
  const storage = () => {
    const kept = new Map<string, string>()
    return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
  }
  afterEach(resetFrameChoice)

  test('for each person who signs in here, and within the limits', () => {
    const browser = storage()
    chooseFrame('olivia', 'tree', { width: 1_000 }, browser)
    chooseFrame('olivia', 'panel', { isOpen: false }, browser)
    expect(readChoice('olivia', browser)).toEqual({ tree: { isOpen: true, width: TREE_WIDTH.max }, panel: { isOpen: false, width: PANEL_WIDTH.initial } })
    expect(readChoice('eddie', browser)).toEqual(FIRST_CHOICE)
  })

  test('what cannot be read counts as nothing chosen, part by part', () => {
    const of = (value: string | null) => readChoice('olivia', { getItem: () => value })
    for (const value of [null, '', 'no JSON', 'null', '7', '[]']) expect(of(value)).toEqual(FIRST_CHOICE)
    expect(of('{"tree":{"isOpen":"yes","width":"wide"},"panel":{"isOpen":false,"width":1}}')).toEqual({ tree: FIRST_CHOICE.tree, panel: { isOpen: false, width: PANEL_WIDTH.min } })
    expect(readChoice('olivia', { getItem: () => { throw new Error('refused') } })).toEqual(FIRST_CHOICE)
  })

  test('a browser that keeps nothing still does what was asked', () => {
    chooseFrame('olivia', 'tree', { isOpen: false }, { setItem: () => { throw new Error('full') } })
    const read = storage()
    chooseFrame('olivia', 'tree', { width: 300 }, read)
    expect(readChoice('olivia', read).tree).toEqual({ isOpen: false, width: 300 })
  })
})

describe('F6', () => {
  const all = () => true
  test('goes from tree to text to panel and round, and back with Shift', () => {
    expect([stopAfter('tree', all, false), stopAfter('text', all, false), stopAfter('panel', all, false)]).toEqual(['text', 'panel', 'tree'])
    expect([stopAfter('tree', all, true), stopAfter('text', all, true), stopAfter('panel', all, true)]).toEqual(['panel', 'tree', 'text'])
  })

  test('passes over what is not there, and starts with the text', () => {
    expect(stopAfter(null, all, false)).toBe('text')
    expect(stopAfter('panel', (stop) => stop !== 'tree', false)).toBe('text')
    expect(stopAfter('text', (stop) => stop === 'text', false)).toBe('text')
  })
})

describe('the frame', () => {
  afterEach(resetAgentDrawer)
  const draw = () => render(
    <DocumentFrame label="Saved basket" tree={<p>tree of the shop</p>}>
      <InFrame part="tools"><p>tools of the text</p></InFrame>
      <p>the text</p>
    </DocumentFrame>,
  )

  test('has a landmark with a name for each part', () => {
    const html = draw()
    expect(html).toMatch(new RegExp(`<nav aria-label="${en('specs.frame.tree')}"`))
    expect(html).toMatch(/role="region" aria-label="Saved basket"/)
    expect(html).toMatch(new RegExp(`<aside aria-label="${en('specs.frame.panel')}"`))
    expect(html).toContain('tree of the shop')
  })

  test('names the tree by what it lists', () => {
    const files = render(<DocumentFrame label="Prices" tree={<p>files</p>} treeOf="files"><p>the text</p></DocumentFrame>)
    expect(files).toContain(`<nav aria-label="${en('specs.project.tabs.knowledge')}"`)
    expect(files).toContain(`aria-label="${en('specs.frame.closeFiles')}"`)
    expect(files).toContain(`aria-label="${en('specs.frame.filesWidth')}"`)
    expect(files).not.toContain(en('specs.frame.closeTree'))
  })

  test('each edge is a separator with its limits', () => {
    const html = draw()
    expect(html).toMatch(new RegExp(`role="separator" aria-orientation="vertical" aria-label="${en('specs.frame.treeWidth')}" aria-valuemin="180" aria-valuemax="400" aria-valuenow="206" tabindex="0"`))
    expect(html).toMatch(new RegExp(`role="separator" aria-orientation="vertical" aria-label="${en('specs.frame.panelWidth')}" aria-valuemin="280" aria-valuemax="640" aria-valuenow="296" tabindex="0"`))
  })

  test('without an agent there is one tab, and what belongs to the page is in it', () => {
    const html = draw()
    expect(html.match(/data-frame-tab="\w+"/g)).toEqual(['data-frame-tab="page"'])
    expect(html).toMatch(/aria-selected="true"[^>]*data-frame-tab="page"/)
  })

  test('the agent is the first tab, and shown while its drawer is open', () => {
    setAgentProject({ orgId: 'o', orgSlug: 'o', projectId: 'p', projectKey: 'SHOP' }, null)
    expect(draw()).toMatch(/aria-selected="false"[^>]*data-frame-tab="agent"/)
    openAgentDrawer()
    expect(draw()).toMatch(/aria-selected="true"[^>]*data-frame-tab="agent"/)
  })

  test('Alt+J opens an agent that is open but behind the other tab, instead of closing it', () => {
    openAgentDrawer()
    setAgentSeat('hidden')
    toggleAgentDrawer()
    expect(agentDrawerSnapshot().open).toBe(true)
    setAgentSeat({ top: 0, left: 0, width: 296, height: 600 })
    toggleAgentDrawer()
    expect(agentDrawerSnapshot().open).toBe(false)
  })
})

describe('the heading a text begins with', () => {
  const schema = new Schema({
    nodes: {
      doc: { content: 'block+' },
      heading: { group: 'block', content: 'text*', attrs: { level: { default: 1 } } },
      paragraph: { group: 'block', content: 'text*' },
      text: {},
    },
  })
  const heading = (words: string, level = 1) => schema.node('heading', { level }, words ? [schema.text(words)] : [])
  const paragraph = (words = '') => schema.node('paragraph', null, words ? [schema.text(words)] : [])
  const first = (...blocks: ReturnType<typeof heading>[]) => firstHeadingOf(schema.node('doc', null, blocks))

  test('is the first line when that is a heading of level 1', () => {
    expect(first(heading(' Saved basket '), paragraph('Text'))).toBe('Saved basket')
    expect(first(heading('Introduction', 2))).toBeNull()
    expect(first(paragraph('Text'), heading('Later'))).toBeNull()
  })

  test('is not known while there is no text', () => {
    expect(first(paragraph())).toBeUndefined()
    expect(first(paragraph(), paragraph('Text'))).toBeNull()
  })
})
