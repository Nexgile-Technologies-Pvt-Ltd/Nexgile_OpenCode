/**
 * The rehearsals of a spec that moves data (RPL-2), on the spec's page above its documents: how the latest one went, the
 * last three side by side with **Show older**, **Enter a rehearsal** for Editors and above, and Delete for the person
 * who entered one and the project's admins and owners. It shows nothing on a spec whose requirements document has no
 * table of checks that must hold, and that has no rehearsals.
 *
 * Read again when the page's project events change `refreshKey`, when the tab gets the focus back, every 15 seconds on a
 * spec that moves data, and after a change here; `onChanged` lets the workflow bar read its approvals again (an approval may ask for a rehearsal).
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { REHEARSAL_LIMITS, type MigrationRehearsal, type RehearsalList } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useFlag } from '../../shell/flags'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { rehearsalProblem, type RehearsalProblem, type Words } from './model'
import { RehearsalDialog } from './RehearsalDialog'
import { RehearsalTable } from './RehearsalTable'

export const REHEARSALS_SHOWN = 3
/** How often an open page reads the rehearsals again: of a spec that moves data, and of any other. */
const REFRESH_MS = 15_000
const IDLE_REFRESH_MS = 5 * 60_000
/** Whether the person folded the section, kept in this browser. */
const FOLDED_KEY = 'nexgile:spec-rehearsals-folded'

const day = (heldOn: string) => formatDate(`${heldOn}T00:00:00Z`, { timeZone: 'UTC' })

/** How the spec stands: its latest rehearsal in one sentence, or what is missing. */
export function summaryWords(list: Pick<RehearsalList, 'checks' | 'total'>, latest: MigrationRehearsal | null): Words {
  if (list.checks.length === 0) return { key: 'specs.migration.summary.noChecks' }
  if (!latest) return { key: 'specs.migration.summary.none', values: { count: list.checks.length } }
  const left = latest.results.filter((r) => r.state !== 'held').length
  return left === 0 ? { key: 'specs.migration.summary.held', values: { day: day(latest.heldOn), count: latest.results.length } } : { key: 'specs.migration.summary.notHeld', values: { day: day(latest.heldOn), left, count: latest.results.length } }
}

function readFolded(): boolean {
  try {
    return localStorage.getItem(FOLDED_KEY) === '1'
  } catch {
    return false
  }
}

export interface RehearsalsViewProps {
  list: RehearsalList
  latest: MigrationRehearsal | null
  offset: number
  folded: boolean
  /** The switch `specs.data_migration` is on, and the person's role may edit the spec. */
  mayEdit: boolean
  busy: boolean
  onFold(folded: boolean): void
  onPage(offset: number): void
  onEnter(): void
  onDelete(rehearsal: MigrationRehearsal): void
}

/** The section as it reads, apart from the requests (unit tests render it with `react-dom/server`). */
export function RehearsalsView({ list, latest, offset, folded, mayEdit, busy, onFold, onPage, onEnter, onDelete }: RehearsalsViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const summary = summaryWords(list, latest)
  const good = latest?.held === true
  const last = offset + list.items.length
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" aria-labelledby={`${id}-title`} data-rehearsals={list.total}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${id}-title`} className="text-label font-semibold">
          <button type="button" aria-expanded={!folded} aria-controls={`${id}-body`} className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => onFold(!folded)} data-rehearsals-fold="">
            <span aria-hidden="true" className="me-1 inline-block w-3">{folded ? '▸' : '▾'}</span>
            {t('specs.migration.title')}
          </button>
        </h2>
        {list.mayAdd && <SecondaryButton className="px-3 py-1 text-label-sm" onClick={onEnter} data-rehearsal-enter="">{t('specs.migration.enter')}</SecondaryButton>}
      </div>
      <p className="text-label-sm" data-rehearsals-summary={list.checks.length === 0 ? 'no_checks' : !latest ? 'none' : good ? 'held' : 'failed'}>
        <span className={latest && !good ? 'text-destructive' : ''}>{t(summary.key, summary.values)}</span>
        {list.required && <span className="text-foreground/70"> {t('specs.migration.summary.required')}</span>}
      </p>
      <div id={`${id}-body`} hidden={folded} className="flex min-w-0 flex-col gap-2">
        {!folded && (
          <>
            {list.items.length > 0 && <RehearsalTable rehearsals={list.items} rules={list.rules} onDelete={onDelete} />}
            {list.total > REHEARSALS_SHOWN && (
              <div className="flex flex-wrap items-center gap-2 text-label-sm">
                <SecondaryButton className="px-3 py-1 text-label-sm" disabled={busy || offset === 0} onClick={() => onPage(Math.max(0, offset - REHEARSALS_SHOWN))} data-rehearsals-newer="">{t('specs.migration.newer')}</SecondaryButton>
                <SecondaryButton className="px-3 py-1 text-label-sm" disabled={busy || last >= list.total} onClick={() => onPage(offset + REHEARSALS_SHOWN)} data-rehearsals-older="">{t('specs.migration.older')}</SecondaryButton>
                <span role="status" className="text-foreground/70" data-rehearsals-range="">{t('specs.migration.range', { from: offset + 1, to: last, total: list.total })}</span>
              </div>
            )}
            {mayEdit && list.total >= REHEARSAL_LIMITS.perSpec && <p className="text-label-sm text-foreground/70" data-rehearsals-full="">{t('specs.migration.full', { max: REHEARSAL_LIMITS.perSpec })}</p>}
          </>
        )}
      </div>
    </section>
  )
}

