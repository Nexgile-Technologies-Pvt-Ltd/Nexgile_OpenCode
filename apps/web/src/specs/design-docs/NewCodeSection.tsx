/**
 * RPO-8 step 3: **New code** on the project's Design page: the files that came to the default branch of a connected
 * repository and that no document links, by folder, with how many they are, since when, and the commit they came with
 * (`specs.newCode.list`). For each folder:
 *
 * - **Write its document** opens the agent drawer with the Reverse engineering skill chosen and the request filled in;
 *   the person reads and sends it (people who may create documents, while the agent and its writes are on);
 * - **Link to a document** writes a link to the folder at the end of a system design document, or suggests it there for
 *   a person who may only suggest;
 * - **Leave out** takes the folder off the list, with a reason, for good. **Folders left out** lists them, each with
 *   **Put back**.
 *
 * A project whose documents link no code yet gets the hint to start instead, and one without a repository, or with the
 * switch `specs.new_code` off, nothing at all. Read again on the project's events. The notices lead to `#new-code`.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { NEW_CODE_LIMITS, type DesignDocumentSummary, type LinkedNewCode, type NewCode, type NewCodeFolder } from '@nexgile/platform-client'
import { ExternalLink, FolderPlus } from 'lucide-react'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useShellHash } from '../../shell/router'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { designDocPath, NEW_CODE_ANCHOR, newCodeNoticesPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { openChatWithSkill } from '../tests/draft-with-agent'
import { useProjectEventsOf } from './links-store'
import { folderName, linkableDocuments, nameIn, newCodeProblem, WRITE_DOCUMENT_SOURCE, writeDocumentFlagsOn, writeDocumentRequest } from './new-code'

export interface NewCodeRights {
  /** May have a document written (`spec.create`), and the agent and its writes are on. */
  write: boolean
  /** May link a folder to a document (`document.suggest`). */
  link: boolean
  /** May leave a folder out and put it back (`document.edit`). */
  leaveOut: boolean
  /** May change the notices (`project.manage`). */
  notices: boolean
}

/** What the last action did, said where the focus goes when its button is gone. */
export type NewCodeDone = { kind: 'linked' | 'suggested'; folder: string; document: { name: string; title: string } } | { kind: 'left_out' | 'put_back'; folder: string }

const DONE_KEYS = {
  linked: 'specs.newCode.done.linked',
  suggested: 'specs.newCode.done.suggested',
  left_out: 'specs.newCode.done.leftOut',
  put_back: 'specs.newCode.done.putBack',
} as const

const LINK = 'rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const BUTTON = 'h-auto min-h-8 !px-2.5 whitespace-normal'

function Commit({ row }: { row: NewCodeFolder }) {
  const { t } = useTranslation()
  const words = t('specs.newCode.commit', { sha: row.firstCommit.slice(0, 7) })
  if (!row.commitUrl) return <span data-new-code-commit={row.firstCommit}>{words}</span>
  return (
    <a href={row.commitUrl} target="_blank" rel="noreferrer noopener" className={`inline-flex items-center gap-1 ${LINK}`} data-new-code-commit={row.firstCommit}>
      {words}
      <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
    </a>
  )
}

/** The folder, its repository, how many files, since when, and their names on demand. */
function FolderFacts({ row, children }: { row: NewCodeFolder; children?: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState(false)
  const name = folderName(t, row)
  const more = row.files - row.names.length
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className={`min-w-0 break-all text-label font-medium ${row.folder ? 'font-mono' : ''}`}>{name}</h3>
        <span className="min-w-0 break-all font-mono text-label-sm text-foreground/70">{row.repository}</span>
      </div>
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-label-sm text-foreground/80">
        <span data-new-code-files={row.files}>{t('specs.newCode.files', { count: row.files, files: formatNumber(row.files) })}</span>
        <time dateTime={row.firstSeenAt} title={formatDateTime(row.firstSeenAt)}>{t('specs.newCode.firstSeen', { when: formatRelative(row.firstSeenAt) })}</time>
        <Commit row={row} />
      </p>
      {children}
      {row.names.length > 0 && (
        <div className="flex min-w-0 flex-col items-start gap-1">
          <button type="button" className={`text-label-sm ${LINK}`} aria-expanded={open} aria-controls={open ? id : undefined} aria-label={t('specs.newCode.actionOf', { action: t(open ? 'specs.newCode.hideFiles' : 'specs.newCode.showFiles'), folder: name })} onClick={() => setOpen(o => !o)} data-new-code-show-files="">
            {t(open ? 'specs.newCode.hideFiles' : 'specs.newCode.showFiles')}
          </button>
          {open && (
            <ul id={id} className="flex min-w-0 flex-col gap-0.5 pl-3 text-label-sm" data-new-code-file-list="">
              {row.names.map(file => (
                <li key={file} className="break-all font-mono">{nameIn(row, file)}</li>
              ))}
              {more > 0 && <li className="text-foreground/70">{t('specs.newCode.moreFiles', { count: more, files: formatNumber(more) })}</li>}
            </ul>
          )}
        </div>
      )}
    </>
  )
}

