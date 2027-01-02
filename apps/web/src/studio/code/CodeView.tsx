/**
 * The files of a project as text (STU-6, docs/agents/code-editor.md): the list of files, the editor of the one that is open, and one save
 * for everything that was changed. The address keeps the file and the line (`?file=&line=`), so that a finding or a step can lead to it.
 *
 * Nobody loses what they wrote: leaving the page asks first, and what is not saved stays in this browser (`code-store.ts`).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../EmptyState'
import { FileCode, Plus } from 'lucide-react'
import { isNoText } from '@nexgile/agent-spec/files'
import type { Undecided } from '@nexgile/agent-spec/merge'
import { STUDIO_PROJECT_LIMITS } from '@nexgile/platform-client'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { statusOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { guardLeaving, navigateShell, useShellSearch, useWayFromHere } from '../../shell/router'
import { useKnownSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS, LINK } from '../changes/parts'
import { useEnoughRoom } from '../enough-room'
import { NoText } from '../files/NoText'
import { useGap, useGroupsOn } from '../gaps'
import type { StudioClient } from '../home-store'
import { useLockEnd } from '../locks/SaveCopy'
import { useKeptBar } from '../kept-bar'
import { studioProjectPath } from '../paths'
import { useNameInTitle } from '../project/title'
import type { ProjectViewProps } from '../project/views'
import { useSystems } from '../ready/systems'
import { lockedOf } from '../studio-errors'
import { CodeStore, textNow, textOf, type CodeSnapshot } from './code-store'
import { DecideFile, DecidePlaces, ToDecideNote } from './Decide'
import { Editor, type EditorHandle, type EditorPlace } from './Editor'
import { EditorTools } from './EditorTools'
import { NO_PLACES } from './editor-places'
import { groupsOf } from './file-groups'
import { FileChoice, FileList } from './FileList'
import type { Found } from './find'
import { FindInFiles } from './FindInFiles'
import { FindingsPanel } from './FindingsPanel'
import { draftKeeper, type DraftKeeper } from './kept-drafts'
import { isFindInFiles, isKey } from './keys'
import { DropFileDialog, NewFileDialog } from './NewFile'
import { KeptDrafts, LINE, Refused, SecretsDialog, WAIT_FOR_CHECK_MS, within } from './notes'
import { secretsToSave, type SecretLine } from './secrets'
import { stepAtLine, workflowIn } from './step-at-line'
import { keepTabMoves, tabMoves } from './tab-moves'
import { useCheck } from './use-check'
import { useHints } from './use-hints'

/** Where words stand in a line, to select them. */
type Words = Pick<Found, 'at' | 'length'>

