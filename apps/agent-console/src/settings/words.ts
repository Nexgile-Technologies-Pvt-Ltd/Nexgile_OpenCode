/** How the pages name a setting of an area, and how they write its value. A setting that a page can change has a line here (docs/agents/area-settings.md). */
import { parseJson } from '@nexgile/agent-spec/json-text'
import type { Answer } from '../api/client.ts'
import { placeTitle } from '../boxes/places.ts'
import { pageServiceTitle } from '../files/page-services.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { sizeOf } from '../ui/size.ts'
import { visible } from '../ui/outside.ts'
import { wholeNumberOf } from '../ui/whole-number.ts'

export type Setting = Answer<'settings.list'>['settings'][number]
export type Change = Answer<'settings.changes'>['changes'][number]
export type Proposal = Answer<'settings.proposals'>['proposals'][number]
export type Difference = Proposal['differences'][number]

/** `{{key}}` is what stands behind the dot: `main` of `models.main`. */
const NAMES: Readonly<Record<string, TextKey>> = {
  alerts: 'setting.alerts',
  budgets: 'setting.budgets',
  callMakers: 'setting.callMakers',
  channels: 'setting.channels',
  checks: 'setting.checks',
  confirmWithinDays: 'setting.confirmWithinDays',
  connectionChoices: 'setting.connectionChoices',
  connections: 'setting.connections',
  content: 'setting.content',
  doorRequestsPerMinute: 'setting.doorRequestsPerMinute',
  eventAddresses: 'setting.eventAddresses',
  fileDays: 'setting.fileDays',
  filePasswords: 'setting.filePasswords',
  fileSizes: 'setting.fileSizes',
  guards: 'setting.guards',
  improvesIn: 'setting.improvesIn',
  linkPlaces: 'setting.linkPlaces',
  memoryServices: 'setting.memoryServices',
  modelConnections: 'setting.modelConnections',
  modelFacts: 'setting.modelFacts',
  models: 'setting.models',
  nightRest: 'setting.nightRest',
  observationDays: 'setting.observationDays',
  outsidePlaces: 'setting.outsidePlaces',
  pageOwners: 'setting.pageOwners',
  pageReading: 'setting.pageReading',
  pageServices: 'setting.pageServices',
  parts: 'setting.parts',
  quality: 'setting.quality',
  qualityRounds: 'setting.qualityRounds',
  reports: 'setting.reports',
  runQuestions: 'setting.runQuestions',
  schedules: 'setting.schedules',
  secrets: 'setting.secrets',
  takeBackSeconds: 'setting.takeBackSeconds',
  telephones: 'setting.telephones',
  tellsSources: 'setting.tellsSources',
  tellsUse: 'setting.tellsUse',
  tellsWhoChanged: 'setting.tellsWhoChanged',
  testsFromCases: 'setting.testsFromCases',
  testsReach: 'setting.testsReach',
  translations: 'setting.translations',
  usage: 'setting.usage',
  work: 'setting.work',
  workingTime: 'setting.workingTime',
  writing: 'setting.writing',
}
/** `models.main` is one of many: without a value there is none. `observationDays` has always one. */
export const isOneOfMany = (name: string): boolean => name.includes('.')
/** `parts.chat`: a part of the area, which has a page of its own (`src/pages/NewParts.tsx`). */
export const isPart = (name: string): boolean => name.startsWith('parts.')
const isNamed = (name: string): boolean => Object.hasOwn(NAMES, name.split('.')[0]!)

/** `Model “main”`. One of a newer Runtime stands there as the settings file writes it. */
export function settingName({ t }: Pick<Texts, 't'>, name: string): string {
  const [id, ...key] = name.split('.')
  if (!isNamed(name)) return visible(name)
  const titled = { pageServices: pageServiceTitle, outsidePlaces: placeTitle }[id!] ?? ((one: string) => one)
  return t(NAMES[id!]!, { key: visible(titled(key.join('.'))) })
}

/** For a sentence that has quotation marks around the name: `Change “Model ‘main’”`. */
export const nameInQuotes = (texts: Pick<Texts, 't'>, name: string): string => settingName(texts, name).replace(/“([^“”]*)”/, '‘$1’').replace(/„([^„“]*)“/, '‚$1‘')

export const personName = ({ t }: Pick<Texts, 't'>, by: Change['by']): string => (by.name === null ? t('shell.somebody') : visible(by.name))

const isPlain = (value: unknown): value is string | number | boolean => ['string', 'number', 'boolean'].includes(typeof value)
const isPlainList = (value: unknown): value is Array<string | number | boolean> => Array.isArray(value) && value.every(isPlain)

