/**
 * **Figma**, a tab of a project's settings (DSI-5, docs/specs/figma-frames.md), while the kill switch
 * `specs.figma_frames` is on: the files whose frames the project's requirements may show. Everyone who can see the
 * project reads what each file is doing, until when Figma lets Nexgile wait, and why one is not read. Owners and Admins of
 * the organisation (`knowledge.connect`) add and remove files; `project.manage` asks at once and chooses whether only
 * frames that are ready for development can be a source.
 *
 * The list is read again every 5 seconds while a file is about to be asked for, every 30 seconds otherwise, and when the
 * person comes back to the tab.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, Plus } from 'lucide-react'
import type { FigmaFile, FigmaOfProject, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useNow } from '../../shell/use-now'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { rightsIn } from '../hooks/use-own-rights'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { RESTS, TONES } from '../knowledge/model'
import { whenWords } from '../knowledge/sources-model'
import type { SpecsProblem } from '../specs-errors'
import { AddFigmaFileDialog, RemoveFigmaFileDialog } from './FigmaDialogs'
import { canAsk, FIGMA_DUE_MS, FIGMA_REFRESH_MS, figmaProblem, isDue, stateSentence, STATE_WORDS } from './model'

const BUTTON = 'min-h-9 !px-3 !text-label-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-50'

export interface FigmaFileCardProps {
  file: FigmaFile
  locale: string
  now: number
  canChoose: boolean
  canManage: boolean
  isOnlyRead?: boolean
  /** False while the kill switch is off: nothing asks Figma. */
  enabled: boolean
  /** **Ask now** is on its way. */
  asking: boolean
  problem: SpecsProblem | null
  onAsk(): void
  onRemove(): void
}

