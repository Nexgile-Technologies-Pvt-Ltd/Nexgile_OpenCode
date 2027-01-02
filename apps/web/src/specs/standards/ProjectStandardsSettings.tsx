/**
 * Standards, a tab of a project's settings (DSI-2): which of the organisation's kinds of project this one is (its Owners
 * and Admins change it), so which rules are for it, and the project's exceptions with **Ask for an exception** for people
 * who may edit its documents. Everyone who can see the project reads all of it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectStandards, SpecProjectDetail, StandardException } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { mergeLists } from '../../settings/keep-edits'
import { saveList } from '../../settings/merge-settings'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { standardsPath } from '../paths'
import { AskExceptionDialog, DecideExceptionDialog, WithdrawExceptionDialog } from './exception-dialogs'
import { standardsProblem, type StandardsProblem } from './model'
import { ExceptionCard, RuleLine } from './parts'

export interface ProjectStandardsViewProps {
  orgSlug: string
  value: ProjectStandards
  /** The kinds as ticked now. */
  kinds: readonly string[]
  busy: boolean
  problem: StandardsProblem | null
  said: string
  onKind(kind: string, on: boolean): void
  onSaveKinds(): void
  onAsk(): void
  onDecide(exception: StandardException, approve: boolean): void
  onWithdraw(exception: StandardException): void
}

const kindsDiffer = (a: readonly string[], b: readonly string[]) => a.length !== b.length || a.some((kind) => !b.includes(kind))

