/**
 * Adding files to a place of knowledge, for every screen that does it: a pick or a drop, of files or of whole folders, joins the line of
 * the place (`adding/line.ts`), which checks, sends and follows them. What cannot be sent is named, and the rest goes on. DRD-14: a pick
 * with a recording waits until the person said that everyone in it agreed.
 *
 * EAS-4: the line of a place goes on when the person goes to another page, and whoever comes back finds it as it is by then.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeFile, PlatformClient } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import type { SpecsProblem } from '../specs-errors'
import { AddQuestionDialog } from './adding/AddQuestionDialog'
import { reasonAgainst, sentPercent, isUnsent, type AddLine, type AddLineState } from './adding/line'
import { NONE_ELSEWHERE, ownLine, placeLine, type FilesElsewhere } from './adding/lines'
import { filesOfField, type Pick } from './adding/pick'
import { KNOWLEDGE_ACCEPT, knowledgeProblem, type KnowledgeScope } from './model'
import { KNOWLEDGE_RECORDINGS_FLAG, RECORDINGS_ACCEPT, recordingTypeOf } from './recordings-model'
import { RecordingsAgreedDialog } from './RecordingsAgreedDialog'
import type { NewPlace } from './tree-model'
import type { KnowledgeUploadDeps, KnowledgeUploadProgress, PickedFile } from './upload'

export interface KnowledgeUploadOptions {
  client: PlatformClientCall
  /** The upload's hashing and PUT (a test passes its own). */
  uploadDeps?: Omit<KnowledgeUploadDeps, 'client'> | undefined
  scope: KnowledgeScope
  /** The folder that new files go in, unless a pick names another place. */
  folderId: string | null
  /** KNW-3: the place of what only the person sees, and whether new files go there; it is made when the first of them does. */
  own?: { isHere: boolean; scope(): Promise<KnowledgeScope> } | undefined
  /** The files belong to this page and its words, such as those of a new change, and not to the line of the place. */
  isOfPage?: boolean
  /** Says it to people who listen. */
  onSay(words: string): void
  onProblem(problem: SpecsProblem | null): void
  /**
   * Files are in the place now: `all` of the line, and those that came since the last call. `isNews`: some of them came after the page was
   * opened, so what it read by itself lacks them.
   */
  onAdded(all: readonly KnowledgeFile[], fresh: readonly KnowledgeFile[], isNews: boolean): void
  /** The page with the list of the files that are being added. */
  listHref?: string
  /** So many files were chosen at once. */
  onPicked?(count: number): void
}
type PlatformClientCall = { call: PlatformClient['call'] }

/** The files of a pick that were not sent, each with its reason. `others`: the rest of the pick was. */
export interface LeftOut {
  problems: SpecsProblem[]
  others: boolean
}

/** Files that nothing is wrong with and that did not get through: the server or the network was away. They are kept until the person decides. */
export interface Unsent {
  names: readonly string[]
  problem: SpecsProblem
  /** They are sent as soon as there is a connection, also without a press. */
  isWaiting: boolean
  /** Sends them again, each to the place it was meant for. */
  again(): void
  drop(): void
}

export interface KnowledgeUpload {
  line: AddLine
  now: AddLineState
  /** Files that this tab does not have. */
  elsewhere: FilesElsewhere
  forgetLost(): void
  progress: KnowledgeUploadProgress | null
  leftOut: LeftOut
  unsent: Unsent | null
  /** Files whose place could not be made (the first ones that a person adds for themselves): no list has them yet. */
  unplaced: Unsent | null
  /** Takes what somebody dropped; on a folder: into that one. */
  pick(picked: PickedFile[] | Pick | Promise<Pick>, into?: NewPlace): void
  /** Opens the window of the browser in which files are chosen; `into`: another place for these. */
  choose(into?: NewPlace): void
  /** The same for a folder with everything in it; null: this browser has no such window. */
  chooseFolder: ((into?: NewPlace) => void) | null
  /** The fields behind {@link choose}, and the questions about a pick: they stand somewhere on the page. */
  field: ReactNode
  dialog: ReactNode
  recordingsOn: boolean
}

const nothing = () => () => {}
const noneElsewhere = () => NONE_ELSEWHERE
/** Progress is said after so long at the earliest, in steps of a tenth. */
const SAY_AFTER_MS = 3_000

