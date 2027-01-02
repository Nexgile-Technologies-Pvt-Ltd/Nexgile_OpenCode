/**
 * What a person can do to a knowledge file, for every place that shows one: its row in the list (`KnowledgePanel.tsx`) and its page
 * (KNW-1). `of(file)` is what the parts of a file need (`FileRow.tsx`), and `dialogs` are the windows that they open.
 *
 * Where the files are kept is the place's own business (`FileShelf`): each action hands it the file as the server answered it. One change
 * at a time: while one is on its way, the others wait. A refusal is worded with `knowledgeProblem`; a form keeps it, and it stands
 * above the files when the file is gone and its form with it.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_COPY_FILES_MAX, type KnowledgeCopies, type KnowledgeCopiesBody, type KnowledgeCopy, type KnowledgeFile, type KnowledgeFileRef, type KnowledgeLabelList, type KnowledgeLanguage, type KnowledgeMarkWithdrawnBody, type KnowledgeUpdateBody, type KnowledgeWithdrawalReason, type PlatformClient } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { formatLanguageName } from '../../format'
import { codeOf, reasonOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { writtenMeanwhile } from '../../shell/opened'
import { dropSecondClick } from '../../settings/components/second-click'
import { wayFromHere } from '../../shell/router'
import { knowledgeNotePath } from '../paths'
import { changedTo } from '../meanwhile'
import { PersonalDataDialog } from '../personal-data/PersonalDataDialog'
import type { SpecsProblem } from '../specs-errors'
import { alsoChanged, olderFirst, othersOf, questionsOf, replacedIf, type CopyQuestion } from './copies-model'
import { FilePicturesDialog } from './FilePictures'
import type { FileRowProps } from './FileRow'
import type { FindFiles } from './FileState'
import type { LabelGiven } from './FileLabels'
import { KNOWLEDGE_LABELS_FLAG, labelProblem, takesContents } from './label-model'
import { LegalDeletionDialog } from './LegalDeletionDialog'
import { addedByWords, KNOWLEDGE_POLL_MS, knowledgeProblem, type KnowledgeScope } from './model'
import { KNOWLEDGE_OWNERS_FLAG, ownerRefused } from './owner-model'
import { speakersProblem } from './recordings-model'
import { erasable } from './removal-model'
import type { TextHref } from './SearchHits'
import { CompareVersionsDialog, SimilarFilesDialog } from './SimilarFiles'
import { SpeakersDialog } from './SpeakersDialog'
import { DONE_KEYS, KNOWLEDGE_STATES_FLAG } from './state-model'
import { KNOWLEDGE_TRUST_FLAG, LEVELS } from './trust-model'
import { KNOWLEDGE_VALIDITY_FLAG } from './validity-model'
import { KNOWLEDGE_WITHDRAWALS_FLAG, withdrawnReasonKey } from './withdrawn-model'

/** Where the files stand that an action changes. */
export interface FileShelf {
  /** The files that are shown now. */
  shown(): readonly KnowledgeFile[]
  /** A file as it is now. */
  put(file: KnowledgeFile): void
  /** They are not there any more. */
  drop(fileIds: readonly string[]): void
  /** These are asked for again. */
  reread(files: readonly KnowledgeFile[]): Promise<unknown>
  /** Somebody else changed something: everything is read again. */
  refresh(): void
}

