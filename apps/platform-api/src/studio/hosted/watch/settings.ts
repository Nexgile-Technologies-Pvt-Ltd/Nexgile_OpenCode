/**
 * Who measures whether the hosted Runtimes are there, what is promised, and who of Nexgile looks after them (RDY-8): the settings `STUDIO_HOSTED_PLACES`, `STUDIO_HOSTED_PLACE_<CODE>_…`, `…_PROMISE`,
 * `…_OPERATORS` and `…_SUPPORT`. docs/agents/hosted-runtime-operators.md has the steps.
 */
import { createHash } from 'node:crypto'

export interface MeasuringPlace {
  /** Such as `fra`: in the measurements. */
  code: string
  /** As people read it, such as "Frankfurt". */
  name: string
  /** The key itself stands nowhere here: it is only compared. */
  keyHash: string
}

export interface WatchConfig {
  /** Empty: nobody measures, and the page of the state says so. */
  places: readonly MeasuringPlace[]
  /** In hundredths of a percent, such as 9990. Null: nothing is promised. */
  promise: number | null
  /** Addresses of the people who see all hosted Runtimes, write what a break was and announce windows. */
  operators: readonly string[]
  /** Addresses of the people whom an Owner can let look inside. */
  support: readonly string[]
}

export const WATCH_SETTINGS = ['PLACES', 'PROMISE', 'OPERATORS', 'SUPPORT'] as const
/** `PLACE_FRA_KEY`. So no region can be called `place`. */
export const isPlaceSetting = (name: string, codes: readonly string[]): boolean => codes.some((code) => ['NAME', 'KEY', 'KEY_FILE'].some((one) => name === `PLACE_${code.toUpperCase()}_${one}`))

const CODE = /^[a-z][a-z0-9]{1,15}$/
const LEAST_KEY = 32

export const listIn = (text: string): string[] => [...new Set(text.split(',').map((one) => one.trim()).filter((one) => one !== ''))]
export const keyHashOf = (key: string): string => createHash('sha256').update(key).digest('hex')

export interface WatchSource {
  value(name: string): string
  say(name: string, message: string): void
  readFile(path: string): string
}

export function parseWatch({ value, say, readFile }: WatchSource): WatchConfig {
  const people = (name: 'OPERATORS' | 'SUPPORT'): string[] => {
    const all = listIn(value(name).toLowerCase())
    for (const one of all) if (!/^[^\s@]+@[^\s@]+$/.test(one)) say(name, 'has something that is not an email address')
    return all
  }
  const codes = listIn(value('PLACES'))
  if (codes.length === 1) say('PLACES', 'names one place alone. It takes two: when one of them is broken, nobody could say whether a Runtime is')
  if (codes.length > 8) say('PLACES', 'names more than 8 places')
  const places: MeasuringPlace[] = []
  for (const code of codes) {
    if (!CODE.test(code)) {
      say('PLACES', `"${code.slice(0, 40)}" cannot be the name of a place: 2 to 16 small letters and digits, such as fra`)
      continue
    }
    const of = (name: string): string => value(`PLACE_${code.toUpperCase()}_${name}`)
    const wrong = (name: string, message: string) => say(`PLACE_${code.toUpperCase()}_${name}`, message)
    let key = of('KEY')
    if (of('KEY_FILE') !== '') {
      if (key !== '') wrong('KEY', `is given twice: here and in STUDIO_HOSTED_PLACE_${code.toUpperCase()}_KEY_FILE`)
      try {
        key = readFile(of('KEY_FILE')).trim()
      } catch {
        wrong('KEY_FILE', 'cannot be read')
      }
    }
    if (key.length < LEAST_KEY || !/^[\w-]+$/.test(key)) wrong('KEY', `is needed: at least ${LEAST_KEY} letters, digits, "-" and "_", with which the program at that place says who it is`)
    const name = of('NAME')
    if (name === '' || name.length > 100) wrong('NAME', 'is needed: the place as people say it, such as Frankfurt')
    places.push({ code, name, keyHash: keyHashOf(key) })
  }
  if (new Set(places.map(({ keyHash }) => keyHash)).size < places.length) say('PLACES', 'have the same key twice: each place needs one of its own')
  const text = value('PROMISE')
  const promise = text === '' ? null : Math.round(Number(text) * 100)
  if (promise !== null && !(/^\d{1,3}(?:\.\d{1,2})?$/.test(text) && promise > 0 && promise <= 10_000)) say('PROMISE', 'must be a percentage with at most two decimals, such as 99.9')
  if (promise !== null && codes.length === 0) say('PROMISE', 'needs STUDIO_HOSTED_PLACES: a promise that nobody measures is none')
  return { places, promise, operators: people('OPERATORS'), support: people('SUPPORT') }
}
