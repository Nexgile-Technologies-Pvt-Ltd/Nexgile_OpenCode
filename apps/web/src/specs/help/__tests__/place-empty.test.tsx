/** HLP-3, an empty place and a search without a result, without a browser: who gets which buttons, and what stands there otherwise. */
import { describe, expect, test } from 'bun:test'
import { en, render, textOf } from '../../__tests__/fixtures'
import { OnlyRead } from '../../components/only-read'
import type { WordTipState } from '../../components/word-tips'
import { filterNames } from '../../views/filter-names'
import { URL_FILTER_KEYS } from '../../views/model/query-url'
import { NothingFound } from '../NothingFound'
import { PlaceEmpty } from '../PlaceEmpty'
import { PlaceWordContext } from '../place-word'
import { wordWords } from '../words'

const t = ((key: string) => en(key)) as Parameters<typeof filterNames>[1]
const buttons = (html: string) => [...html.matchAll(/<(a|button)\b[^>]*data-piece-action="([a-z]+)"[^>]*>(.*?)<\/\1>/gs)].map(([, , weight, inner]) => [weight, textOf(inner!)])
const press = () => {}
const tip = (isOpen: boolean): WordTipState => ({ word: 'test', isOpen, cardId: 'card', button: { current: null }, open: press, close: press })

describe('PlaceEmpty', () => {
  test('the first way that a person can go is the main one, and three others stand beside it', () => {
    const html = render(<PlaceEmpty place="tests" ways={[false, { label: 'Write one', onPress: press }, null, { label: 'Two', onPress: press }, { label: 'Three', onPress: press }, { label: 'Four', onPress: press }, { label: 'Five', onPress: press }]} />)
    expect(buttons(html)).toEqual([['main', 'Write one'], ['quiet', 'Two'], ['quiet', 'Three'], ['quiet', 'Four']])
    expect(textOf(html)).toContain(en('specs.help.empty.tests.heading'))
    expect(textOf(html)).toContain(en('specs.help.empty.tests.sentence'))
    expect(html).not.toContain('data-empty-note')
  })

  test('without a right there is no button that would be refused: who can do it, and a good example', () => {
    const html = render(<PlaceEmpty place="design" ways={[false, undefined, null]} />)
    expect(buttons(html)).toEqual([['main', en('specs.pieces.tip.example')]])
    expect(html).toContain('href="/guides/good-examples#a-design"')
    expect(textOf(html)).toContain(en('specs.help.empty.who'))
  })

  test('a way for everybody does not say that everybody may make one', () => {
    const html = render(<PlaceEmpty place="skills" mayMake={false} ways={[{ label: 'See them', onPress: press }]} />)
    expect(buttons(html)).toEqual([['main', 'See them']])
    expect(textOf(html)).toContain(en('specs.help.empty.who'))
  })

  test('in a project that can only be read it sends nobody to an Editor', () => {
    const html = render(<OnlyRead.Provider value><PlaceEmpty place="design" ways={[]} /></OnlyRead.Provider>)
    expect(textOf(html)).toContain(en('specs.closing.note.onlyRead'))
    expect(textOf(html)).not.toContain(en('specs.help.empty.who'))
  })

  test('its own sentence and its own words for who can do it', () => {
    const html = render(<PlaceEmpty place="feedback" ways={[]} sentence="Everything is decided." note="Ask Olivia." />)
    expect(textOf(html)).toContain('Everything is decided. Ask Olivia.')
    expect(textOf(html)).not.toContain(en('specs.help.empty.feedback.sentence'))
  })

  test('the card stands before the ways while it is open, and takes no room while it is closed', () => {
    const at = (isOpen: boolean) => render(<PlaceWordContext.Provider value={{ tip: tip(isOpen), words: wordWords('test', t), isEmpty: true, onEmpty: press }}><PlaceEmpty place="tests" ways={[]} /></PlaceWordContext.Provider>)
    expect(at(true).indexOf('data-word-tip="test"')).toBeLessThan(at(true).indexOf('data-empty-ways'))
    expect(at(true)).toContain('data-word-tip="test"')
    expect(at(false)).not.toContain('data-word-tip="test"')
  })
})

describe('NothingFound', () => {
  const said = (props: { words?: string; filters?: string[] }) => textOf(render(<NothingFound {...props} onClear={press} />))

  test('it says what was looked for and which filters are on, and offers to take them away', () => {
    expect(said({ words: '  returned   pens ' })).toBe('Nothing here has the words “returned pens”. Clear the search')
    expect(said({ filters: ['Status', 'Phase'] })).toBe('Nothing matches the filters: Status and Phase. Show everything again')
    expect(said({ words: 'pens', filters: ['Status'] })).toBe('Nothing has the words “pens” and matches the filters: Status. Show everything again')
    expect(said({})).toStartWith('Nothing matches these filters.')
  })

  test('"assigned to me" is explained to whoever opens the link of somebody else, and only then', () => {
    expect(textOf(render(<NothingFound filters={['Assignee']} isMine onClear={press} />))).toContain(en('specs.help.nothing.mine'))
    expect(said({ filters: ['Assignee'] })).not.toContain(en('specs.help.nothing.mine'))
  })

  test('what was typed is text, never HTML', () => {
    const html = render(<NothingFound words={'<img src=x onerror=alert(1)>'} onClear={press} />)
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })
})

describe('the filters of the work items', () => {
  test('each has a name, two for one thing have one, and the words that were typed are not among them', () => {
    const names = (filters: Record<string, unknown>) => filterNames(filters as Parameters<typeof filterNames>[0], t)
    for (const key of URL_FILTER_KEYS) expect(names({ [key]: 'x' })).toHaveLength(key === 'q' ? 0 : 1)
    expect(names({ status: ['todo'], statusId: ['1'], q: 'pens' })).toEqual([en('specs.workItems.field.status')])
    expect(names({ blocked: false, q: undefined })).toHaveLength(1)
    expect(names({})).toEqual([])
  })
})
