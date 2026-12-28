/**
 * The scripted agents of a cloud run that has a shop (`demo-apps.ts`) as its application: how one of them calls a tool, and the one that
 * tries it out. It reads the real page and says what it finds there, so a fault of the shop is seen and not told.
 */
import { offeredToolName, toolResultTexts, type FakeTurn } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { firstUserText, stepOf } from './run-thread.ts'

export const isTester = (body: unknown) => !!offeredToolName(body, /try_result$/)
export const answered = (body: unknown) => toolResultTexts(body).at(-1) ?? ''
export const call = (body: unknown, tool: RegExp, args: Record<string, unknown>, more: Partial<FakeTurn> = {}): FakeTurn => ({ ...more, toolCalls: [{ name: offeredToolName(body, tool) ?? `missing ${tool}`, arguments: args }] })
export const bash = (body: unknown, command: string, more?: Partial<FakeTurn>) => call(body, /(^|_)bash$/, { command }, more)
export const useBrowser = (body: unknown, command: string | string[], session?: string) => call(body, /(^|_)browser_tool$/, { command, ...(session ? { session } : {}) })
export const found = (body: unknown, result: string, sentence: string, of: { line: number } | { also: string }) => call(body, /try_result$/, { ...of, result, sentence })
/** What the page says, as the agent that tries reads it. */
const READ_PAGE = ['evaluate', 'document.body.innerText']
/** The mark of the element with this name in the last picture of the page's elements that one of the browsers gave. */
export const markOf = (body: unknown, name: string) => toolResultTexts(body).map((text) => new RegExp(`(@e\\d+) \\[\\w+\\] "${name}"`).exec(text)?.[1]).filter(Boolean).at(-1) ?? '@missing'

/** What the agent that tries does, one after the other: it gets the last answer and the whole conversation. */
export type Step = (said: string, body: unknown) => FakeTurn

/** Puts things into the basket and signs in, in the browser of this name. A click ends a batch, so each one is a step. */
const signIn = (add: string[], password: string, session?: string): Step[] => [
  ...[...add, 'Sign in'].flatMap((name): Step[] => [
    ...(name === 'Sign in' ? [((_said, body) => useBrowser(body, `fill ${markOf(body, 'Email')} lea@shop.test; fill ${markOf(body, 'Password')} ${password}`, session)) as Step] : []),
    (_said, body) => useBrowser(body, `click ${markOf(body, name)}`, session),
  ]),
]
export const open = (session: string): Step => (_said, body) => useBrowser(body, `navigate ${/The application runs at (http:\/\/\S+?)\. /.exec(firstUserText(body))?.[1] ?? 'missing'}`, session)
export const look = (session?: string): Step => (_said, body) => useBrowser(body, 'snapshot', session)
export const read = (session?: string): Step => (_said, body) => useBrowser(body, READ_PAGE, session)

/** Uses the shop as a person with two devices would, and says what it sees. */
const USE_THE_SHOP: Step[] = [
  look(),
  ...signIn(['Add a rain jacket', 'Add walking socks'], 'LOCAL_LEA_PASSWORD'),
  (_said, body) => useBrowser(body, 'wait text "Signed in as" 5000'),
  open('phone'),
  look('phone'),
  ...signIn(['Add a lamp', 'Add walking socks', 'Add walking socks'], 'LOCAL_LEA_PASSWORD', 'phone'),
  (_said, body) => useBrowser(body, 'wait text "Signed in as" 5000', 'phone'),
  read('phone'),
  (said, body) => {
    const all = ['Rain jacket: 1', 'Lamp: 1', 'Walking socks'].every((thing) => said.includes(thing))
    return found(body, all ? 'holds' : 'does_not_hold', all ? 'Signed in on a second device: the jacket and the lamp are both in the basket.' : 'Signed in on a second device, and something is missing in the basket.', { line: 1 })
  },
  read('phone'),
  (said, body) => {
    const socks = /Walking socks: \d+/.exec(said)?.[0] ?? 'no socks'
    return found(body, socks === 'Walking socks: 2' ? 'holds' : 'does_not_hold', `One pair here and two on the other device: the basket says "${socks}".`, { line: 2 })
  },
  open('guest'),
  look('guest'),
  ...signIn(['Add a lamp'], 'not-the-password', 'guest'),
  (_said, body) => useBrowser(body, 'wait text "do not fit together" 5000', 'guest'),
  read('guest'),
  (said, body) => found(body, said.includes('Lamp: 1') && said.includes('do not fit together') ? 'holds' : 'does_not_hold', 'Signed in with a wrong password: the lamp is still in the basket.', { line: 3 }),
  (_said, body) => useBrowser(body, 'window-resize 390 844'),
  read(),
  (said, body) => found(body, said.includes('Your basket') ? 'holds' : 'does_not_hold', 'The basket is there in the window of a phone.', { also: 'Looking at the basket on a phone' }),
  (_said, body) => call(body, /attempt_completion$/, { result: 'Signed in on two devices and once with a wrong password.' }),
]
export const useTheShop = (body: unknown): FakeTurn => USE_THE_SHOP[stepOf(body)]?.(answered(body), body) ?? { content: 'Done.' }