/** One file in words. Its name comes from Figma: it is shown as text. */
export function FigmaFileCard({ file, locale, now, canChoose, canManage, isOnlyRead, enabled, asking, problem, onAsk, onRemove }: FigmaFileCardProps) {
  const { t } = useTranslation()
  // nobody asks Figma there, whatever it answered at last
  const rests = isOnlyRead === true && file.state !== 'disconnected'
  const status = rests ? RESTS : STATE_WORDS[file.state]
  const when = (iso: string) => whenWords(iso, now, locale)
  const hint = rests ? null : stateSentence(file, when)
  const due = isDue(file, now)
  const askable = enabled && canAsk(file) && !due
  return (
    <li className="flex min-w-0 flex-col gap-3 p-3 sm:p-4" data-figma-file={file.id} data-figma-file-state={file.state}>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 tabIndex={-1} className="min-w-0 rounded text-label font-medium outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" dir="auto" data-figma-file-name="">{file.name}</h3>
          <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-caption ${TONES[status.tone]}`} data-figma-file-status="">{t(status.key)}</span>
        </div>
        <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm text-foreground/70">
          {file.connection && <span className="wrap-anywhere">{t('specs.figma.through', { connection: file.connection.name })}</span>}
          <a href={file.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" aria-label={t('specs.figma.openOf', { file: file.name })} className="inline-flex min-h-6 items-center gap-1 underline underline-offset-2">
            {t('specs.sources.frame.open')}
            <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
          </a>
        </p>
      </div>
      {hint && <p className={`text-label-sm wrap-anywhere ${file.state === 'failing' || file.state === 'closed' ? 'text-destructive' : ''}`} data-figma-file-hint="">{t(hint.key, hint.values)}</p>}
      <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-3 text-label-sm sm:grid-cols-3">
        <Fact label={t('specs.figma.frames')}><span data-figma-file-frames={file.frames}>{formatNumber(file.frames, { locale })}</span></Fact>
        <Fact label={t('specs.figma.lastAsked')}><span data-figma-file-asked={file.askedAt ?? ''}>{file.askedAt ? when(file.askedAt) : t('specs.figma.never')}</span></Fact>
        {file.state !== 'paused' && file.state !== 'disconnected' && !rests && (
          <Fact label={t('specs.figma.nextAsked')}><span data-figma-file-next="">{file.nextAskAt === null ? t('specs.figma.whenShown') : due ? t('specs.figma.soon') : when(file.nextAskAt)}</span></Fact>
        )}
      </dl>
      {file.hears && !rests && <p className="text-label-sm text-foreground/70" data-figma-file-hears="">{t('specs.figma.hears')}</p>}
      {(canManage || canChoose) && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {canManage && file.state !== 'disconnected' && (
            // not `disabled`: the button would lose the focus of the person who just pressed it
            <SecondaryButton className={BUTTON} aria-disabled={!askable || asking || undefined} aria-label={t('specs.figma.actionOf', { action: t('specs.figma.askNow'), file: file.name })} onClick={() => askable && !asking && onAsk()} data-figma-action="ask">
              {t(asking ? 'specs.figma.asking' : 'specs.figma.askNow')}
            </SecondaryButton>
          )}
          {canChoose && (
            <SecondaryButton className={`${BUTTON} !text-destructive hover:!bg-destructive-tint`} aria-label={t('specs.figma.actionOf', { action: t('specs.figma.remove'), file: file.name })} onClick={onRemove} data-figma-action="remove">
              {t('specs.figma.remove')}
            </SecondaryButton>
          )}
        </div>
      )}
      <SpecsProblemNotice problem={problem} />
    </li>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-caption text-foreground/70">{label}</dt>
      <dd className="wrap-anywhere">{children}</dd>
    </div>
  )
}

export interface ReadyOnlyFieldProps {
  on: boolean
  canManage: boolean
  saving: boolean
  problem: SpecsProblem | null
  onChange(on: boolean): void
}

/** The project's setting: which frames can become a source. It is saved when it is changed. */
export function ReadyOnlyField({ on, canManage, saving, problem, onChange }: ReadyOnlyFieldProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-border bg-sunken p-3 text-label-sm sm:p-4">
      <div className="flex min-w-0 items-start gap-2">
        <input
          id={`${id}-ready`}
          type="checkbox"
          checked={on}
          disabled={!canManage}
          aria-disabled={saving || undefined}
          aria-describedby={`${id}-hint`}
          onChange={(event) => {
            if (!saving) onChange(event.target.checked)
          }}
          className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]"
          data-figma-ready-only={on}
        />
        <label htmlFor={`${id}-ready`} className="font-medium">{t('specs.figma.readyOnly.label')}</label>
      </div>
      <p id={`${id}-hint`} className="ps-6 text-foreground/70">{t('specs.figma.readyOnly.hint')}</p>
      <SpecsProblemNotice problem={problem} />
    </div>
  )
}

export function FigmaSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { orgId } = org
  const params = { orgId, projectId: project.id }
  // the answer says what the reader may do with the files
  const rights = rightsIn(project)
  const [figma, setFigma] = useState<FigmaOfProject | null>(null)
  const [loadProblem, setLoadProblem] = useState<SpecsProblem | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const [problems, setProblems] = useState<Readonly<Record<string, SpecsProblem | null>>>({})
  const [saving, setSaving] = useState(false)
  const [readyProblem, setReadyProblem] = useState<SpecsProblem | null>(null)
  const [dialog, setDialog] = useState<{ kind: 'add' } | { kind: 'remove'; file: FigmaFile } | null>(null)
  const [notice, setNotice] = useState<{ text: string; seq: number } | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [now, setNow] = useNow()
  const told = useRef<HTMLDivElement>(null)
  /** An answer that was asked for before a change, or by a page that is gone, is not shown. */
  const turn = useRef(0)
  const problemOf = (error: unknown) => figmaProblem(error, (iso) => whenWords(iso, serverNow(), locale))
  const show = useCallback((next: FigmaOfProject) => {
    setFigma(next)
    setNow(serverNow())
  }, [setNow])

  const refresh = useCallback(async () => {
    const mine = ++turn.current
    try {
      const answer = await client.call('specs.figma.get', { params: { orgId, projectId: project.id } })
      if (mine !== turn.current) return
      setLoadProblem(null)
      show(answer)
    } catch (error) {
      if (mine !== turn.current) return
      const found = figmaProblem(error, () => '')
      setLoadProblem(found)
      if (found.notAllowed || found.gone) onNotAllowed()
    }
  }, [client, onNotAllowed, orgId, project.id, show])
  const latest = useRef(refresh)
  latest.current = refresh
  useEffect(() => {
    void latest.current()
    return () => {
      turn.current += 1
    }
  }, [client, orgId, project.id, rights])
  usePeriodicRefresh(() => void refresh(), figma?.enabled && figma.files.some((file) => isDue(file, now)) ? FIGMA_DUE_MS : FIGMA_REFRESH_MS)

  // a dialog closed with a result: the words about it take the focus
  useEffect(() => {
    if (notice) told.current?.focus()
  }, [notice])

  const keep = (file: FigmaFile) => {
    turn.current += 1
    setFigma((before) => before && { ...before, files: before.files.some((f) => f.id === file.id) ? before.files.map((f) => (f.id === file.id ? file : f)) : [...before.files, file] })
    setNow(serverNow())
  }
  const say = (text: string) => setNotice((before) => ({ text, seq: (before?.seq ?? 0) + 1 }))

  async function ask(file: FigmaFile) {
    if (asking) return
    setAsking(file.id)
    setNotice(null)
    setProblems((all) => ({ ...all, [file.id]: null }))
    try {
      keep((await client.call('specs.figma.askFile', { params: { ...params, fileId: file.id } })).file)
      setAnnouncement(t('specs.figma.said.asked', { file: file.name }))
    } catch (error) {
      const problem = problemOf(error)
      setProblems((all) => ({ ...all, [file.id]: problem }))
      if (problem.notAllowed) onNotAllowed()
      // paused, removed or waiting meanwhile: the list shows what is true now
      void refresh()
    } finally {
      setAsking(null)
    }
  }

  async function setReadyOnly(readyOnly: boolean) {
    setSaving(true)
    setReadyProblem(null)
    turn.current += 1
    try {
      show(await client.call('specs.figma.update', { params, body: { readyOnly } }))
      setAnnouncement(t('specs.project.settings.saved'))
    } catch (error) {
      const problem = problemOf(error)
      setReadyProblem(problem)
      if (problem.notAllowed) onNotAllowed()
    } finally {
      setSaving(false)
    }
  }

  const canChoose = figma?.allowed.includes('choose') ?? false
  // its system was switched off: a file can be removed there, and none is added or asked for any more
  const isOnlyRead = project.switchedOff !== undefined
  const canAdd = canChoose && !isOnlyRead
  const canManage = figma?.allowed.includes('manage') ?? false
  const close = () => {
    setDialog(null)
    void refresh()
  }
  return (
    <div className="flex min-w-0 flex-col gap-5" data-figma-settings={figma ? (figma.enabled ? 'on' : 'off') : ''}>
      <ProjectSettingsHeading title={t('specs.figma.title')} description={t('specs.figma.intro')} />
      {figma && !figma.enabled && <Notice tone="info">{t('specs.figma.off')}</Notice>}
      {notice && <div ref={told} tabIndex={-1} className="outline-none" data-figma-notice=""><Notice tone="info">{notice.text}</Notice></div>}
      <p role="status" className="sr-only" data-figma-announcement="">{announcement}</p>
      {!figma && !loadProblem && <SkeletonRows rows={2} label={t('specs.figma.loading')} />}
      {loadProblem && <SpecsProblemNotice problem={loadProblem} onRetry={() => void refresh()} />}
      {figma?.enabled && canAdd && (
        <PrimaryButton className="min-h-9 w-fit gap-2" onClick={() => { setNotice(null); setDialog({ kind: 'add' }) }} data-figma-add="">
          <Plus aria-hidden="true" className="size-4 shrink-0" />
          {t('specs.figma.add.button')}
        </PrimaryButton>
      )}
      {figma && figma.files.length === 0 && <p className="text-label-sm text-foreground/70" data-figma-none="">{t(canChoose || isOnlyRead ? 'specs.figma.none' : 'specs.figma.noneReader')}</p>}
      {figma && figma.files.length > 0 && (
        <ul aria-label={t('specs.figma.list')} className="flex min-w-0 flex-col divide-y divide-border rounded-xl border border-border bg-sunken">
          {figma.files.map((file) => (
            <FigmaFileCard
              key={file.id}
              file={file}
              locale={locale}
              now={now}
              canChoose={canChoose}
              canManage={canManage}
              isOnlyRead={isOnlyRead}
              enabled={figma.enabled}
              asking={asking === file.id}
              problem={problems[file.id] ?? null}
              onAsk={() => void ask(file)}
              onRemove={() => { setNotice(null); setDialog({ kind: 'remove', file }) }}
            />
          ))}
        </ul>
      )}
      {figma && <ReadyOnlyField on={figma.readyOnly} canManage={canManage} saving={saving} problem={readyProblem} onChange={(on) => void setReadyOnly(on)} />}
      {dialog?.kind === 'add' && figma && (
        <AddFigmaFileDialog
          orgId={orgId}
          orgSlug={org.slug}
          projectId={project.id}
          connections={figma.connections}
          client={client}
          problemOf={problemOf}
          onClose={close}
          onAdded={(file) => {
            keep(file)
            say(t('specs.figma.said.added', { file: file.name }))
            setDialog(null)
          }}
        />
      )}
      {dialog?.kind === 'remove' && (
        <RemoveFigmaFileDialog
          orgId={orgId}
          projectId={project.id}
          file={dialog.file}
          client={client}
          problemOf={problemOf}
          onClose={close}
          onRemoved={() => {
            say(t(dialog.file.frames > 0 ? 'specs.figma.said.removedKept' : 'specs.figma.said.removed', { file: dialog.file.name }))
            close()
          }}
        />
      )}
    </div>
  )
}