export function useKnowledgeUpload({ client, uploadDeps, scope, folderId, own, isOfPage = false, onSay, onProblem, onAdded, onPicked, listHref }: KnowledgeUploadOptions): KnowledgeUpload {
  const { t } = useTranslation()
  const { orgId, projectId } = scope
  const here: NewPlace = { isPrivate: own?.isHere === true, folderId }
  const recordingsOn = useFlag(KNOWLEDGE_RECORDINGS_FLAG, orgId)
  /** The picked files that wait for the word that everyone agreed. */
  const [agreeing, setAgreeing] = useState<{ pick: Pick; into: NewPlace } | null>(null)
  /** What was chosen while the place for it could not be made. */
  const [unplaced, setUnplaced] = useState<{ given: ReadonlyArray<{ pick: Pick; into: NewPlace; recordingsAgreed: boolean }>; problem: SpecsProblem } | null>(null)
  const deps = useRef(uploadDeps)
  const place = useMemo(() => (isOfPage ? null : placeLine(client, orgId, projectId, deps.current)), [client, orgId, projectId, isOfPage])
  useEffect(() => {
    if (place && listHref) place.listHref = listHref
  }, [place, listHref])
  const line = useMemo(() => place?.line ?? ownLine(client, orgId, deps.current), [place, client, orgId])
  const now = useSyncExternalStore(line.subscribe, line.snapshot, line.snapshot)
  const elsewhere = useSyncExternalStore(place?.subscribe ?? nothing, place?.snapshot ?? noneElsewhere, noneElsewhere)
  const picker = useRef<HTMLInputElement>(null)
  const folderPicker = useRef<HTMLInputElement | null>(null)
  /** Where the files go that are chosen in the window that is open; undefined: where new files go. */
  const chosenFor = useRef<NewPlace | undefined>(undefined)

  const latest = useRef({ onSay, onAdded })
  latest.current = { onSay, onAdded }

  // ── what is told of them ────────────────────────────────────────────────────
  const known = useRef<ReadonlySet<string> | null>(null)
  useEffect(() => {
    const all = now.entries.flatMap(({ state, file }) => (state === 'sent' && file ? [file] : []))
    const before = known.current
    const fresh = all.filter(({ id }) => !before?.has(id))
    known.current = new Set(all.map(({ id }) => id))
    const isNews = before !== null && now.entries.some(({ file, isEarlier }) => file && !isEarlier && !before.has(file.id))
    if (fresh.length > 0) latest.current.onAdded(all, fresh, isNews)
  }, [now.entries])

  const percent = sentPercent(now.entries)
  const said = useRef<{ tenth: number; at: number; sent: number } | null>(null)
  const sent = now.entries.filter(({ state }) => state === 'sent').length
  useEffect(() => {
    const before = said.current
    if (percent === null) {
      said.current = null
      if (before && now.pause !== 'stopped') latest.current.onSay(sent > before.sent ? t('specs.knowledge.announce.uploaded', { count: sent - before.sent }) : t('specs.knowledge.announce.uploadFailed'))
      return
    }
    const tenth = Math.floor(percent / 10)
    if (!before) said.current = { tenth, at: Date.now(), sent }
    else if (tenth > before.tenth && Date.now() - before.at >= SAY_AFTER_MS) {
      said.current = { ...before, tenth, at: Date.now() }
      latest.current.onSay(t('specs.knowledge.add.sending', { percent: tenth * 10 }))
    }
  }, [percent, sent, now.pause, t])

  // ── what the person gives ───────────────────────────────────────────────────
  /** The same file can be picked again. */
  function forgetPick() {
    for (const field of [picker, folderPicker]) if (field.current) field.current.value = ''
  }

  async function take(given: PickedFile[] | Pick | Promise<Pick>, into: NewPlace) {
    const picked = Array.isArray(given) ? { files: given.map((file) => ({ file, path: null })), hidden: 0 } : await given
    if (picked.files.length === 0) {
      if (!Array.isArray(given)) onProblem({ key: 'specs.knowledge.adding.nothingInIt' })
      return forgetPick()
    }
    onProblem(null)
    if (recordingsOn && picked.files.some(({ file }) => recordingTypeOf(file) && !reasonAgainst(file, true))) setAgreeing({ pick: picked, into })
    else void add(picked, into)
  }

  async function add(given: Pick, into: NewPlace, recordingsAgreed = false) {
    const { files, hidden } = given
    try {
      // never into the project instead
      const target = into.isPrivate ? await own!.scope() : scope
      const count = files.filter(({ file }) => !reasonAgainst(file, recordingsOn)).length
      onSay(count > 0 ? t('specs.knowledge.announce.uploading', { count }) : t('specs.knowledge.announce.uploadFailed'))
      // a file of the project's knowledge with the same content is no reason to leave out one that goes with somebody's words
      line.add(files, { projectId: target.projectId, folderId: into.folderId }, { recordings: recordingsOn, recordingsAgreed, hidden, isAnyway: isOfPage })
      onPicked?.(files.length)
    } catch (error) {
      const problem = knowledgeProblem(error)
      setUnplaced((before) => ({ given: [...(before?.given ?? []), { pick: given, into, recordingsAgreed }], problem }))
      onSay(t('specs.knowledge.announce.uploadFailed'))
    }
    forgetPick()
  }

  // ── what is shown of them ───────────────────────────────────────────────────
  const { entries, pause } = now
  const failed = entries.filter(({ state }) => state === 'failed')
  const waiting = pause === 'away' ? entries.filter(({ state }) => isUnsent(state)) : []
  const unsentOnes = failed.length > 0 ? failed : waiting
  const unsent: Unsent | null = unsentOnes.length === 0 ? null : {
    names: unsentOnes.map(({ name }) => name),
    problem: failed[0]?.problem ?? { key: 'specs.knowledge.adding.away' },
    isWaiting: failed.length === 0,
    again: () => (failed.length > 0 ? void line.tryAgain(failed.map(({ id }) => id)) : line.tryNow()),
    drop: () => line.leaveOut(unsentOnes.map(({ id }) => id)),
  }

  const pick = (given: PickedFile[] | Pick | Promise<Pick>, into = here) => void take(given, into)
  const open = (field: HTMLInputElement | null, into?: NewPlace) => {
    chosenFor.current = into
    field?.click()
  }
  const accept = recordingsOn ? `${KNOWLEDGE_ACCEPT},${RECORDINGS_ACCEPT}` : KNOWLEDGE_ACCEPT
  return {
    line,
    now,
    elsewhere,
    forgetLost: () => void place?.forgetLost(),
    progress: percent === null || waiting.length > 0 ? null : { phase: entries.some(({ state }) => state === 'sending' || state === 'waits') ? 'uploading' : 'hashing', percent },
    leftOut: { problems: entries.flatMap(({ state, problem }) => (state === 'refused' && problem ? [problem] : [])), others: sent > 0 },
    unsent,
    unplaced: unplaced && {
      names: unplaced.given.flatMap(({ pick: { files } }) => files.map(({ file }) => file.name)),
      problem: unplaced.problem,
      isWaiting: false,
      again: () => {
        setUnplaced(null)
        // one after another: the first of them makes the place
        void unplaced.given.reduce((before, one) => before.then(() => add(one.pick, one.into, one.recordingsAgreed)), Promise.resolve())
      },
      drop: () => setUnplaced(null),
    },
    pick,
    choose: (into) => open(picker.current, into),
    chooseFolder: canChooseFolders() ? (into) => open(folderPicker.current, into) : null,
    recordingsOn,
    field: (
      <>
        <input ref={picker} type="file" multiple accept={accept} className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => e.target.files?.length && pick(filesOfField(e.target.files).files.map(({ file }) => file), chosenFor.current)} data-knowledge-file-input="" />
        {canChooseFolders() && (
          <input
            ref={(field) => {
              folderPicker.current = field
              // React does not know this name in every version
              field?.setAttribute('webkitdirectory', '')
            }}
            type="file"
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => e.target.files?.length && pick(filesOfField(e.target.files), chosenFor.current)}
            data-knowledge-folder-input=""
          />
        )}
      </>
    ),
    dialog: agreeing ? (
      <RecordingsAgreedDialog
        orgId={orgId}
        picked={agreeing.pick.files.flatMap(({ file }) => (reasonAgainst(file, true) ? [] : [file]))}
        client={client}
        onAgreed={() => {
          setAgreeing(null)
          void add(agreeing.pick, agreeing.into, true)
        }}
        onClose={() => {
          setAgreeing(null)
          forgetPick()
        }}
      />
    ) : now.question ? (
      <AddQuestionDialog question={now.question} onAnswer={line.answerQuestion} />
    ) : null,
  }
}

/** Phones have no window in which a folder is chosen. */
const canChooseFolders = (): boolean => typeof HTMLInputElement !== 'undefined' && 'webkitdirectory' in HTMLInputElement.prototype
