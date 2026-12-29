/**
 * Who stands in for whom (SGN-8, docs/specs/deputies.md): the list with **Set a deputy**, **Change** and **End**. It is
 * in the account (the reader's own, one card for each organisation), on the organisation's Members page (its owners and
 * admins see everybody's) and in a project's Members settings (its Owners and Admins see those of its people). Each page
 * gives the frame. What is over is not listed: nothing has to end it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { UserRoundCheck } from 'lucide-react'
import type { SpecDeputy } from '@nexgile/platform-client'
import { browserTimeZone, zoneName } from '../../format'
import { DangerButton, Notice, SecondaryButton } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useLoaded } from '../../settings/components/use-loaded'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { PeopleLoad } from '../components/PersonPicker'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { loadOrgPeople } from '../org-people'
import { DeputyDialog, MissingRoles } from './DeputyDialog'
import { dayWords, deputyProblem, listed, rowKey, type DeputyPerson, type DeputyProblem, type DeputyScope } from './model'

export interface DeputiesBlockProps {
  client: SpecsClient
  orgId: string
  me: DeputyPerson
  scope: DeputyScope
  /** Goes up with each change of a role on the page: the list says whose role is too low, so it is read again. */
  roleChanges?: number
  /** Nobody else is in the organisation, so nobody can stand in. */
  isAlone?: boolean
}

type Open = { kind: 'set' } | { kind: 'change'; entry: SpecDeputy } | { kind: 'end'; entry: SpecDeputy } | null