export interface FileActionsOptions {
  client: Pick<PlatformClient, 'call'>
  scope: KnowledgeScope
  /** The organisation's slug, for the notes' pages in the editor. */
  orgSlug?: string | undefined
  canManage: boolean
  /** The project can only be read (RPL-9): then also what the person keeps for themselves there. */
  isOnlyRead?: boolean
  /** SRC-19: an Owner or Admin of the organisation. */
  canErase: boolean
  /** SRC-16: an Owner or Admin of the organisation. */
  canApprove: boolean
  locale: string
  /** Whom somebody may be, by their id. */
  names: ReadonlyMap<string, string>
  shelf: FileShelf
  /** REG-2: the groups of near-copies of the place. */
  copies: { data: KnowledgeCopies | null; decide(file: Pick<KnowledgeFile, 'id'>, body: KnowledgeCopiesBody): Promise<unknown>; reload(): unknown }
  /** Where the text of a file is read; null while that is off. */
  hrefOf: TextHref | null
  /** Says it to people who listen. */
  onSay(words: string): void
  onProblem(problem: SpecsProblem | null): void
  /** DRD-11: goes to another file. */
  onShow(file: KnowledgeFileRef): void
  /** A file that never arrived is picked again. */
  onPickAgain(): void
  /** DRD-13: a file is read with its password now, and its form is gone. */
  onUnlocked(file: KnowledgeFile): void
  /** It is deleted: for good (`isErased`, with everything that went with it), or as every file is. */
  onGone(file: KnowledgeFile, isErased: boolean): void
  /** DSI-6: somebody decided about the personal data in it, or it is gone: another number of files waits, and its versions are others. */
  onDecided(fileId: string): void
}

export type FileActionProps = Omit<FileRowProps, 'file' | 'expanded' | 'versions' | 'onToggleVersions' | 'highlighted' | 'folders' | 'folderPath' | 'movingOpen' | 'moveError' | 'onAskMove' | 'onMove' | 'onCancelMove'>

export interface FileActions {
  /** What the parts of the file need. */
  of(file: KnowledgeFile): FileActionProps
  dialogs: ReactNode
  /** The file that something is done to now. */
  busyFile: string | null
  /** Runs something that changes the file, one at a time. False: something else is on its way. */
  hold(fileId: string, work: () => Promise<void>): Promise<boolean>
  /** No delete is asked about any more. */
  forgetQuestions(): void
  /** The files of the place by a part of their name. */
  findFiles: FindFiles
  /** REG-2: opens the groups of near-copies. */
  openCopies(): void
}

type Client = FileActionsOptions['client']

/** Of each place. */
const FOUND_AT_MOST = 8

/**
 * The files of the place by a part of their name; in a project those of the organisation, too. Also those that are still
 * read or could not be: the list beside the search names them as well.
 */
export function useFindFiles(client: Client, { orgId, projectId }: KnowledgeScope): FindFiles {
  return useCallback<FindFiles>(
    async (query, inPlaceOf) => {
      // one more, as the file itself may be among them
      const page = { query, limit: inPlaceOf === undefined ? FOUND_AT_MOST : FOUND_AT_MOST + 1 }
      const lists = await Promise.all([
        client.call('specs.knowledge.org.list', { params: { orgId }, query: projectId === null ? page : { ...page, inProject: projectId } }),
        ...(projectId === null ? [] : [client.call('specs.knowledge.project.list', { params: { orgId, projectId }, query: page })]),
      ])
      const found = lists.reverse().map((l) => ({
        items: inPlaceOf === undefined ? l.items : l.items.filter((f) => f.id !== inPlaceOf && f.status === 'ready'),
        isMore: l.nextCursor !== null,
      }))
      return {
        files: found.flatMap(({ items }) => items.slice(0, FOUND_AT_MOST).map((f) => ({ id: f.id, name: f.name }))),
        isMore: found.some(({ items, isMore }) => isMore || items.length > FOUND_AT_MOST),
      }
    },
    [client, orgId, projectId],
  )
}

