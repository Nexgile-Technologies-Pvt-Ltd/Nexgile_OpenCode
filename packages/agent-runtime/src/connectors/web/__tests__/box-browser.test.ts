/** What goes to the service of the boxes for one call of the browser, and what is made of its end. Real pages: infra/tests/agent-browser.test.ts. */
import { describe, expect, test } from 'bun:test'
import type { BoxCall, BoxEnd, BoxFile, BoxState } from '../../../contracts/index.ts'
import { type BrowserBoxes, browserInBox } from '../box-browser.ts'
import type { BrowseAsked } from '../browser.ts'

const LIMITS = { seconds: 80, memory: 1e9, processes: 400, disk: 1e8, output: 1000, files: 50 }
const STATE: BoxState = { way: 'gvisor', why: null, triedAt: null, trials: [], limits: LIMITS, atWork: 0, waiting: 0, warm: 0, most: 2, startMs: null } as unknown as BoxState
const PAGE = { failed: null, address: 'https://shop.example.test/', title: 'Shop', text: 'Open from 8:00', controls: [{ kind: 'button', name: 'Search' }], stopped: null, pictures: [], refused: [], notes: [] }
const file = (name: string, text: string): BoxFile => ({ name, bytes: new TextEncoder().encode(text) })
const ended = (answer: unknown, files: BoxFile[] = []): BoxEnd => ({ kind: 'ended', code: 0, signal: null, output: '', errors: '', files: [...(answer === null ? [] : [file('result.json', typeof answer === 'string' ? answer : JSON.stringify(answer))]), ...files], times: { waitedMs: 0, startMs: 1, tookMs: 1 } })

function boxesThat(end: BoxEnd, states: Array<BoxState | null | 'silent'> = [STATE]) {
  const calls: BoxCall[] = []
  let asked = 0
  const boxes: BrowserBoxes = {
    run: async (call) => (calls.push(call), end),
    state: async () => {
      const state = states[Math.min(asked++, states.length - 1)]!
      return state === 'silent' ? null : { browser: state }
    },
  }
  return { boxes, calls, asked: () => asked }
}
const ASKED: BrowseAsked = {
  address: 'https://shop.example.test/', steps: [{ do: 'fill', on: 'Goods', with: 'drill' }], allowed: { sites: ['shop.example.test', '*.post.example.test'], never: ['old.post.example.test'], has: () => true },
  forms: ['shop.example.test', 'old.post.example.test'], inside: [], language: 'de', of: { areaId: 'finance', connection: 'the-web', from: {} as never }, withPictures: true, withinMs: 88_000,
}
const signal = new AbortController().signal
const failureOf = async (end: BoxEnd, states?: Array<BoxState | null | 'silent'>, more: Partial<BrowseAsked> = {}) => {
  const made = boxesThat(end, states)
  const error = await browserInBox(made.boxes).browse({ ...ASKED, ...more }, signal).then(() => null, (error: unknown) => error as { outcome?: string; code: string; message: string; mayPass?: boolean })
  return { code: error?.code, message: error?.message, calls: made.calls.length }
}

