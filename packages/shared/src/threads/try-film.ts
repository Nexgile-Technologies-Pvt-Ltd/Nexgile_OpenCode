/**
 * What an agent did in a browser, as people are told it who cannot see the film (CWK-5): from the words of the step rail, which hold no
 * typed value. What is no deed of a user (reading the page, waiting, taking a picture) is left out, and so is the address of the application:
 * only the page of it stays.
 */
import type { ComputerUseFilm, FilmDeed } from '../computer-use/types.ts'
import { TRY_OUT_LIMITS, type TryDeed, type TryFilm } from './try-out.ts'

const DEEDS: Readonly<Record<string, TryDeed>> = {
  click: 'click', 'click-at': 'click', fill: 'fill', type: 'fill', paste: 'fill', select: 'choose', key: 'press', upload: 'upload', drag: 'drag', drop: 'drag', scroll: 'scroll', hover: 'point',
  back: 'back', forward: 'forward',
}
const PHONE_WIDTH = 480

type Step = TryFilm['steps'][number]

function deedsOf(command: string, label: string): Array<Pick<Step, 'did' | 'what'>> {
  if (command === 'open' || command === 'navigate') {
    const path = /^Open [^/\s]+(\/\S*)?/.exec(label)?.[1]
    const device = / on a (phone|tablet)$/.exec(label)?.[1]
    if (command === 'open') return []
    return [...(device ? [{ did: device === 'phone' ? 'phone' as const : 'wide' as const }] : []), { did: 'open', what: path ?? '/' }]
  }
  if (command === 'window-resize' || command === 'device') {
    const width = /^Resize to (\d+)/.exec(label)?.[1]
    if (width === undefined && !/^Switch to a (phone|tablet|desktop)$/.test(label)) return []
    return [{ did: width === undefined ? (label.endsWith('phone') ? 'phone' : 'wide') : Number(width) <= PHONE_WIDTH ? 'phone' : 'wide' }]
  }
  const did = DEEDS[command]
  if (!did) return []
  const what = /“(.+)”/.exec(label)?.[1] ?? (did === 'press' ? /^Press (\S+)$/.exec(label)?.[1] : undefined)
  return [{ did, ...(what ? { what } : {}) }]
}

/** Done twice, these do something twice: "Add walking socks" is two pairs in the basket (QAL-1). */
const COUNTS: ReadonlySet<TryDeed> = new Set(['click', 'press'])

/** The deeds of a film's steps; the same one again right after itself is said once, unless it counts. */
export function filmSteps(steps: ReadonlyArray<{ second: number; command: string; label: string; browser?: string }>): Step[] {
  const told: Step[] = []
  for (const { second, command, label, browser } of steps) {
    for (const deed of deedsOf(command.toLowerCase(), label)) {
      const last = told.findLast(step => step.browser === browser)
      if (last && !COUNTS.has(deed.did) && last.did === deed.did && last.what === deed.what && told.at(-1) === last) continue
      told.push({ second, ...deed, ...(browser ? { browser } : {}) })
    }
  }
  return told.slice(0, TRY_OUT_LIMITS.steps)
}

const ON_THE_SCREEN: Readonly<Record<FilmDeed, TryDeed>> = {
  hold: 'click', back: 'back', home: 'press', recents: 'press', turn: 'press', offline: 'press', online: 'press', dark: 'press', light: 'press', language: 'choose', place: 'choose',
  open: 'open', click: 'click', double_click: 'click', right_click: 'click', point: 'point', drag: 'drag', scroll: 'scroll', type: 'fill', press: 'press',
}

/** The deeds of a film of the workspace's screen (MCH-7), in the same words: a program that opened its window is named, as a page is. */
export function screenFilmSteps(steps: ComputerUseFilm['steps']): Step[] {
  return steps.slice(0, TRY_OUT_LIMITS.steps).map(({ did, what, app, second }) => {
    const named = what ?? (did === 'open' ? app : undefined)
    return { second: second ?? 0, did: ON_THE_SCREEN[did], ...(named ? { what: named } : {}) }
  })
}
