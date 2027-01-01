/**
 * The page bar (UIK-1): what leaves its line first for a given width, how many people and buttons it holds, and what a
 * screen reader is told. How it looks and how its menu answers to keys is in page-bar.browser.test.ts.
 */
import { describe, expect, test } from 'bun:test'
import { Bot } from 'lucide-react'
import { render } from '../../__tests__/fixtures'
import { PageBar, type PageBarActions, type PageBarProps } from '../PageBar'
import { FACT_MIN, LONG_STATE_MAX, STATE_MAX, TITLE_MIN, fitBar, mainFirst, type BarFit, type BarWidths } from '../page-bar-fit'

const WIDTHS: BarWidths = { room: 1200, gap: 8, title: 200, state: 90, fact: 300, people: 60, actions: [120, 140], menu: 28 }
const at = (room: number, more: Partial<BarWidths> = {}, hasMenu = true) => fitBar({ ...WIDTHS, ...more, room }, hasMenu)

/** What is not in the line as a word for each part, in the order it left. */
const out = (fit: BarFit) => [fit.fact === 'hidden' && 'fact', !fit.people && 'people', fit.actions < 2 && 'second', fit.actions < 1 && 'first', !fit.chip && 'chip'].filter(Boolean)

/** How wide the line is with what `fitBar` left in it; what may be cut counts with its smallest width. */
function taken(fit: BarFit, w: BarWidths) {
  const parts = [
    fit.title === 'whole' ? w.title : Math.min(w.title, TITLE_MIN),
    fit.state === 'whole' ? w.state : Math.min(w.state, 60),
    fit.fact === 'whole' ? w.fact : fit.fact === 'cut' ? FACT_MIN : 0,
    ...(w.marks ?? []).map((mark, i) => { const as = fit.marks[i]!; return as === 'hidden' ? 0 : mark[as] }),
    fit.people ? w.people : 0,
    fit.chip ? (w.chip ?? 0) : 0,
    ...w.actions.slice(0, fit.actions),
    fit.menu ? w.menu : 0,
  ].filter(width => width > 0)
  return parts.reduce((sum, width) => sum + width, 0) + (parts.length - 1) * w.gap
}

