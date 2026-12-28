/**
 * Adding files to a place of knowledge, for every screen that does it: a pick or a drop is checked, sent and followed until the last one
 * has arrived. What cannot be sent is named, and the rest goes on. DRD-14: a pick with a recording waits until the person said that
 * everyone in it agreed.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_FILES_PER_REQUEST, KNOWLEDGE_IMAGE_MAX_BYTES, type KnowledgeFile, type PlatformClient } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import type { SpecsProblem } from '../specs-errors'
import { KNOWLEDGE_ACCEPT, sizeWords, type KnowledgeScope } from './model'
import { KNOWLEDGE_RECORDINGS_FLAG, RECORDINGS_ACCEPT, recordingTypeOf, recordingUploadProblem, refusedFileProblem } from './recordings-model'
import { RecordingsAgreedDialog } from './RecordingsAgreedDialog'
import { KnowledgePickError, PICK_KEYS, sortPick, uploadKnowledgeFiles, type KnowledgePickReason, type KnowledgeUploadDeps, type KnowledgeUploadProgress, type PickedFile } from './upload'

export interface KnowledgeUploadOptions {
  client: Pick<PlatformClient, 'call'>
  /** The upload's hashing and PUT (a test passes its own). */
  uploadDeps?: Omit<KnowledgeUploadDeps, 'client'> | undefined
  scope: KnowledgeScope
  /** The folder that new files go in. */
  folderId: string | null
  locale: string
  /** Says it to people who listen. */
  onSay(words: string): void
  onProblem(problem: SpecsProblem | null): void
  /** They are in the place now, also those of which nobody knows yet whether they arrived. */
  onAdded(files: readonly KnowledgeFile[]): void
}

/** The files of a pick that were not sent, each with its reason. `others`: the rest of the pick was. */
export interface LeftOut {
  problems: SpecsProblem[]
  others: boolean
}
const NOTHING_LEFT_OUT: LeftOut = { problems: [], others: false }

export interface KnowledgeUpload {
  progress: KnowledgeUploadProgress | null
  leftOut: LeftOut
  /** Takes what somebody dropped. */
  pick(files: PickedFile[]): void
  /** Opens the window of the browser in which files are chosen. */
  choose(): void
  /** The field behind {@link choose}, and the question about recordings: they stand somewhere on the page. */
  field: ReactNode
  dialog: ReactNode
  recordingsOn: boolean
}

export function useKnowledgeUpload({ client, uploadDeps, scope, folderId, locale, onSay, onProblem, onAdded }: KnowledgeUploadOptions): KnowledgeUpload {
  const { t } = useTranslation()
  const { orgId } = scope
  const recordingsOn = useFlag(KNOWLEDGE_RECORDINGS_FLAG, orgId)
  const [progress, setProgress] = useState<KnowledgeUploadProgress | null>(null)
  const [leftOut, setLeftOut] = useState<LeftOut>(NOTHING_LEFT_OUT)
  /** The picked files that wait for the word that everyone agreed. */
  const [agreeing, setAgreeing] = useState<PickedFile[] | null>(null)
  const picker = useRef<HTMLInputElement>(null)

  /** The same file can be picked again. */
  function forgetPick() {
    if (picker.current) picker.current.value = ''
  }

  function pickProblem(reason: KnowledgePickReason, name: string): SpecsProblem {
    const key = reason === 'type' && recordingsOn ? 'specs.knowledge.recordings.errors.type' : PICK_KEYS[reason]
    return { key, values: { name, max: KNOWLEDGE_FILES_PER_REQUEST, size: sizeWords(KNOWLEDGE_IMAGE_MAX_BYTES, locale) } }
  }

  function pick(picked: PickedFile[]) {
    if (picked.length === 0) return
    onProblem(null)
    // files dropped while others are on their way: what is said of those stays, and these are refused with a sentence
    if (!progress) setLeftOut(NOTHING_LEFT_OUT)
    let taken: PickedFile[] = []
    try {
      const sorted = sortPick(picked, { recordings: recordingsOn, uploading: progress !== null })
      taken = sorted.taken
      setLeftOut({ problems: sorted.refused.map(({ file, reason }) => pickProblem(reason, file.name)), others: taken.length > 0 })
    } catch (error) {
      if (!(error instanceof KnowledgePickError)) throw error
      onProblem(pickProblem(error.reason, ''))
      // the upload that runs goes on, so it did not fail: only these files were not taken
      if (error.reason === 'busy') return onSay(t(PICK_KEYS.busy))
    }
    if (taken.length === 0) {
      onSay(t('specs.knowledge.announce.uploadFailed'))
      forgetPick()
    } else if (recordingsOn && taken.some((f) => recordingTypeOf(f))) setAgreeing(taken)
    else void upload(taken)
  }

  async function upload(picked: PickedFile[], recordingsAgreed = false) {
    if (picked.length === 0 || progress) return
    onProblem(null)
    onSay(t('specs.knowledge.announce.uploading', { count: picked.length }))
    try {
      const unconfirmed: KnowledgeFile[] = []
      const added = await uploadKnowledgeFiles({ client, ...uploadDeps }, scope, picked, {
        onProgress: setProgress,
        onRefused: (file, error) => setLeftOut((l) => ({ ...l, problems: [...l.problems, refusedFileProblem(error, file, locale)] })),
        onUnconfirmed: (file) => unconfirmed.push(file),
        folderId,
        recordingsAgreed,
      })
      setLeftOut((l) => ({ ...l, others: added.length > 0 }))
      onAdded([...added, ...unconfirmed])
      if (unconfirmed.length > 0) {
        const values = { names: unconfirmed.map((f) => f.name).join(', ') }
        onProblem({ key: 'specs.knowledge.errors.uploadUnconfirmed', values })
        onSay(t('specs.knowledge.errors.uploadUnconfirmed', values))
      } else onSay(added.length > 0 ? t('specs.knowledge.announce.uploaded', { count: added.length }) : t('specs.knowledge.announce.uploadFailed'))
    } catch (error) {
      if (error instanceof KnowledgePickError) onProblem(pickProblem(error.reason, picked[error.index]?.name ?? ''))
      else onProblem(recordingUploadProblem(error, picked, locale))
      onSay(t('specs.knowledge.announce.uploadFailed'))
    } finally {
      setProgress(null)
      forgetPick()
    }
  }

  return {
    progress,
    leftOut,
    pick,
    choose: () => picker.current?.click(),
    recordingsOn,
    field: (
      <input
        ref={picker}
        type="file"
        multiple
        accept={recordingsOn ? `${KNOWLEDGE_ACCEPT},${RECORDINGS_ACCEPT}` : KNOWLEDGE_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => pick([...(e.target.files ?? [])])}
        data-knowledge-file-input=""
      />
    ),
    dialog: agreeing && (
      <RecordingsAgreedDialog
        orgId={orgId}
        picked={agreeing}
        client={client}
        onAgreed={() => {
          setAgreeing(null)
          void upload(agreeing, true)
        }}
        onClose={() => {
          setAgreeing(null)
          forgetPick()
        }}
      />
    ),
  }
}
