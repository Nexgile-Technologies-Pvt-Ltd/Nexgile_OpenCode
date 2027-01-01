/** The card of a try in a program on the workspace's screen (MCH-7): its steps in words, its film and its pictures. */
import { describe, expect, test } from 'bun:test'
import { COMPUTER_USE_DEEDS, PHONE_DEEDS } from '@nexgile/shared/computer-use/types'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { PlatformProvider, type PlatformActions } from '../../../context/PlatformContext'
import { ScreenFilmCard, turnScreenFilms } from '../ScreenFilmCard'
import type { ActivityItem } from '../TurnCard'

if (!i18n.isInitialized) setupI18n()

const film = {
  video: '/s/screen-films/1.webm', seconds: 42.4,
  steps: [
    { did: 'open' as const, app: 'Till', second: 1, picture: '/s/screen-films/1-1.jpg' },
    { did: 'click' as const, app: 'Till', what: 'New sale', second: 4, picture: '/s/screen-films/1-2.jpg' },
    { did: 'click' as const, app: 'Till', second: 63 },
    { did: 'press' as const, app: 'Till', what: 'ctrl+s', second: 65 },
  ],
}
const show = (block: typeof film | Omit<typeof film, 'video'>, actions: PlatformActions) =>
  renderToStaticMarkup(<I18nextProvider i18n={i18n}><PlatformProvider actions={actions}><ScreenFilmCard film={block} /></PlatformProvider></I18nextProvider>)
const all: PlatformActions = { onReadFileBinary: async () => new Uint8Array(), onOpenImages: () => {} }
const call = (extra: Partial<ActivityItem>): ActivityItem => ({ id: 'a', type: 'tool', status: 'completed', timestamp: 1, toolName: 'mcp__session__computer_use', toolInput: { action: 'stop_film' }, content: `Kept a film.\n\n\`\`\`screen-film\n${JSON.stringify(film)}\n\`\`\``, ...extra })

describe('a film of a program under an answer', () => {
  test('is that of a finished stop_film, not of a file that shows such a block', () => {
    expect(turnScreenFilms([call({})])).toEqual([film])
    expect(turnScreenFilms([call({ status: 'error' })])).toEqual([])
    expect(turnScreenFilms([call({ toolName: 'Read' })])).toEqual([])
    expect(turnScreenFilms([call({ toolInput: { action: 'type' } })])).toEqual([])
    expect(turnScreenFilms([call({ content: 'No film.' })])).toEqual([])
  })
  test('names each step and when it was, and opens its picture', () => {
    const card = show(film, all)
    for (const words of ['Till opened', 'Clicked “New sale”', 'Clicked in Till', 'Pressed ctrl+s', '0:04', '1:03', 'Film, 0:42', 'Pictures of each step']) expect(card).toContain(words)
    // Two of the four steps have a picture
    expect(card.match(/<li><button/g)).toHaveLength(2)
  })
  test('has no button that does nothing where files cannot be read or there is no film', () => {
    expect(show(film, {})).not.toContain('<button')
    const { video: _video, ...none } = film
    const card = show(none, all)
    expect(card).not.toContain('screen-film-play')
    expect(card).toContain('screen-film-pictures')
  })
  test('has words for all that a step can be', () => {
    for (const did of COMPUTER_USE_DEEDS) {
      for (const what of [undefined, 'Save']) {
        const card = show({ ...film, steps: [{ did, app: 'Till', what }] as unknown as typeof film.steps }, {})
        expect(card).not.toContain('chat.screenFilm')
        expect(card).toMatch(/Till|Save|Pressed/)
      }
    }
  })
  test('of a phone says so, and has words for all that a phone can do', () => {
    const [made] = turnScreenFilms([call({ toolName: 'mcp__session__phone_tool', toolInput: { command: 'home; stop-film' } })])
    expect(made).toEqual({ ...film, isPhone: true })
    const card = show(made!, all)
    for (const words of ['Tried on the phone', 'Touched “New sale”', 'Touched a place in Till']) expect(card).toContain(words)
    const steps = PHONE_DEEDS.map(did => ({ did, what: 'Save' }))
    const whole = show({ ...made!, steps }, {})
    expect(whole).not.toContain('chat.screenFilm')
    expect(whole.match(/<li>/g)).toHaveLength(PHONE_DEEDS.length)
  })
})
