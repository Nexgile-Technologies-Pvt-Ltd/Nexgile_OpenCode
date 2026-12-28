/**
 * UIK-3, the pieces that every Specs screen shares, without a browser: their states, their limits, the words for a screen
 * reader and the tips a person closed. What a press does and how they look is in `apps/web/e2e/specs/specs-pieces.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { FileText } from 'lucide-react'
import { en, render, textOf } from '../../__tests__/fixtures'
import { AlertCard, type AlertCardProps, type AlertKind } from '../AlertCard'
import { CountChip } from '../CountChip'
import { EmptyWays } from '../EmptyWays'
import { KIND_SHAPES } from '../kind-icons'
import { FINDING_KINDS, KIND_LOOK, KindChip } from '../KindChip'
import type { PieceAction } from '../piece-actions'
import { cutAt, SENTENCE_LIMIT, TITLE_LIMIT } from '../piece-text'
import { WordTip, WordTipButton } from '../WordTip'
import { setWordTipChoice, wordTipChoice, wordTipKey, type WordTipState } from '../word-tips'

const press = (label: string): PieceAction => ({ label, onPress: () => {} })
const card = (props: Partial<AlertCardProps> = {}) => <AlertCard kind="warning" title="Code and page differ" text="The page says 90." main={press('Decide')} {...props} />
/** What the eye sees: without the words that are only for a screen reader. */
const seen = (html: string) => textOf(html.replace(/<span class="sr-only">.*?<\/span>/g, ''))
/** The buttons, by their weight. */
const buttons = (html: string) => [...html.matchAll(/data-piece-action="([a-z]+)"/g)].map(([, weight]) => weight!)
/** What a screen reader reads: without what is hidden from it. */
const heard = (html: string) => textOf(html.replace(/<span aria-hidden="true"[^>]*>.*?<\/span>/g, ''))

describe('the texts', () => {
  test('a title has 60 characters and a sentence 160 before they are cut', () => {
    expect([TITLE_LIMIT, SENTENCE_LIMIT]).toEqual([60, 160])
    for (const limit of [TITLE_LIMIT, SENTENCE_LIMIT]) {
      expect(cutAt('a'.repeat(limit), limit)).toBe('a'.repeat(limit))
      expect(cutAt('a'.repeat(limit + 1), limit)).toBe(`${'a'.repeat(limit - 1)}…`)
    }
  })

  test('a sign of two code units is one character and is not cut in two', () => {
    expect(cutAt('💳'.repeat(60), 60)).toBe('💳'.repeat(60))
    expect(cutAt('💳'.repeat(61), 60)).toBe(`${'💳'.repeat(59)}…`)
  })

  test('a title of 200 characters is cut for the eye and read out whole, once', () => {
    const title = 'The basket of a second device '.repeat(7).slice(0, 200)
    const html = render(card({ title }))
    expect(Array.from(seen(html).split('…')[0]!).length).toBeLessThan(TITLE_LIMIT)
    expect(heard(html).split(title.trim()).length).toBe(2)
    expect(heard(html)).not.toContain('…')
  })

  test('a text that ends with "…" by itself is not doubled', () => {
    expect(heard(render(card({ title: 'Reading the code…' }))).match(/Reading the code…/g)).toHaveLength(1)
  })
})

describe('AlertCard', () => {
  test('each kind has its own look and says what it is to a screen reader', () => {
    const kinds: AlertKind[] = ['warning', 'question', 'info', 'done']
    const all = kinds.map(kind => render(card({ kind })))
    expect(new Set(all.map(html => html.match(/<svg.*?<\/svg>/)![0])).size).toBe(4)
    kinds.forEach((kind, index) => expect(heard(all[index]!)).toStartWith(`${en(`specs.pieces.alert.${kind}`)} Code and page differ`))
  })

  test('one main button and at most one quiet one', () => {
    expect(buttons(render(card()))).toEqual(['main'])
    expect(buttons(render(card({ quiet: press('Not now') })))).toEqual(['main', 'quiet'])
    // @ts-expect-error two main buttons
    const two: Partial<AlertCardProps> = { main: [press('One'), press('Two')] }
    // @ts-expect-error a second quiet button
    const quiets: Partial<AlertCardProps> = { quiet: [press('One'), press('Two')] }
    // @ts-expect-error a card without a button
    const none = <AlertCard kind="info" title="A" text="B" />
    // @ts-expect-error a button that leads somewhere and does something
    const both: PieceAction = { label: 'A', href: '/a', onPress: () => {} }
    expect([two, quiets, none, both]).toHaveLength(4)
  })

  test('it is read out politely only when it appeared by itself, and never as an alert', () => {
    expect(render(card())).not.toContain('role="status"')
    const html = render(card({ appeared: true }))
    expect(html.match(/role="status"/g)).toHaveLength(1)
    // the buttons stand outside of what is read out
    expect(html.indexOf('role="status"')).toBeLessThan(html.indexOf('</div>'))
    expect(html.slice(html.indexOf('role="status"'), html.indexOf('</div>'))).not.toContain('<button')
    expect(html + render(card())).not.toContain('role="alert"')
  })

  test('a way that leads to a page is a link', () => {
    expect(render(card({ main: { label: 'Open', href: '/o/acme/specs' } }))).toMatch(/<a href="\/o\/acme\/specs"[^>]*data-piece-action="main"/)
  })
})

