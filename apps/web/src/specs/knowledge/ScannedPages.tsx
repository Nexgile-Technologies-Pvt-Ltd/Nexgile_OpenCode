/**
 * DRD-5.3: the text of a scanned page beside the page itself, in a knowledge file's preview (KnowledgePreview.tsx), and
 * its correction. An image file is one such page.
 *
 * - The text says where it is from: read by a computer, hard to read, or corrected by a person. A list leads to every
 *   scanned page of the file, and a button to the next one that was hard to read.
 * - People who may change the file correct the text, type that of a page nobody could read, or go back to what was read.
 *   What they write stays with its page while they look at another one.
 * - When somebody else corrected the page meanwhile, their text is shown and nothing is replaced before the person says so.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_PAGE_TEXT_MAX_CHARS, type KnowledgeFile, type KnowledgeScan, type KnowledgeScans, type KnowledgeScanText, type PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { codeOf, detailString } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { formatShortDateTime } from '../../settings/format'
import type { SpecsProblem } from '../specs-errors'
import { isImageFile, KNOWLEDGE_POLL_MS, knowledgeProblem } from './model'

/** The next page after `page` that was hard to read and that nobody corrected, from the first one again after the last. */
export function nextHardPage({ pages }: KnowledgeScans, page: number): number | null {
  const hard = pages.filter((p) => p.hardToRead && p.page !== page).map((p) => p.page)
  return hard.find((n) => n > page) ?? hard[0] ?? null
}

const stateOf = (p: KnowledgeScan): 'corrected' | 'hard' | 'waiting' | 'failed' | 'leftOut' | 'read' =>
  p.corrected ? 'corrected' : p.hardToRead ? 'hard' : p.state === 'left_out' ? 'leftOut' : p.state

const OPTION_KEYS = {
  corrected: 'specs.knowledge.scans.option.corrected',
  hard: 'specs.knowledge.scans.option.hard',
  waiting: 'specs.knowledge.scans.option.waiting',
  failed: 'specs.knowledge.scans.option.failed',
  leftOut: 'specs.knowledge.scans.option.failed',
  read: 'specs.knowledge.scans.option.read',
} as const

const STATE_KEYS = {
  hard: 'specs.knowledge.scans.state.hard',
  waiting: 'specs.knowledge.scans.state.waiting',
  failed: 'specs.knowledge.scans.state.failed',
  leftOut: 'specs.knowledge.scans.state.leftOut',
  read: 'specs.knowledge.scans.state.read',
} as const

const TEXT = 'whitespace-pre-wrap break-words rounded-md border border-border px-3 py-2 text-label-sm'

export interface ScanTextProps {
  isImage: boolean
  /** The page the preview shows. */
  page: number
  scans: KnowledgeScans
  /** The page with its text; null while it is read, and for a page that is no scan. */
  shown: KnowledgeScanText | null
  /** What the person is writing; null while the page is only read. */
  draft: string | null
  /** What somebody else wrote while this person did. */
  theirs: KnowledgeScanText | null
  canManage: boolean
  busy: boolean
  saved: boolean
  problem: SpecsProblem | null
  locale: string
  person(userId: string | null): string
  onPage(page: number): void
  onDraft(text: string | null): void
  onSave(): void
  onTakeBack(): void
}