export interface NewCodeViewProps {
  view: NewCode
  rights: NewCodeRights
  orgSlug: string
  projectKey: string
  /** The project's system design documents: none, and there is nothing to link to. */
  documents: readonly DesignDocumentSummary[]
  /** A folder is being put back. */
  busy?: boolean
  done?: NewCodeDone | null
  problem?: SpecsProblem | null
  onWrite(row: NewCodeFolder, from: Element): void
  onStart(from: Element): void
  onLink(row: NewCodeFolder): void
  onLeaveOut(row: NewCodeFolder): void
  onPutBack(row: NewCodeFolder): void
}

export function NewCodeView({ view, rights, orgSlug, projectKey, documents, busy = false, done = null, problem = null, onWrite, onStart, onLink, onLeaveOut, onPutBack }: NewCodeViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const [showLeftOut, setShowLeftOut] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const said = useRef<HTMLDivElement>(null)
  const hash = useShellHash()
  const shown = view.state === 'ready' || view.state === 'no_links'
  useEffect(() => {
    // the notices lead here
    if (!shown || hash !== `#${NEW_CODE_ANCHOR}`) return
    heading.current?.scrollIntoView?.({ block: 'start' })
    heading.current?.focus({ preventScroll: true })
  }, [shown, hash])
  // the row and its buttons are gone: someone who works by keyboard goes on from what is said about it
  useEffect(() => {
    if (done && (document.activeElement === null || document.activeElement === document.body)) said.current?.focus()
  }, [done])
  if (!shown) return null
  const action = (key: string, row: NewCodeFolder) => t('specs.newCode.actionOf', { action: t(key), folder: folderName(t, row) })
  return (
    <section aria-labelledby={NEW_CODE_ANCHOR} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`} data-new-code={view.state === 'ready' ? view.folders.length + view.more : view.state}>
      <div className="flex min-w-0 items-start gap-3">
        <FolderPlus aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 ref={heading} id={NEW_CODE_ANCHOR} tabIndex={-1} className="scroll-mt-4 text-label-lg font-semibold outline-none">{t('specs.newCode.title')}</h2>
          <p className="max-w-3xl text-label-sm text-muted-foreground">{t(view.state === 'ready' ? 'specs.newCode.intro' : 'specs.newCode.startHint')}</p>
          {view.state === 'ready' && rights.notices && (
            <ShellLink href={newCodeNoticesPath(orgSlug, projectKey)} className={`w-fit text-label-sm ${LINK}`}>{t('specs.newCode.noticesLink')}</ShellLink>
          )}
        </div>
      </div>
      {view.state === 'no_links' && rights.write && (
        <SecondaryButton className={`${BUTTON} self-start`} onClick={e => onStart(e.currentTarget)} data-new-code-start="">{t('specs.newCode.start')}</SecondaryButton>
      )}
      <div ref={said} tabIndex={-1} role="status" className="-mx-2 -my-1 flex min-w-0 flex-col items-start gap-1 rounded-md px-2 py-1 text-label-sm outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-accent" data-new-code-done={done?.kind ?? ''}>
        {done && (
          <p className="wrap-anywhere">
            {t(DONE_KEYS[done.kind], { folder: done.folder, title: 'document' in done ? done.document.title : '' })}{' '}
            {'document' in done && <ShellLink href={designDocPath(orgSlug, projectKey, done.document.name)} className={LINK}>{t('specs.newCode.openDocument')}</ShellLink>}
          </p>
        )}
      </div>
      <SpecsProblemNotice problem={problem} />
      {view.state === 'ready' && view.folders.length === 0 && <p className="text-label-sm text-foreground/70" data-new-code-none="">{t('specs.newCode.none')}</p>}
      {view.folders.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
          {view.folders.map(row => (
            <li key={row.id} className="flex min-w-0 flex-col gap-2 p-3" data-new-code-folder={row.folder} data-new-code-repository={row.repository}>
              <FolderFacts row={row} />
              {(rights.write || rights.link || rights.leaveOut) && (
                <div className="flex flex-wrap gap-2">
                  {rights.write && <SecondaryButton className={BUTTON} aria-label={action('specs.newCode.write.action', row)} onClick={e => onWrite(row, e.currentTarget)} data-new-code-write="">{t('specs.newCode.write.action')}</SecondaryButton>}
                  {rights.link && documents.length > 0 && <SecondaryButton className={BUTTON} aria-label={action('specs.newCode.link.action', row)} onClick={() => onLink(row)} data-new-code-link="">{t('specs.newCode.link.action')}</SecondaryButton>}
                  {rights.leaveOut && <SecondaryButton className={BUTTON} aria-label={action('specs.newCode.leaveOut.action', row)} onClick={() => onLeaveOut(row)} data-new-code-leave-out="">{t('specs.newCode.leaveOut.action')}</SecondaryButton>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {view.more > 0 && <p className="text-label-sm text-foreground/70" data-new-code-more={view.more}>{t('specs.newCode.more', { count: view.more, folders: formatNumber(view.more) })}</p>}
      {view.leftOut.length > 0 && (
        <div className="flex min-w-0 flex-col gap-2">
          <SecondaryButton className={`${BUTTON} self-start`} aria-expanded={showLeftOut} aria-controls={showLeftOut ? id : undefined} onClick={() => setShowLeftOut(o => !o)} data-new-code-show-left-out={view.leftOut.length}>
            {t(showLeftOut ? 'specs.newCode.leftOut.hide' : 'specs.newCode.leftOut.show', { count: view.leftOut.length, folders: formatNumber(view.leftOut.length) })}
          </SecondaryButton>
          {showLeftOut && (
            <ul id={id} className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
              {view.leftOut.map(row => (
                <li key={row.id} className="flex min-w-0 flex-col gap-2 p-3" data-new-code-left-out={row.folder}>
                  <FolderFacts row={row}>
                    {row.leftOut && (
                      <div className="flex min-w-0 flex-col gap-0.5 text-label-sm">
                        <p dir="auto" className="whitespace-pre-wrap wrap-anywhere" data-new-code-reason="">{row.leftOut.reason}</p>
                        <p className="text-foreground/70">
                          {row.leftOut.by ? t('specs.newCode.leftOut.by', { name: row.leftOut.by, when: formatRelative(row.leftOut.at) }) : t('specs.newCode.leftOut.bySomeone', { when: formatRelative(row.leftOut.at) })}
                        </p>
                      </div>
                    )}
                  </FolderFacts>
                  {rights.leaveOut && <SecondaryButton className={`${BUTTON} self-start`} aria-label={action('specs.newCode.putBack', row)} aria-disabled={busy} onClick={() => onPutBack(row)} data-new-code-put-back="">{t('specs.newCode.putBack')}</SecondaryButton>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}

/** A dialog's request, sent once however often the button is pressed; what fails is said in the dialog. */
function useRequest<B, R>(send: (body: B, idempotencyKey: string) => Promise<R>, onDone: (value: R) => void) {
  const [state, setState] = useState<{ busy: boolean; problem: SpecsProblem | null }>({ busy: false, problem: null })
  const [submitter] = useState(() => new Submitter<B, R>(send))
  const run = async (body: B) => {
    if (submitter.busy) return
    setState({ busy: true, problem: null })
    const outcome = await submitter.submit(body)
    if (outcome.kind === 'done') onDone(outcome.value)
    else if (outcome.kind === 'failed') setState({ busy: false, problem: newCodeProblem(outcome.error) })
  }
  return { ...state, run }
}

function DialogActions({ busy, submit, disabled = false, onClose }: { busy: boolean; submit: string; disabled?: boolean; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <>
      <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
      <PrimaryButton type="submit" disabled={busy || disabled} data-new-code-submit="">{t(submit)}</PrimaryButton>
    </>
  )
}

const FolderLine = ({ row }: { row: NewCodeFolder }) => {
  const { t } = useTranslation()
  return (
    <p className="min-w-0 break-all text-label-sm">
      <span className={row.folder ? 'font-mono' : ''}>{folderName(t, row)}</span> <span className="font-mono text-foreground/70">({row.repository})</span>
    </p>
  )
}

export function LinkFolderDialog({ row, documents, call, onClose, onDone }: { row: NewCodeFolder; documents: readonly DesignDocumentSummary[]; call(documentId: string, idempotencyKey: string): Promise<LinkedNewCode>; onClose(problem: SpecsProblem | null): void; onDone(answer: LinkedNewCode): void }) {
  const { t } = useTranslation()
  const id = useId()
  const options = useMemo(() => linkableDocuments(documents), [documents])
  const [documentId, setDocumentId] = useState(options[0]?.id ?? '')
  const { busy, problem, run } = useRequest(call, onDone)
  return (
    <SettingsDialog
      name="new-code-link"
      title={t('specs.newCode.link.title')}
      description={<p>{t('specs.newCode.link.intro')}</p>}
      busy={busy}
      onClose={() => onClose(problem)}
      onSubmit={() => void run(documentId)}
      actions={<DialogActions busy={busy} submit={busy ? 'specs.newCode.link.busy' : 'specs.newCode.link.submit'} disabled={!documentId || problem?.gone} onClose={() => onClose(problem)} />}
    >
      <FolderLine row={row} />
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={id} className="text-label-sm font-medium">{t('specs.newCode.link.document')}</label>
        <select id={id} value={documentId} disabled={busy} onChange={event => setDocumentId(event.target.value)} className={SPECS_FIELD} data-new-code-document="">
          {options.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function LeaveOutDialog({ row, call, onClose, onDone }: { row: NewCodeFolder; call(reason: string): Promise<NewCode>; onClose(problem: SpecsProblem | null): void; onDone(view: NewCode): void }) {
  const { t } = useTranslation()
  const id = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const { busy, problem, run } = useRequest(call, onDone)
  const fault = !reason.trim() ? 'specs.newCode.leaveOut.reasonRequired' : reason.trim().length > NEW_CODE_LIMITS.reasonChars ? 'specs.newCode.leaveOut.reasonTooLong' : null
  const shownFault = fault && (touched || fault === 'specs.newCode.leaveOut.reasonTooLong') ? fault : null
  const submit = (_event: FormEvent) => {
    setTouched(true)
    if (fault) field.current?.focus()
    else void run(reason.trim())
  }
  return (
    <SettingsDialog
      name="new-code-leave-out"
      title={t('specs.newCode.leaveOut.title')}
      description={<p>{t('specs.newCode.leaveOut.intro')}</p>}
      busy={busy}
      onClose={() => onClose(problem)}
      onSubmit={submit}
      actions={<DialogActions busy={busy} submit={busy ? 'specs.newCode.leaveOut.busy' : 'specs.newCode.leaveOut.submit'} disabled={problem?.gone} onClose={() => onClose(problem)} />}
    >
      <FolderLine row={row} />
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={id} className="text-label-sm font-medium">{t('specs.newCode.leaveOut.reason')}</label>
        <textarea ref={field} id={id} rows={3} dir="auto" value={reason} disabled={busy} aria-invalid={shownFault ? true : undefined} aria-describedby={shownFault ? `${id}-fault` : `${id}-hint`} onChange={event => setReason(event.target.value)} className={`${SPECS_FIELD} h-auto py-1.5`} data-new-code-reason-field="" />
        {shownFault
          ? <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">{t(shownFault, { max: formatNumber(NEW_CODE_LIMITS.reasonChars) })}</p>
          : <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.newCode.leaveOut.reasonHint')}</p>}
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export interface NewCodeSectionProps {
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  rights: Omit<NewCodeRights, 'write'> & { create: boolean }
  documents: readonly DesignDocumentSummary[]
  client: Pick<SpecsClient, 'call'>
}

export function NewCodeSection({ orgId, orgSlug, projectId, projectKey, rights, documents, client }: NewCodeSectionProps) {
  const { t } = useTranslation()
  const [view, setView] = useState<NewCode | null>(null)
  const [dialog, setDialog] = useState<{ kind: 'link' | 'leave_out'; row: NewCodeFolder } | null>(null)
  const [done, setDone] = useState<NewCodeDone | null>(null)
  const [failed, setFailed] = useState<SpecsProblem | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const round = useRef(0)
  const putting = useRef(false)

  const load = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.newCode.list', { params: { orgId, projectId } })
      if (mine !== round.current) return
      setView(answer)
      setFailed(null)
    } catch (error) {
      // a list that is shown stays; without one the section says why
      if (mine === round.current) setFailed(specsProblem(error))
    }
  }, [client, orgId, projectId])
  useEffect(() => void load(), [load])
  useProjectEventsOf(orgId, projectId, () => true, () => void load())

  /** An action's answer is newer than a list still on its way. */
  const show = (answer: NewCode, said: NewCodeDone) => {
    round.current++
    setView(answer)
    setDone(said)
    setProblem(null)
    setDialog(null)
  }
  const close = (said: SpecsProblem | null) => {
    setDialog(null)
    if (said?.gone) void load()
  }
  const putBack = async (row: NewCodeFolder) => {
    if (putting.current) return
    putting.current = true
    setBusy(true)
    setProblem(null)
    try {
      show(await client.call('specs.newCode.putBack', { params: { orgId, projectId, folderId: row.id } }), { kind: 'put_back', folder: folderName(t, row) })
    } catch (error) {
      const said = newCodeProblem(error)
      setDone(null)
      setProblem(said)
      if (said.gone) void load()
    } finally {
      putting.current = false
      setBusy(false)
    }
  }

  if (!view) {
    return failed && !failed.silent ? (
      <section aria-labelledby={NEW_CODE_ANCHOR} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`} data-new-code="error">
        <h2 id={NEW_CODE_ANCHOR} className="text-label-lg font-semibold">{t('specs.newCode.title')}</h2>
        <SpecsProblemNotice problem={failed} onRetry={() => void load()} />
      </section>
    ) : null
  }
  const ask = (request: string, from: Element) => void openChatWithSkill({ orgId, projectId, request, source: WRITE_DOCUMENT_SOURCE, from })
  return (
    <>
      <NewCodeView
        view={view}
        rights={{ write: rights.create && writeDocumentFlagsOn(orgId), link: rights.link, leaveOut: rights.leaveOut, notices: rights.notices }}
        orgSlug={orgSlug}
        projectKey={projectKey}
        documents={documents}
        busy={busy}
        done={done}
        problem={problem}
        onWrite={(row, from) => ask(writeDocumentRequest(t, row), from)}
        onStart={from => ask(t('specs.newCode.startRequest'), from)}
        onLink={row => setDialog({ kind: 'link', row })}
        onLeaveOut={row => setDialog({ kind: 'leave_out', row })}
        onPutBack={row => void putBack(row)}
      />
      {dialog?.kind === 'link' && (
        <LinkFolderDialog
          row={dialog.row}
          documents={documents}
          call={(documentId, idempotencyKey) => client.call('specs.newCode.link', { params: { orgId, projectId, folderId: dialog.row.id }, body: { documentId } }, { idempotencyKey })}
          onClose={close}
          onDone={answer => {
            const doc = documents.find(d => d.id === answer.documentId)
            show(answer.newCode, { kind: answer.result, folder: folderName(t, dialog.row), document: { name: doc?.name ?? '', title: doc?.title ?? '' } })
          }}
        />
      )}
      {dialog?.kind === 'leave_out' && (
        <LeaveOutDialog
          row={dialog.row}
          call={reason => client.call('specs.newCode.leaveOut', { params: { orgId, projectId, folderId: dialog.row.id }, body: { reason } })}
          onClose={close}
          onDone={answer => show(answer, { kind: 'left_out', folder: folderName(t, dialog.row) })}
        />
      )}
    </>
  )
}