/** In one line, or null when only its JSON says it. */
export function shortValue(texts: Texts, name: string, value: unknown): string | null {
  const { t, language } = texts
  if (value === null || value === undefined) return t('changes.value.nothing')
  if (typeof value === 'number') return new Intl.NumberFormat(language).format(value)
  if (typeof value === 'boolean' && isPart(name)) return t(value ? 'changes.value.on' : 'changes.value.off')
  if (typeof value === 'boolean' && isNamed(name)) return t(value ? 'changes.value.yes' : 'changes.value.no')
  if (isPicture(value)) return t('changes.value.picture', { size: sizeOf(language, sizeOfPicture(value)) })
  if (isPlain(value)) return visible(String(value)) || '“”'
  if (isPlainList(value)) return value.length === 0 ? t('changes.value.emptyList') : value.length <= 5 ? value.map((one) => visible(String(one))).join(', ') : t('changes.value.list', { count: value.length })
  if (name.startsWith('models.')) {
    const { model, connection, next } = value as { model?: unknown; connection?: unknown; next?: unknown }
    if (typeof model !== 'string' || typeof connection !== 'string') return null
    const others = Array.isArray(next) ? next.length : 0
    return [t('changes.value.model', { model: visible(model), connection: visible(connection) }), others > 0 && t('changes.value.models', { count: others })].filter(Boolean).join(', ')
  }
  if (name.startsWith('modelFacts.')) {
    const { model, connection } = value as { model?: unknown; connection?: unknown }
    if (typeof model === 'string' && typeof connection === 'string') return t('changes.value.model', { model: visible(model), connection: visible(connection) })
  }
  if (name.startsWith('channels.')) {
    const { name: bot } = value as { name?: unknown }
    if (typeof bot === 'string') return t('changes.value.channel', { bot: visible(bot) })
  }
  if (name.startsWith('secrets.')) {
    const { title } = value as { title?: unknown }
    if (typeof title === 'string') return visible(title)
  }
  if (name.startsWith('memoryServices.')) {
    const { address } = value as { address?: unknown }
    if (typeof address === 'string') return visible(address)
  }
  if (name.startsWith('outsidePlaces.')) {
    const { address, template, project, region } = value as Partial<Record<string, unknown>>
    const said = [address, template ?? project, region].filter((part) => typeof part === 'string')
    if (said.length > 0) return said.map((part) => visible(part as string)).join(', ')
  }
  if (name.startsWith('pageServices.')) {
    const { address, place } = value as { address?: unknown; place?: Record<string, unknown> }
    const said = typeof address === 'string' ? [address] : [place?.region ?? place?.project, place?.location].filter((part) => typeof part === 'string')
    if (said.length > 0) return said.map((part) => visible(part as string)).join(', ')
  }
  if (name.startsWith('modelConnections.')) {
    const { address, region, project, location } = value as Partial<Record<string, unknown>>
    const place = [address ?? region ?? project, address === undefined ? location : undefined].filter((part) => typeof part === 'string')
    if (place.length > 0) return place.map((part) => visible(part as string)).join(', ')
  }
  if (name === 'work') {
    const { name: ofCompany, colour } = value as Partial<Record<string, unknown>>
    const said = [ofCompany, colour].filter((part) => typeof part === 'string')
    if (said.length > 0) return said.map((part) => visible(part as string)).join(', ')
    if (Object.keys(value).length === 0) return t('changes.value.look.nothing')
  }
  if (name.startsWith('connections.')) {
    const { url } = (value as { settings?: { url?: unknown } }).settings ?? {}
    if (typeof url === 'string') return visible(url)
  }
  return null
}

/** As the settings file could have it: over several lines, for whoever changes it. */
export const writtenValue = (value: unknown): string => JSON.stringify(value, null, 2)
/** The same for whoever only reads it: thousands of letters that are a picture say nothing. */
export const readableValue = (value: unknown): string => JSON.stringify(value, (_key, part: unknown) => (isPicture(part) ? `${part.slice(0, part.indexOf(',') + 1)}…` : part), 2)

const isPicture = (value: unknown): value is string => typeof value === 'string' && /^data:image\/[a-z]+;base64,/.test(value)
const sizeOfPicture = (text: string): number => Math.floor(((text.length - text.indexOf(',') - 1) * 3) / 4)

/** What went out of a list and what came into it. Null: it is no list of plain values, or only their order is another one. */
export function listChanges({ before, after }: Pick<Difference, 'before' | 'after'>): { added: string[]; removed: string[] } | null {
  if (!isPlainList(before) || !isPlainList(after)) return null
  const [was, is] = [new Set(before), new Set(after)]
  const changes = { added: [...is].filter((one) => !was.has(one)).map(String), removed: [...was].filter((one) => !is.has(one)).map(String) }
  return changes.added.length + changes.removed.length === 0 ? null : changes
}

export type Read = { ok: true; value: unknown } | { ok: false; problem: string }

/** What a person wrote. `isNumber`: the setting is a number, everything else is JSON. */
export function readValue({ t }: Pick<Texts, 't'>, text: string, isNumber: boolean): Read {
  const written = text.trim()
  if (written === '') return { ok: false, problem: t('changes.value.missing') }
  if (isNumber) {
    const number = wholeNumberOf(written)
    return number !== null && number < 1_000_000_000 ? { ok: true, value: number } : { ok: false, problem: t('changes.value.noNumber') }
  }
  try {
    const value: unknown = parseJson(written)
    return value === null ? { ok: false, problem: t('changes.value.missing') } : { ok: true, value }
  } catch (error) {
    // Safari does not say where
    const line = /line (\d+)/.exec(String(error))?.[1]
    return { ok: false, problem: line === undefined ? t('changes.value.noJson') : t('changes.value.noJson.line', { line: Number(line) }) }
  }
}
