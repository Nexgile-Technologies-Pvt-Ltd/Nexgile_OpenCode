/**
 * The files of a project as text (STU-6, docs/agents/code-editor.md): the list of files, the editor of the one that is open, and one save
 * for everything that was changed. The address keeps the file and the line (`?file=&line=`), so that a finding or a step can lead to it.
 *
 * Nobody loses what they wrote: leaving the page asks first, and what is not saved stays in this browser (`code-store.ts`).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_PROJECT_LIMITS } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { reasonOf, statusOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { guardLeaving, navigateShell, useShellSearch } from '../../shell/router'
import { useKnownSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { useEnoughRoom } from '../canvas/use-enough-room'
import { FOCUS, LINK } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { studioProjectPath } from '../paths'
import type { ProjectViewProps } from '../project/views'
import { studioProblem } from '../studio-errors'
import { CodeStore, textOf, type CodeSnapshot } from './code-store'
import { Editor, type EditorHandle } from './Editor'
import { groupsOf } from './file-groups'
import { FileChoice, FileList } from './FileList'
import { draftKeeper, type DraftKeeper, type KeptDraft } from './kept-drafts'

/** Tab moves on instead of indenting: a choice of the person for this browser. */
const TAB_KEY = 'nexgile.studio.codeTabMovesOn'
function tabMoves(): boolean {
  try {
    return window.localStorage.getItem(TAB_KEY) === 'yes'
  } catch {
    return false
  }
}
function keepTabMoves(moves: boolean): void {
  try {
    window.localStorage.setItem(TAB_KEY, moves ? 'yes' : 'no')
  } catch {
    // A browser that keeps nothing: the choice holds until the page is left
  }
}

const LINE = 'flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-3 py-2 text-label-sm sm:px-4'

/** What was not saved in an earlier visit. */
function KeptDrafts({ kept, onGoOn, onThrowAway }: { kept: readonly KeptDraft[]; onGoOn(draft: KeptDraft): void; onThrowAway(draft: KeptDraft): void }) {
  const { t } = useTranslation()
  return kept.map((draft) => (
    <div key={draft.id} className={`${LINE} bg-fill-selected`} data-kept-draft={draft.id}>
      <p className="min-w-0 flex-1 basis-72 wrap-anywhere">{t('studio.code.kept.about', { count: draft.changes.length, time: formatDateTime(new Date(draft.at).toISOString()), version: draft.base })}</p>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton onClick={() => onGoOn(draft)}>{t('studio.code.kept.goOn')}</PrimaryButton>
        <SecondaryButton onClick={() => onThrowAway(draft)}>{t('studio.code.kept.throwAway')}</SecondaryButton>
      </div>
    </div>
  ))
}

/** Why the last save made no version. */
function Refused({ code, versionsPath, onOpen }: { code: CodeSnapshot; versionsPath: string; onOpen(path: string, line?: number): void }) {
  const { t } = useTranslation()
  if (code.unreadable.length > 0) {
    return (
      <div className={`${LINE} flex-col items-stretch`} data-unreadable={code.unreadable.length}>
        <p className="font-medium text-destructive">{t('studio.code.unreadable', { count: code.unreadable.length })}</p>
        <ul role="list" className="flex min-w-0 flex-col gap-1">
          {code.unreadable.map(({ file, line, message }) => (
            <li key={file} className="min-w-0 wrap-anywhere">
              <button type="button" onClick={() => onOpen(file, line)} className={`max-w-full rounded-sm text-start font-mono text-accent underline-offset-2 hover:underline ${FOCUS}`}>{line === undefined ? file : t('studio.canvas.place', { file, line })}</button>
              {' '}<span dir="auto">{message}</span>
            </li>
          ))}
        </ul>
      </div>
    )
  }
  if (code.refused === null) return null
  if (reasonOf(code.refused) === 'same_place_changed') {
    return (
      <div className={LINE} data-code-conflict="">
        <p className="min-w-0 flex-1 basis-72 font-medium text-destructive">{t('studio.code.conflict')}</p>
        <ShellLink href={versionsPath} className={LINK}>{t('studio.code.compare')}</ShellLink>
      </div>
    )
  }
  const problem = studioProblem(code.refused)
  return problem.silent ? null : <div className={LINE} data-studio-problem={problem.key}><RequestError problem={problem} /></div>
}

