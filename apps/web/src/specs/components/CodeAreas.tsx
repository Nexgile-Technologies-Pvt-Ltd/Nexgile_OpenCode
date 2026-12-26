/**
 * **Folders to index first** on the Repositories tab of a project's settings (RPO-6). A workspace has room for the code
 * index of some 40,000 files and more, by its size; of a larger repository it takes these folders first, in this order,
 * then the files nearest the root. For each connected repository: how much of it is indexed, the list, the folders it
 * could start with (those the documents link to, those that changed most) and a field for any other folder. The list is
 * arranged here and saved as a whole, because every save makes the workspaces index anew.
 *
 * When somebody saved another list meanwhile nothing is overwritten: theirs is shown beside the person's own, which
 * stays until it is saved again or discarded. A repository whose files all have room says so and asks for nothing.
 *
 * Folder names come from the repository: they are React text, never HTML.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { CODE_AREA_LIMITS, CODE_RULE_LIMITS, type CodeArea, type CodeAreas, type ProposedCodeArea, type SpecProjectRepository } from '@nexgile/platform-client'
import { LOCKED, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { hostNameKey } from '../../shell/git-host-name'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { CODE_AREAS_ANCHOR } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { FOLDERS_ERROR_KEYS, RETRYABLE } from './CodeFolders'
import { areaProblem, couldBeFolder, folderText, holderOf, indexText, isStale, moved, needsAreas, overRoom, reasonText, sameFolders, typedFolder, withFolders, type AreaText } from './code-areas-model'
import { SkeletonRows, SpecsProblemNotice } from './parts'
import { PROJECT_SETTINGS_SECTION } from './ProjectSettingsParts'

const ICON_BUTTON = '!px-2 min-h-9 min-w-9 justify-center'

const useSay = () => {
  const { t } = useTranslation()
  return (text: AreaText | null) => (text ? t(text.key, text.values) : null)
}

export interface AreaRowsProps {
  view: CodeAreas
  /** The list as it is arranged now. */
  draft: readonly string[]
  busy: boolean
  onMove(folder: string, by: -1 | 1): void
  onRemove(folder: string): void
  onAdd(folders: readonly string[]): void
}