describe('KindChip', () => {
  test('a chip in the text of the editor, which React does not draw, has the same symbols (RVW-2)', () => {
    // the lines of a symbol may stand in one path or in several
    const partsOf = (shapes: ReadonlyArray<readonly [string, Readonly<Record<string, string>>]>) => ({ lines: shapes.map(([, { d }]) => d ?? '').join(''), others: shapes.filter(([tag]) => tag !== 'path') })
    for (const kind of FINDING_KINDS) {
      const { icon: Icon } = KIND_LOOK[kind]
      const drawn = [...render(<Icon />).matchAll(/<(path|circle|rect|line)((?: [\w-]+="[^"]*")*)/g)].map(([, tag, attributes]) => [tag!, Object.fromEntries([...attributes!.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name!, value!]))] as const)
      expect(drawn.length).toBeGreaterThan(0)
      expect(partsOf(KIND_SHAPES[kind])).toEqual(partsOf(drawn))
    }
  })

  test('each kind has its own word, its own symbol and its own colour', () => {
    const html = FINDING_KINDS.map(kind => render(<KindChip kind={kind} />))
    expect(html.map(textOf)).toEqual(['Contradicts', 'Missing', 'Unclear', 'Written twice', 'Differs'])
    expect(new Set(html.map(chip => chip.match(/<svg.*?<\/svg>/)![0])).size).toBe(5)
    expect(new Set(FINDING_KINDS.map(kind => KIND_LOOK[kind].box)).size).toBe(5)
  })

  test('with a number it counts, and none shows nothing', () => {
    expect([1, 2].map(count => textOf(render(<KindChip kind="contradicts" count={count} />)))).toEqual(['1 contradicts', '2 contradict'])
    expect(textOf(render(<KindChip kind="missing" count={3} />))).toBe('3 missing')
    expect(render(<KindChip kind="missing" count={0} />)).toBe('')
  })
})

describe('CountChip', () => {
  const chip = (count: number) => render(<CountChip count={count} words={`${count} open flags`} />)
  test('shows the number up to 99, and "99+" above', () => {
    expect([1, 99, 100, 12_000].map(count => seen(chip(count)))).toEqual(['1', '99', '99+', '99+'])
  })
  test('nothing for none', () => {
    expect([0, -1, Number.NaN].map(chip)).toEqual(['', '', ''])
  })
  test('a screen reader hears the words with the whole number, and not the short one', () => {
    expect([3, 12_000].map(count => heard(chip(count)))).toEqual(['3 open flags', '12000 open flags'])
  })
})

describe('EmptyWays', () => {
  const page = (props: object = {}) => render(<EmptyWays icon={FileText} heading="What has to be done?" sentence="Items say it." main={press('Make them')} others={[press('Write one')]} {...props} />)
  test('a heading, a sentence, one main way and the others after it', () => {
    expect(textOf(page())).toBe('What has to be done? Items say it. Make them Write one')
    expect(buttons(page())).toEqual(['main', 'quiet'])
    expect([page(), page({ level: 1 })].map(html => html.match(/<h\d/)![0])).toEqual(['<h2', '<h1'])
  })
  test('a field takes the place of the main way, never beside it', () => {
    const html = render(<EmptyWays icon={FileText} heading="Say it" sentence="Two sentences." others={[press('A'), press('B'), press('C')]}><textarea /></EmptyWays>)
    expect(buttons(html)).toEqual(['quiet', 'quiet', 'quiet'])
    // @ts-expect-error a main way and a field
    const both = <EmptyWays icon={FileText} heading="" sentence="" main={press('A')}><textarea /></EmptyWays>
    expect(both).toBeDefined()
  })
})

describe('WordTip', () => {
  const words = { question: 'What is a page?', answer: 'One part of the product.', makeNew: 'when people name it.', putUnder: 'when it only makes sense there.', doNot: 'make one for each screen.', example: '/example' }
  const tip = (isOpen: boolean): WordTipState => ({ word: 'page', isOpen, cardId: 'card', button: { current: null }, open: () => {}, close: () => {} })

  test('the question, the answer, the three rules in their order, the example', () => {
    expect(textOf(render(<WordTip tip={tip(true)} words={words} />))).toBe('What is a page? One part of the product. Make a new one when people name it. Put it under another when it only makes sense there. Do not make one for each screen. See a good example (opens in a new tab)')
  })
  test('what has no levels says when to use one that is there', () => {
    expect(textOf(render(<WordTip tip={tip(true)} words={{ question: 'What is a skill?', answer: 'A rule.', makeNew: 'when you said it twice.', useThere: 'when it is about the same work.', doNot: 'write facts in it.' }} />))).toBe('What is a skill? A rule. Make a new one when you said it twice. Use one that is there when it is about the same work. Do not write facts in it.')
  })
  test('a rule or an example without words is left out', () => {
    expect(textOf(render(<WordTip tip={tip(true)} words={{ question: 'What?', answer: 'That.' }} />))).toBe('What? That.')
  })
  test('closed it shows nothing, and the (i) says whether it is open', () => {
    expect(render(<WordTip tip={tip(false)} words={words} />)).toBe('')
    expect(render(<WordTipButton tip={tip(false)} question={words.question} />)).toContain('aria-label="What is a page?"')
    expect([true, false].map(isOpen => render(<WordTipButton tip={tip(isOpen)} question="?" />).match(/aria-expanded="\w+"/)?.[0])).toEqual(['aria-expanded="true"', 'aria-expanded="false"'])
  })
  test('in the line of a page the (i) is a part of the line', () => {
    expect(render(<WordTipButton tip={tip(false)} question="What is a page?" inBar="page-bar-button page-bar-word" />)).toMatch(/class="page-bar-button page-bar-word"[^>]*data-bar-part="word"/)
  })
})

describe('what a person did with a tip', () => {
  function memory(refuses = false) {
    const kept = new Map<string, string>()
    const no = () => { if (refuses) throw new Error('refused') }
    return {
      kept,
      getItem: (key: string) => (no(), kept.get(key) ?? null),
      setItem: (key: string, value: string) => (no(), void kept.set(key, value)),
      removeItem: (key: string) => (no(), void kept.delete(key)),
    }
  }

  test('for each person and each word: nothing yet, closed, opened again', () => {
    const storage = memory()
    expect(wordTipChoice('olivia', 'page', storage)).toBeNull()
    setWordTipChoice('olivia', 'page', 'closed', storage)
    expect([...storage.kept.keys()]).toEqual([wordTipKey('olivia', 'page')])
    expect([['olivia', 'page'], ['olivia', 'phase'], ['eddie', 'page']].map(([person, word]) => wordTipChoice(person!, word!, storage))).toEqual(['closed', null, null])
    setWordTipChoice('olivia', 'page', 'open', storage)
    expect(wordTipChoice('olivia', 'page', storage)).toBe('open')
    setWordTipChoice('olivia', 'page', null, storage)
    expect(storage.kept.size).toBe(0)
  })

  test('what somebody else wrote there is no choice', () => {
    const storage = memory()
    storage.kept.set(wordTipKey('olivia', 'page'), 'true')
    expect(wordTipChoice('olivia', 'page', storage)).toBeNull()
  })

  test('a browser that refuses storage keeps it for this visit, and nothing throws', () => {
    for (const storage of [memory(true), null]) {
      const person = storage ? 'refused' : 'without'
      expect(wordTipChoice(person, 'page', storage)).toBeNull()
      setWordTipChoice(person, 'page', 'closed', storage)
      expect(wordTipChoice(person, 'page', storage)).toBe('closed')
      setWordTipChoice(person, 'page', 'open', storage)
      expect(wordTipChoice(person, 'page', storage)).toBe('open')
    }
  })
})
