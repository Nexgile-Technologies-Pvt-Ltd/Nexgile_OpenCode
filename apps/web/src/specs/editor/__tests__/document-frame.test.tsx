/**
 * The page of a document (PGE-1): how much room each part gets, when one folds by itself, what is kept of a person's choice,
 * where F6 goes, and what a screen reader finds. Dragging, the focus, the layers and the scrolling need a browser:
 * `apps/web/e2e/specs/specs-document-frame.e2e.ts`.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { Schema } from '@tiptap/pm/model'
import { en, render, textOf } from '../../__tests__/fixtures'
import { openAgentDrawer, resetAgentDrawer, setAgentProject, setAgentSeat, toggleAgentDrawer, agentDrawerSnapshot } from '../../agent/chat/drawer-state'
import { askPanel, chooseFrame, chooseInFrame, FIRST_CHOICE, fitFrame, holdPanel, isRoomForSteps, keepFirstChoice, MARGIN_FROM_REM, PANEL_FOLDS_UNDER_PX, PANEL_WIDTH, PHONE_UNDER_PX, readChoice, resetFrameChoice, roomOfText, stopAfter, TEXT_MIN_PX, TREE_FOLDS_UNDER_PX, TREE_WIDTH, type FrameChoice, type FrameFit } from '../document-frame'
import { DocumentFrame, InFrame } from '../DocumentFrame'
import { firstHeadingOf } from '../presence'
import { placeUnderTitle } from '../under-title'
import { nameWithMark, TabMark, type SideTabMark } from '../SideTabMarks'

const choice = (tree: Partial<FrameChoice['tree']> = {}, panel: Partial<FrameChoice['panel']> = {}): FrameChoice => ({ ...FIRST_CHOICE, tree: { ...FIRST_CHOICE.tree, ...tree }, panel: { ...FIRST_CHOICE.panel, ...panel } })
const places = (fit: FrameFit) => [fit.tree.place, fit.panel.place]

describe('the room of each part', () => {
  test('a wide page starts with a tree of 206 and a panel of 360 pixels, which has the words of its four tabs', () => {
    const fit = fitFrame(1440, FIRST_CHOICE, null)
    expect(places(fit)).toEqual(['beside', 'beside'])
    expect([fit.tree.width, fit.panel.width, roomOfText(1440, fit)]).toEqual([206, 360, 874])
  })

  test('the text keeps 480 pixels at every width of the page and of the parts', () => {
    for (let page = PHONE_UNDER_PX; page <= 2560; page += 10) {
      for (const tree of [0, TREE_WIDTH.initial, TREE_WIDTH.max, 9_999]) {
        for (const panel of [0, PANEL_WIDTH.initial, PANEL_WIDTH.max, 9_999]) {
          const fit = fitFrame(page, choice({ width: tree }, { width: panel }), null)
          expect(roomOfText(page, fit)).toBeGreaterThanOrEqual(TEXT_MIN_PX)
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

describe('the room for a comment beside its line', () => {
  const isThere = (page: number, picked = FIRST_CHOICE) => roomOfText(page, fitFrame(page, picked, null)) >= MARGIN_FROM_REM * 16

  test('is there on a wide screen with all parts open, and on a usual one with the parts folded', () => {
    expect([isThere(1270), isThere(1110), isThere(1750)]).toEqual([false, false, true])
    // beside the project's menu in a window of 1920 pixels, the usual one
    expect(isThere(1920 - 256)).toBe(true)
    expect(isThere(1270, choice({ isOpen: false }, { isOpen: false }))).toBe(true)
    expect([320, 640, 900].map((page) => isThere(page))).toEqual([false, false, false])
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
      expect(fit.panel.place).toBe('edge')
      expect(roomOfText(page, fit)).toBeGreaterThanOrEqual(TEXT_MIN_PX)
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
    expect(readChoice('olivia', browser)).toEqual({ ...FIRST_CHOICE, tree: { isOpen: true, width: TREE_WIDTH.max }, panel: { isOpen: false, width: PANEL_WIDTH.initial } })
    expect(readChoice('eddie', browser)).toEqual(FIRST_CHOICE)
  })

  test('what cannot be read counts as nothing chosen, part by part', () => {
    const of = (value: string | null) => readChoice('olivia', { getItem: () => value })
    for (const value of [null, '', 'no JSON', 'null', '7', '[]']) expect(of(value)).toEqual(FIRST_CHOICE)
    expect(of('{"tree":{"isOpen":"yes","width":"wide"},"panel":{"isOpen":false,"width":1}}')).toEqual({ ...FIRST_CHOICE, panel: { isOpen: false, width: PANEL_WIDTH.min } })
    expect(readChoice('olivia', { getItem: () => { throw new Error('refused') } })).toEqual(FIRST_CHOICE)
  })

  test('the tab that was open last, and the outline, are there on the next document', () => {
    const browser = storage()
    expect([readChoice('olivia', browser).tab, readChoice('olivia', browser).hasOutline]).toEqual(['comments', false])
    chooseInFrame('olivia', { tab: 'history' }, browser)
    chooseInFrame('olivia', { hasOutline: true }, browser)
    chooseFrame('olivia', 'panel', { width: 400 }, browser)
    expect(readChoice('olivia', browser)).toEqual({ tree: FIRST_CHOICE.tree, panel: { isOpen: true, width: 400 }, tab: 'history', hasOutline: true })
  })

  test('a tab that does not exist, or that is the agent’s drawer, is not kept: the comments are open', () => {
    for (const tab of ['page', 'agent', 7, null]) expect(readChoice('olivia', { getItem: () => JSON.stringify({ tab, hasOutline: 'yes' }) })).toEqual(FIRST_CHOICE)
    // what the first version of the frame kept has no tab
    expect(readChoice('olivia', { getItem: () => '{"tree":{"isOpen":false,"width":206},"panel":{"isOpen":true,"width":296}}' })).toEqual({ ...FIRST_CHOICE, tree: { isOpen: false, width: 206 }, panel: { isOpen: true, width: 296 } })
  })

  test('who had closed the agent on the pages before finds the panel folded, and what happens to the agent later changes nothing', () => {
    const DRAWER = 'nexgile.specs.agentDrawer'
    const isOpenAt = (drawer: string) => readChoice('olivia', { getItem: (key) => (key === DRAWER ? drawer : null) }).panel.isOpen
    expect(['{"open":false,"width":400}', '{"open":true,"width":400}', '{"width":400}', 'no JSON', 'null', '7'].map(isOpenAt)).toEqual([false, true, true, true, true, true])

    const browser = storage()
    keepFirstChoice('olivia', browser)
    browser.setItem(DRAWER, '{"open":false}')
    expect([readChoice('olivia', browser).panel.isOpen, readChoice('eddie', browser).panel.isOpen]).toEqual([true, false])
    // a choice that is there stays
    chooseFrame('olivia', 'tree', { isOpen: false }, browser)
    keepFirstChoice('olivia', browser)
    expect(readChoice('olivia', browser).tree.isOpen).toBe(false)
    expect(() => keepFirstChoice('olivia', { getItem: () => null, setItem: () => { throw new Error('full') } })).not.toThrow()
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
      <InFrame part="comments"><p>what people said</p></InFrame>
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

  test('opens at Comments; at Connections where nobody can comment', () => {
    const open = (html: string) => html.match(/<button[^>]*aria-selected="true"[^>]*>/)?.[0].match(/(?<=data-frame-tab=")\w+/)?.[0]
    expect(open(draw())).toBe('comments')
    expect(open(render(<DocumentFrame label="Prices" tree={<p>files</p>} isWithoutComments><p>the text</p></DocumentFrame>))).toBe('connections')
  })

  test('each edge is a separator with its limits', () => {
    const html = draw()
    expect(html).toMatch(new RegExp(`role="separator" aria-orientation="vertical" aria-label="${en('specs.frame.treeWidth')}" aria-valuemin="180" aria-valuemax="400" aria-valuenow="206" tabindex="0"`))
    expect(html).toMatch(new RegExp(`role="separator" aria-orientation="vertical" aria-label="${en('specs.frame.panelWidth')}" aria-valuemin="280" aria-valuemax="640" aria-valuenow="360" tabindex="0"`))
  })

  test('has the four tabs of every document, each with its page; without an agent three', () => {
    const tabs = (html: string) => html.match(/(?<=data-frame-tab=")\w+/g)
    expect(tabs(draw())).toEqual(['comments', 'connections', 'history'])
    setAgentProject({ orgId: 'o', orgSlug: 'o', projectId: 'p', projectKey: 'SHOP' }, null)
    const html = draw()
    expect(tabs(html)).toEqual(['agent', 'comments', 'connections', 'history'])
    for (const [, id, tab] of html.matchAll(/role="tab" id="([^"]+)"[^>]*data-frame-tab="(\w+)"/g)) {
      expect(html).toMatch(new RegExp(`role="tabpanel"[^>]*aria-labelledby="${id}"[^>]*data-frame-page="${tab}"`))
    }
    expect(html.match(/role="tabpanel"(?![^>]*hidden)/g)).toHaveLength(1)
  })

  test('the comments are open at first', () => {
    expect(draw()).toMatch(/aria-selected="true"[^>]*data-frame-tab="comments"/)
  })

  test('a tab says how much is open in it, and that something is new, in words too', () => {
    const mark = (one: SideTabMark) => render(<TabMark mark={one} />)
    expect(textOf(mark({ count: 3, words: '3 open comments' }))).toBe('3 . 3 open comments')
    expect(textOf(mark({ count: 120, isNew: true, words: '120 new versions' }))).toBe('99+ . 120 new versions')
    expect(textOf(mark({ count: 25, isMore: true, isNew: true, words: '25 or more new versions' }))).toBe('25+ . 25 or more new versions')
    expect(mark({ isNew: true, words: 'An answer' })).toContain('frame-mark-new')
    expect(mark({ count: 2, isUnsent: true, words: 'Not sent' })).toContain('data-tab-unsent')
    expect(render(<TabMark mark={undefined} />)).toBe('')
  })

  test('the number on a folded tab is in its name: once, and also when it adds comments and suggestions', () => {
    expect(nameWithMark('Comments', undefined)).toBe('Comments')
    expect(nameWithMark('Comments', { count: 3, words: '3 open comments' })).toBe('Comments. 3 open comments')
    const both: SideTabMark = { count: 5, words: '1 open comment. 4 open suggestions' }
    expect(nameWithMark('Comments', both)).toBe('Comments 5. 1 open comment. 4 open suggestions')
    expect(nameWithMark('Comments', { count: 15, words: '5 open comments. 10 open suggestions' })).toBe('Comments 15. 5 open comments. 10 open suggestions')
    expect(nameWithMark('History', { count: 120, words: '120 new versions' })).toBe('History 99+. 120 new versions')
    expect(nameWithMark('History', { count: 25, isMore: true, words: '25 or more new versions' })).toBe('History 25+. 25 or more new versions')
    expect(nameWithMark('Agent', { isUnsent: true, words: 'A question is not sent' })).toBe('Agent. A question is not sent')
    // on an open tab the number is read when the words do not have it
    expect(render(<TabMark mark={both} />)).not.toContain('frame-mark-count" aria-hidden')
    expect(render(<TabMark mark={{ count: 3, words: '3 open comments' }} />)).toContain('frame-mark-count" aria-hidden')
  })

  test('the agent is the first tab, and shown while its drawer is open', () => {
    setAgentProject({ orgId: 'o', orgSlug: 'o', projectId: 'p', projectKey: 'SHOP' }, null)
    expect(draw()).toMatch(/aria-selected="false"[^>]*data-frame-tab="agent"/)
    openAgentDrawer()
    expect(draw()).toMatch(/aria-selected="true"[^>]*data-frame-tab="agent"/)
  })

  test('Alt+J opens an agent that is open but behind another tab, instead of closing it', () => {
    openAgentDrawer()
    setAgentSeat('hidden')
    toggleAgentDrawer()
    expect(agentDrawerSnapshot().open).toBe(true)
    setAgentSeat({ top: 0, left: 0, width: 296, height: 600 })
    toggleAgentDrawer()
    expect(agentDrawerSnapshot().open).toBe(false)
  })
})

describe('Get started and the panel, where there is no room for both', () => {
  afterEach(() => {
    holdPanel(false)
    askPanel(false)
  })
  const none = { isHeld: false, isAsked: false }
  const panel = () => render(<DocumentFrame label="Saved basket" tree={<p>tree</p>}><p>the text</p></DocumentFrame>).match(/<aside[^>]*data-frame-part="panel"[^>]*>/g)!.find((one) => one.includes('data-place'))!

  test('beside a document the steps do not come by themselves, whatever was chosen for the panel', () => {
    for (const tab of ['comments', 'connections', 'history'] as const) {
      for (const isOpen of [true, false]) {
        expect(isRoomForSteps('document', { ...choice({}, { isOpen }), tab }, none), `${tab} ${isOpen}`).toBe(false)
        expect(isRoomForSteps('document', { ...choice({}, { isOpen }), tab }, { isHeld: true, isAsked: false }), `${tab} ${isOpen}, opened there`).toBe(true)
      }
    }
  })

  test('on a page without a panel they always stay; where no document is open yet, unless the panel has something to say', () => {
    expect(isRoomForSteps(null, FIRST_CHOICE, { isHeld: false, isAsked: true })).toBe(true)
    expect(isRoomForSteps('few', FIRST_CHOICE, none)).toBe(true)
    expect(isRoomForSteps('few', { ...FIRST_CHOICE, tab: 'history' }, none)).toBe(true)
    expect(isRoomForSteps('few', { ...FIRST_CHOICE, tab: 'connections' }, none)).toBe(false)
    expect(isRoomForSteps('few', { ...choice({}, { isOpen: false }), tab: 'connections' }, none)).toBe(true)
    expect(isRoomForSteps('few', FIRST_CHOICE, { isHeld: false, isAsked: true })).toBe(false)
    expect(isRoomForSteps('few', { ...FIRST_CHOICE, tab: 'connections' }, { isHeld: true, isAsked: false })).toBe(true)
  })

  test('the panel folds while the person has the steps there, and is as it was afterwards', () => {
    const before = panel()
    expect(before).toContain('data-place="beside"')
    holdPanel(true)
    expect(panel()).toContain('data-place="edge"')
    expect(panel()).toContain('hidden=""')
    holdPanel(false)
    expect(panel()).toBe(before)
  })

  test('the later one has the room: a comment that a link names takes it from the steps, and they take it back when they are opened', () => {
    holdPanel(true)
    askPanel(true)
    expect(panel()).toContain('data-place="beside"')
    holdPanel(true)
    expect(panel()).toContain('data-place="edge"')
    // what was asked for has gone meanwhile: that changes nothing for the steps
    askPanel(false)
    expect(panel()).toContain('data-place="edge"')
  })
})

describe('the heading a text begins with', () => {
  const schema = new Schema({
    nodes: {
      doc: { content: 'block+' },
      heading: { group: 'block', content: 'text*', attrs: { level: { default: 1 } } },
      paragraph: { group: 'block', content: 'text*' },
      frontMatter: { group: 'block', content: 'text*' },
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

  test('what belongs to the name stands after it, and before the text where the page writes the name', () => {
    const place = (isInText: boolean, ...blocks: ReturnType<typeof heading>[]) => placeUnderTitle(schema.node('doc', null, blocks), isInText)
    expect(place(true, heading('Saved basket'), paragraph('Text'))).toBe('Saved basket'.length + 2)
    expect(place(false, heading('Requirements Document'), paragraph('Text'))).toBe(0)
    // somebody took the heading away, or made another one of it, while they wrote
    expect([place(true, paragraph('Text')), place(true, heading('Saved basket', 2)), place(true, paragraph())]).toEqual([0, 0, 0])
  })

  test('front matter is no part of the text: the name is what comes after it, and what belongs to the name stands below that', () => {
    const front = schema.node('frontMatter', null, [schema.text('inclusion: always')])
    expect(first(front, heading('How we test'), paragraph('Text'))).toBe('How we test')
    expect(first(front, paragraph('Text'), heading('How we test'))).toBeNull()
    expect(first(front)).toBeNull()
    const place = (isInText: boolean, ...blocks: ReturnType<typeof heading>[]) => placeUnderTitle(schema.node('doc', null, blocks), isInText)
    expect(place(true, front, heading('How we test'), paragraph('Text'))).toBe(front.nodeSize + 'How we test'.length + 2)
    // where the page writes the name, it stands above the front matter too
    expect([place(false, front, paragraph('Text')), place(true, front, paragraph('Text')), place(true, front)]).toEqual([0, 0, 0])
  })

  test('is not known while there is no text', () => {
    expect(first(paragraph())).toBeUndefined()
    expect(first(paragraph(), paragraph('Text'))).toBeNull()
  })
})
