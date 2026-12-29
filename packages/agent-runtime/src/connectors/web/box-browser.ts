/**
 * The browser in a sealed box (CNX-10): one box for each call, thrown away afterwards with everything that a page has left in it. The program that
 * drives it lies in the image of that box (infra/agent-runtime/browser/drive.ts), so what goes there is a list of steps and no program.
 */
import { z } from 'zod'
import { type BoxCall, type BoxEnd, BROWSER, type ServiceState, SYSTEM_AWAY, TOO_MANY_CALLS } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import type { BrowseAsked, Browsed, WebBrowser } from './browser.ts'

export interface BrowserBoxes {
  run(call: BoxCall, signal?: AbortSignal): Promise<BoxEnd>
  /** Null: the service does not answer. */
  state(): Promise<Pick<ServiceState, 'browser'> | null>
}

/** What the service allows changes with its settings alone. */
const SERVICE_HOLDS_MS = 30_000
/** Of the time of a call: the way there, a new box, and the way back with the pictures. */
const AROUND_MS = 8_000
const LEAST_SECONDS = 10

const words = z.string()
const Answer = z.object({
  failed: z.object({ code: z.enum(['not_allowed', 'not_found', 'away', 'no_page', 'sign_in', 'broken']), message: words, status: z.number().int().optional() }).nullable(),
  address: words, title: words, text: words,
  controls: z.array(z.object({ kind: words, name: words, value: words.optional() })),
  stopped: words.nullable(),
  pictures: z.array(z.object({ step: z.number().int().min(0), file: words })), refused: z.array(words), notes: z.array(words),
})
const FAILED: Readonly<Record<NonNullable<z.output<typeof Answer>['failed']>['code'], string>> = {
  not_allowed: 'site_not_allowed', not_found: 'not_found', away: SYSTEM_AWAY, no_page: 'other_kind', sign_in: 'sign_in_not_possible', broken: SYSTEM_AWAY,
}

const none = (message: string): CallFailure => new CallFailure('not_sent', 'no_browser', `${message} A page can still be read by its address.`)
const away = (message: string): CallFailure => new CallFailure('not_known', SYSTEM_AWAY, message, true)

export function browserInBox(boxes: BrowserBoxes): WebBrowser & { isThere(): Promise<boolean> } {
  let known: { is: ServiceState['browser']; until: number } | null = null
  const service = async (): Promise<ServiceState['browser'] | 'silent'> => {
    if (known && performance.now() < known.until) return known.is
    const state = await boxes.state()
    if (state === null) return 'silent'
    known = { is: state.browser, until: performance.now() + SERVICE_HOLDS_MS }
    return state.browser
  }
  return {
    async isThere() {
      const there = await service()
      return there !== null && there !== 'silent'
    },
    async browse(asked: BrowseAsked, signal: AbortSignal): Promise<Browsed> {
      const there = await service()
      if (there === 'silent') throw away('The service of the sealed boxes, in which the browser runs, does not answer.')
      if (there === null) throw none('There is no browser on this server: the service of the sealed boxes makes no box with one.')
      const { address, steps, allowed, forms, language, withPictures, withinMs } = asked
      const seconds = Math.min(there.limits.seconds, Math.floor((withinMs - AROUND_MS) / 1000))
      if (seconds < LEAST_SECONDS) throw new CallFailure('not_sent', TOO_MANY_CALLS, 'There was no time left to start a browser.', true)
      const { sites, never } = allowed
      if (sites === null) throw new CallFailure('refused', 'site_not_allowed', 'A browser opens only sites that are named, and here every site is allowed.')
      const end = await boxes.run({
        language: BROWSER, files: [], sites, never, limits: { ...there.limits, seconds }, writtenBy: 'agent',
        program: JSON.stringify({ address, steps, sites, never, forms: forms.filter((site) => !never.includes(site)), language, withPictures, seconds }),
      }, signal)
      return browsedOf(end, seconds)
    },
  }
}

function browsedOf(end: BoxEnd, seconds: number): Browsed {
  if (end.kind === 'refused') throw end.code === 'busy' ? new CallFailure('not_sent', TOO_MANY_CALLS, 'All browsers of this server are at work, and none became free in time.', true) : none(`No browser could be started: ${end.message}`)
  if (end.kind === 'lost') throw away('The browser ended before it was done.')
  if (end.kind === 'broke_off') throw end.limit === 'time' ? away(`The browser was not done within ${seconds} seconds.`) : new CallFailure('refused', 'too_large', `The page needs more ${{ memory: 'memory', processes: 'processes', disk: 'room', output: 'room', files: 'room' }[end.limit]} than a browser has here.`)
  const files = new Map(end.files.map(({ name, bytes }) => [name, bytes]))
  const said = files.get('result.json')
  const read = Answer.safeParse(said ? jsonOf(said) : null)
  if (!read.success) throw away('The browser gave no answer that makes sense.')
  const { failed, pictures, ...page } = read.data
  if (failed) {
    const { code, message, status } = failed
    const mayPass = code === 'away' || code === 'broken'
    // the site says no to whoever asks like a program, and a sign-in would not change that
    throw new CallFailure(mayPass ? 'not_known' : 'refused', code === 'sign_in' && status === 403 ? 'not_given' : FAILED[code], message, mayPass)
  }
  return { ...page, controls: page.controls.map(({ value, ...one }) => ({ ...one, ...(value !== undefined && { value }) })), pictures: pictures.flatMap(({ step, file }) => (files.has(file) ? { step, bytes: files.get(file)! } : [])) }
}

function jsonOf(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return null
  }
}
