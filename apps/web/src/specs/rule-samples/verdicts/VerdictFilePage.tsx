/**
 * EAS-6: **Read the verdicts of the experts**, `/o/:orgSlug/specs/:projectKey/old-system/verdicts/:sampleId/:fileId` (docs/specs/rule-checks.md,
 * "Verdicts in Excel"): what a table that came back says, and what becomes of each verdict. Nothing changes before somebody takes it over, and
 * one press takes all of it back. `?show=` one of the numbers.
 *
 * Whoever may edit the documents sees it: the same people see the answers of others on the page of the sample.
 */
import { useCallback, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, FileUp, ListChecks, Trash2, Undo2 } from 'lucide-react'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { RULE_SAMPLE_FILE_LIMITS, type SpecProjectDetail, type VerdictFile, type VerdictFileRow, type VerdictRowShow } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { nameProps } from '../../../shell/display'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell } from '../../../shell/router'
import { AtFoot, CLEAR_OF_FOOT, RefusedAtFoot, SaidAtFoot } from '../../components/AtFoot'
import { EditorsOnlyPage } from '../../components/ClosedToRole'
import { PageBar, type PageBarAction } from '../../components/PageBar'
import { ProjectFrame } from '../../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { SPECS_LINK, SPECS_PANEL } from '../../components/specs-styles'
import { useSearchAndAgent } from '../../components/useSearchAndAgent'
import { useSendOf } from '../../hooks/use-send'
import { readChoices, useInAddress, writeChoices } from '../../hooks/useInAddress'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { WithProject } from '../../pages/ProjectHomePage'
import { oldSystemPath, samplePath, verdictFilePath } from '../../paths'
import { projectAllows } from '../../permissions'
import { useVersionTimes } from '../../versions/parts'
import { BringDialog } from './dialogs'
import { namesOf, notesOf, notNowKey, SHOWS, STATE_KEYS, tilesOf, verdictProblem, type Tile, type VerdictProblem } from './model'
import { useVerdictFile, type VerdictFileParams } from './useVerdictFile'
import { VerdictsTable, type Decision } from './VerdictsTable'
import './verdicts.css'

const NO_CHOICE: { show: VerdictRowShow } = { show: 'all' }

interface ViewProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  sampleId: string
  fileId: string
}

