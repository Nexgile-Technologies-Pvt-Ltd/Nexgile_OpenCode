/** KNW-1: what the line above an open file says of it, in words and without React: its kind and length or its state, and who checked or added it. */
import { countsMore, isKnowledgeRecordingType, type KnowledgeFile } from '@nexgile/platform-client'
import type { PageBarState } from '../components/PageBar'
import { formatShortDateTime } from '../../settings/format'
import { readingWords, sizeWords, statusWords } from './model'
import { minutesOf, recordingStatus } from './recordings-model'
import { isTranscript, NEEDS } from './tree-look'
import { needOf } from './tree-model'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** "PDF, 2.4 MB", "Recording, 31 minutes", "Page". */
export function kindWords(t: Translate, file: Pick<KnowledgeFile, 'kind' | 'name' | 'contentType' | 'sizeBytes' | 'recording'>, locale: string): string {
  if (file.kind === 'note') return t('specs.knowledge.pages.page')
  if (file.recording || isKnowledgeRecordingType(file.contentType)) {
    const seconds = file.recording?.seconds ?? null
    return seconds === null ? t('specs.knowledge.page.recording') : t('specs.knowledge.page.recordingLong', { count: minutesOf(seconds) })
  }
  if (isTranscript(file.contentType)) return t('specs.knowledge.page.transcript')
  const ending = /\.([a-z0-9]{1,8})$/i.exec(file.name)?.[1]
  return t('specs.knowledge.page.kind', { kind: ending ? ending.toUpperCase() : t('specs.knowledge.page.file'), size: sizeWords(file.sizeBytes, locale) })
}

/** The one state that stands beside the name: what needs somebody, how far it is read, or its kind when all is well. */
export function fileState(t: Translate, file: KnowledgeFile, locale: string): PageBarState {
  const need = needOf(file)
  if (need) return { label: t(NEEDS[need].words), tone: NEEDS[need].tone, icon: NEEDS[need].icon }
  if (file.status === 'ready') return { label: kindWords(t, file, locale), tone: 'neutral' }
  const going = recordingStatus(file) ?? readingWords(file)
  return { label: going ? t(going.key, going.values) : t(statusWords(file.status).key), tone: 'neutral' }
}

/** The line where its text will stand. A recording or a scan of many pages is no matter of a moment: the state beside its name says how far it is. */
export function readingLine(file: Pick<KnowledgeFile, 'status' | 'contentType' | 'reading' | 'recording'>): string {
  if (file.status === 'uploading') return 'specs.knowledge.page.arriving'
  return recordingStatus(file) || readingWords(file) ? 'specs.knowledge.page.readingLong' : 'specs.knowledge.page.reading'
}

/** When its version of now came, or when a note was last written. */
export const changedAt = (file: Pick<KnowledgeFile, 'documentId' | 'added' | 'updatedAt'>, locale: string): string => formatShortDateTime(file.documentId === null ? (file.added?.at ?? file.updatedAt) : file.updatedAt, locale) ?? ''

/** Who said that it counts, else who added it and when. */
export function fileFact(t: Translate, file: KnowledgeFile, addedBy: string, locale: string): string {
  const said = file.trust?.set
  if (said?.holds && said.personName && countsMore(said.level, 'working')) return t('specs.knowledge.page.checkedBy', { person: said.personName })
  return t('specs.knowledge.page.addedBy', { person: addedBy, when: changedAt(file, locale) })
}
