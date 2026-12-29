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
import type { NewPlace } from './tree-model'
import { bytesOf, inUploadGroups, KnowledgePickError, PICK_KEYS, sortPick, uploadKnowledgeFiles, type KnowledgePickReason, type KnowledgeUploadDeps, type KnowledgeUploadProgress, type PickedFile } from './upload'

export interface KnowledgeUploadOptions {
  client: Pick<PlatformClient, 'call'>
  /** The upload's hashing and PUT (a test passes its own). */
  uploadDeps?: Omit<KnowledgeUploadDeps, 'client'> | undefined
  scope: KnowledgeScope
  /** The folder that new files go in, unless a pick names another place. */
  folderId: string | null
  /** KNW-3: the place of what only the person sees, and whether new files go there; it is made when the first of them does. */
  own?: { isHere: boolean; scope(): Promise<KnowledgeScope> } | undefined
  /** KNW-1: more files than one request takes are sent one group after another, instead of being refused. */
  inGroups?: boolean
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

/** Files that nothing is wrong with and that did not get through: the server or the network was away. They are kept until the person decides. */
export interface Unsent {
  names: readonly string[]
  problem: SpecsProblem
  /** Sends them again, each to the place it was meant for. */
  again(): void
  drop(): void
}
interface Batch {
  files: PickedFile[]
  into: NewPlace
  recordingsAgreed: boolean
}

export interface KnowledgeUpload {
  progress: KnowledgeUploadProgress | null
  leftOut: LeftOut
  unsent: Unsent | null
  /** Takes what somebody dropped; on a folder: into that one. */
  pick(files: PickedFile[], into?: NewPlace): void
  /** Opens the window of the browser in which files are chosen; `into`: another place for these. */
  choose(into?: NewPlace): void
  /** The field behind {@link choose}, and the question about recordings: they stand somewhere on the page. */
  field: ReactNode
  dialog: ReactNode
  recordingsOn: boolean
}

export function useKnowledgeUpload({ client, uploadDeps, scope, folderId, own, inGroups = false, locale, onSay, onProblem, onAdded }: KnowledgeUploadOptions): KnowledgeUpload {
  const { t } = useTranslation()
  const { orgId } = scope
  const here: NewPlace = { isPrivate: own?.isHere === true, folderId }
  const recordingsOn = useFlag(KNOWLEDGE_RECORDINGS_FLAG, orgId)
  const [progress, setProgress] = useState<KnowledgeUploadProgress | null>(null)
  const [leftOut, setLeftOut] = useState<LeftOut>(NOTHING_LEFT_OUT)
  const [unsent, setUnsent] = useState<{ batches: Batch[]; problem: SpecsProblem } | null>(null)
  /** The picked files that wait for the word that everyone agreed. */
  const [agreeing, setAgreeing] = useState<{ files: PickedFile[]; into: NewPlace } | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  /** From the first moment, while nobody knows yet how far it is. */
  const isSending = useRef(false)
  /** Where the files go that are chosen in the window that is open; undefined: where new files go. */
  const chosenFor = useRef<NewPlace | undefined>(undefined)

  /** The same file can be picked again. */
  function forgetPick() {
    if (picker.current) picker.current.value = ''
  }

  function pickProblem(reason: KnowledgePickReason, name: string): SpecsProblem {
    const key = reason === 'type' && recordingsOn ? 'specs.knowledge.recordings.errors.type' : PICK_KEYS[reason]
    return { key, values: { name, max: KNOWLEDGE_FILES_PER_REQUEST, size: sizeWords(KNOWLEDGE_IMAGE_MAX_BYTES, locale) } }
  }

  function pick(picked: PickedFile[], into = here) {
    if (picked.length === 0) return
    onProblem(null)
    // files dropped while others are on their way: what is said of those stays, and these are refused with a sentence
    if (!isSending.current) setLeftOut(NOTHING_LEFT_OUT)
    let taken: PickedFile[] = []
    try {
      const sorted = sortPick(picked, { recordings: recordingsOn, uploading: isSending.current, inGroups })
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
    } else if (recordingsOn && taken.some((f) => recordingTypeOf(f))) setAgreeing({ files: taken, into })
    else void upload(taken, into)
  }

  async function upload(picked: PickedFile[], into: NewPlace, recordingsAgreed = false) {
    if (picked.length === 0 || isSending.current) return
    isSending.current = true
    onProblem(null)
    onSay(t('specs.knowledge.announce.uploading', { count: picked.length }))
    const [added, unconfirmed]: [KnowledgeFile[], KnowledgeFile[]] = [[], []]
    const notConfirmed = () => ({ key: 'specs.knowledge.errors.uploadUnconfirmed', values: { names: unconfirmed.map((f) => f.name).join(', ') } })
    let done = 0
    try {
      // never into the project instead
      const target = into.isPrivate ? await own!.scope() : scope
      const groups = inUploadGroups(picked)
      const all = bytesOf(picked)
      let before = 0
      for (const files of groups) {
        const lost: KnowledgeFile[] = []
        const group = { before, here: bytesOf(files), all }
        const sent = await uploadKnowledgeFiles({ client, ...uploadDeps }, target, files, {
          onProgress: (now) => setProgress(groups.length > 1 ? { ...now, group } : now),
          onRefused: (file, error) => setLeftOut((l) => ({ ...l, problems: [...l.problems, refusedFileProblem(error, file, locale)] })),
          onUnconfirmed: (file) => lost.push(file),
          folderId: into.folderId,
          recordingsAgreed,
        })
        added.push(...sent)
        unconfirmed.push(...lost)
        before += group.here
        done += files.length
        // each group shows as soon as it is there
        onAdded([...added, ...unconfirmed])
      }
      setLeftOut((l) => ({ ...l, others: added.length > 0 }))
      if (unconfirmed.length > 0) {
        const said = notConfirmed()
        onProblem(said)
        onSay(t(said.key, said.values))
      } else onSay(added.length > 0 ? t('specs.knowledge.announce.uploaded', { count: added.length }) : t('specs.knowledge.announce.uploadFailed'))
    } catch (error) {
      const problem = error instanceof KnowledgePickError ? pickProblem(error.reason, picked[error.index]?.name ?? '') : recordingUploadProblem(error, picked, locale)
      if (problem.retryable) {
        // the person may be elsewhere by now: the names stay until somebody decides, and the files are not chosen a second time
        const batch = { files: picked.slice(done), into, recordingsAgreed }
        setUnsent((before) => ({ batches: [...(before?.batches ?? []), batch], problem }))
        if (unconfirmed.length > 0) onProblem(notConfirmed())
      } else onProblem(problem)
      onSay(t('specs.knowledge.announce.uploadFailed'))
    } finally {
      isSending.current = false
      setProgress(null)
      forgetPick()
    }
  }

  async function sendAgain(batches: Batch[]) {
    if (isSending.current) return
    setUnsent(null)
    for (const batch of batches) await upload(batch.files, batch.into, batch.recordingsAgreed)
  }

  return {
    progress,
    leftOut,
    unsent: unsent && {
      names: unsent.batches.flatMap(({ files }) => files.map(({ name }) => name)),
      problem: unsent.problem,
      again: () => void sendAgain(unsent.batches),
      drop: () => setUnsent(null),
    },
    pick,
    choose: (into) => {
      chosenFor.current = into
      picker.current?.click()
    },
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
        onChange={(e) => pick([...(e.target.files ?? [])], chosenFor.current)}
        data-knowledge-file-input=""
      />
    ),
    dialog: agreeing && (
      <RecordingsAgreedDialog
        orgId={orgId}
        picked={agreeing.files}
        client={client}
        onAgreed={() => {
          setAgreeing(null)
          void upload(agreeing.files, agreeing.into, true)
        }}
        onClose={() => {
          setAgreeing(null)
          forgetPick()
        }}
      />
    ),
  }
}
