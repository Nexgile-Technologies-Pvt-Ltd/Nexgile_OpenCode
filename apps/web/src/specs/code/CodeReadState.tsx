/**
 * HLP-4: how much of a repository the agent reads: its name, a word for the state, the files in numbers, which version was
 * read and when, what was left out and why, and what a person can do when it did not work. One component for the four
 * places that say it, so that they always say the same; the words are in `code-read.ts`.
 *
 * Repository, branch and folder names come from the Git host: they are React text, never HTML.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, CircleDashed, CircleMinus, Clock, LoaderCircle, PieChart, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { CodeRepositoryView } from '@nexgile/platform-client'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { linkOpensIt, type CodeRepositoriesState } from '../agent/chat/code-repositories'
import type { SpecsProblem } from '../specs-errors'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { PieceButton, usePiecePresses } from '../components/piece-actions'
import { codeReadKind, codeReadNameKey, codeReadNumbers, codeReadSentence, codeReadVersion, hasLeftOut, isRepairedAtGit, isUpdating, type CodeReadKind } from './code-read'
import { AsTextFiles, LeftOutList } from './LeftOutList'
import { Submodules } from './Submodules'

/** What the person can do about the reading, the same for all repositories of a project (`useCodeReads`). */
export interface CodeReads {
  /** May have them read now, or once more; without it nothing here has a button. */
  mayRead: boolean
  /** Asked for, and nothing came of it yet. */
  asked: ReadonlySet<string>
  /** Reads the repository `repositoryId` once more, or without it all that nobody read yet. Fails with the server's error. */
  read(repositoryId?: string): Promise<void>
  problem(error: unknown): SpecsProblem
  /** The Git connections of the organisation, for who can change them. */
  gitHref: string | null
  /** The setting that connects a repository, for who may. */
  connectHref: string | null
}

const LOOK: Record<CodeReadKind, { icon: LucideIcon; box: string }> = {
  waiting: { icon: Clock, box: 'bg-foreground/[0.06] text-secondary' },
  reading: { icon: LoaderCircle, box: 'bg-accent-tint text-accent' },
  ready: { icon: CircleCheck, box: 'bg-success-tint text-success' },
  partly: { icon: PieChart, box: 'bg-info-tint text-info' },
  failed: { icon: TriangleAlert, box: 'bg-destructive-tint text-destructive' },
  when_needed: { icon: CircleDashed, box: 'bg-foreground/[0.06] text-secondary' },
  not_read: { icon: CircleMinus, box: 'bg-foreground/[0.06] text-secondary' },
}

export function CodeReadChip({ kind }: { kind: CodeReadKind }) {
  const { t } = useTranslation()
  const { icon: Icon, box } = LOOK[kind]
  return (
    // The clear border is the chip's edge in a contrast theme of the system, which draws no background
    <span data-code-read-kind={kind} className={`inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-transparent px-1.5 py-0.5 text-label-sm font-medium ${box}`}>
      <Icon aria-hidden="true" className={`size-3.5 shrink-0 ${kind === 'reading' ? 'motion-safe:animate-spin' : ''}`} />
      {t(codeReadNameKey(kind))}
    </span>
  )
}

const LINK = 'inline-flex w-fit min-h-6 items-center font-medium text-accent underline underline-offset-4 max-sm:min-h-11 pointer-coarse:min-h-11'

export interface CodeReadStateProps {
  repository: CodeRepositoryView
  /** null: nobody can do anything here, such as before it is known what they may. */
  reads: CodeReads | null
  /** `line`: the state and what is missing or wrong, for a place that is about something else. */
  size?: 'full' | 'line'
  /** The name stands beside it already, such as in a table. */
  hasName?: boolean
  /** How many repositories **Read it now** reads; 0 where another one of the list has the button for all. */
  readsWithIt?: number
}

export function CodeReadState({ repository: r, reads, size = 'full', hasName = true, readsWithIt = 1 }: CodeReadStateProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const kind = codeReadKind(r)
  const mayRead = reads?.mayRead === true
  const numbers = codeReadNumbers(r, t, locale)
  const sentence = codeReadSentence(r, { mayRead }, t, locale)
  const version = codeReadVersion(r, t)
  const isAsked = reads?.asked.has(r.repositoryId) ?? false
  const press = kind === 'failed' || (r.error !== null && !isUpdating(r)) ? 'again' : r.waits === 'question' && readsWithIt > 0 ? 'first' : null
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-code-read={r.fullName} data-code-read-state={kind}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {hasName && <span className="min-w-0 break-all font-mono text-foreground" data-code-read-name="">{r.fullName}</span>}
        <span className="inline-flex" aria-live="polite">
          {hasName && <span className="sr-only">{r.fullName}: </span>}
          <CodeReadChip kind={kind} />
        </span>
        {numbers && <span className="tabular-nums text-secondary" data-code-read-numbers="">{numbers}</span>}
      </div>
      {size === 'full' && version && (
        <p className="min-w-0 text-secondary wrap-anywhere" data-code-read-version="">
          {version}
          {r.readAt && <>{'. '}<time dateTime={r.readAt} title={formatDateTime(r.readAt)}>{t('specs.codeRead.readAt', { when: formatRelative(r.readAt) })}</time></>}
        </p>
      )}
      {isAsked
        ? <p role="status" className="min-w-0 text-secondary" data-code-read-asked="">{t('specs.codeRead.asked')}</p>
        : sentence && (
          <p className={`min-w-0 wrap-anywhere ${sentence.kind === 'failed' ? 'text-destructive' : 'text-secondary'}`} data-code-read-says={sentence.kind}>
            {sentence.text}
            {r.triedAt && (sentence.kind === 'failed' || sentence.kind === 'older') && <>{' '}<time dateTime={r.triedAt} title={formatDateTime(r.triedAt)} className="text-secondary">{`${t('specs.codeRead.triedAt', { when: formatRelative(r.triedAt) })}.`}</time></>}
          </p>
        )}
      {linkOpensIt(r.reason) && <ShellLink href="/account/git-accounts" className={LINK} data-code-read-link-account="">{t('specs.codeRead.linkAccount')}</ShellLink>}
      {(size === 'full' || kind === 'partly') && hasLeftOut(r) && <WhatWasLeftOut repository={r} connectHref={reads?.connectHref ?? null} mayRead={mayRead} />}
      {reads && mayRead && press && <ReadButton repository={r} reads={reads} press={press} isAsked={isAsked} count={readsWithIt} />}
    </div>
  )
}

