/**
 * The words and rules of recorded meetings on the Knowledge pages (DRD-14), with no React so the tests read them directly:
 * which picked files are recordings, how far one is written down, and which names a person typed for its speakers.
 * Recordings are picked only while `specs.knowledge_recordings` is on; until then they are a type like any other that
 * Knowledge does not take.
 */
import { isKnowledgeRecordingType, isSpeakerName, KNOWLEDGE_RECORDING_CONTENT_TYPES, KNOWLEDGE_RECORDING_EXTENSIONS, type KnowledgeFile, type KnowledgeRecordingContentType, type KnowledgeSpeakers } from '@nexgile/platform-client'
import { codeOf, detailNumber, detailString } from '../../shell/errors'
import type { SpecsProblem } from '../specs-errors'
import { knowledgeProblem, sizeWords } from './model'

export const KNOWLEDGE_RECORDINGS_FLAG = 'specs.knowledge_recordings'

/** What the file picker takes besides `KNOWLEDGE_ACCEPT`. */
export const RECORDINGS_ACCEPT = [...KNOWLEDGE_RECORDING_CONTENT_TYPES, ...Object.keys(KNOWLEDGE_RECORDING_EXTENSIONS).map((e) => `.${e}`)].join(',')

/** The type a picked recording is sent as, or null for any other file. The end of its name decides, as for every file. */
export function recordingTypeOf(file: { name: string; type: string }): KnowledgeRecordingContentType | null {
  const end = /\.([a-z0-9]+)$/i.exec(file.name.trim())?.[1]?.toLowerCase()
  if (end && Object.hasOwn(KNOWLEDGE_RECORDING_EXTENSIONS, end)) return KNOWLEDGE_RECORDING_EXTENSIONS[end]!
  const bare = file.type.split(';')[0]!.trim().toLowerCase()
  return !end && isKnowledgeRecordingType(bare) ? bare : null
}

/** A length in whole minutes; half a minute is one. */
export const minutesOf = (seconds: number): number => Math.max(1, Math.round(seconds / 60))

type Recorded = Pick<KnowledgeFile, 'status'> & Partial<Pick<KnowledgeFile, 'recording'>>

/** The words of the status of a recording that is being written down; null for every other file. */
export function recordingStatus(file: Recorded): { key: string; values: { done: number; total: number } } | null {
  const r = file.recording
  if (!r || r.state !== 'waiting' || file.status !== 'processing') return null
  if (r.seconds === null || r.doneSeconds === 0) return { key: 'specs.knowledge.recordings.status.waiting', values: { done: 0, total: 0 } }
  return { key: 'specs.knowledge.recordings.status.progress', values: { done: Math.floor(r.doneSeconds / 60), total: minutesOf(r.seconds) } }
}

/** A recording on its way takes minutes and longer: it is read again less often than a file that is converted. */
export const isBeingWrittenDown = (file: Recorded): boolean => recordingStatus(file) !== null

/** Whether people can name who speaks in it: its text is there, and was written down from a recording. */
export const hasSpeakers = (file: Recorded): boolean => file.status === 'ready' && file.recording?.state === 'written'

/** Why the platform refused one file of a pick: with its name, and with the size a file of its kind may have when it is too large. */
export function refusedFileProblem(error: unknown, file: { name: string; type: string; size: number }, locale: string): SpecsProblem {
  const maxBytes = detailNumber(error, 'maxBytes')
  const code = codeOf(error)
  if (code === 'name_taken') return { key: 'specs.knowledge.pick.nameTaken', values: { name: file.name } }
  if (code === 'conflict' && detailString(error, 'reason') === 'file_has_source') return { key: 'specs.knowledge.pick.nameOfSource', values: { name: file.name } }
  if (code !== 'payload_too_large' || maxBytes === undefined) return recordingUploadProblem(error, [file], locale)
  return { key: recordingTypeOf(file) ? 'specs.knowledge.recordings.errors.tooLarge' : 'specs.knowledge.pick.size', values: { name: file.name, size: sizeWords(maxBytes, locale) } }
}

/** The sentence of a refused upload with recordings in it; every other refusal is worded as for any file. */
export function recordingUploadProblem(error: unknown, picked: readonly { name: string; type: string; size: number }[], locale: string): SpecsProblem {
  const code = codeOf(error)
  if (code === 'recording_not_agreed') return { key: 'specs.knowledge.recordings.errors.notAgreed' }
  if (code === 'unsupported_media_type' && detailString(error, 'reason') === 'cannot_write_down_here') return { key: 'specs.knowledge.recordings.errors.notHere' }
  if (code === 'limit_reached' && detailString(error, 'limit') === 'knowledge_recordings_waiting') return { key: 'specs.knowledge.recordings.errors.waiting', values: { max: detailNumber(error, 'max') ?? 0 } }
  const maxBytes = detailNumber(error, 'maxBytes')
  const large = maxBytes === undefined ? undefined : picked.find((f) => recordingTypeOf(f) && f.size > maxBytes)
  if (code === 'payload_too_large' && large) return { key: 'specs.knowledge.recordings.errors.tooLarge', values: { name: large.name, size: sizeWords(maxBytes!, locale) } }
  return knowledgeProblem(error)
}

/** The names a person typed that are another than now, for the request; an empty field changes nothing. */
export function changedNames(speakers: KnowledgeSpeakers['speakers'], typed: ReadonlyMap<string, string>): { label: string; name: string }[] {
  return speakers.flatMap(({ label }) => {
    const name = (typed.get(label) ?? '').trim()
    return name && name !== label ? [{ label, name }] : []
  })
}

/** The speakers whose typed name nobody can have. */
export const unusableNames = (names: ReturnType<typeof changedNames>): Set<string> => new Set(names.filter(({ name }) => !isSpeakerName(name)).map(({ label }) => label))

/** So often the speakers are asked for while their text is read again. */
const SPEAKERS_TRIES = 10
const isReadAgain = (error: unknown): boolean => codeOf(error) === 'conflict' && detailString(error, 'reason') === 'processing'

/** Asks for the speakers until their text can be read: after somebody named them, that takes a few seconds. */
export async function speakersOnceRead<T>(ask: () => Promise<T>, wait: () => Promise<void>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await ask()
    } catch (error) {
      if (tries === SPEAKERS_TRIES || !isReadAgain(error)) throw error
    }
    await wait()
  }
}

/** The sentence of a refused change of names or of a recording that could not be deleted. */
export function speakersProblem(error: unknown): SpecsProblem {
  if (codeOf(error) === 'conflict' && detailString(error, 'reason') === 'changed') return { key: 'specs.knowledge.recordings.speakers.changed' }
  if (isReadAgain(error)) return { key: 'specs.knowledge.recordings.speakers.processing' }
  if (codeOf(error) === 'validation_failed') return { key: 'specs.knowledge.recordings.speakers.invalid' }
  return knowledgeProblem(error)
}