function VerdictFileView({ org, project, client, sampleId, fileId }: ViewProps) {
  const { t } = useTranslation()
  const title = t('specs.verdictFiles.title')
  const params = useMemo<VerdictFileParams>(() => ({ orgId: org.orgId, projectId: project.id, sampleId, fileId }), [org.orgId, project.id, sampleId, fileId])
  const [{ show }, setAddress] = useInAddress((search) => readChoices(search, NO_CHOICE, { show: SHOWS }), (value, search) => writeChoices(search, NO_CHOICE, value))
  const { file, rows, refresh, loadMore, retry, put } = useVerdictFile(client, params, show)
  const { dateTime } = useVersionTimes()
  const pageHeading = usePageHeadingFocus()
  const [searching, agent] = useSearchAndAgent(org, project)
  const [dialog, setDialog] = useState<'bring' | 'delete' | null>(null)
  const [isNaming, setIsNaming] = useState(false)
  const [busy, setBusy] = useState<'take' | 'back' | 'decide' | null>(null)
  const [said, setSaid] = useState<{ words: string; canUndo: boolean } | null>(null)
  const [refused, setRefused] = useState<VerdictProblem | null>(null)
  const running = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const setShow = (next: VerdictRowShow) => setAddress((now) => ({ show: now.show === next ? 'all' : next }))
  /** One request at a time of the buttons of the page itself. */
  const run = async (what: NonNullable<typeof busy>, action: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(what)
    setSaid(null)
    setRefused(null)
    try {
      await action()
    } catch (error) {
      const problem = verdictProblem(error)
      setRefused(problem)
      if (problem.stale) await refresh()
    } finally {
      running.current = false
      setBusy(null)
    }
  }
  const take = (seen: VerdictFile) =>
    run('take', async () => {
      const next = await client.call('specs.ruleSamples.takeFile', { params, body: { seen: seen.seen } })
      setSaid({ words: t('specs.verdictFiles.said.taken', { count: next.verdicts, number: formatNumber(next.verdicts) }), canUndo: true })
      setAddress(NO_CHOICE)
      await put(next)
    })
  const takeBack = () =>
    run('back', async () => {
      const next = await client.call('specs.ruleSamples.takeFileBack', { params })
      setSaid({ words: t('specs.verdictFiles.said.back'), canUndo: false })
      setAddress(NO_CHOICE)
      await put(next)
    })
  const decide = (row: VerdictFileRow, decision: Decision) => {
    // the row that was decided may leave the list: the next one takes its place, and the focus
    const at = rows.status === 'ready' ? rows.page.items.findIndex((r) => r.id === row.id) : -1
    return run('decide', async () => {
      await put(await client.call('specs.ruleSamples.decideFile', { params, body: { rows: [{ id: row.id, ...decision }] } }))
    }).then(() => focusSoon(() => (isFocusLost() ? (controlNear(list.current, row.id, at) ?? heading.current) : null), { preventScroll: true }))
  }

  const isBusy = busy !== null
  const notNow = file && notNowKey(file)
  const count = file?.counts.take ?? 0
  const main: PageBarAction | false = file !== null && (file.state === 'read'
    ? {
        id: 'take',
        label: busy === 'take' ? t('specs.verdictFiles.act.taking') : count === 0 ? t('specs.verdictFiles.act.takeNone') : t('specs.verdictFiles.act.take', { count, number: formatNumber(count) }),
        icon: Check,
        primary: true,
        busy: isBusy,
        ...(notNow ? { notNow: t(notNow) } : {}),
        onSelect: () => void take(file),
        data: { 'data-verdicts-act': 'take' },
      }
    : file.state === 'taken' && {
        id: 'back',
        label: t(busy === 'back' ? 'specs.verdictFiles.act.backing' : 'specs.verdictFiles.act.back'),
        icon: Undo2,
        busy: isBusy,
        ...(file.isBusy ? { notNow: t('specs.verdictFiles.act.isWritten') } : {}),
        onSelect: () => void takeBack(),
        data: { 'data-verdicts-act': 'back' },
      })
  const toSample = file?.system ? samplePath(org.slug, project.key, file.system.id, sampleId) : oldSystemPath(org.slug, project.key)
  const bar = (
    <PageBar
      title={title}
      headingRef={pageHeading}
      state={file && { label: t(STATE_KEYS[file.state]), tone: file.state === 'taken' ? 'good' : file.state === 'read' ? 'wait' : 'neutral' }}
      actions={[{ id: 'another', label: t('specs.verdictFiles.act.another'), icon: FileUp, busy: isBusy, onSelect: () => setDialog('bring'), data: { 'data-verdicts-act': 'another' } }, main]}
      menu={[
        { id: 'file', entries: [
          { id: 'sample', label: t('specs.verdictFiles.about.toSample'), icon: ListChecks, href: toSample },
          file !== null && { id: 'delete', label: t('specs.verdictFiles.act.delete'), icon: Trash2, danger: true, ...(file.state === 'taken' ? { notNow: t('specs.verdictFiles.act.deleteTaken') } : {}), onSelect: () => setDialog('delete'), data: { 'data-verdicts-act': 'delete' } },
        ] },
        { id: 'places', entries: [searching, agent] },
      ]}
    />
  )
  const tiles = file ? tilesOf(file, show) : []
  const shownTile = tiles.find((tile) => tile.show === show)
  const listTitle = shownTile ? t(shownTile.key, { count: file!.counts[shownTile.show] }) : t('specs.verdictFiles.list.all')
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="recovery" title={title} bar={bar}>
      <section className={`verdicts-page ${CLEAR_OF_FOOT}`} aria-labelledby="verdicts-heading" data-verdicts-page={file?.state ?? rows.status} aria-busy={isBusy || undefined}>
        {!file && rows.status === 'loading' && <SkeletonRows rows={6} label={t('specs.verdictFiles.loading')} />}
        {!file && rows.status === 'error' && <Unreadable error={rows.error} toSample={toSample} onRetry={retry} />}
        {file && (
          <>
            <About file={file} toSample={toSample} isNaming={isNaming || (file.state === 'read' && file.needsExpert)} onNaming={setIsNaming} client={client} params={params} onSaved={put} onStale={() => void refresh()} />
            <Notes file={file} show={show} onProblems={() => setShow('problem')} dateTime={dateTime} />
            {tiles.length > 0 && <Numbers file={file} tiles={tiles} show={show} onShow={setShow} />}
            {file.state === 'read' && notNow === null && <PrimaryButton className="verdicts-take" disabled={isBusy} onClick={() => void take(file)} data-verdicts-take="">{t(busy === 'take' ? 'specs.verdictFiles.act.taking' : 'specs.verdictFiles.act.take', { count, number: formatNumber(count) })}</PrimaryButton>}
            <div ref={list} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4`} data-verdicts-list={rows.status === 'ready' ? show : rows.status}>
              <div className={shownTile ? 'flex min-w-0 flex-wrap items-center justify-between gap-2' : 'sr-only'}>
                <h2 ref={heading} id="verdicts-heading" tabIndex={-1} className="text-label-lg font-semibold outline-none">{listTitle}</h2>
                {shownTile && <SecondaryButton onClick={() => {
                  setAddress(NO_CHOICE)
                  focusSoon(() => (isFocusLost() ? heading.current : null))
                }} data-verdicts-all="">{t('specs.verdictFiles.list.showAll')}</SecondaryButton>}
              </div>
              {rows.status === 'loading' && <SkeletonRows rows={6} label={t('specs.verdictFiles.loading')} />}
              {rows.status === 'error' && <SpecsProblemNotice problem={verdictProblem(rows.error)} onRetry={retry} />}
              {rows.status === 'ready' && (
                <>
                  {rows.page.items.length === 0 ? (
                    <p className="py-2 text-label-sm text-muted-foreground" data-verdicts-none="">{t(show === 'all' ? 'specs.verdictFiles.list.noRows' : 'specs.verdictFiles.list.none')}</p>
                  ) : (
                    <VerdictsTable rows={rows.page.items} state={file.state} caption={listTitle} orgSlug={org.slug} projectKey={project.key} busy={isBusy} onDecide={(row, decision) => void decide(row, decision)} />
                  )}
                  {rows.moreError !== null && rows.moreError !== undefined && <SpecsProblemNotice problem={verdictProblem(rows.moreError)} onRetry={loadMore} />}
                  {rows.page.nextCursor !== null && <SecondaryButton className="self-start" disabled={rows.loadingMore} onClick={loadMore} data-verdicts-more="">{t(rows.loadingMore ? 'specs.verdictFiles.list.moreLoading' : 'specs.verdictFiles.list.more')}</SecondaryButton>}
                  <p className={rows.page.items.length < file.counts[show] ? 'text-label-sm text-muted-foreground' : 'sr-only'} role="status">{t('specs.verdictFiles.list.shown', { shown: formatNumber(rows.page.items.length), all: formatNumber(file.counts[show]) })}</p>
                </>
              )}
              {file.state === 'read' && <p className="pt-1 text-label-sm text-muted-foreground" data-verdicts-foot="">{t('specs.verdictFiles.note.foot')}</p>}
            </div>
          </>
        )}
        <AtFoot>
          <SaidAtFoot
            takesFocus
            onDismiss={() => setSaid(null)}
            actions={said?.canUndo && file?.state === 'taken' && !file.isBusy && <SecondaryButton className="h-8 px-3" disabled={isBusy} onClick={() => void takeBack()} data-verdicts-undo="">{t('specs.verdictFiles.act.back')}</SecondaryButton>}
            data-verdicts-said=""
          >
            {said?.words}
          </SaidAtFoot>
          {refused && <RefusedAtFoot onDismiss={() => setRefused(null)}><SpecsProblemNotice problem={refused} /></RefusedAtFoot>}
        </AtFoot>
      </section>
      {dialog === 'bring' && <BringDialog client={client} params={params} orgSlug={org.slug} projectKey={project.key} onClose={() => setDialog(null)} onBrought={(next) => {
        setDialog(null)
        // the same file again is the one that is open already
        if (next.id === fileId) void put(next)
        else navigateShell(verdictFilePath(org.slug, project.key, next.sampleId, next.id))
      }} />}
      {dialog === 'delete' && file && (
        <ConfirmDialog
          name="verdict-file-delete"
          title={t('specs.verdictFiles.delete.title')}
          description={t('specs.verdictFiles.delete.text', { name: nameProps(file.name, 100).children })}
          confirmLabel={t('specs.verdictFiles.delete.save')}
          busyLabel={t('specs.verdictFiles.delete.busy')}
          describe={verdictProblem}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await client.call('specs.ruleSamples.dropFile', { params })
            navigateShell(toSample, { replace: true })
          }}
        />
      )}
    </ProjectFrame>
  )
}

/** What can be pressed in this row, or in the one that stands in its place now. */
function controlNear(list: HTMLElement | null, rowId: string, at: number): HTMLElement | null {
  const rows = [...(list?.querySelectorAll<HTMLElement>('[data-verdict-row]') ?? [])]
  const row = rows.find((r) => r.dataset.verdictRow === rowId) ?? rows[Math.min(Math.max(at, 0), rows.length - 1)]
  return row?.querySelector<HTMLElement>('select:not(:disabled), button:not(:disabled)') ?? null
}

function Unreadable({ error, toSample, onRetry }: { error: unknown; toSample: string; onRetry(): void }) {
  const { t } = useTranslation()
  const problem = verdictProblem(error)
  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-verdicts-unreadable="">
      <SpecsProblemNotice problem={problem} {...(problem.gone ? {} : { onRetry })} />
      <ShellLink href={toSample} className={SPECS_LINK}>{t('specs.verdictFiles.about.toSample')}</ShellLink>
    </div>
  )
}

/** Which file it is and who filled it in. The name is asked for when the file does not say it, and can be changed until the file is taken over. */
function About({ file, toSample, isNaming, onNaming, client, params, onSaved, onStale }: { file: VerdictFile; toSample: string; isNaming: boolean; onNaming(is: boolean): void; client: SpecsClient; params: VerdictFileParams; onSaved(file: VerdictFile): Promise<void>; onStale(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const names = namesOf(file.experts, t)
  const [typed, setTyped] = useState(file.expert ?? '')
  const [isPressed, setPressed] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const { busy, problem, send } = useSendOf(verdictProblem, onStale)
  const isMissing = typed.trim() === ''
  const save = (event: FormEvent) => {
    event.preventDefault()
    setPressed(true)
    if (isMissing) return field.current?.focus()
    void send(async () => {
      const next = await client.call('specs.ruleSamples.decideFile', { params, body: { expert: typed } })
      onNaming(false)
      setPressed(false)
      await onSaved(next)
    })
  }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="min-w-0 text-label-sm text-secondary wrap-anywhere" data-verdicts-about="">
        {file.system && <><ShellLink href={toSample} className={SPECS_LINK}><span dir="auto">{t('specs.verdictFiles.about.rules', { name: nameProps(file.system.name, 100).children })}</span></ShellLink>, </>}
        {t('specs.verdictFiles.about.sample', { number: formatNumber(file.sampleNumber) })}, <bdi className="font-medium text-foreground">{file.name}</bdi>, {names === null ? t('specs.verdictFiles.about.nobody') : t('specs.verdictFiles.about.by', { names })}
        {file.state === 'read' && !isNaming && <> <button type="button" className="rounded-sm text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => {
          setTyped(file.expert ?? '')
          onNaming(true)
          focusSoon(() => field.current)
        }} data-verdicts-act="name">{t('specs.verdictFiles.who.change')}</button></>}
      </p>
      {isNaming && file.state === 'read' && (
        <form className={`${SPECS_PANEL} flex min-w-0 flex-wrap items-end gap-3 p-4`} onSubmit={save} noValidate data-verdicts-who={file.needsExpert ? 'needed' : ''}>
          <div className="min-w-0 flex-1 basis-64">
            <TextField ref={field} id={`${id}-who`} label={t('specs.verdictFiles.who.title')} hint={t('specs.verdictFiles.who.hint')} error={isPressed && isMissing ? t('specs.verdictFiles.who.missing') : null} value={typed} maxLength={RULE_SAMPLE_FILE_LIMITS.expertChars} disabled={busy} autoComplete="off" onChange={(event) => setTyped(event.target.value)} data-verdicts-expert="" />
          </div>
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={busy} data-verdicts-expert-save="">{t(busy ? 'specs.verdictFiles.who.saving' : 'specs.verdictFiles.who.save')}</PrimaryButton>
            {!file.needsExpert && <SecondaryButton disabled={busy} onClick={() => onNaming(false)}>{t('specs.project.cancel')}</SecondaryButton>}
          </div>
          <div className="basis-full empty:hidden"><SpecsProblemNotice problem={problem} /></div>
        </form>
      )}
    </div>
  )
}

function Notes({ file, show, onProblems, dateTime }: { file: VerdictFile; show: VerdictRowShow; onProblems(): void; dateTime(iso: string): string }) {
  const { t } = useTranslation()
  const notes = notesOf(file, dateTime)
  const problems = file.state === 'read' ? file.counts.problem : 0
  if (notes.length === 0 && problems === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-2" data-verdicts-notes={notes.map((n) => n.is).join(' ')}>
      {notes.length > 0 && <Notice tone="info">{notes.map((n) => <p key={n.is} data-verdicts-note={n.is}>{t(n.key, n.values)}</p>)}</Notice>}
      {problems > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-info/40 bg-info-tint px-3 py-2 text-label-sm" data-verdicts-note="problems">
          <p className="min-w-0 wrap-anywhere">{t('specs.verdictFiles.note.problems', { count: problems, number: formatNumber(problems) })}</p>
          {show !== 'problem' && <SecondaryButton className="h-8 px-3" onClick={onProblems} data-verdicts-problems="">{t('specs.verdictFiles.note.showProblems')}</SecondaryButton>}
        </div>
      )}
    </div>
  )
}

/** The numbers. A press shows only what one of them counts, and the next press shows everything again. */
function Numbers({ file, tiles, show, onShow }: { file: VerdictFile; tiles: readonly Tile[]; show: VerdictRowShow; onShow(show: VerdictRowShow): void }) {
  const { t } = useTranslation()
  return (
    <div role="group" aria-label={t('specs.verdictFiles.tiles')} className="verdicts-numbers">
      {tiles.map((tile) => {
        const count = file.counts[tile.show]
        return (
          <button key={tile.show} type="button" className={`${SPECS_PANEL} verdicts-number`} aria-pressed={show === tile.show} onClick={() => onShow(tile.show)} data-verdicts-number={tile.show} data-count={count}>
            <b>{formatNumber(count)}</b>
            <span className="verdicts-chip" data-tone={tile.tone}>{t(tile.key, { count })}</span>
          </button>
        )
      })}
    </div>
  )
}

export default function VerdictFilePage({ projectKey, sampleId, fileId, client = platform }: { projectKey: string; sampleId: string; fileId: string; client?: SpecsClient }) {
  const { t } = useTranslation()
  const render = useCallback(
    (org: CurrentOrg, project: SpecProjectDetail) =>
      projectAllows(project, 'document.edit') ? (
        <VerdictFileView key={`${org.orgId}:${project.id}:${fileId}`} org={org} project={project} client={client} sampleId={sampleId} fileId={fileId} />
      ) : (
        <EditorsOnlyPage org={org} project={project} client={client} title={t('specs.verdictFiles.title')} current="recovery" />
      ),
    [client, fileId, sampleId, t],
  )
  return <WithProject projectKey={projectKey} client={client} render={render} />
}
