/** What the filters above the list are called, what each one offers, and the words for what is chosen (LIB-1, BLD-3). Without React. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import {
  endsOf, noteFilterOf, ownerKey, STATES_AT_WORK, STUDIO_AGENT_ANSWERS, STUDIO_AGENT_CAN, STUDIO_AGENT_DOES, STUDIO_AGENT_STARTS, STUDIO_AGENT_STATES, STUDIO_AGENT_USED, STUDIO_REGISTRY_KINDS, STUDIO_REGISTRY_LIMITS as L,
  type StudioNoteOffer, type StudioRegistryList,
} from '@nexgile/platform-client'
import { activeLanguage, formatDay, formatList, formatNumber, numberFormat } from '../../../format'
import { dollars } from '../../runtimes/runtime-words'
import type { Option } from './FilterMenu'
import { asksOf, noteKey, wordsOf, type ChipKey, type Filters } from './filters'
import { DOES_WORDS, ownerWords, STATE_WORDS } from './registry-words'

type Said = Pick<StudioRegistryList, 'choices' | 'people'>
export const KIND_WORDS = { own: 'studio.registry.kind.own', outside: 'studio.registry.kind.outside' } as const
const TOOL_WORDS = { read: 'studio.registry.tool.read', action: 'studio.registry.tool.action', rule: 'studio.registry.tool.rule' } as const

const LABELS: Readonly<Record<Exclude<ChipKey, `note:${string}`>, string>> = {
  does: 'studio.registry.column.does', starts: 'studio.registry.column.starts', can: 'studio.registry.column.can', answer: 'studio.registry.column.answer', version: 'studio.registry.column.version', used: 'studio.registry.column.used',
  cost: 'studio.registry.column.cost', made: 'studio.registry.column.made', changed: 'studio.registry.column.changed', language: 'studio.registry.column.language', state: 'studio.registry.column.state', owner: 'studio.registry.column.owner',
  folder: 'studio.registry.folder', tag: 'studio.registry.column.tag', model: 'studio.registry.filter.model', tool: 'studio.registry.filter.tool', kind: 'studio.registry.filter.kind', runtime: 'studio.registry.filter.runtime',
  project: 'studio.registry.filter.project', incomplete: 'studio.registry.filter.incomplete', unused: 'studio.registry.filter.unused',
}
/** How a person chooses in it: from a list, two ends of days or of money, one of the notes, or nothing but that it is there. */
export const wayOf = (chip: ChipKey): 'list' | 'days' | 'money' | 'note' | 'flag' =>
  chip.startsWith('note:') ? 'note' : chip === 'made' || chip === 'changed' ? 'days' : chip === 'cost' ? 'money' : chip === 'incomplete' || chip === 'unused' ? 'flag' : 'list'

export const offerOf = ({ choices }: Pick<Said, 'choices'>, chip: ChipKey): StudioNoteOffer | undefined => choices.notes.find(({ note, name }) => noteKey(note) === chip || noteKey(name) === chip)
export function labelOf(t: TFunction, chip: ChipKey, said: Pick<Said, 'choices'>): string {
  if (chip.startsWith('note:')) return written(offerOf(said, chip)?.name ?? chip.slice('note:'.length))
  return t(LABELS[chip as keyof typeof LABELS], { days: L.unusedDays })
}