export default function CodeView({ project, version, files, mayEdit, onReload, client = platform, keeper }: ProjectViewProps & { client?: StudioClient; keeper?: DraftKeeper }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const userId = useKnownSession().session?.user.id ?? ''
  const id = useId()
  const first = useRef({ version, files })
  const store = useMemo(() => new CodeStore({ client, orgId: org.orgId, projectId: project.id, keeper: keeper ?? draftKeeper({ userId, orgId: org.orgId, projectId: project.id }) }, first.current), [client, org.orgId, project.id, userId, keeper])
  const code = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const editor = useRef<EditorHandle>(null)
  const hasRoom = useEnoughRoom()

  useEffect(() => {
    if (mayEdit) void store.open()
    return () => store.close()
  }, [store, mayEdit])
  useEffect(() => store.follow({ version, files }), [store, version, files])
  const isChanged = code.changes.size > 0
  // The tab may be gone a moment after it is out of sight, and what happens after the question of the browser is too late
  useEffect(() => {
    if (!isChanged) return
    const keep = () => {
      editor.current?.flush()
      store.keepNow()
    }
    window.addEventListener('beforeunload', keep)
    window.addEventListener('pagehide', keep)
    document.addEventListener('visibilitychange', keep)
    return () => {
      window.removeEventListener('beforeunload', keep)
      window.removeEventListener('pagehide', keep)
      document.removeEventListener('visibilitychange', keep)
    }
  }, [store, isChanged])

  // --- The file that is open -------------------------------------------------------------------------------------------------------------

  const query = new URLSearchParams(useShellSearch())
  const { base, changes } = code
  const groups = useMemo(() => groupsOf(base.files, changes), [base.files, changes])
  const path = query.get('file') ?? groups[0]?.files[0]?.path ?? null
  const mark = groups.flatMap((group) => group.files).find((file) => file.path === path)?.mark ?? null
  const text = useMemo(() => (path === null ? undefined : textOf(code.files, path)), [code.files, path])
  const hrefOf = useCallback((file: string, line?: number) => studioProjectPath(org.slug, project.id, 'code', { file, line: line === undefined ? null : String(line) }), [org.slug, project.id])

  /** Where the cursor goes as soon as the editor has the file. */
  const wanted = useRef<{ path: string; line?: number } | null>(null)
  const [turn, setTurn] = useState(0)
  const open = useCallback((file: string, line?: number) => {
    wanted.current = { path: file, line }
    setTurn((last) => last + 1)
    navigateShell(hrefOf(file, line), { replace: true })
  }, [hrefOf])
  const show = useCallback((file: string) => {
    navigateShell(hrefOf(file), { replace: true })
  }, [hrefOf])
  const lineOfAddress = Number(query.get('line'))
  useEffect(() => {
    if (lineOfAddress > 0) editor.current?.goTo(lineOfAddress)
    // The address that the page was opened with; after that `open` moves the cursor
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store])
  useEffect(() => {
    if (wanted.current === null || wanted.current.path !== path || !editor.current) return
    const { line } = wanted.current
    wanted.current = null
    if (line !== undefined) editor.current.goTo(line)
    editor.current.focus()
  }, [path, turn])

  // --- Saving ----------------------------------------------------------------------------------------------------------------------------

  const [message, setMessage] = useState('')
  const bar = useRef<HTMLFormElement>(null)
  const told = useRef<HTMLParagraphElement>(null)
  const save = useCallback(async (): Promise<boolean> => {
    editor.current?.flush()
    const isOnBar = bar.current?.contains(document.activeElement) ?? false
    const isSaved = await store.save(message.trim())
    if (isSaved) {
      setMessage('')
      // The bar goes with the last change, and the focus must not go with it
      if (isOnBar) told.current?.focus()
    }
    // The page finds out what became of the project, for example that somebody deleted it
    const status = statusOf(store.getSnapshot().refused)
    if (isSaved || status === 404 || status === 403) void onReload()
    return isSaved
  }, [store, message, onReload])
  const onKeyDown = (event: KeyboardEvent) => {
    // The second one is the same key on a keyboard with other letters
    const isSave = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && (event.key.toLowerCase() === 's' || (event.code === 'KeyS' && event.key > '\x7f'))
    if (!isSave) return
    event.preventDefault()
    if (mayEdit) void save()
  }
  const onText = useCallback((file: string, next: string) => store.change(file, next), [store])
  const takeBack = () => {
    const before = path === null ? undefined : textOf(base.files, path)
    if (before === undefined) return
    if (mark === 'deleted') store.change(path!, before)
    else editor.current?.replace(before)
    editor.current?.focus()
  }

  // --- Leaving ---------------------------------------------------------------------------------------------------------------------------

  const [leave, setLeave] = useState<{ go(): void; signsOut: boolean } | null>(null)
  useEffect(() => (isChanged ? guardLeaving((go, signsOut) => setLeave({ go, signsOut })) : undefined), [isChanged])
  const saveAndLeave = async () => {
    if (await save()) leave?.go()
    else setLeave(null)
  }

  // --- The page --------------------------------------------------------------------------------------------------------------------------

  const [place, setPlace] = useState({ line: 1, column: 1 })
  const [moves, setMoves] = useState(tabMoves)
  const keys = useRef<HTMLInputElement>(null)
  const versionsPath = (from: number, to: number) => studioProjectPath(org.slug, project.id, 'versions', { from: String(from), to: String(to) })
  const { saved } = code
  return (
    <div className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0" onKeyDown={onKeyDown} data-studio-code={base.version} data-ready="">
      <div role="status" className="min-w-0 empty:hidden">
        {saved && (
          <p ref={told} tabIndex={-1} className={`${LINE} bg-fill-selected outline-none`} data-code-saved={saved.version}>
            {t(saved.nothingNew ? 'studio.code.savedNothing' : saved.joined ? 'studio.code.savedJoined' : 'studio.code.saved', { version: saved.version })}
          </p>
        )}
        {code.newer !== null && (
          <p className={LINE} data-newer-version={code.newer}>
            <span className="min-w-0 flex-1 basis-72">{t('studio.code.newer', { version: code.newer, base: base.version })}</span>
            <ShellLink href={versionsPath(base.version, code.newer)} className={LINK}>{t('studio.code.compare')}</ShellLink>
          </p>
        )}
        {mayEdit && !code.keeps && isChanged && <p className={LINE} data-not-kept="">{t('studio.code.notKept')}</p>}
        {!mayEdit && <p className={LINE} data-only-read="">{t('studio.code.onlyRead')}</p>}
      </div>
      {!isChanged && code.kept.length > 0 && (
        <KeptDrafts kept={code.kept} onGoOn={(draft) => void store.goOnWith(draft).then(() => { open(draft.changes[0]![0]) })} onThrowAway={(draft) => { void store.throwAway(draft); editor.current?.focus() }} />
      )}
      <div role="alert" className="min-w-0 empty:hidden">
        <Refused code={code} versionsPath={versionsPath(base.version, code.newer ?? base.version)} onOpen={open} />
      </div>
      {groups.length === 0 && <p className="px-4 py-12 text-center text-label text-secondary" data-no-files="">{t('studio.code.noFiles')}</p>}
      {groups.length > 0 && (
        <div className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0 min-[50rem]:flex-row">
          {hasRoom ? <FileList groups={groups} open={path} hrefOf={hrefOf} onOpen={show} /> : <FileChoice groups={groups} open={path} onOpen={show} />}
          <section aria-labelledby={`${id}-file`} className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0">
            <header className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-background px-3 py-1.5 sm:px-4">
              <h2 id={`${id}-file`} dir="ltr" className="min-w-0 flex-1 font-mono text-label-sm font-medium wrap-anywhere">{path}</h2>
              {mark && <span className="text-label-sm text-secondary" data-file-mark={mark}>{t(`studio.code.mark.${mark}`)}</span>}
              {mark && mark !== 'new' && mayEdit && <button type="button" onClick={takeBack} disabled={code.saving} className={`${LINK} rounded-sm ${FOCUS}`} data-take-back="">{t('studio.code.takeBack')}</button>}
            </header>
            {text === undefined
              ? <p className="p-4 text-label text-secondary" data-no-file="">{t(mark === 'deleted' ? 'studio.code.isDeleted' : 'studio.code.notHere', { file: path, version: base.version })}</p>
              : (
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col max-[49.99rem]:h-[70dvh] max-[49.99rem]:flex-none">
                    <Editor
                      ref={editor} path={path!} text={text} readOnly={!mayEdit} label={t('studio.code.textOf', { file: path })} describedBy={`${id}-keys`} tabMovesOn={moves}
                      onText={onText} onLeave={() => keys.current?.focus()} onPlace={setPlace}
                    />
                    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-navigator px-3 py-1 text-label-sm text-secondary sm:px-4">
                      <span className="tabular-nums" data-code-place="">{t('studio.code.place', place)}</span>
                      <label className="flex items-center gap-1.5">
                        <input ref={keys} type="checkbox" checked={moves} onChange={(event) => { setMoves(event.target.checked); keepTabMoves(event.target.checked) }} className="size-4 accent-[var(--accent-solid)]" data-tab-moves="" />
                        {t('studio.code.tabMoves')}
                      </label>
                      <span id={`${id}-keys`}>{t('studio.code.escape')}</span>
                    </div>
                  </div>
                )}
          </section>
        </div>
      )}
      {isChanged && mayEdit && (
        <form ref={bar} onSubmit={(event: FormEvent) => { event.preventDefault(); void save() }} aria-label={t('studio.code.saveBar')} className="sticky bottom-0 z-[var(--z-sticky)] flex min-w-0 flex-wrap items-end gap-x-3 gap-y-2 border-t border-border bg-background px-3 py-2 sm:px-4" data-save-bar={changes.size}>
          <p role="status" className="self-center text-label-sm font-medium">{t('studio.code.unsaved', { count: changes.size })}</p>
          <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1 min-[50rem]:flex-row min-[50rem]:items-center min-[50rem]:gap-2">
            <label htmlFor={`${id}-message`} className="shrink-0 text-label-sm text-secondary">{t('studio.code.message')}</label>
            <input id={`${id}-message`} dir="auto" value={message} maxLength={STUDIO_PROJECT_LIMITS.message} onChange={(event) => setMessage(event.target.value)} autoComplete="off" className={`h-8 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm ${FOCUS}`} />
          </div>
          <PrimaryButton type="submit" disabled={code.saving} data-save-code="">{t(code.saving ? 'studio.code.saving' : 'studio.code.save')}</PrimaryButton>
        </form>
      )}
      {leave && (
        <SettingsDialog
          name="leave-code" title={t('studio.code.leave.title')} busy={code.saving} onClose={() => setLeave(null)} onSubmit={() => void saveAndLeave()}
          description={<p>{t(leave.signsOut ? 'studio.code.leave.signsOut' : code.keeps ? 'studio.code.leave.about' : 'studio.code.leave.notKept', { count: changes.size })}</p>}
          actions={
            <>
              <SecondaryButton onClick={() => setLeave(null)} disabled={code.saving}>{t('studio.code.leave.stay')}</SecondaryButton>
              <SecondaryButton onClick={leave.go} disabled={code.saving}>{t('studio.code.leave.go')}</SecondaryButton>
              <PrimaryButton type="submit" disabled={code.saving}>{t(code.saving ? 'studio.code.saving' : 'studio.code.leave.save')}</PrimaryButton>
            </>
          }
        />
      )}
    </div>
  )
}