describe('what stands in the line', () => {
  test('with room everything does, in full', () => {
    expect(at(1200)).toEqual({ title: 'whole', state: 'whole', fact: 'whole', marks: [], people: true, chip: true, actions: 2, menu: true })
  })

  test('the fact goes first, then the people, the second button, the first button', () => {
    const order: string[][] = []
    for (let room = 1200; room >= 200; room -= 1) {
      const now = out(at(room)) as string[]
      if (JSON.stringify(order.at(-1)) !== JSON.stringify(now)) order.push(now)
    }
    expect(order).toEqual([[], ['fact'], ['fact', 'people'], ['fact', 'people', 'second'], ['fact', 'people', 'second', 'first']])
  })

  test('what happened on the page (SOU-3) stays longer than every button, and is in the menu after that', () => {
    const order: string[][] = []
    for (let room = 1200; room >= 200; room -= 1) {
      const now = out(at(room, { chip: 110 })) as string[]
      if (JSON.stringify(order.at(-1)) !== JSON.stringify(now)) order.push(now)
    }
    expect(order).toEqual([[], ['fact'], ['fact', 'people'], ['fact', 'people', 'second'], ['fact', 'people', 'second', 'first'], ['fact', 'people', 'second', 'first', 'chip']])
    expect(at(200, { chip: 110 }, false).menu).toBe(true)
  })

  test('marks (DPH-6) say less after the fact went, the ones in front first; the second button leaves before a mark does, and the people stay beside the last one', () => {
    const marks = [{ whole: 220, short: 90 }, { whole: 180, short: 80 }]
    const order: string[] = []
    for (let room = 1500; room >= 200; room -= 1) {
      const fit = at(room, { marks })
      const now = [...out(fit), ...fit.marks].join(' ')
      if (order.at(-1) !== now) order.push(now)
    }
    expect(order).toEqual([
      'whole whole',
      'fact whole whole',
      'fact short whole',
      'fact short short',
      // the second button leaves, and what it had is room for all the words of the last mark; whoever is here is still seen
      'fact second short whole',
      'fact second short short',
      'fact second hidden short',
      'fact people second hidden short',
      'fact people second hidden hidden',
      'fact people second first hidden hidden',
    ])
    // what left the line is in the menu, also when the page has none of its own
    expect(at(420, { marks }, false).menu).toBe(true)
  })

  test('the main button is kept longest, wherever in the line it stands', () => {
    const [agent, main] = [{ id: 'agent', primary: false }, { id: 'new', primary: true }]
    for (const line of [[agent, main], [main, agent]]) expect(mainFirst(line, button => button.primary)).toEqual([main, agent])
    // without one the line itself is the order
    expect(mainFirst([agent, { id: 'search', primary: false }], button => button.primary).map(button => button.id)).toEqual(['agent', 'search'])
  })

  test('the fact is cut before it goes, and never to less than a few words', () => {
    const whole = 200 + 90 + 300 + 60 + 120 + 140 + 28 + 6 * 8
    expect(at(whole).fact).toBe('whole')
    expect(at(whole - 1).fact).toBe('cut')
    expect(at(whole - (300 - FACT_MIN)).fact).toBe('cut')
    expect(at(whole - (300 - FACT_MIN) - 1)).toMatchObject({ fact: 'hidden', title: 'whole', people: true, actions: 2 })
  })

  test('the agent panel takes 300 pixels: the fact goes, all else stays; twice that and the people go too', () => {
    expect(out(at(1000))).toEqual([])
    expect(out(at(700))).toEqual(['fact'])
    expect(out(at(640))).toEqual(['fact', 'people'])
  })

  test('nothing is ever wider than the bar, at any width and with any part missing', () => {
    const titles = [40, 200, 2400]
    const states = [0, 60, 400]
    const facts = [0, 50, 900]
    const people = [0, 24, 96]
    const buttons = [[], [110], [110, 160]]
    const chips = [0, 130]
    const marks = [[], [{ whole: 210, short: 70 }], [{ whole: 210, short: 90 }, { whole: 190, short: 60 }]]
    for (const title of titles) for (const state of states) for (const fact of facts) for (const persons of people) for (const actions of buttons) for (const chip of chips) for (const mark of marks) {
      for (const hasMenu of [true, false]) {
        for (let room = 280; room <= 1900; room += 45) {
          const w = { room, gap: 8, title, state, fact, marks: mark, people: persons, chip, actions, menu: 28 }
          const fit = fitBar(w, hasMenu)
          if (taken(fit, w) > room) throw new Error(`${JSON.stringify(w)} is wider than ${room}: ${JSON.stringify(fit)}`)
          // what is not there whole has a menu that says it
          if (fit.marks.includes('hidden')) expect(fit.menu).toBe(true)
          if (!fit.menu && !fit.marks.includes('hidden')) expect(fit).toEqual({ title: 'whole', state: 'whole', fact: 'whole', marks: fit.marks, people: true, chip: true, actions: actions.length, menu: false })
        }
      }
    }
  })

  test('with letters twice as large the limits are twice as wide too, so the bar still holds what it says', () => {
    const twice = (w: BarWidths): BarWidths => ({ ...w, gap: w.gap * 2, title: w.title * 2, state: w.state * 2, fact: w.fact * 2, people: w.people * 2, actions: w.actions.map(width => width * 2), menu: w.menu * 2, letters: 2 })
    // the same bar, seen from half as far away: the same parts leave at twice the width
    for (let room = 150; room <= 1200; room += 7) expect(fitBar({ ...twice(WIDTHS), room: room * 2 }, true)).toEqual(at(room))
    // 96 pixels hold no words of this size: the fact would be drawn 192 wide, and the bar would be wider than the page
    const room = 400 + 180 + 120 + 240 + 280 + 56 + 6 * 16 + FACT_MIN
    expect(fitBar({ ...twice(WIDTHS), room }, true).fact).toBe('hidden')
    expect(fitBar({ ...twice(WIDTHS), room: room + FACT_MIN }, true).fact).toBe('cut')
  })

  test('a very long name does not push the other parts out; a short bar cuts the name last', () => {
    expect(at(1200, { title: 3000 })).toMatchObject({ title: 'cut', state: 'whole', people: true, actions: 2 })
    expect(at(320)).toMatchObject({ title: 'cut', fact: 'hidden', people: false, state: 'whole' })
  })

  test('a long state is cut and read in the menu', () => {
    expect(at(1200, { state: STATE_MAX }).state).toBe('whole')
    expect(at(1200, { state: STATE_MAX + 1 }).state).toBe('cut')
    // TIM-1: one that says how far something is has more room, and the fact goes before its number does
    expect(at(1200, { state: 290, stateMax: LONG_STATE_MAX }).state).toBe('whole')
    expect(at(1200, { state: LONG_STATE_MAX + 1, stateMax: LONG_STATE_MAX }).state).toBe('cut')
    expect(at(700, { state: 290, stateMax: LONG_STATE_MAX, people: 0, actions: [145] })).toMatchObject({ title: 'whole', state: 'whole', fact: 'hidden', actions: 1 })
  })

  test('an empty menu: no dots, until something had to leave the line', () => {
    expect(at(1200, {}, false)).toMatchObject({ menu: false, actions: 2 })
    expect(at(500, {}, false)).toMatchObject({ menu: true, fact: 'hidden' })
    expect(at(300, { fact: 0, people: 0, actions: [], state: 0 }, false)).toEqual({ title: 'whole', state: 'whole', fact: 'whole', marks: [], people: true, chip: true, actions: 0, menu: false })
  })
})