export function DeputiesBlock({ client, orgId, me, scope, roleChanges = 0, isAlone = false }: DeputiesBlockProps) {
  const { t } = useTranslation()
  const projectId = scope.kind === 'project' ? scope.project.id : undefined
  const { state, reload, refresh } = useLoaded(`deputies:${orgId}:${scope.kind}:${projectId ?? ''}`, async () => (await client.call('specs.deputies.list', { params: { orgId }, query: projectId ? { projectId } : {} })).items)
  const seenChanges = useRef(roleChanges)
  useEffect(() => {
    if (seenChanges.current === roleChanges) return
    seenChanges.current = roleChanges
    refresh()
  }, [roleChanges, refresh])
  const [open, setOpen] = useState<Open>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const form = open !== null && open.kind !== 'end'
  const people = usePeople(client, orgId, form)
  const somebody = t('specs.approvals.someone')
  const namesOf = (entry: SpecDeputy) => ({ deputy: entry.deputy.displayName ?? somebody, name: entry.person.displayName ?? somebody })

  return (
    <div className="flex min-w-0 flex-col gap-3" data-deputies={scope.kind}>
      {notice && <Notice tone="info"><span data-deputies-notice="">{notice}</span></Notice>}
      {state.status === 'loading' && <SkeletonRows rows={2} label={t('specs.deputies.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={deputyProblem(state.error)} onRetry={reload} />}
      {state.status === 'ready' && (
        <>
          <DeputyList
            items={listed(state.data, scope, me.userId)}
            me={me.userId}
            empty={t(scope.kind === 'mine' ? 'specs.deputies.emptyMine' : 'specs.deputies.empty')}
            onChange={(entry) => setOpen({ kind: 'change', entry })}
            onEnd={(entry) => setOpen({ kind: 'end', entry })}
          />
          {isAlone ? <p className="text-label-sm text-foreground/70" data-deputies-nobody="">{t('specs.deputies.nobodyElse')}</p> : (
            <div>
              <SecondaryButton onClick={() => setOpen({ kind: 'set' })} data-deputy-set="">{t('specs.deputies.set')}</SecondaryButton>
            </div>
          )}
        </>
      )}
      {form && (
        <DeputyDialog
          client={client}
          orgId={orgId}
          me={me}
          scope={scope}
          entry={open.kind === 'change' ? open.entry : null}
          people={people}
          onClose={() => setOpen(null)}
          onDone={(saved) => {
            setNotice(t('specs.deputies.saved', namesOf(saved)))
            setOpen(null)
            refresh()
          }}
        />
      )}
      {open?.kind === 'end' && (
        <EndDialog
          names={namesOf(open.entry)}
          end={() => client.call('specs.deputies.end', { params: { orgId, deputyId: open.entry.id } })}
          onClose={() => setOpen(null)}
          onGone={refresh}
          onEnded={() => {
            setNotice(t('specs.deputies.ended', namesOf(open.entry)))
            setOpen(null)
            refresh()
          }}
        />
      )}
    </div>
  )
}

/** Asks before it is ended. The settings pages' `ConfirmDialog` needs an organisation's address, which the account has not. */
function EndDialog({ names, end, onClose, onGone, onEnded }: { names: { deputy: string; name: string }; end(): Promise<unknown>; onClose(): void; onGone(): void; onEnded(): void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<DeputyProblem | null>(null)
  const running = useRef(false)

  async function submit() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await end()
      onEnded()
    } catch (error) {
      const refused = deputyProblem(error)
      setProblem(refused)
      if (refused.gone) onGone()
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="end-deputy"
      title={t('specs.deputies.end.title', names)}
      description={<p>{t('specs.deputies.end.description', names)}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-disabled={busy} data-deputy-end-confirm="">{t(busy ? 'specs.deputies.end.busy' : 'specs.deputies.end.confirm')}</DangerButton>
        </>
      }
    >
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** The organisation's people, read when a form opens the first time. */
function usePeople(client: SpecsClient, orgId: string, wanted: boolean): PeopleLoad {
  const [people, setPeople] = useState<PeopleLoad>({ status: 'loading' })
  useEffect(() => {
    if (!wanted) return
    let over = false
    loadOrgPeople(client, orgId).then(
      (value) => { if (!over) setPeople({ status: 'ready', value }) },
      (error) => { if (!over) setPeople({ status: 'error', error }) },
    )
    return () => {
      over = true
    }
  }, [client, orgId, wanted])
  return people
}

/** The entries (component tests render it with `react-dom/server`). */
export function DeputyList({ items, me, empty, onChange, onEnd }: { items: readonly SpecDeputy[]; me: string; empty: string; onChange(entry: SpecDeputy): void; onEnd(entry: SpecDeputy): void }) {
  if (items.length === 0) return <p className="rounded-lg border border-border bg-sunken p-3 text-label-sm text-muted-foreground" data-deputies-empty="">{empty}</p>
  return (
    <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border" data-deputies-list={items.length}>
      {items.map((entry) => <DeputyRow key={entry.id} entry={entry} me={me} onChange={onChange} onEnd={onEnd} />)}
    </ul>
  )
}

function DeputyRow({ entry, me, onChange, onEnd }: { entry: SpecDeputy; me: string; onChange(entry: SpecDeputy): void; onEnd(entry: SpecDeputy): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const somebody = t('specs.approvals.someone')
  const deputy = entry.deputy.displayName ?? somebody
  const name = entry.person.displayName ?? somebody
  const days = { from: dayWords(entry.from, locale), until: dayWords(entry.until, locale) }
  const where = [
    entry.projects === null ? t('specs.deputies.row.everywhere') : entry.projects.length > 0 ? t('specs.deputies.row.projects', { projects: entry.projects.map((p) => p.name).join(', ') }) : null,
    entry.otherProjects > 0 ? t('specs.deputies.row.hidden', { count: entry.otherProjects }) : null,
  ].filter((part): part is string => part !== null)
  return (
    <li className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 p-3" data-deputy={entry.id} data-deputy-state={entry.state}>
      <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1 text-label-sm wrap-anywhere">
        <p className="font-medium" data-deputy-who="">{t(rowKey(entry, me), { deputy, name })}</p>
        <p data-deputy-days="">
          {t(entry.state === 'now' ? 'specs.deputies.row.now' : 'specs.deputies.row.later', days)}
          {entry.timeZone !== browserTimeZone() && <span className="text-foreground/70"> {t('specs.deputies.row.zone', { timeZone: zoneName(entry.timeZone) })}</span>}
        </p>
        <p className="text-foreground/70" data-deputy-places="">{where.join(' ')}</p>
        {entry.setBy && <p className="text-foreground/70" data-deputy-set-by="">{t('specs.deputies.row.setBy', { name: entry.setBy.displayName ?? somebody })}</p>}
        {entry.missing.length > 0 && (
          <div className="text-foreground/90">
            <p>{t('specs.deputies.missing.title', { deputy, name })}</p>
            <MissingRoles missing={entry.missing} />
          </div>
        )}
      </div>
      {(entry.mayChange || entry.mayEnd) && (
        <div className="flex flex-wrap gap-2">
          {entry.mayChange && <SecondaryButton onClick={() => onChange(entry)} aria-label={t('specs.deputies.changeOf', { deputy, name })} data-deputy-change="">{t('specs.deputies.change')}</SecondaryButton>}
          {entry.mayEnd && <SecondaryButton onClick={() => onEnd(entry)} aria-label={t('specs.deputies.end.of', { deputy, name })} data-deputy-end="">{t('specs.deputies.end.confirm')}</SecondaryButton>}
        </div>
      )}
    </li>
  )
}

/** The card of the account and of the organisation's Members page. */
export function DeputiesCard({ id, title, subtitle, children }: { id: string; title: string; subtitle: string; children: ReactNode }) {
  return <SettingsCard id={id} icon={UserRoundCheck} title={<span className="wrap-anywhere">{title}</span>} subtitle={subtitle}>{children}</SettingsCard>
}