/** "German", in the language of the page. */
export function languageWords(t: TFunction, code: string): string {
  if (code === 'none') return t('studio.registry.language.none')
  try {
    return new Intl.DisplayNames([activeLanguage()], { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}

/** What a filter with a list offers, with how many agents each one leaves. `filters`: what is chosen stays, also when it leaves none. */
export function optionsOf(t: TFunction, chip: ChipKey, { choices: c }: Pick<Said, 'choices'>, filters: Filters): Option[] {
  const each = <K extends string>(all: readonly K[], counts: Readonly<Record<K, number>>, group: string): Option[] => all.map((key) => ({ key, label: t(`studio.registry.${group}.${key}`), count: counts[key] }))
  switch (chip) {
    case 'does': return STUDIO_AGENT_DOES.map((one) => ({ key: one, label: t(DOES_WORDS[one].label), count: c.does[one] }))
    case 'starts': return each(STUDIO_AGENT_STARTS, c.starts, 'starts')
    case 'can': return each(STUDIO_AGENT_CAN, c.can, 'can')
    case 'answer': return each(STUDIO_AGENT_ANSWERS, c.answers, 'answer')
    case 'used': return each(STUDIO_AGENT_USED, c.used, 'used')
    case 'version': return [
      { key: 'newest', label: t('studio.registry.version.newest'), count: c.newest }, { key: 'older', label: t('studio.registry.version.older'), count: c.older },
      ...c.versions.map(({ version, count }) => ({ key: version, label: written(version), count })),
    ]
    case 'language': return c.languages.map(({ language, count }) => ({ key: language, label: languageWords(t, language), count }))
    case 'state': {
      const now = wordsOf(filters, 'state')
      return STUDIO_AGENT_STATES.filter((state) => c.states[state] > 0 || now.includes(state))
        .map((state) => ({ key: state, label: t(state === 'works' ? 'studio.registry.filter.atWork' : STATE_WORDS[state].label), count: state === 'works' ? [...STATES_AT_WORK].reduce((sum, one) => sum + c.states[one], 0) : c.states[state] }))
    }
    case 'owner': return [{ key: 'nobody', label: t('studio.registry.nobody'), count: c.nobody }, ...c.owners.map(({ owner, count }) => ({ key: ownerKey(owner), label: ownerWords(t, owner), count }))]
    case 'folder': return [{ key: 'none', label: t('studio.registry.folders.none'), count: c.inNoFolder }, ...c.folders.map(({ id, name, count }) => ({ key: id, label: written(name), count }))]
    case 'tag': return c.tags.map(({ tag, count }) => ({ key: tag, label: written(tag), count }))
    case 'model': return c.models.map(({ model, count }) => ({ key: model, label: written(model), count }))
    case 'tool': return c.tools.map(({ kind, id, count }) => ({ key: `${kind}:${id}`, label: t(TOOL_WORDS[kind], { tool: id }), count }))
    case 'kind': return STUDIO_REGISTRY_KINDS.map((kind) => ({ key: kind, label: t(KIND_WORDS[kind]), count: c.kinds[kind] }))
    case 'runtime': return c.runtimes.map(({ id, name, count }) => ({ key: id, label: written(name), count }))
    case 'project': return c.projects.map(({ id, title, count }) => ({ key: id, label: written(title), count }))
    default: return []
  }
}

/** The filters that a person can add: those with something to choose from, and each note. Not those that are there already. */
export function filtersToAdd(t: TFunction, said: Said, filters: Filters, there: readonly ChipKey[]): Option[] {
  const names = (Object.keys(LABELS) as Array<keyof typeof LABELS>).filter((name) => wayOf(name) !== 'flag' && !there.includes(name) && (wayOf(name) !== 'list' || optionsOf(t, name, said, filters).length > 0))
  const notes = said.choices.notes.filter(({ note, name }) => !there.includes(noteKey(note)) && !there.includes(noteKey(name)))
  return [...names.map((name) => ({ key: name, label: labelOf(t, name, said) })), ...notes.map(({ note, name }) => ({ key: noteKey(note), label: t('studio.registry.filter.note', { name: written(name) }) }))]
}

/** "10 to 100", "from 10", "up to 100". */
export function betweenWords(t: TFunction, [from, to]: readonly [string | null, string | null], write: (end: string) => string): string {
  if (from !== null && to !== null) return from === to ? write(from) : t('studio.registry.between.both', { from: write(from), to: write(to) })
  return from !== null ? t('studio.registry.between.from', { from: write(from) }) : to !== null ? t('studio.registry.between.to', { to: write(to) }) : ''
}

/** A value of a note as people read it: a day and a number in the way of their language, and a person by the name. */
export function noteValueWords(value: string, kind: StudioNoteOffer['kind'], people: Said['people'] = []): string {
  if (kind === 'day' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDay(value)
  if (kind === 'number' && value !== '' && Number.isFinite(Number(value))) return numberFormat(activeLanguage(), { maximumFractionDigits: 20 }).format(Number(value))
  return written((kind === 'person' && people.find(({ id }) => id === value)?.name) || value)
}
/** What a list asks of a note: "FI", "empty", "10 to 100". */
export function askWords(t: TFunction, filter: string, offer: Pick<StudioNoteOffer, 'kind'> | undefined, people: Said['people']): string {
  const { ask } = noteFilterOf(filter)
  const kind = offer?.kind ?? 'text'
  if (ask.is === 'words') return t('studio.registry.ask.words', { words: written(ask.text) })
  if (ask.is === 'between') return betweenWords(t, [ask.from, ask.to], (end) => noteValueWords(end, /^\d{4}-\d{2}-\d{2}$/.test(end) ? 'day' : 'number'))
  return ask.is === 'exactly' ? noteValueWords(ask.text, kind, people) : t(`studio.registry.ask.${ask.is}`)
}

/** So many of the chosen words stand in a filter. More of them are counted. */
const SAID = 3
/** "Starts by: chat or schedule", "Older than the newest", "SAP module: FI". */
export function chipWords(t: TFunction, chip: ChipKey, filters: Filters, said: Said): string {
  const label = labelOf(t, chip, said)
  const way = wayOf(chip)
  const named = (chosen: string): string => t('studio.registry.filter.chosen', { label, chosen })
  if (way === 'flag') return label
  if (way === 'days' || way === 'money') {
    const now = filters[chip as 'made' | 'changed' | 'cost']
    return now === undefined ? label : named(betweenWords(t, endsOf(now), way === 'days' ? (day) => formatDay(day) : dollars))
  }
  const asked = way === 'note' ? asksOf(filters, chip) : wordsOf(filters, chip as 'does')
  if (asked.length === 0) return label
  if (asked.length > SAID) return named(t('studio.registry.chosen.count', { count: asked.length, number: formatNumber(asked.length) }))
  if (chip === 'version' && asked.length === 1 && (asked[0] === 'newest' || asked[0] === 'older')) return t(asked[0] === 'newest' ? 'studio.registry.version.only_newest' : 'studio.registry.version.only_older')
  const options = way === 'note' ? [] : optionsOf(t, chip, said, filters)
  const offer = offerOf(said, chip)
  const words = way === 'note' ? asked.map((filter) => askWords(t, filter, offer, said.people))
    : asked.map((key) => options.find((option) => option.key === key)?.label ?? t('studio.registry.filter.gone')).toSorted((a, b) => options.findIndex(({ label: one }) => one === a) - options.findIndex(({ label: one }) => one === b))
  return named(formatList(words, { type: 'disjunction' }))
}