export function ProjectStandardsView(p: ProjectStandardsViewProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const { value } = p
  const live = value.exceptions.filter((e) => e.state === 'requested' || e.state === 'approved')
  const over = value.exceptions.filter((e) => e.state !== 'requested' && e.state !== 'approved')
  const changed = kindsDiffer(p.kinds, value.kinds)
  const cards = (items: readonly StandardException[]) => (
    <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-raised">
      {items.map((e) => <ExceptionCard key={e.id} orgSlug={p.orgSlug} exception={e} busy={p.busy} onDecide={p.onDecide} onWithdraw={p.onWithdraw} />)}
    </ul>
  )
  return (
    <div className="flex min-w-0 flex-col gap-5" data-project-standards={value.enabled ? 'on' : 'off'}>
      {!value.enabled && (
        <Notice tone="info">
          {t('specs.standards.project.off')} <ShellLink href={standardsPath(p.orgSlug)} className="underline underline-offset-2">{t('specs.standards.project.open')}</ShellLink>
        </Notice>
      )}
      <p className="sr-only" role="status" data-project-standards-said="">{p.said}</p>
      <SpecsProblemNotice problem={p.problem} />
      <section aria-labelledby="standards-kinds" className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-3`}>
        <h3 id="standards-kinds" className="text-label font-semibold">{t('specs.standards.project.kinds')}</h3>
        {value.allKinds.length === 0 ? (
          <p className="text-label-sm text-foreground/70">{t('specs.standards.project.noKinds')}</p>
        ) : (
          <fieldset className="flex min-w-0 flex-col gap-2" disabled={!value.mayChangeKinds || p.busy}>
            <legend className="mb-1.5 text-label-sm text-foreground/70">{who(value.mayChangeKinds ? 'specs.standards.project.kindsHint' : 'specs.standards.project.kindsRead')}</legend>
            {value.allKinds.map((kind) => (
              <label key={kind} className="flex min-w-0 items-center gap-2 text-label-sm">
                <input type="checkbox" checked={p.kinds.includes(kind)} onChange={(event) => p.onKind(kind, event.target.checked)} className="size-4 shrink-0 accent-accent-solid" data-project-kind={kind} />
                <span className="min-w-0 wrap-anywhere">{kind}</span>
              </label>
            ))}
          </fieldset>
        )}
        {value.mayChangeKinds && value.allKinds.length > 0 && (
          <div>
            <PrimaryButton onClick={p.onSaveKinds} disabled={!changed || p.busy} aria-disabled={!changed || p.busy} data-project-kinds-save="">{t('specs.standards.save')}</PrimaryButton>
          </div>
        )}
      </section>
      <section aria-labelledby="standards-exceptions" className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-3`}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 id="standards-exceptions" className="text-label font-semibold">{t('specs.standards.project.exceptions')}</h3>
          {value.mayAsk && value.rules.length > 0 && <SecondaryButton onClick={p.onAsk} disabled={p.busy} data-exception-ask="">{t('specs.standards.panel.ask')}</SecondaryButton>}
        </div>
        {live.length === 0 ? <p className="text-label-sm text-foreground/70" data-exceptions-none="">{t('specs.standards.project.noExceptions')}</p> : cards(live)}
        {over.length > 0 && (
          <details data-exceptions-over={over.length}>
            <summary className="cursor-pointer text-label-sm font-medium">{t('specs.standards.project.over', { count: over.length })}</summary>
            <div className="mt-2">{cards(over)}</div>
          </details>
        )}
      </section>
      <section aria-labelledby="standards-rules" className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-3`}>
        <h3 id="standards-rules" className="text-label font-semibold">{t('specs.standards.project.rules')}</h3>
        {value.rules.length === 0 ? (
          <p className="text-label-sm text-foreground/70">{t('specs.standards.project.noRules')}</p>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-raised" data-project-rules="">
            {value.rules.map((rule) => <li key={rule.id} className="p-3"><RuleLine rule={rule} /></li>)}
          </ul>
        )}
      </section>
    </div>
  )
}

type Dialog = { kind: 'ask' } | { kind: 'decide'; exception: StandardException; approve: boolean } | { kind: 'withdraw'; exception: StandardException } | null

export function ProjectStandardsSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t } = useTranslation()
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; value: ProjectStandards } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [kinds, setKinds] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<StandardsProblem | null>(null)
  const [said, setSaid] = useState('')
  const [dialog, setDialog] = useState<Dialog>(null)
  const reads = useRef(0)
  /** The kinds as the server has them. */
  const stored = useRef<readonly string[]>([])
  const params = { orgId: org.orgId, projectId: project.id }

  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const value = await client.call('specs.standards.project', { params: { orgId: org.orgId, projectId: project.id } })
      if (mine !== reads.current) return
      setState({ status: 'ready', value })
      // a choice that is not saved yet stays, also when the page reads again after an exception
      const was = stored.current
      stored.current = value.kinds
      setKinds((chosen) => mergeLists(chosen, was, value.kinds))
    } catch (error) {
      // what is on the screen stays when only a later read fails
      if (mine === reads.current) setState((s) => (s.status === 'ready' ? s : { status: 'error', error }))
    }
  }, [client, org.orgId, project.id])

  useEffect(() => {
    void load()
    return () => {
      reads.current += 1
    }
  }, [load])
  useChangedSettings(org.orgId, project.id, ['specs.standards.'], () => void load())

  useUnsavedSettings(state.status === 'ready' && kindsDiffer(kinds, state.value.kinds) && !busy)

  async function saveKinds() {
    if (busy || state.status !== 'ready') return
    setBusy(true)
    setProblem(null)
    setSaid('')
    try {
      const value = await saveList(kinds, state.value.kinds, (list, expected) => client.call('specs.standards.setKinds', { params, body: { kinds: list, expected } }))
      setState({ status: 'ready', value })
      stored.current = value.kinds
      setKinds(value.kinds)
      setSaid(t('specs.standards.saved'))
    } catch (error) {
      const found = standardsProblem(error)
      setProblem(found)
      if (found.notAllowed) onNotAllowed()
    } finally {
      setBusy(false)
    }
  }

  const done = (words: string) => {
    setDialog(null)
    setSaid(words)
    void load()
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <ProjectSettingsHeading title={t('specs.standards.title')} description={t('specs.standards.project.intro')} />
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.standards.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={standardsProblem(state.error)} onRetry={() => void load()} />}
      {state.status === 'ready' && (
        <ProjectStandardsView
          orgSlug={org.slug}
          value={state.value}
          kinds={kinds}
          busy={busy}
          problem={problem}
          said={said}
          onKind={(kind, on) => setKinds((now) => (on ? [...now, kind] : now.filter((k) => k !== kind)))}
          onSaveKinds={() => void saveKinds()}
          onAsk={() => setDialog({ kind: 'ask' })}
          onDecide={(exception, approve) => setDialog({ kind: 'decide', exception, approve })}
          onWithdraw={(exception) => setDialog({ kind: 'withdraw', exception })}
        />
      )}
      {dialog?.kind === 'ask' && state.status === 'ready' && (
        <AskExceptionDialog client={client} orgId={org.orgId} projectId={project.id} rules={state.value.rules} document={null} onAsked={() => done(t('specs.standards.ask.sent'))} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'decide' && (
        <DecideExceptionDialog
          client={client}
          orgId={org.orgId}
          exception={dialog.exception}
          approve={dialog.approve}
          onDone={() => done(t(dialog.approve ? 'specs.standards.decide.approved' : 'specs.standards.decide.rejected'))}
          onClose={(changed) => {
            setDialog(null)
            if (changed) void load()
          }}
        />
      )}
      {dialog?.kind === 'withdraw' && <WithdrawExceptionDialog client={client} orgId={org.orgId} exception={dialog.exception} onDone={() => done(t('specs.standards.withdraw.done'))} onClose={() => setDialog(null)} />}
    </div>
  )
}