/** The words about one page and what can be done with them. */
export function ScanText(p: ScanTextProps) {
  const { t } = useTranslation()
  const id = useId()
  const correct = useRef<HTMLButtonElement>(null)
  const editing = p.draft !== null
  const wasEditing = useRef(editing)
  const number = (n: number) => formatNumber(n, { locale: p.locale })
  const scan = p.scans.pages.find((s) => s.page === p.page)
  const hard = nextHardPage(p.scans, p.page)
  const over = editing && p.draft!.length > KNOWLEDGE_PAGE_TEXT_MAX_CHARS
  const title = p.isImage ? t('specs.knowledge.scans.titleImage') : t('specs.knowledge.scans.title', { page: number(p.page) })
  const by = (text: KnowledgeScanText) => ({ person: p.person(text.correctedBy), when: (text.correctedAt && formatShortDateTime(text.correctedAt, p.locale)) || '' })

  // the form is gone with the button that had the focus: it goes back to the one that opened it
  useEffect(() => {
    if (wasEditing.current && !editing) correct.current?.focus()
    wasEditing.current = editing
  }, [editing])

  return (
    <div role="group" aria-label={title} className="flex min-w-0 flex-col gap-2" data-knowledge-scan={p.page} data-knowledge-scan-state={scan ? stateOf(scan) : 'none'}>
      {!p.isImage && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
          <label htmlFor={`${id}-pages`}>{t('specs.knowledge.scans.pages')}</label>
          <select
            id={`${id}-pages`}
            className="h-9 min-w-0 max-w-full rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            value={scan ? p.page : ''}
            onChange={(e) => p.onPage(Number(e.target.value))}
            data-knowledge-scan-pages=""
          >
            {!scan && <option value="">{t('specs.knowledge.scans.choose')}</option>}
            {p.scans.pages.map((s) => (
              <option key={s.page} value={s.page}>{t(OPTION_KEYS[stateOf(s)], { page: number(s.page) })}</option>
            ))}
          </select>
          {hard !== null && (
            <button type="button" onClick={() => p.onPage(hard)} className="min-h-6 underline underline-offset-2" data-knowledge-scan-next="">
              {t('specs.knowledge.scans.nextHard', { page: number(hard) })}
            </button>
          )}
        </div>
      )}
      <p className="text-label font-medium">{title}</p>
      {!scan ? (
        <p className="text-label-sm text-foreground/70">{t('specs.knowledge.scans.own')}</p>
      ) : !p.shown ? (
        !p.problem && <LoadingStatus>{t('specs.knowledge.loading')}</LoadingStatus>
      ) : (
        <>
          <p className="text-label-sm text-foreground/70" data-knowledge-scan-from="">
            {p.shown.page.corrected ? t('specs.knowledge.scans.state.corrected', by(p.shown)) : t(STATE_KEYS[stateOf(p.shown.page) as keyof typeof STATE_KEYS])}
          </p>
          {p.theirs && (
            <div className="flex flex-col gap-2" role="alert" data-knowledge-scan-theirs="">
              <p className="text-label-sm font-medium">{t(p.theirs.page.corrected ? 'specs.knowledge.scans.theirs' : 'specs.knowledge.scans.theirsTakenBack', by(p.theirs))}</p>
              <p className={`max-h-60 overflow-auto ${TEXT}`} tabIndex={0}>{p.theirs.text || t('specs.knowledge.scans.empty')}</p>
            </div>
          )}
          {!editing &&
            (p.shown.text ? (
              // Focusable, so a keyboard scrolls a long page (axe: scrollable-region-focusable)
              <p className={`max-h-[480px] overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${TEXT}`} tabIndex={0} data-knowledge-scan-text="">{p.shown.text}</p>
            ) : (
              p.shown.text === '' && <p className="text-label-sm" data-knowledge-scan-empty="">{t('specs.knowledge.scans.empty')}</p>
            ))}
          {editing && (
            <>
              <label htmlFor={`${id}-text`} className="text-label-sm font-medium">{t(p.theirs ? 'specs.knowledge.scans.mine' : 'specs.knowledge.scans.field')}</label>
              <textarea
                id={`${id}-text`}
                className="min-h-60 rounded-md border border-border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
                value={p.draft!}
                onChange={(e) => p.onDraft(e.target.value)}
                disabled={p.busy}
                autoFocus
                spellCheck
                aria-describedby={`${id}-hint${over ? ` ${id}-over` : ''}`}
                aria-invalid={over ? true : undefined}
                data-knowledge-scan-draft=""
              />
              <p id={`${id}-hint`} className="text-label-sm text-foreground/65">{t('specs.knowledge.scans.hint')}</p>
              {over && <p id={`${id}-over`} role="alert" className="text-label-sm text-destructive">{t('specs.knowledge.scans.tooLong', { max: number(KNOWLEDGE_PAGE_TEXT_MAX_CHARS) })}</p>}
            </>
          )}
          {p.saved && !editing && <p role="status" className="text-label-sm text-foreground/70" data-knowledge-scan-saved="">{t('specs.knowledge.pictures.onItsWay')}</p>}
          {p.canManage && (
            <div className="flex flex-wrap items-center gap-2">
              {editing ? (
                <>
                  <PrimaryButton onClick={p.onSave} disabled={p.busy || over} data-knowledge-scan-save="">{t(p.theirs ? 'specs.knowledge.scans.replace' : 'specs.knowledge.scans.save')}</PrimaryButton>
                  <SecondaryButton onClick={() => p.onDraft(null)} disabled={p.busy} data-knowledge-scan-cancel="">{t(p.theirs ? 'specs.knowledge.scans.keepTheirs' : 'specs.knowledge.cancel')}</SecondaryButton>
                </>
              ) : (
                <>
                  <SecondaryButton ref={correct} onClick={() => p.onDraft(p.shown!.text ?? '')} disabled={p.busy} data-knowledge-scan-correct="">{t(p.shown.text ? 'specs.knowledge.scans.correct' : 'specs.knowledge.scans.write')}</SecondaryButton>
                  {p.shown.page.corrected && (
                    <SecondaryButton onClick={p.onTakeBack} disabled={p.busy} data-knowledge-scan-take-back="">{t('specs.knowledge.scans.takeBack')}</SecondaryButton>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
      {p.problem && !p.problem.silent && <Notice>{t(p.problem.key, p.problem.values)}</Notice>}
    </div>
  )
}

/** A draft and the correction it is based on. */
interface Draft {
  text: string
  revision: number
  theirs: KnowledgeScanText | null
}

export interface ScannedPagesProps {
  orgId: string
  file: Pick<KnowledgeFile, 'id' | 'contentType'>
  scans: KnowledgeScans
  page: number
  canManage: boolean
  client: Pick<PlatformClient, 'call'>
  locale: string
  person(userId: string | null): string
  onPage(page: number): void
  /** A page has another text now: what is known of it, for the list of pages. */
  onChanged(scan: KnowledgeScan): void
  /** The file's text and notes have followed. */
  onStored(): void
}

export function ScannedPages({ orgId, file, scans, page, canManage, client, locale, person, onPage, onChanged, onStored }: ScannedPagesProps) {
  const isOn = useFlag('specs.knowledge_scans', orgId)
  const [shown, setShown] = useState<KnowledgeScanText | null>(null)
  const [drafts, setDrafts] = useState<ReadonlyMap<number, Draft>>(new Map())
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<{ page: number } | null>(null)
  const [unread, setUnread] = useState<SpecsProblem | null>(null)
  const [refused, setRefused] = useState<{ page: number; problem: SpecsProblem } | null>(null)
  const scan = scans.pages.find((s) => s.page === page)
  // a page that is read, or that somebody else corrected, is fetched again
  const known = scan ? `${page}:${scan.state}:${scan.corrected}` : null
  const current = shown?.page.page === page && scan ? shown : null
  const draft = drafts.get(page) ?? null
  const now = useRef(page)
  now.current = page

  const read = (n: number) => client.call('specs.knowledge.pages.get', { params: { orgId, fileId: file.id, page: n } })
  const draftOf = (n: number, next: Draft | null) =>
    setDrafts((all) => {
      const map = new Map(all)
      if (next) map.set(n, next)
      else map.delete(n)
      return map
    })

  useEffect(() => {
    setUnread(null)
    if (known === null) return
    let live = true
    read(page).then(
      (answer) => live && setShown(answer),
      (error: unknown) => live && setUnread(knowledgeProblem(error)),
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, orgId, file.id, known])

  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(onStored, KNOWLEDGE_POLL_MS)
    return () => clearTimeout(timer)
    // once for each correction
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved])

  async function save(text: string | null, revision: number) {
    if (busy || !current) return
    setBusy(true)
    setRefused(null)
    setSaved(null)
    const refuse = (problem: SpecsProblem) => setRefused({ page, problem })
    try {
      const answer = await client.call('specs.knowledge.pages.correct', { params: { orgId, fileId: file.id, page }, body: { version: current.version, revision, text } })
      draftOf(page, null)
      if (now.current === page) setShown(answer)
      if (answer.revision !== revision) setSaved({ page })
      onChanged(answer.page)
    } catch (error) {
      if (codeOf(error) !== 'conflict' || detailString(error, 'reason') !== 'page_corrected') return refuse(knowledgeProblem(error))
      try {
        const theirs = await read(page)
        if (now.current === page) setShown(theirs)
        onChanged(theirs.page)
        // what this person wrote stays
        if (text !== null) draftOf(page, { text, revision: theirs.revision, theirs })
        else refuse({ key: 'specs.knowledge.scans.changedMeanwhile' })
      } catch (again) {
        refuse(knowledgeProblem(again))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <ScanText
      isImage={isImageFile(file)}
      page={page}
      scans={scans}
      shown={current}
      draft={draft?.text ?? null}
      theirs={draft?.theirs ?? null}
      canManage={canManage && isOn}
      busy={busy}
      saved={saved?.page === page}
      problem={refused?.page === page ? refused.problem : unread}
      locale={locale}
      person={person}
      onPage={onPage}
      onDraft={(text) => {
        setRefused(null)
        if (text === null) draftOf(page, null)
        else if (current) draftOf(page, { text, revision: draft?.revision ?? current.revision, theirs: draft?.theirs ?? null })
      }}
      onSave={() => draft && void save(draft.text, draft.revision)}
      onTakeBack={() => current && void save(null, current.revision)}
    />
  )
}
