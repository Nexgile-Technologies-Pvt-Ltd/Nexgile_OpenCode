/** What a setting `schedules.<name>` says, in one line, for whoever reads the changes of an area and has to agree to one (docs/agents/area-settings.md). */
import { saidWords } from '../choices/later.ts'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import { isTryAgain, triesWords } from './tries.ts'
import { leaveOutWords, whenWords } from './when.ts'
import { cityOf } from '../ui/time.ts'

const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every((one) => typeof one === 'string')

/** Null: only its JSON says it, such as another way to catch up. */
export function settingWords(texts: Texts, value: unknown): string | null {
  const { title, at, timeZone, leaveOut, tryAgain, call, connections } = (value ?? {}) as Partial<Record<string, unknown>>
  const when = isTexts(at) ? (whenWords(texts, at) ?? at.join('; ')) : null
  const starts = [when !== null && typeof timeZone === 'string' ? texts.t('schedules.when.in', { when, city: cityOf(timeZone) }) : when, ...notOn(texts, leaveOut)].filter((part) => part !== null).join(', ')
  const tried = isTryAgain(tryAgain) ? triesWords(texts, tryAgain) : null
  const said = [title, [callWords(call), starts, tried, saidWords(texts, connections)].filter(Boolean).join('; ')].filter((part): part is string => typeof part === 'string' && part !== '')
  return said.length === 0 ? null : said.map(visible).join(': ')
}

/** `POST /v2/reports/day · shop`. Null: it starts a workflow. */
function callWords(call: unknown): string | null {
  const { method, path, connection } = (call ?? {}) as Partial<Record<string, unknown>>
  return typeof method === 'string' && typeof path === 'string' && typeof connection === 'string' ? `${method} ${path} · ${connection}` : null
}

/** The setting has only the code of a place: `de-be` is "Germany (DE-BE)". */
function notOn(texts: Texts, leaveOut: unknown): string[] {
  const { holidays, days } = (leaveOut ?? {}) as Partial<Record<string, unknown>>
  const code = typeof holidays === 'string' ? holidays.toUpperCase() : ''
  const country = /^[A-Z]{2}(?=-|$)/.exec(code)?.[0]
  const name = country && new Intl.DisplayNames(texts.language, { type: 'region' }).of(country)
  const place = !name || country === code ? (name ?? code) : `${name} (${code})`
  return leaveOutWords(texts, { ...(code && { holidays: code, place: { en: place, de: place } }), ...(Array.isArray(days) && { days }) })
}