export function useFileActions(o: FileActionsOptions): FileActions {
  const { t } = useTranslation()
  const { client, scope, orgSlug, canManage, isOnlyRead = false, canErase, canApprove, locale, names, shelf, copies, onSay, onProblem } = o
  const { orgId, projectId } = scope
  const [busyFile, setBusyFile] = useState<string | null>(null)
  const [opening, setOpening] = useState<string | null>(null)
  const [describing, setDescribing] = useState<{ fileId: string; error: string | null; /** What the description was when its form was opened, or what somebody else made of it since. */ was: string | null } | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [erasing, setErasing] = useState<KnowledgeFile | null>(null)
  // DSI-6: the file a person decides about
  const [deciding, setDeciding] = useState<KnowledgeFile | null>(null)
  // DRD-8: the file whose pictures are open
  const [looking, setLooking] = useState<KnowledgeFile | null>(null)
  // DRD-14: the meeting whose speakers are named
  const [namingSpeakers, setNamingSpeakers] = useState<KnowledgeFile | null>(null)
  // TRC-2: an earlier version beside the one of now
  const [compared, setCompared] = useState<{ file: KnowledgeFile; version: number } | null>(null)
  // REG-2: the groups of near-copies are open, with the two files to compare when a row's question asked for that
  const [copiesOpen, setCopiesOpen] = useState<{ comparing: { from: KnowledgeCopy; to: KnowledgeCopy } | null } | null>(null)

  const statesOn = useFlag(KNOWLEDGE_STATES_FLAG, orgId)
  const labelsOn = useFlag(KNOWLEDGE_LABELS_FLAG, orgId)
  const trustOn = useFlag(KNOWLEDGE_TRUST_FLAG, orgId)
  const eraseOn = useFlag('specs.knowledge_removals', orgId) && canErase
  const withdrawalsOn = useFlag(KNOWLEDGE_WITHDRAWALS_FLAG, orgId)
  const validityOn = useFlag(KNOWLEDGE_VALIDITY_FLAG, orgId)
  const ownersOn = useFlag(KNOWLEDGE_OWNERS_FLAG, orgId)
  const changesOn = useFlag('specs.source_changes', orgId)
  const findFiles = useFindFiles(client, scope)
  const questions = useMemo(() => (canManage ? questionsOf(copies.data) : new Map<string, CopyQuestion>()), [copies.data, canManage])

  async function hold(fileId: string, work: () => Promise<void>): Promise<boolean> {
    if (busyFile) return false
    setBusyFile(fileId)
    onProblem(null)
    try {
      await work()
    } finally {
      setBusyFile(null)
    }
    return true
  }

  /**
   * One change of a file: `send` answers the file as it is now, `said` what is read out. Answers why it was refused, or null. A file that
   * is gone has taken its form with it, so the words also stand above the files.
   */
  async function change(file: KnowledgeFile, send: () => Promise<KnowledgeFile>, said: (now: KnowledgeFile) => string, onRefused?: (error: unknown, problem: SpecsProblem) => unknown): Promise<{ words: string; isGone: boolean } | null> {
    let refused: { words: string; isGone: boolean } | null = null
    await hold(file.id, async () => {
      try {
        const now = await send()
        shelf.put(now)
        onSay(said(now))
      } catch (error) {
        const problem = changedTo(error, 'name') ?? changedTo(error, 'description') ?? changedTo(error, 'language', (now) => formatLanguageName(now as KnowledgeLanguage, { locale })) ?? changedTo(error, 'withdrawn', withdrawnWords) ?? knowledgeProblem(error)
        const isGone = problem.gone === true
        refused = { words: t(problem.key, problem.values), isGone }
        if (isGone) leaveForm(problem)
        else onRefused?.(error, problem)
      }
    })
    return refused
  }
  /** The form is gone, or goes: what it would say stands above the files. */
  function leaveForm(problem: SpecsProblem) {
    onProblem(problem)
    shelf.refresh()
  }
  /** What a colleague said of a file that counts no more, as a sentence. */
  const withdrawnWords = (now: unknown) => {
    const { reason, note } = now as NonNullable<NonNullable<KnowledgeMarkWithdrawnBody['was']>['withdrawn']>
    return [t(withdrawnReasonKey(reason as KnowledgeWithdrawalReason | null)), note].filter(Boolean).join(' ')
  }
  const wordsOf = async (change: Promise<{ words: string } | null>) => (await change)?.words ?? null
  const paramsOf = (file: Pick<KnowledgeFile, 'id'>) => ({ orgId, fileId: file.id })
  const update = async (file: KnowledgeFile, body: KnowledgeUpdateBody) => (await client.call('specs.knowledge.update', { params: paramsOf(file), body })).file

  /** KB-3: a note written before KB-3 gets its document, then its page opens (once: a second press waits). */
  async function open(file: KnowledgeFile) {
    const leadOn = wayFromHere()
    if (opening || !orgSlug) return
    setOpening(file.id)
    onProblem(null)
    try {
      const answer = await client.call('specs.knowledge.document', { params: paramsOf(file) })
      shelf.put(answer.file)
      leadOn(knowledgeNotePath(orgSlug, answer.document.id))
    } catch (error) {
      onProblem(knowledgeProblem(error))
    } finally {
      setOpening(null)
    }
  }

  function retry(file: KnowledgeFile) {
    // Conversion retry needs stored bytes. A rejected manual upload needs a fresh file pick.
    if (file.failedReason === 'upload_rejected' && !file.source && file.kind === 'file') return o.onPickAgain()
    void hold(file.id, async () => {
      try {
        shelf.put((await client.call('specs.knowledge.retry', { params: paramsOf(file) })).file)
        onSay(t('specs.knowledge.announce.retried', { name: file.name }))
      } catch (error) {
        // somebody else pressed it a moment before, and it is being read, or was read by now
        if (reasonOf(error) === 'not_failed') return void (await shelf.reread([file]))
        onProblem(knowledgeProblem(error))
      }
    })
  }

  async function describe(file: KnowledgeFile, text: string) {
    if (busyFile) return
    let was = describing?.fileId === file.id ? describing.was : file.description
    const refused = await change(
      file,
      () => update(file, { description: text === '' ? null : text, was: { description: was } }),
      () => t(text === '' ? 'specs.knowledge.announce.descriptionRemoved' : 'specs.knowledge.announce.described', { name: file.name }),
      (error) => {
        const now = writtenMeanwhile(error) as { description?: string | null } | null
        if (now?.description === undefined) return
        dropSecondClick(window)
        was = now.description
      },
    )
    setDescribing(refused && !refused.isGone ? { fileId: file.id, error: refused.words, was } : null)
  }

  /** SRC-15: the labels a person can give a file. */
  async function readLabels(): Promise<KnowledgeLabelList | { problem: string }> {
    try {
      return await client.call('specs.knowledgeLabels.list', { params: { orgId } })
    } catch (error) {
      const problem = labelProblem(error)
      return { problem: t(problem.key, problem.values) }
    }
  }

  /** SRC-15: gives a file a label, or takes away the one a person gave it. */
  async function sayLabel(file: KnowledgeFile, labelId: string | null, takesContentsOf?: number): Promise<LabelGiven> {
    let given: LabelGiven = 'done'
    await hold(file.id, async () => {
      try {
        const { file: now } = await client.call('specs.knowledgeLabels.setOnFile', { params: paramsOf(file), body: { labelId, ...(takesContentsOf !== undefined ? { takesContentsOf } : {}) } })
        shelf.put(now)
        onSay(t(labelId === null ? 'specs.knowledge.labels.done.taken' : 'specs.knowledge.labels.done.given', { name: file.name }))
        // its text and the files attached to it go in a moment
        if (takesContentsOf !== undefined) setTimeout(shelf.refresh, KNOWLEDGE_POLL_MS)
      } catch (error) {
        const takes = takesContents(error)
        const problem = labelProblem(error)
        given = takes !== null ? { takes } : { problem: t(problem.key, problem.values) }
        if (takes === null && problem.gone) leaveForm(problem)
      }
    })
    return given
  }

  /** DSI-6: a decision was made: the file as it is now, or gone. */
  function decided(name: string, file: KnowledgeFile | null, fileId: string, words: string) {
    setDeciding(null)
    if (file) shelf.put(file)
    else shelf.drop([fileId])
    onSay(t(words, { name }))
    o.onDecided(fileId)
  }

  const discardVersion = (file: KnowledgeFile, version: number) =>
    hold(file.id, async () => {
      try {
        const answer = await client.call('specs.knowledge.personalData.decide', { params: paramsOf(file), body: { decision: 'discard', version } })
        decided(file.name, answer.file, file.id, 'specs.personalData.announce.versionDeleted')
      } catch (error) {
        onProblem(knowledgeProblem(error))
      }
    })

  /** DRD-14: the recording goes, and its text stays. */
  async function deleteRecording(file: KnowledgeFile) {
    const isDone = await hold(file.id, async () => {
      try {
        await unlessGone(client.call('specs.knowledge.recording.delete', { params: paramsOf(file) }))
        onSay(t('specs.knowledge.recordings.announce.deleted', { name: file.name }))
      } catch (error) {
        onProblem(speakersProblem(error))
      }
    })
    if (isDone) await shelf.reread([file])
  }

  const remove = (file: KnowledgeFile) =>
    hold(file.id, async () => {
      try {
        await unlessGone(client.call('specs.knowledge.delete', { params: paramsOf(file) }))
        shelf.drop([file.id])
        onSay(t('specs.knowledge.announce.deleted', { name: file.name }))
        o.onGone(file, false)
        if (file.personalData) o.onDecided(file.id)
      } catch (error) {
        onProblem(knowledgeProblem(error))
      }
      setConfirming(null)
    })

  /** SRC-19: the file is gone with everything that went with it; the list of removed files says where its words still stand. */
  function erased(file: KnowledgeFile, fileIds: readonly string[]) {
    setErasing(null)
    setConfirming(null)
    onProblem(null)
    shelf.drop(fileIds)
    o.onGone(file, true)
    o.onDecided(file.id)
  }

  /** REG-2: says which near-copy counts, and shows it on the files it is about. */
  async function decideCopy(file: Pick<KnowledgeFile, 'id'>, body: KnowledgeCopiesBody) {
    const group = copies.data?.groups.find((g) => g.files.some((f) => f.id === file.id))
    await copies.decide(file, body)
    const about = new Set([file.id, ...(group?.files.map((f) => f.id) ?? [])])
    const listed = shelf.shown().filter((f) => about.has(f.id)).slice(0, KNOWLEDGE_COPY_FILES_MAX)
    if (listed.length > 0) await shelf.reread(listed)
  }

  /** The same from the file itself, which says what became of it. */
  const decideHere = (file: KnowledgeFile, body: KnowledgeCopiesBody, words: string) =>
    hold(file.id, async () => {
      try {
        await decideCopy(file, body)
        onSay(t(words, { name: file.name }))
      } catch (error) {
        onProblem(knowledgeProblem(error))
      }
    })

  function questionOf(file: KnowledgeFile): Pick<FileActionProps, 'question' | 'onAnswer' | 'onCompareCopies'> {
    const question = questions.get(file.id)
    if (!question) return {}
    const { group, file: copy } = question
    return {
      question,
      onAnswer: (replaces) =>
        void (replaces
          ? decideHere(file, { decision: 'only_this', others: replacedIf(group, copy) }, 'specs.knowledge.copies.done.chosen')
          : decideHere(file, { decision: 'this_too', others: othersOf(group, copy) }, 'specs.knowledge.copies.done.both')),
      onCompareCopies: () => {
        const [from, to] = olderFirst(question.file, question.chosen)
        setCopiesOpen({ comparing: { from, to } })
      },
    }
  }

  /** KNW-3: what only the person sees is theirs to change, whatever their role. */
  const mayChange = (file: KnowledgeFile) => canManage || (file.private !== undefined && !isOnlyRead)

  const person = useCallback((userId: string | null) => (userId === null ? t('specs.knowledge.deletedUser') : names.get(userId) || t('specs.knowledge.someone')), [names, t])

  const of = (file: KnowledgeFile): FileActionProps => ({
    orgId,
    ...(orgSlug ? { orgSlug } : {}),
    canManage: mayChange(file),
    canApprove,
    locale,
    addedBy: addedByWords(file, names, t),
    person,
    busy: busyFile === file.id,
    textHref: o.hrefOf?.(file.id) ?? null,
    onOpen: () => void open(file),
    opening: opening === file.id,
    loadAttached: async () => (await client.call('specs.knowledge.get', { params: paramsOf(file) })).attachments,
    onShowFile: o.onShow,
    loadReaders: async () => (await client.call('specs.knowledge.get', { params: paramsOf(file) })).readers,
    onCorrected: () => void shelf.reread([file]),
    describing: describing?.fileId === file.id,
    describeError: describing?.fileId === file.id ? describing.error : null,
    onDescribe: () => setDescribing({ fileId: file.id, error: null, was: file.description }),
    onSaveDescription: (text) => void describe(file, text),
    onCancelDescribe: () => setDescribing(null),
    ...(changesOn ? { onCompareVersion: (version) => setCompared({ file, version }) } : {}),
    onRetry: () => retry(file),
    confirmingDelete: confirming === file.id,
    onAskDelete: () => setConfirming(file.id),
    onDelete: () => void remove(file),
    onCancelDelete: () => setConfirming(null),
    ...(eraseOn && erasable(file) ? { onEraseAsk: () => setErasing(file) } : {}),
    // KB-3: another name for a file or a note; a note's title in the editor follows
    onRename: (name, { opened, heard }) => wordsOf(change(file, () => update(file, { name, was: opened }), (now) => t('specs.knowledge.announce.renamed', { before: file.name, name: now.name }), heard)),
    // LNG-2: the language the file is searched in, or null for the languages found
    onLanguage: (language, { opened, heard }) =>
      wordsOf(change(file, () => update(file, { language, was: opened }), () => (language === null ? t('specs.knowledge.announce.languageFound', { name: file.name }) : t('specs.knowledge.announce.language', { name: file.name, language: formatLanguageName(language, { locale }) })), heard)),
    // REG-3: what a person says the file is
    ...(statesOn
      ? {
          onState: (body) =>
            wordsOf(
              change(
                file,
                async () => {
                  const { file: now } = await client.call('specs.knowledge.state.set', { params: paramsOf(file), body })
                  // the groups of near-copies say which file counts, too; and the one that counts now is not replaced any more
                  if (now.replacedBy?.id !== file.replacedBy?.id) void copies.reload()
                  const also = alsoChanged(shelf.shown(), now)
                  if (also.length > 0) await shelf.reread(also)
                  return now
                },
                () => t(DONE_KEYS[body.state ?? 'undone'], { name: file.name }),
              ),
            ),
          findFiles,
        }
      : {}),
    ...(labelsOn ? { label: { load: readLabels, onSet: (labelId, takesContentsOf) => sayLabel(file, labelId, takesContentsOf) } } : {}),
    // SRC-16: how much a file counts; null: as its source has it
    ...(trustOn
      ? {
          onTrust: (level) =>
            wordsOf(
              change(
                file,
                async () => (await client.call('specs.knowledge.trust.set', { params: paramsOf(file), body: { level } })).file,
                (now) => t('specs.knowledge.trust.done.file', { name: file.name, level: t(LEVELS[now.trust?.level ?? 'working'].name) }),
                // it is no longer theirs to change, so the form goes too
                (_, problem) => problem.key === 'specs.knowledge.trust.refused' && leaveForm(problem),
              ),
            ),
        }
      : {}),
    // TRC-5: who keeps a file, or that what a person said does not count any more
    ...(ownersOn
      ? {
          owners: {
            client,
            orgId,
            onSet: async (body) => {
              let hasNoRole = false
              const refused = await change(
                file,
                async () => (await client.call('specs.knowledge.owner.set', { params: paramsOf(file), body })).file,
                () => t(body.owner ? 'specs.knowledge.owner.done.saved' : 'specs.knowledge.owner.done.undone', { name: file.name }),
                (error) => {
                  hasNoRole = ownerRefused(error)
                },
              )
              return hasNoRole ? t('specs.knowledge.owner.noRole') : (refused?.words ?? null)
            },
          },
        }
      : {}),
    // TRC-4: from which and until which day a file holds
    ...(validityOn
      ? { onDays: (body) => wordsOf(change(file, async () => (await client.call('specs.knowledge.validity.set', { params: paramsOf(file), body })).file, () => t(body.validity ? 'specs.knowledge.validity.done.saved' : 'specs.knowledge.validity.done.undone', { name: file.name }))) }
      : {}),
    // TRC-3: what a person says of an uploaded file: it is withdrawn, or counts again
    ...(withdrawalsOn
      ? {
          onWithdraw: (body, seen) =>
            wordsOf(change(file, async () => (await client.call('specs.knowledge.withdrawal.set', { params: paramsOf(file), body })).file, () => t(body.withdrawn ? 'specs.knowledge.withdrawn.done.withdrawn' : 'specs.knowledge.withdrawn.done.countsAgain', { name: file.name }), (error) => seen?.heard(error))),
        }
      : {}),
    // DRD-13: the file is read with its password; it is read again until it is known what became of it
    onPassword: (password) =>
      wordsOf(
        change(
          file,
          async () => {
            const { file: now } = await client.call('specs.knowledge.unlock', { params: paramsOf(file), body: { version: file.currentVersion, password } })
            o.onUnlocked(file)
            return now
          },
          () => t('specs.knowledge.announce.unlocking', { name: file.name }),
          (error) => codeOf(error) === 'conflict' && shelf.refresh(),
        ),
      ),
    onNameSpeakers: () => setNamingSpeakers(file),
    onDeleteRecording: () => void deleteRecording(file),
    onDecide: () => setDeciding(file),
    ...(orgSlug ? { onPictures: () => setLooking(file) } : {}),
    onDiscardVersion: (version) => void discardVersion(file, version),
    onCountAgain: () => void decideHere(file, { decision: 'counts' }, 'specs.knowledge.copies.done.counts'),
    ...questionOf(file),
  })

  const goneFrom = (close: () => void) => (problem: SpecsProblem) => {
    close()
    leaveForm(problem)
  }
  const dialogs = (
    <>
      {namingSpeakers && (
        <SpeakersDialog
          orgId={orgId}
          file={namingSpeakers}
          client={client}
          people={[...new Set(names.values())]}
          onNamed={(file) => {
            setNamingSpeakers(null)
            shelf.put(file)
            onSay(t('specs.knowledge.recordings.announce.named', { name: file.name }))
          }}
          onClose={() => setNamingSpeakers(null)}
        />
      )}
      {looking && orgSlug && (
        <FilePicturesDialog
          orgId={orgId}
          orgSlug={orgSlug}
          file={looking}
          canManage={mayChange(looking)}
          client={client}
          problemOf={knowledgeProblem}
          onClose={() => {
            setLooking(null)
            // its note counts the pictures that nobody described
            shelf.refresh()
          }}
          onGone={goneFrom(() => setLooking(null))}
        />
      )}
      {copiesOpen && copies.data && (
        <SimilarFilesDialog
          client={client}
          orgId={orgId}
          projectId={projectId}
          copies={copies.data}
          locale={locale}
          decide={decideCopy}
          problemOf={knowledgeProblem}
          comparing={copiesOpen.comparing}
          onClose={() => setCopiesOpen(null)}
        />
      )}
      {erasing && (
        <LegalDeletionDialog
          orgId={orgId}
          file={erasing}
          client={client}
          onDeleted={(fileIds) => erased(erasing, fileIds)}
          onGone={goneFrom(() => {
            setErasing(null)
            setConfirming(null)
          })}
          onClose={() => setErasing(null)}
        />
      )}
      {compared && <CompareVersionsDialog client={client} orgId={orgId} file={compared.file} version={compared.version} problemOf={knowledgeProblem} onClose={() => setCompared(null)} />}
      {deciding && (
        <PersonalDataDialog
          orgId={orgId}
          file={deciding}
          client={client}
          locale={locale}
          problemOf={knowledgeProblem}
          onClose={() => setDeciding(null)}
          onDecided={(file, body) => decided(deciding.name, file, deciding.id, body.decision === 'discard' ? 'specs.personalData.announce.discarded' : body.hide.length > 0 ? 'specs.personalData.announce.hiding' : 'specs.personalData.announce.kept')}
          onGone={goneFrom(() => setDeciding(null))}
        />
      )}
    </>
  )

  return { of, dialogs, busyFile, hold, forgetQuestions: () => setConfirming(null), findFiles, openCopies: () => setCopiesOpen({ comparing: null }) }
}