export default function CodeView({ project, version, files, findings, mayEdit, onReload, client = platform, keeper }: ProjectViewProps & { client?: StudioClient; keeper?: DraftKeeper }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const groupsOn = useGroupsOn(org.orgId)
  const userId = useKnownSession().session?.user.id ?? ''
  const id = useId()
  const first = useRef({ version, files })
  const editor = useRef<EditorHandle>(null)
  const store = useMemo(() => new CodeStore({ client, orgId: org.orgId, projectId: project.id, keeper: keeper ?? draftKeeper({ userId, orgId: org.orgId, projectId: project.id }), flush: () => editor.current?.flush() }, first.current), [client, org.orgId, project.id, userId, keeper])
  const code = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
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
  useNameInTitle(path)
  const mark = groups.flatMap((group) => group.files).find((file) => file.path === path)?.mark ?? null
  const text = useMemo(() => (path === null ? undefined : textNow({ base, changes }, path)), [base, changes, path])
  const hrefOf = useCallback((file: string, line?: number) => studioProjectPath(org.slug, project.id, 'code', { file, line: line === undefined ? null : String(line) }), [org.slug, project.id])

  /** Where the cursor goes as soon as the editor has the file. */
  const wanted = useRef<{ path: string; line?: number; words?: Words } | null>(null)
  const [turn, setTurn] = useState(0)
  const leadOn = useWayFromHere()
  const open = useCallback((file: string, line?: number, words?: Words) => {
    wanted.current = { path: file, line, words }
    setTurn((last) => last + 1)
    leadOn(hrefOf(file, line), { replace: true })
  }, [hrefOf, leadOn])
  const show = useCallback((file: string) => {
    navigateShell(hrefOf(file), { replace: true })
  }, [hrefOf])

  // --- Files that come and go ------------------------------------------------------------------------------------------------------------

  const [asks, setAsks] = useState<'new' | 'drop' | null>(null)
  const find = useRef<HTMLInputElement>(null)
  const makeFile = (file: string, words: string) => {
    store.change(file, words)
    setAsks(null)
    open(file)
  }
  const backButton = useRef<HTMLButtonElement>(null)
  const isDeleting = useRef(false)
  const deleteFile = () => {
    if (mark === 'new') return setAsks('drop')
    isDeleting.current = true
    editor.current?.flush()
    store.change(path!, null)
  }
  useEffect(() => {
    if (!isDeleting.current || mark !== 'deleted') return
    isDeleting.current = false
    backButton.current?.focus()
  }, [mark])
  /** A file that no version has goes away altogether, and the one beside it is opened. */
  const dropFile = () => {
    const all = groups.flatMap((group) => group.files)
    const at = all.findIndex((file) => file.path === path)
    const next = all[at + 1] ?? all[at - 1]
    setAsks(null)
    if (next) open(next.path)
    else navigateShell(studioProjectPath(org.slug, project.id, 'code'), { replace: true })
    store.change(path!, null)
  }

  // --- What two people changed ------------------------------------------------------------------------------------------------------------

  const { toDecide } = code
  const about = path === null ? undefined : toDecide.get(path)
  const panel = useRef<HTMLElement>(null)
  const brought = useRef<HTMLParagraphElement>(null)
  /** Counts how often the page led to a place. */
  const [asked, setAsked] = useState(0)
  /** The file that the focus goes to with it. Null: nothing is left to decide, and the focus goes to what is said about that. */
  const led = useRef<{ file: string | null } | null>(null)
  const toPlace = useCallback((file: string | null) => {
    led.current = { file }
    setAsked((last) => last + 1)
    if (file !== null) show(file)
  }, [show])
  const toFirst = useCallback(() => {
    const files = [...store.getSnapshot().toDecide.keys()].sort()
    toPlace(files[0] ?? null)
  }, [store, toPlace])
  useEffect(() => {
    if (!led.current || (led.current.file !== null && led.current.file !== path)) return
    led.current = null
    const target = panel.current ?? brought.current ?? editor.current
    target?.focus()
  }, [asked, toDecide, path])
  // By itself, because the person asked for something else than this question
  const isAsked = toDecide.size > 0
  useEffect(() => { if (isAsked) toFirst() }, [isAsked, toFirst])
  /** After the last place of a file. */
  const goOn = () => { if (path === null || !store.getSnapshot().toDecide.has(path)) toFirst() }

  // --- Findings --------------------------------------------------------------------------------------------------------------------------

  const { checked, findingsOf, again } = useCheck(code.files, findings)
  const toRepair = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { file, severity } of checked.findings) if (severity === 'error') counts.set(file, (counts.get(file) ?? 0) + 1)
    return counts
  }, [checked.findings])
  const ofFile = useMemo(() => {
    const read = path === null ? undefined : textOf(checked.files, path)
    return read === undefined ? null : { text: read, found: checked.findings.filter(({ file }) => file === path) }
  }, [checked, path])

  const hints = useHints(code.files, path ?? '', groupsOn, useSystems(code.files, useGap('cnx', org.orgId)))

  const lineOfAddress = Number(query.get('line'))
  useEffect(() => {
    if (lineOfAddress > 0) editor.current?.goTo(lineOfAddress)
    // The address that the page was opened with; after that `open` moves the cursor
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store])
  useEffect(() => {
    if (wanted.current === null || wanted.current.path !== path || !editor.current) return
    const { line, words } = wanted.current
    wanted.current = null
    if (line !== undefined) editor.current.goTo(line, words)
    editor.current.focus()
  }, [path, turn])

  // --- Saving ----------------------------------------------------------------------------------------------------------------------------

  const [message, setMessage] = useState('')
  const bar = useRef<HTMLFormElement | null>(null)
  const barRef = useKeptBar(bar)
  const told = useRef<HTMLParagraphElement>(null)
  /** `after` is what the person wanted to do once the version is made. */
  const saveNow = useCallback(async (after?: () => void) => {
    const isSaved = await store.save(message.trim(), { named: true })
    if (isSaved) {
      // what somebody writes about the next one meanwhile stays
      setMessage((now) => (now === message ? '' : now))
      // The bar goes with the last change, and the focus must not go with it: not to the page, and not to `main`, which has it after a second
      // press of a button that waits
      const { activeElement } = document
      if (!activeElement || activeElement.contains(told.current) || bar.current?.contains(activeElement)) told.current?.focus()
    }
    // The page finds out what became of the project, for example that somebody deleted or locked it
    const { refused } = store.getSnapshot()
    if (isSaved || statusOf(refused) === 404 || statusOf(refused) === 403 || lockedOf(refused)) void onReload()
    if (isSaved) after?.()
  }, [store, message, onReload])

  const [secrets, setSecrets] = useState<{ places: SecretLine[]; after?: () => void } | null>(null)
  const [isLooking, setIsLooking] = useState(false)
  const looking = useRef(false)
  /** Asks first when a key or a password is about to be saved. */
  const save = useCallback(async (after?: () => void) => {
    if (looking.current) return
    if (store.getSnapshot().toDecide.size > 0) return toFirst()
    looking.current = true
    setIsLooking(true)
    let places: SecretLine[]
    let looked: CodeSnapshot
    do {
      editor.current?.flush()
      looked = store.getSnapshot()
      places = secretsToSave(looked, looked.changes.size === 0 ? [] : await within(findingsOf(looked.files), WAIT_FOR_CHECK_MS))
      // Written further meanwhile: what is saved is what was looked at
      editor.current?.flush()
    } while (store.getSnapshot().files !== looked.files)
    looking.current = false
    setIsLooking(false)
    if (places.length > 0) setSecrets({ places, after })
    else await saveNow(after)
  }, [store, findingsOf, saveNow, toFirst])
  const isSaving = code.saving || isLooking
  useLockEnd(code.refused, project.locks, () => store.seen())
  const onKeys = useRef<(event: KeyboardEvent) => void>(() => undefined)
  onKeys.current = (event) => {
    const isSave = isKey(event, 's')
    if (!isSave && !isFindInFiles(event)) return
    // Not the dialog of the browser either
    event.preventDefault()
    if (event.target instanceof Element && event.target.closest('dialog')) return
    if (!isSave) find.current?.select()
    else if (mayEdit) void save()
  }
  // Wherever the focus is: after the page is loaded it is nowhere
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => onKeys.current(event)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
  const onText = useCallback((file: string, next: string, places: readonly Undecided[]) => store.change(file, next, places), [store])
  const takeBack = () => {
    const before = path === null ? undefined : textOf(base.files, path)
    if (before === undefined) return
    if (mark === 'deleted') {
      store.change(path!, before)
      return open(path!)
    }
    // a picture has no editor, and it can stand in place of a text
    if (!editor.current || isNoText(before)) return store.change(path!, before)
    editor.current.replace(before)
    editor.current.focus()
  }

  // --- Leaving ---------------------------------------------------------------------------------------------------------------------------

  const [leave, setLeave] = useState<{ go(): void; signsOut: boolean } | null>(null)
  useEffect(() => (isChanged ? guardLeaving((go, signsOut) => setLeave({ go, signsOut })) : undefined), [isChanged])
  const saveAndLeave = async () => {
    await save(leave?.go)
    // Still here: a question is open, or the page says why nothing was saved
    setLeave(null)
  }

  // --- The page --------------------------------------------------------------------------------------------------------------------------

  const [place, setPlace] = useState<EditorPlace>({ line: 1, column: 1, canUndo: false, canRedo: false })
  const [moves, setMoves] = useState(tabMoves)
  const keys = useRef<HTMLInputElement>(null)
  const versionsPath = (from: number, to: number) => studioProjectPath(org.slug, project.id, 'versions', { from: String(from), to: String(to) })
  const { saved } = code
  const workflow = path === null || !base.files.has(path) ? null : workflowIn(path)
  const pictureOf = (step?: string | null) => studioProjectPath(org.slug, project.id, 'picture', { workflow, step })
  const toPicture = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    editor.current?.flush()
    navigateShell(pictureOf(stepAtLine(store.getSnapshot().files, path!, place.line)))
  }
  const newButton = mayEdit && (
    <button type="button" onClick={() => setAsks('new')} className={groups.length === 0 ? `${PRIMARY_BUTTON_CLASS} gap-1.5` : `inline-flex min-h-8 items-center gap-1.5 self-start rounded-lg border border-border bg-raised px-2.5 text-label-sm font-medium text-accent hover:border-accent hover:bg-accent-tint ${FOCUS}`} data-new-file="">
      <Plus aria-hidden="true" className="size-4" />{t('studio.code.newFile.open')}
    </button>
  )
  const inFiles = { ref: find, files: code.files, hrefOf, onOpen: (place: Found) => open(place.file, place.line, place) }
  return (
    <div className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0" data-studio-code={base.version} data-ready="">
      <div role="status" className="min-w-0 empty:sr-only">
        {saved && (
          <p ref={told} tabIndex={-1} className={`${LINE} bg-fill-selected outline-none`} data-code-saved={saved.version}>
            {t(saved.nothingNew ? 'studio.code.savedNothing' : saved.joined ? 'studio.code.savedJoined' : 'studio.code.saved', { version: saved.version })}
          </p>
        )}
        {code.newer !== null && (
          <p className={LINE} data-newer-version={code.newer}>
            <span className="min-w-0 flex-1 basis-72">{t('studio.code.newer', { version: code.newer, base: base.version })}</span>
            <button type="button" onClick={() => void store.bringIn()} disabled={isSaving} className={`${LINK} rounded-sm ${FOCUS}`} data-bring-in="">{t('studio.code.bringIn')}</button>
            <ShellLink href={versionsPath(base.version, code.newer)} className={LINK}>{t('studio.code.compare')}</ShellLink>
          </p>
        )}
        {code.brought && toDecide.size === 0 && (
          <p ref={brought} tabIndex={-1} className={`${LINE} bg-fill-selected outline-none`} data-brought={code.brought.to}>{t('studio.code.brought', { version: code.brought.to })}</p>
        )}
        {mayEdit && !code.keeps && isChanged && <p className={LINE} data-not-kept="">{t('studio.code.notKept')}</p>}
        {!mayEdit && <p className={LINE} data-only-read="">{t('studio.code.onlyRead')}</p>}
      </div>
      {!isChanged && code.kept.length > 0 && (
        <KeptDrafts kept={code.kept} onGoOn={(draft) => void store.goOnWith(draft).then(() => { open(draft.changes[0]![0]) })} onThrowAway={(draft) => { void store.throwAway(draft); editor.current?.focus() }} />
      )}
      <div role="alert" className="min-w-0 empty:hidden">
        {toDecide.size > 0 && <ToDecideNote toDecide={toDecide} onOpen={toPlace} comparePath={code.brought && code.brought.from < code.brought.to ? versionsPath(code.brought.from, code.brought.to) : null} />}
        <Refused code={code} versionsPath={versionsPath(base.version, code.newer ?? base.version)} copy={{ client, project, change: () => { editor.current?.flush(); return store.toSave(message.trim(), { named: true }) } }} onOpen={open} />
      </div>
      {groups.length === 0 && <EmptyState icon={FileCode} data-no-files=""><p className="text-label-lg font-semibold">{t('studio.code.noFiles')}</p>{newButton}</EmptyState>}
      {groups.length > 0 && (
        <div className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0 min-[50rem]:flex-row">
          {hasRoom
            ? (
                <div className="flex min-h-0 w-64 shrink-0 flex-col gap-2.5 border-e border-border bg-sunken p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-label-lg font-semibold">{t('studio.code.files')}</h2>
                    {newButton}
                  </div>
                  <FindInFiles {...inFiles}><FileList groups={groups} toRepair={toRepair} toDecide={toDecide} open={path} hrefOf={hrefOf} onOpen={show} /></FindInFiles>
                </div>
              )
            : (
                <div className="flex min-w-0 flex-col gap-2 border-b border-border bg-navigator px-3 py-2">
                  <FileChoice groups={groups} toRepair={toRepair} toDecide={toDecide} open={path} onOpen={show} />
                  {newButton}
                  <FindInFiles {...inFiles} />
                </div>
              )}
          <section aria-labelledby={`${id}-file`} className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0">
            <header className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-background px-3 py-1.5 sm:px-4">
              <h2 id={`${id}-file`} tabIndex={-1} dir="ltr" className="min-w-0 flex-1 basis-48 font-mono text-label-sm font-medium outline-none wrap-anywhere">{path}</h2>
              {mark && <span className="text-label-sm text-secondary" data-file-mark={mark}>{t(`studio.code.mark.${mark}`)}</span>}
              {mark && mark !== 'new' && mayEdit && <button ref={backButton} type="button" onClick={takeBack} aria-describedby={mark === 'deleted' ? `${id}-deleted` : undefined} disabled={isSaving} className={`${LINK} rounded-sm ${FOCUS}`} data-take-back="">{t('studio.code.takeBack')}</button>}
              {mayEdit && text !== undefined && <button type="button" onClick={deleteFile} disabled={isSaving} className={`${LINK} rounded-sm ${FOCUS}`} data-delete-file="">{t('studio.code.drop.open')}</button>}
              {workflow !== null && <ShellLink href={pictureOf()} onClick={toPicture} className={LINK} data-show-in-picture="">{t('studio.code.showInPicture')}</ShellLink>}
            </header>
            {mayEdit && about?.kind === 'file' && <DecideFile ref={panel} deleted={about.theirs === null ? 'they' : code.changes.get(path!) === null ? 'i' : null} onDecide={(takeTheirs) => { store.decide(path!, takeTheirs); goOn() }} />}
            {mayEdit && about?.kind === 'places' && text !== undefined && (
              <DecidePlaces ref={panel} key={path} places={about.places} text={text} onShow={(line) => editor.current?.goTo(line)} onDecide={(index, takeTheirs) => { editor.current?.decide(index, takeTheirs); goOn() }} />
            )}
            {text === undefined
              ? <p id={`${id}-deleted`} className="p-4 text-label text-secondary" data-no-file="">{t(mark === 'deleted' ? 'studio.code.isDeleted' : 'studio.code.notHere', { file: path, version: base.version })}</p>
              : isNoText(text)
              ? <NoText key={path} path={path!} words={text} {...(mayEdit && !isSaving && { onReplace: (words: string) => store.change(path!, words) })} />
              : (
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col max-[49.99rem]:h-[70dvh] max-[49.99rem]:flex-none">
                    <Editor
                      ref={editor} path={path!} text={text} places={about?.kind === 'places' ? about.places : NO_PLACES} readOnly={!mayEdit} label={t('studio.code.textOf', { file: path })} describedBy={`${id}-keys`} findings={ofFile} hints={hints} tabMovesOn={moves}
                      onText={onText} onLeave={() => keys.current?.focus()} onPlace={setPlace}
                    />
                    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-navigator px-3 py-1 text-label-sm text-secondary sm:px-4">
                      <span className="tabular-nums" data-code-place="">{t('studio.code.place', { line: place.line, column: place.column })}</span>
                      <label className="flex items-center gap-1.5">
                        <input ref={keys} type="checkbox" checked={moves} onChange={(event) => { setMoves(event.target.checked); keepTabMoves(event.target.checked) }} className="size-4 accent-[var(--accent-solid)]" data-tab-moves="" />
                        {t('studio.code.tabMoves')}
                      </label>
                      {/* Behind the box, which Escape goes to: from there one Shift+Tab leads back into the text */}
                      <EditorTools place={place} mayEdit={mayEdit} onPress={(command) => editor.current?.press(command)} />
                      <span id={`${id}-keys`} className="pointer-coarse:hidden">{t(mayEdit ? 'studio.code.hints.keys' : 'studio.code.hints.keysToRead')} {t('studio.code.escape')}</span>
                    </div>
                  </div>
                )}
          </section>
        </div>
      )}
      {groups.length > 0 && <FindingsPanel checked={checked} isChecking={checked.files !== code.files} path={path} line={place.line} onOpen={open} onAgain={again} />}
      {isChanged && mayEdit && (
        <form ref={barRef} data-kept-bar="" onSubmit={(event: FormEvent) => { event.preventDefault(); void save() }} aria-label={t('studio.code.saveBar')} className="kept-bar sticky bottom-0 z-[var(--z-sticky)] flex min-w-0 flex-wrap items-end gap-x-3 gap-y-2 border-t border-border bg-background px-3 py-2 sm:px-4" data-save-bar={changes.size}>
          <p role="status" className="self-center text-label-sm font-medium">{t('studio.code.unsaved', { count: changes.size })}</p>
          <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1 min-[50rem]:flex-row min-[50rem]:items-center min-[50rem]:gap-2">
            <label htmlFor={`${id}-message`} className="shrink-0 text-label-sm text-secondary">{t('studio.code.message')}</label>
            <input id={`${id}-message`} dir="auto" value={message} maxLength={STUDIO_PROJECT_LIMITS.message} onChange={(event) => setMessage(event.target.value)} autoComplete="off" className={`h-8 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm ${FOCUS}`} />
          </div>
          <PrimaryButton type="submit" disabled={isSaving} data-save-code="">{t(isSaving ? 'studio.code.saving' : 'studio.code.save')}</PrimaryButton>
        </form>
      )}
      {leave && (
        <SettingsDialog
          name="leave-code" title={t('studio.code.leave.title')} busy={isSaving} onClose={() => setLeave(null)} onSubmit={() => void saveAndLeave()}
          description={<p>{t(leave.signsOut ? 'studio.code.leave.signsOut' : code.keeps ? 'studio.code.leave.about' : 'studio.code.leave.notKept', { count: changes.size })}</p>}
          actions={
            <>
              <SecondaryButton onClick={() => setLeave(null)} disabled={isSaving}>{t('studio.code.leave.stay')}</SecondaryButton>
              <SecondaryButton onClick={leave.go} disabled={isSaving}>{t('studio.code.leave.go')}</SecondaryButton>
              <PrimaryButton type="submit" disabled={isSaving}>{t(isSaving ? 'studio.code.saving' : 'studio.code.leave.save')}</PrimaryButton>
            </>
          }
        />
      )}
      {asks === 'new' && <NewFileDialog files={code.files} like={path} groupsOn={groupsOn} onClose={() => setAsks(null)} onMake={makeFile} />}
      {asks === 'drop' && path !== null && <DropFileDialog path={path} onClose={() => setAsks(null)} onDrop={dropFile} />}
      {secrets && !leave && (
        <SecretsDialog
          places={secrets.places} isSaving={isSaving} onClose={() => setSecrets(null)}
          onShow={() => { setSecrets(null); open(secrets.places[0]!.file, secrets.places[0]!.line) }}
          onSave={() => void saveNow(secrets.after).then(() => setSecrets(null))}
        />
      )}
    </div>
  )
}