const nothing = () => undefined
const bar = (props: Partial<PageBarProps>) => render(<PageBar title="Checkout" {...props} />)
const persons = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `u${index}`, name: `Person ${index + 1}` }))
const facesIn = (html: string) => html.split('data-bar-part="people"')[1]?.split('</ul>')[0]?.match(/<li/g)?.length ?? 0

describe('the bar as it is drawn', () => {
  test('one line in the order name, state, fact, people, buttons, menu', () => {
    const html = bar({
      state: { label: 'Draft' }, fact: 'Version 3', people: persons(2),
      actions: [{ id: 'approve', label: 'Approve', primary: true, onSelect: nothing }, { id: 'ask', label: 'Ask the agent', onSelect: nothing }],
      menu: [{ id: 'go', entries: [{ id: 'history', label: 'History', href: '/o/acme/specs/NEX/activity' }] }],
    })
    expect([...html.matchAll(/data-bar-part="([^"]+)"/g)].map(match => match[1])).toEqual(['title', 'state', 'fact', 'people', 'approve', 'ask', 'menu'])
  })

  test('the chip stands before the people and is a button with its word', () => {
    const html = bar({ chip: { id: 'value-changed', label: 'a value changed', onSelect: nothing }, people: persons(1), menu: [] })
    expect([...html.matchAll(/data-bar-part="([^"]+)"/g)].map(match => match[1])).toEqual(['title', 'chip', 'people'])
    expect(html).toMatch(/<button[^>]*class="page-bar-chip"[^>]*>a value changed<\/button>/)
    expect(bar({})).not.toContain('page-bar-chip')
  })

  test('a mark is a button behind the fact: its words whole and short, and what a press does as its hint', () => {
    const mark = { label: '6 cases without an answer', short: '6 open', tone: 'wait', hint: 'Show it case by case', onSelect: nothing } as const
    const html = bar({ fact: 'Version 3', marks: [{ ...mark, id: 'open' }], people: persons(1) })
    expect([...html.matchAll(/data-bar-part="([^"]+)"/g)].map(match => match[1])).toEqual(['title', 'fact', 'open', 'people'])
    expect(html).toMatch(/<button[^>]*class="page-bar-mark"[^>]*title="6 cases without an answer. Show it case by case"[^>]*data-tone="wait"/)
    // only the whole words are read out
    expect(html).toMatch(/<span data-words="short" aria-hidden="true">6 open<\/span>/)
    expect(bar({})).not.toContain('data-bar-mark')
  })

  test('the name is the heading, whole for a screen reader and in the tooltip however long it is', () => {
    const name = 'ä'.repeat(200)
    const html = bar({ title: name })
    expect(html).toContain(`title="${name}"`)
    expect(html).toMatch(new RegExp(`<h1[^>]*>${name}</h1>`))
    expect(bar({ isHeading: false })).not.toContain('<h1')
  })

  test.each([[0, 0, null], [1, 1, null], [3, 3, null], [4, 4, '1 more person'], [40, 4, '37 more people']] as const)('%d people: %d places', (count, places, more) => {
    const html = bar({ people: persons(count) })
    expect(facesIn(html)).toBe(places)
    expect(html.includes('data-people-more')).toBe(more !== null)
    if (more) expect(html).toContain(more)
    if (count) expect(html).toContain('aria-label="People here"')
    // each face has its name, not only its letters
    if (count) expect(html).toContain('<span class="sr-only">Person 1</span>')
  })

  test('no buttons, one button, and what this person may not do', () => {
    expect(bar({})).not.toContain('data-bar-action')
    expect(bar({ actions: [false, { id: 'ask', label: 'Ask the agent', onSelect: nothing }] }).match(/data-bar-action/g)).toHaveLength(1)
    expect(bar({ menu: [] })).not.toContain('data-page-bar-menu')
    expect(bar({ menu: [{ id: 'go', label: 'Go to', entries: [false, null, undefined] }] })).not.toContain('data-page-bar-menu')
    expect(bar({ menu: [{ id: 'go', entries: [{ id: 'copy', label: 'Copy link', onSelect: nothing }] }] })).toMatch(/aria-label="More actions"[^>]*data-page-bar-menu|data-page-bar-menu[^>]*aria-label="More actions"/)
    // a screen reader says that a menu opens; with a field for finding it is a box with a menu in it
    const opens = (entries: number) => /<button[^>]*data-page-bar-menu[^>]*>/.exec(bar({ menu: [{ id: 'go', entries: Array.from({ length: entries }, (_, n) => ({ id: `e${n}`, label: `Entry ${n}`, onSelect: nothing })) }] }))![0]
    expect(opens(1)).toContain('aria-haspopup="menu"')
    expect(opens(40)).toContain('aria-haspopup="dialog"')
  })

  test('a button that cannot be pressed now keeps its place, says why and has no address', () => {
    const html = bar({ actions: [{ id: 'approve', label: 'Approve', href: '/somewhere', notNow: 'Two open questions' }] })
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain('title="Two open questions"')
    expect(html).not.toContain('href=')
  })

  test('what a button opens goes on out of sight: a ring around its icon and the words; without that nothing', () => {
    const bar = (goesOn?: string) => render(<PageBar title="Work" actions={[{ id: 'agent', label: 'Ask the agent', icon: Bot, shortcut: 'Alt+J', goesOn, onSelect: () => {} }]} />)
    expect(bar('The agent works on an answer')).toContain('data-ring-around')
    expect(bar('The agent works on an answer')).toMatch(/Ask the agent<span class="sr-only">\. The agent works on an answer<\/span>/)
    expect(bar('The agent works on an answer')).toContain('title="Ask the agent. The agent works on an answer (Alt+J)"')
    expect(bar()).not.toContain('data-ring-around')
    expect(bar()).toContain('title="Ask the agent (Alt+J)"')
  })

  test('the keys are there for a screen reader and in the tooltip', () => {
    const html = bar({ actions: [{ id: 'ask', label: 'Ask the agent', shortcut: 'Ctrl+J', onSelect: nothing }] })
    expect(html).toContain('aria-keyshortcuts="Control+J"')
    expect(html).toContain('title="Ask the agent (Ctrl+J)"')
  })
})

test('TypeScript refuses a third button', () => {
  const one = { id: 'one', label: 'One', onSelect: nothing }
  const two: PageBarActions = [one, one]
  // @ts-expect-error the third button belongs into the menu
  const three: PageBarActions = [one, one, one]
  // @ts-expect-error a list of any length is not two buttons
  const many: PageBarActions = [one].map(action => action)
  const lengths: number[] = [two.length, three.length, many.length]
  expect(lengths).toEqual([2, 3, 1])
})

describe('while an answer may bring another button (#2500)', () => {
  const PLACE = '<span aria-hidden="true" class="absolute size-0" data-answer-waits="beside"></span><div class="page-bar-end"'
  const actions: PageBarActions = [{ id: 'agent', label: 'Ask the agent', icon: Bot, onSelect: () => undefined }]
  const bar = (more: Partial<PageBarProps> = {}) => render(<PageBar title="Tests" actions={actions} {...more} />)

  test('the buttons are there, for the keyboard and for whoever listens, and come into sight together with it', () => {
    expect(bar({ waits: true })).toContain(PLACE)
    expect(bar({ waits: true })).toContain('Ask the agent')
  })

  test('otherwise nothing waits', () => {
    expect(bar()).not.toContain('data-answer-waits')
  })
})