describe('the browser in a sealed box', () => {
  test('gets the steps, the lists and no program, and never more than the service gives', async () => {
    const { boxes, calls } = boxesThat(ended({ ...PAGE, pictures: [{ step: 0, file: '00.png' }, { step: 2, file: '02.png' }, { step: 3, file: 'gone.png' }] }, [file('00.png', 'a'), file('02.png', 'b'), file('other.png', 'c')]))
    expect(await browserInBox(boxes).browse(ASKED, signal)).toEqual({ address: PAGE.address, title: 'Shop', text: 'Open from 8:00', controls: [{ kind: 'button', name: 'Search' }], stopped: null, refused: [], notes: [], pictures: [{ step: 0, bytes: file('', 'a').bytes }, { step: 2, bytes: file('', 'b').bytes }] })
    const [{ program, ...call }] = calls as [BoxCall]
    expect(call).toEqual({ language: 'browser', files: [], sites: ASKED.allowed.sites!, never: ASKED.allowed.never, limits: LIMITS, writtenBy: 'agent' })
    // a site that is never opened takes no form either
    expect(JSON.parse(program)).toEqual({ address: ASKED.address, steps: ASKED.steps, sites: ASKED.allowed.sites, never: ASKED.allowed.never, forms: ['shop.example.test'], language: 'de', withPictures: true, seconds: 80 })
  })

  test('works no longer than anybody waits for it', async () => {
    const { boxes, calls } = boxesThat(ended(PAGE))
    await browserInBox(boxes).browse({ ...ASKED, withinMs: 30_000 }, signal)
    expect(calls[0]!.limits.seconds).toBe(22)
    expect(await failureOf(ended(PAGE), undefined, { withinMs: 12_000 })).toMatchObject({ code: 'too_many_calls', calls: 0 })
  })

  test('there is one, there is none, and nobody answers', async () => {
    for (const [state, is] of [[STATE, true], [null, false], ['silent', false]] as const) expect(await browserInBox(boxesThat(ended(PAGE), [state]).boxes).isThere()).toBe(is)
    expect(await failureOf(ended(PAGE), [null])).toEqual({ code: 'no_browser', message: 'There is no browser on this server: the service of the sealed boxes makes no box with one. A page can still be read by its address.', calls: 0 })
    expect(await failureOf(ended(PAGE), ['silent'])).toMatchObject({ code: 'system_away', calls: 0 })
    // an answer holds for a while, and silence does not
    const { boxes, asked } = boxesThat(ended(PAGE), ['silent', STATE])
    const browser = browserInBox(boxes)
    expect([await browser.isThere(), await browser.isThere(), await browser.isThere(), asked()]).toEqual([false, true, true, 2])
  })

  test('without a named site nothing is opened', async () => {
    expect(await failureOf(ended(PAGE), undefined, { allowed: { sites: null, never: [], has: () => true } })).toMatchObject({ code: 'site_not_allowed', calls: 0 })
  })

  const times = { waitedMs: 0, startMs: 1, tookMs: 1 }
  test.each<[string, string, BoxEnd]>([
    ['too_many_calls', 'All browsers of this server are at work, and none became free in time.', { kind: 'refused', code: 'busy', message: 'x' }],
    ['no_browser', 'No browser could be started: That needs gVisor. A page can still be read by its address.', { kind: 'refused', code: 'too_weak', message: 'That needs gVisor.' }],
    ['system_away', 'The browser ended before it was done.', { kind: 'lost', message: 'x', times }],
    ['system_away', 'The browser was not done within 80 seconds.', { kind: 'broke_off', limit: 'time', output: '', errors: '', times }],
    ['too_large', 'The page needs more memory than a browser has here.', { kind: 'broke_off', limit: 'memory', output: '', errors: '', times }],
    ['site_not_allowed', 'No.', ended({ ...PAGE, failed: { code: 'not_allowed', message: 'No.' } })],
    ['not_found', 'There is no such page.', ended({ ...PAGE, failed: { code: 'not_found', message: 'There is no such page.' } })],
    ['system_away', 'It does not answer.', ended({ ...PAGE, failed: { code: 'away', message: 'It does not answer.' } })],
    ['other_kind', 'A file.', ended({ ...PAGE, failed: { code: 'no_page', message: 'A file.' } })],
    ['sign_in_not_possible', 'A sign-in.', ended({ ...PAGE, failed: { code: 'sign_in', message: 'A sign-in.' } })],
    // the image says the number too since the browser was tried on real sites. One without it is taken as before
    ['sign_in_not_possible', 'A sign-in.', ended({ ...PAGE, failed: { code: 'sign_in', message: 'A sign-in.', status: 401 } })],
    ['not_given', 'No programs.', ended({ ...PAGE, failed: { code: 'sign_in', message: 'No programs.', status: 403 } })],
    ['system_away', 'The browser gave no answer that makes sense.', ended(null)],
    ['system_away', 'The browser gave no answer that makes sense.', ended('<html>')],
    ['system_away', 'The browser gave no answer that makes sense.', ended({ ...PAGE, pictures: ['/etc/passwd'] })],
  ])('%s: %s', async (code, message, end) => {
    expect(await failureOf(end)).toEqual({ code, message, calls: 1 })
  })
})