/** The list and the proposal of one repository. */
export function AreaRows({ view, draft, busy, onMove, onRemove, onAdd }: AreaRowsProps) {
  const { t } = useTranslation()
  const say = useSay()
  const id = useId()
  const known = new Map<string, CodeArea | ProposedCodeArea>([...view.proposed, ...view.areas].map(a => [a.path, a]))
  const proposed = view.proposed.filter(p => !draft.includes(p.path))
  const full = draft.length >= CODE_AREA_LIMITS.areas
  const tooMuch = overRoom(draft, folder => known.get(folder)?.files, view)
  return (
    <>
      {draft.length === 0
        ? <p className="text-label-sm text-foreground/70" data-code-areas-empty="">{t('specs.codeAreas.none')}</p>
        : (
          <ol aria-label={t('specs.codeAreas.listLabel')} className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">
            {draft.map((folder, i) => {
              const text = say(folderText(known.get(folder), view, holderOf(draft, i)))
              return (
                <li key={folder} className="flex min-w-0 flex-col gap-2 p-3 @lg:flex-row @lg:items-center @lg:justify-between" data-code-area={folder}>
                  <div className="flex min-w-0 gap-2 text-label-sm">
                    <span aria-hidden="true" className="shrink-0 tabular-nums text-foreground/70">{i + 1}.</span>
                    <div className="min-w-0">
                      <p className="break-all font-mono font-medium">{folder}</p>
                      {text && <p className="text-foreground/70" data-code-area-files="">{text}</p>}
                    </div>
                  </div>
                  {view.enabled && (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <SecondaryButton className={ICON_BUTTON} disabled={busy || i === 0} onClick={() => onMove(folder, -1)} aria-label={t('specs.codeAreas.up', { folder })} title={t('specs.codeAreas.up', { folder })} data-code-area-up="">
                        <ArrowUp aria-hidden="true" className="size-4" />
                      </SecondaryButton>
                      <SecondaryButton className={ICON_BUTTON} disabled={busy || i === draft.length - 1} onClick={() => onMove(folder, 1)} aria-label={t('specs.codeAreas.down', { folder })} title={t('specs.codeAreas.down', { folder })} data-code-area-down="">
                        <ArrowDown aria-hidden="true" className="size-4" />
                      </SecondaryButton>
                      <SecondaryButton className={ICON_BUTTON} disabled={busy} onClick={() => onRemove(folder)} aria-label={t('specs.codeAreas.removeOf', { folder })} title={t('specs.codeAreas.removeOf', { folder })} data-code-area-remove="">
                        <X aria-hidden="true" className="size-4" />
                      </SecondaryButton>
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      {tooMuch && <p className="text-label-sm" data-code-areas-over="">{say(tooMuch)}</p>}
      {view.enabled && proposed.length > 0 && (
        <div className="flex min-w-0 flex-col gap-2" data-code-areas-proposed={proposed.length}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h5 id={`${id}-proposed`} className="text-label-sm font-medium">{t('specs.codeAreas.proposed')}</h5>
            {proposed.length > 1 && <SecondaryButton disabled={busy || full} onClick={() => onAdd(proposed.map(p => p.path))} data-code-areas-add-all="">{t('specs.codeAreas.addAll')}</SecondaryButton>}
          </div>
          <ul aria-labelledby={`${id}-proposed`} className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-dashed border-border">
            {proposed.map(p => (
              <li key={p.path} className="flex min-w-0 flex-wrap items-center justify-between gap-2 p-3 text-label-sm" data-code-area-proposed={p.path}>
                <div className="min-w-0">
                  <p className="break-all font-mono">{p.path}</p>
                  <p className="text-foreground/70">{say(reasonText(p))}</p>
                </div>
                <SecondaryButton className="gap-1.5" disabled={busy || full} onClick={() => onAdd([p.path])} aria-label={t('specs.codeAreas.addOf', { folder: p.path })} data-code-area-add="">
                  <Plus aria-hidden="true" className="size-4" />
                  {t('specs.codeAreas.add')}
                </SecondaryButton>
              </li>
            ))}
          </ul>
        </div>
      )}
      {full && view.enabled && <p className="text-label-sm text-foreground/70" data-code-areas-full="">{t('specs.codeAreas.full', { max: CODE_AREA_LIMITS.areas })}</p>}
    </>
  )
}

type State = { status: 'loading' } | { status: 'ready'; view: CodeAreas } | { status: 'error'; error: unknown }

/** What takes the focus once the list is drawn again: a button of a folder's row, the field, or the outcome. */
type Focus = { folder: string; by: -1 | 1 } | 'field' | 'notice' | null

function RepositoryAreas({ orgId, projectId, repository, client, openFirst }: { orgId: string; projectId: string; repository: SpecProjectRepository; client: Pick<SpecsClient, 'call'>; openFirst: boolean }) {
  const { t } = useTranslation()
  const say = useSay()
  const id = useId()
  const [state, setState] = useState<State>({ status: 'loading' })
  /** Hidden, the arranged list stays: nobody loses changes by looking away. */
  const [open, setOpen] = useState(openFirst)
  /** The arranged list while it differs from the saved one. */
  const [draft, setDraft] = useState<readonly string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [typed, setTyped] = useState('')
  const [typedError, setTypedError] = useState<string | null>(null)
  const [said, setSaid] = useState('')
  const round = useRef(0)
  const saving = useRef(false)
  const focus = useRef<Focus>(null)
  const box = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const noticeRef = useRef<HTMLDivElement>(null)
  const params = { orgId, projectId, repositoryId: repository.id }

  const load = useCallback(async () => {
    const mine = ++round.current
    setState({ status: 'loading' })
    try {
      const view = await client.call('specs.codeAreas.get', { params: { orgId, projectId, repositoryId: repository.id } })
      if (mine === round.current) setState({ status: 'ready', view })
    } catch (error) {
      if (mine === round.current) setState({ status: 'error', error })
    }
  }, [client, orgId, projectId, repository.id])
  useEffect(() => {
    if (openFirst) void load()
    return () => {
      round.current += 1
    }
  }, [load, openFirst])

  const view = state.status === 'ready' ? state.view : null
  const saved = view?.areas.map(a => a.path) ?? []
  const folders = draft ?? saved
  const dirty = draft !== null && !sameFolders(draft, saved)

  // a button that was pressed moves with its row or goes with it: the focus follows once the list is drawn
  useEffect(() => {
    const next = focus.current
    focus.current = null
    if (next === null) return
    if (next === 'field') return field.current?.focus()
    if (next === 'notice') return noticeRef.current?.focus()
    const row = [...(box.current?.querySelectorAll<HTMLElement>('[data-code-area]') ?? [])].find(el => el.dataset.codeArea === next.folder)
    const [up, down] = [row?.querySelector<HTMLButtonElement>('[data-code-area-up]'), row?.querySelector<HTMLButtonElement>('[data-code-area-down]')]
    const wanted = next.by < 0 ? [up, down] : [down, up]
    wanted.find(b => b && !b.matches(LOCKED))?.focus()
  })

  function arrange(next: readonly string[], after: Focus, words: string) {
    focus.current = after
    setDraft(sameFolders(next, saved) ? null : next)
    setSaid(words)
    setNotice(null)
    setProblem(null)
  }
  const add = (more: readonly string[]) => {
    const next = withFolders(folders, more)
    arrange(next, 'field', t('specs.codeAreas.added', { count: next.length - folders.length, folders: next.length - folders.length, folder: more[0] ?? '' }))
  }
  function move(folder: string, by: -1 | 1) {
    const next = moved(folders, folder, by)
    arrange(next, { folder, by }, t('specs.codeAreas.movedTo', { folder, place: next.indexOf(folder) + 1, count: next.length }))
  }
  function submitTyped(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const folder = typedFolder(typed)
    if (!couldBeFolder(folder)) return setTypedError('specs.codeAreas.error.invalid')
    if (folders.includes(folder)) return setTypedError('specs.codeAreas.error.already')
    add([folder])
    setTyped('')
  }

  async function save() {
    if (saving.current || !view) return
    saving.current = true
    setBusy(true)
    setProblem(null)
    setNotice(null)
    const mine = ++round.current
    try {
      const next = await client.call('specs.codeAreas.set', { params, body: { folders: [...folders], previous: saved } })
      if (mine !== round.current) return
      setState({ status: 'ready', view: next })
      setDraft(null)
      focus.current = 'notice'
      setNotice({ tone: 'info', text: t(next.areas.length > 0 ? 'specs.codeAreas.saved' : 'specs.codeAreas.savedNone') })
    } catch (error) {
      if (mine !== round.current) return
      focus.current = 'notice'
      if (!isStale(error)) return setProblem(areaProblem(error))
      // what they saved is shown; the person's own list stays for another save
      try {
        const theirs = await client.call('specs.codeAreas.get', { params })
        if (mine !== round.current) return
        const list = theirs.areas.map(a => a.path)
        setState({ status: 'ready', view: theirs })
        setDraft(sameFolders(folders, list) ? null : folders)
        focus.current = 'notice'
        setNotice({ tone: 'error', text: t(list.length > 0 ? 'specs.codeAreas.stale' : 'specs.codeAreas.staleNone', { folders: list.join(', ') }) })
      } catch (again) {
        if (mine === round.current) setProblem(specsProblem(again))
      }
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  const needed = view !== null && (needsAreas(view) || folders.length > 0)
  return (
    <section aria-labelledby={`${id}-name`} className="flex min-w-0 flex-col gap-3" data-code-areas-of={repository.fullName}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={`${id}-name`} className="min-w-0 break-all font-mono text-label-sm font-medium">{repository.fullName}</h4>
        {!openFirst && (
          <SecondaryButton
            aria-expanded={open}
            aria-controls={open ? `${id}-areas` : undefined}
            aria-label={t(open ? 'specs.codeAreas.hideOf' : 'specs.codeAreas.showOf', { name: repository.fullName })}
            onClick={() => {
              setOpen(!open)
              if (open || dirty || busy) return
              setNotice(null)
              setProblem(null)
              void load()
            }}
            data-code-areas-toggle=""
          >
            {t(open ? 'specs.codeFolders.hide' : 'specs.codeFolders.show')}
          </SecondaryButton>
        )}
      </div>
      {open && (
        <div id={`${id}-areas`} ref={box} className="flex min-w-0 flex-col gap-3">
          {state.status === 'loading' && <SkeletonRows rows={2} label={t('specs.codeAreas.loading')} />}
          {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load()} />}
          {view && (
            <>
              {!view.enabled && <Notice tone="info">{t('specs.codeAreas.off')}</Notice>}
              {view.error && (
                <div className="flex flex-col items-start gap-2" data-code-areas-error={view.error}>
                  <p className="text-label-sm">{t(FOLDERS_ERROR_KEYS[view.error], { host: t(hostNameKey(view.provider)) })}</p>
                  {RETRYABLE.has(view.error) && <SecondaryButton disabled={dirty || busy} onClick={() => void load()}>{t('specs.project.retry')}</SecondaryButton>}
                </div>
              )}
              {(view.error === null || view.index !== null) && <p className="text-label-sm" data-code-areas-index="">{say(indexText(view))}</p>}
              <div ref={noticeRef} tabIndex={-1} className="outline-none empty:hidden" data-code-areas-notice="">
                {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
                <SpecsProblemNotice problem={problem} />
              </div>
              {needed && (
                <>
                  <AreaRows view={view} draft={folders} busy={busy} onMove={move} onRemove={folder => arrange(folders.filter(f => f !== folder), 'field', t('specs.codeAreas.removed', { folder }))} onAdd={add} />
                  {view.enabled && (
                    <>
                      <form noValidate onSubmit={submitTyped} className="flex min-w-0 flex-col gap-1.5" data-code-areas-form="">
                        <label htmlFor={`${id}-path`} className="text-label-sm font-medium">{t('specs.codeAreas.another')}</label>
                        <div className="flex min-w-0 flex-wrap gap-2">
                          <input
                            ref={field}
                            id={`${id}-path`}
                            value={typed}
                            readOnly={busy}
                            autoComplete="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            maxLength={CODE_RULE_LIMITS.folderChars}
                            aria-invalid={typedError ? true : undefined}
                            aria-describedby={typedError ? `${id}-path-error` : `${id}-path-hint`}
                            onChange={event => {
                              setTyped(event.target.value)
                              setTypedError(null)
                            }}
                            className={`h-9 min-w-0 flex-1 basis-48 rounded-md border bg-background px-3 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${typedError ? 'border-destructive' : 'border-border'}`}
                          />
                          <SecondaryButton type="submit" disabled={busy || folders.length >= CODE_AREA_LIMITS.areas}>{t('specs.codeAreas.add')}</SecondaryButton>
                        </div>
                        {typedError
                          ? <p id={`${id}-path-error`} className="text-label-sm text-destructive">{t(typedError)}</p>
                          : <p id={`${id}-path-hint`} className="text-label-sm text-foreground/70">{t('specs.codeAreas.anotherHint')}</p>}
                      </form>
                      {dirty && (
                        <div className="flex flex-wrap items-center gap-3" data-code-areas-unsaved="">
                          <PrimaryButton disabled={busy} onClick={() => void save()} data-code-areas-save="">{t(busy ? 'specs.codeAreas.saving' : 'specs.codeAreas.save')}</PrimaryButton>
                          <SecondaryButton disabled={busy} onClick={() => arrange(saved, 'field', t('specs.codeAreas.discarded'))} data-code-areas-discard="">{t('specs.codeAreas.discard')}</SecondaryButton>
                          <p className="text-label-sm text-foreground/70">{t('specs.codeAreas.unsaved')}</p>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
              <p aria-live="polite" className="sr-only">{said}</p>
            </>
          )}
        </div>
      )}
    </section>
  )
}

export function CodeAreasSetting({ orgId, projectId, repositories, client }: { orgId: string; projectId: string; repositories: readonly SpecProjectRepository[]; client: Pick<SpecsClient, 'call'> }) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    // the Design page leads here
    if (window.location.hash !== `#${CODE_AREAS_ANCHOR}`) return
    heading.current?.scrollIntoView({ block: 'start' })
    heading.current?.focus({ preventScroll: true })
  }, [])
  return (
    <section aria-labelledby={CODE_AREAS_ANCHOR} className={`${PROJECT_SETTINGS_SECTION} @container flex flex-col gap-4`} data-code-areas="">
      <div className="flex flex-col gap-1">
        <h3 ref={heading} id={CODE_AREAS_ANCHOR} tabIndex={-1} className="text-label font-medium outline-none">{t('specs.codeAreas.title')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.codeAreas.description')}</p>
      </div>
      {repositories.map(repository => (
        <RepositoryAreas key={repository.id} orgId={orgId} projectId={projectId} repository={repository} client={client} openFirst={repositories.length === 1} />
      ))}
    </section>
  )
}