export function RehearsalsSection({ client, orgId, specId, mayEdit, expected, refreshKey, onChanged }: {
  client: SpecsClient
  orgId: string
  specId: string
  /** The person's role may edit the spec (the server checks it for each call). */
  mayEdit: boolean
  /** The spec's approvals say it moves data: a first read that fails is then shown. */
  expected: boolean
  /** Changes when the page heard of a change of the spec. */
  refreshKey: string
  onChanged(): void
}) {
  const { t } = useTranslation()
  const on = useFlag('specs.data_migration', orgId)
  const [list, setList] = useState<RehearsalList | null>(null)
  const [latest, setLatest] = useState<MigrationRehearsal | null>(null)
  const [offset, setOffset] = useState(0)
  const [problem, setProblem] = useState<RehearsalProblem | null>(null)
  const [reading, setReading] = useState(false)
  const [folded, setFolded] = useState(readFolded)
  const [entering, setEntering] = useState(false)
  const [deleting, setDeleting] = useState<MigrationRehearsal | null>(null)
  const [said, setSaid] = useState('')
  const round = useRef(0)
  const mounted = useRef(true)

  const load = useCallback(async (at: number) => {
    const mine = ++round.current
    setReading(true)
    const read = (from: number) => client.call('specs.rehearsals.list', { params: { orgId, specId }, query: { limit: REHEARSALS_SHOWN, offset: from } })
    try {
      let from = at
      let value = await read(from)
      // the page asked for is empty: its rehearsals were deleted meanwhile
      if (value.items.length === 0 && value.total > 0) {
        from = Math.floor((value.total - 1) / REHEARSALS_SHOWN) * REHEARSALS_SHOWN
        value = await read(from)
      }
      const first = from === 0 ? value : await client.call('specs.rehearsals.list', { params: { orgId, specId }, query: { limit: 1 } })
      if (mine !== round.current || !mounted.current) return
      setList(value)
      setLatest(first.items[0] ?? null)
      setOffset(from)
      setProblem(null)
    } catch (error) {
      if (mine === round.current && mounted.current) setProblem(rehearsalProblem(error))
    } finally {
      if (mine === round.current && mounted.current) setReading(false)
    }
  }, [client, orgId, specId])

  const at = useRef(0)
  at.current = offset
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    void load(at.current)
  }, [refreshKey, load])

  // typing in requirements.md sends no project event, and a check added there changes how every rehearsal stands
  usePeriodicRefresh(() => void load(at.current), list?.migration ? REFRESH_MS : IDLE_REFRESH_MS)

  if (!list && problem && expected) return <SpecsProblemNotice problem={problem} onRetry={() => void load(offset)} retrying={reading} />
  if (!list && !problem) return <div data-answer-waits="" />
  // most specs move no data: they show nothing, also when the read failed
  if (!list || (!list.migration && list.total === 0)) return null
  const fold = (next: boolean) => {
    setFolded(next)
    try {
      localStorage.setItem(FOLDED_KEY, next ? '1' : '0')
    } catch {
      // kept for this page only
    }
  }
  return (
    <>
      <RehearsalsView
        list={list}
        latest={latest}
        offset={offset}
        folded={folded}
        mayEdit={mayEdit && on}
        busy={reading}
        onFold={fold}
        onPage={(next) => void load(next)}
        onEnter={() => setEntering(true)}
        onDelete={setDeleting}
      />
      <p role="status" className="sr-only" data-rehearsals-said="">{said}</p>
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void load(offset) : undefined} retrying={reading} />
      {entering && (
        <RehearsalDialog
          client={client}
          orgId={orgId}
          specId={specId}
          list={list}
          onClose={() => setEntering(false)}
          onSaved={(rehearsal) => {
            setEntering(false)
            const left = rehearsal.results.filter((r) => r.state !== 'held').length
            setSaid(left === 0 ? t('specs.migration.savedHeld') : t('specs.migration.savedNotHeld', { count: left }))
            void load(0)
            onChanged()
          }}
        />
      )}
      {deleting && (
        <DeleteRehearsalDialog
          client={client}
          orgId={orgId}
          specId={specId}
          rehearsal={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null)
            setSaid(t('specs.migration.deleted'))
            void load(offset)
            onChanged()
          }}
        />
      )}
    </>
  )
}

function DeleteRehearsalDialog({ client, orgId, specId, rehearsal, onClose, onDeleted }: { client: SpecsClient; orgId: string; specId: string; rehearsal: MigrationRehearsal; onClose(): void; onDeleted(): void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<RehearsalProblem | null>(null)
  const running = useRef(false)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  async function remove() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await client.call('specs.rehearsals.delete', { params: { orgId, specId, rehearsalId: rehearsal.id } })
      if (open.current) onDeleted()
    } catch (error) {
      const said = rehearsalProblem(error)
      // someone else deleted it: it is gone, which is what was asked
      if (said.gone && open.current) onDeleted()
      else if (open.current) setProblem(said)
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }
  return (
    <SettingsDialog
      name="delete-rehearsal"
      title={t('specs.migration.delete.title', { day: day(rehearsal.heldOn) })}
      description={<p>{t('specs.migration.delete.description')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void remove()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-disabled={busy} data-rehearsal-delete-confirm="">{busy ? t('specs.migration.delete.deleting') : t('specs.migration.delete.confirm')}</DangerButton>
        </>
      }
    >
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void remove() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}
