/** The words for notes of one's own about agents (BLD-3): what a value says, why it does not fit, and which columns the list can have. Without React. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import {
  STUDIO_REGISTRY_COLUMNS, type StudioAgentNotes, type StudioAgentRef, type StudioField, type StudioNoteValue, type StudioRegistryColumn, type StudioRegistryItem, type StudioRegistryList, type StudioRowNote,
} from '@nexgile/platform-client'
import { noteValueWords } from './filter-words'
import { noteKey } from './filters'

export type NoteOfAgent = StudioAgentNotes['notes'][number]

export const refOfItem = (item: StudioRegistryItem): StudioAgentRef => (item.kind === 'own' ? { projectId: item.agent.project.id, agent: item.agent.id } : { outsideId: item.outside.id })

/** What stands there, with a comma between several choices. */
export function valueWords(t: TFunction, value: Pick<StudioNoteValue, 'values' | 'person' | 'isCut'>, kind: StudioField['kind']): string {
  if (value.person) return written(value.person.name ?? t('studio.registry.unnamed'))
  return `${value.values.map((one) => noteValueWords(one, kind)).join(', ')}${value.isCut ? '…' : ''}`
}
export const problemWords = (t: TFunction, problem: NonNullable<StudioNoteValue['problem']>): string => t(`studio.registry.misfit.${problem}`)

export const noteOf = (item: Pick<StudioRegistryItem, 'notes'>, column: string): StudioRowNote | undefined => item.notes.find(({ field, name }) => (field !== null && noteKey(field) === noteKey(column)) || noteKey(name) === noteKey(column))

/** The columns before anybody chose others, when somebody begins to choose. */
export const FIRST_COLUMNS: readonly StudioRegistryColumn[] = ['does', 'starts', 'version', 'state', 'owner', 'cost', 'used']
const COLUMN_WORDS: Readonly<Record<(typeof STUDIO_REGISTRY_COLUMNS)[number], string>> = {
  does: 'studio.registry.column.does', starts: 'studio.registry.column.starts', answer: 'studio.registry.column.answer', can: 'studio.registry.column.can', version: 'studio.registry.column.version', state: 'studio.registry.column.state',
  owner: 'studio.registry.column.owner', folder: 'studio.registry.folder', tags: 'studio.registry.column.tags', model: 'studio.registry.filter.model', project: 'studio.registry.filter.project', cost: 'studio.registry.column.cost',
  runs: 'studio.registry.column.runs', used: 'studio.registry.column.used', made: 'studio.registry.column.made', changed: 'studio.registry.column.changed', language: 'studio.registry.column.language',
}
/** Every column that there is: those of the list, and one for each note. */
export const allColumns = (said: Pick<StudioRegistryList, 'choices'>): StudioRegistryColumn[] => [...STUDIO_REGISTRY_COLUMNS, ...said.choices.notes.map(({ note }) => `note:${note}` as const)]
export function columnWords(t: TFunction, column: StudioRegistryColumn, said: Pick<StudioRegistryList, 'choices'>): string {
  if (!column.startsWith('note:')) return t(COLUMN_WORDS[column as keyof typeof COLUMN_WORDS])
  const note = column.slice('note:'.length)
  return written(said.choices.notes.find((one) => noteKey(one.note) === noteKey(note) || noteKey(one.name) === noteKey(note))?.name ?? note)
}
/** Two columns of one note are one, whether they name its field or its name. */
export function isSameColumn(a: StudioRegistryColumn, b: StudioRegistryColumn, said: Pick<StudioRegistryList, 'choices'>): boolean {
  if (a === b) return true
  if (!a.startsWith('note:') || !b.startsWith('note:')) return false
  const [one, other] = [a, b].map((column) => said.choices.notes.find(({ note, name }) => [noteKey(note), noteKey(name)].includes(noteKey(column.slice(5)))))
  return one !== undefined && one === other
}