function WhatWasLeftOut({ repository: r, connectHref, mayRead }: { repository: CodeRepositoryView; connectHref: string | null; mayRead: boolean }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const files = r.leftOut?.files ?? 0
  return (
    <details className="min-w-0 text-label-sm" data-code-read-left-out={files}>
      <summary className="w-fit max-w-full cursor-pointer rounded-sm py-0.5 font-medium text-accent outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent max-sm:py-3.5 pointer-coarse:py-3.5">
        {files > 0 ? t('specs.codeRead.leftOut', { count: files, n: formatNumber(files, { locale: i18n.language || 'en' }) }) : t('specs.codeRead.leftOutOther')}
        <span id={id} className="sr-only">{` ${t('specs.codeRead.leftOutRows', { repository: r.fullName })}`}</span>
      </summary>
      <div className="mt-1 flex min-w-0 flex-col gap-2 text-foreground">
        {r.leftOut && r.leftOut.groups.length > 0 && <LeftOutList groups={r.leftOut.groups} labelledBy={id} />}
        {r.leftOut && <AsTextFiles asText={r.leftOut.asText} />}
        <Submodules submodules={r.submodules} connect={mayRead && connectHref ? { href: connectHref } : 'ask'} />
      </div>
    </details>
  )
}

/** **Try again** and **Read it now**: locked from the press until something came of it, so that two presses do it once. */
function ReadButton({ repository: r, reads, press, isAsked, count }: { repository: CodeRepositoryView; reads: CodeReads; press: 'again' | 'first'; isAsked: boolean; count: number }) {
  const { t } = useTranslation()
  const presses = usePiecePresses()
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const isHere = useRef(true)
  useEffect(() => {
    isHere.current = true
    return () => { isHere.current = false }
  }, [])
  const label = press === 'again' ? t('specs.codeRead.tryAgain') : t('specs.codeRead.readNow', { count })
  const onPress = async () => {
    setProblem(null)
    try {
      await reads.read(press === 'again' ? r.repositoryId : undefined)
    } catch (error) {
      if (isHere.current) setProblem(reads.problem(error))
    }
  }
  return (
    <div className="mt-0.5 flex min-w-0 flex-col gap-1.5" data-code-read-press={press}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <PieceButton action={{ label, onPress, says: press === 'again' ? t('specs.codeRead.tryAgainOf', { repository: r.fullName }) : count === 1 ? t('specs.codeRead.readNowOf', { repository: r.fullName }) : undefined }} presses={presses} isLocked={isAsked} />
        {press === 'again' && reads.gitHref && isRepairedAtGit(r.error) && <ShellLink href={reads.gitHref} className={LINK} data-code-read-git="">{t('specs.codeRead.git')}</ShellLink>}
      </div>
      <SpecsProblemNotice problem={problem} />
    </div>
  )
}

/** In the place of a state that is not known yet. */
export function CodeReadLoading() {
  const { t } = useTranslation()
  return <p className="text-label-sm text-secondary" data-code-read-loading="" data-answer-waits="">{t('specs.codeRead.loading')}</p>
}

/** The state of one repository in a table that has its name; nothing where the states could not be read, or do not have it yet. */
export function CodeReadCell({ state, reads, repositoryId }: { state: CodeRepositoriesState; reads: CodeReads | null; repositoryId: string }) {
  if (!reads) return null
  if (!state.code) return state.status === 'failed' ? null : <CodeReadLoading />
  const repository = state.code.repositories.find((r) => r.repositoryId === repositoryId)
  return repository ? <div className="my-1.5"><CodeReadState repository={repository} reads={reads} hasName={false} /></div> : null
}

/** Several repositories under each other; one button reads all that nobody read yet. */
export function CodeReadList({ repositories, reads, size = 'line', label }: { repositories: readonly CodeRepositoryView[]; reads: CodeReads | null; size?: 'full' | 'line'; label?: string }) {
  const { t } = useTranslation()
  const waiting = repositories.filter((r) => r.waits === 'question')
  if (repositories.length === 0) return null
  return (
    <ul aria-label={label ?? t('specs.codeRead.listLabel')} className="flex min-w-0 flex-col gap-2.5" data-code-read-list={repositories.length}>
      {repositories.map((r) => (
        <li key={r.repositoryId} className="min-w-0">
          <CodeReadState repository={r} reads={reads} size={size} readsWithIt={r === waiting.at(-1) ? waiting.length : 0} />
        </li>
      ))}
    </ul>
  )
}
