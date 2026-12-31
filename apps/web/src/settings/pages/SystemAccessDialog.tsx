/**
 * MCH-12: for whom a system of the company's network is open: nobody, all workspaces, or those that are chosen here, one by one or by a repository
 * that they work in. Somebody else's change in the meantime is told, and nothing of it is overwritten before the person saw it.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { NETWORK_LIMITS, type NetworkSystem, type OpenFor, type Repository, type Workspace } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { platform } from '../../shell/platform'
import { repositoryChoices } from '../../shell/repository-choices'
import { ChoiceCards } from '../components/ChoiceCards'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { ListSearch } from '../components/SettingsList'
import { useLoaded } from '../components/use-loaded'
import { useSettled } from '../components/use-settled'
import { formatDate } from '../format'
import type { SettingsProblem } from '../settings-errors'
import { accessProblem, bodyOf, choiceOf, databaseNames, found, isSame, isUnfinished, isWeb, otherNames, problemKey, toggled, type Choice, type Named } from './private-network-model'

const WORKSPACE_PAGES_MAX = 10
/** So many of each are listed at once; the search finds the others. */
const LISTED = 100

async function allWorkspaces(orgId: string): Promise<Workspace[]> {
  const all: Workspace[] = []
  let cursor: string | undefined
  for (let page = 0; page < WORKSPACE_PAGES_MAX; page++) {
    const answer: { items: Workspace[]; nextCursor: string | null } = await platform.call('workspaces.list', { params: { orgId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    all.push(...answer.items)
    if (!answer.nextCursor) break
    cursor = answer.nextCursor
  }
  return all.sort((a, b) => a.name.localeCompare(b.name))
}

function Rows({ title, items, chosen, disabled, onToggle, name }: { title: string; items: readonly Named[]; chosen: readonly Named[]; disabled: boolean; onToggle(one: Named): void; name: string }) {
  const { t } = useTranslation()
  const id = useId()
  if (items.length === 0) return null
  return (
    <fieldset aria-labelledby={id} className="flex min-w-0 flex-col" data-system-rows={name}>
      <span id={id} className="px-3 pb-1 pt-2 text-caption font-medium text-secondary">{title}</span>
      {items.slice(0, LISTED).map((one) => (
        <label key={one.id} className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2.5 px-3 py-1 text-label-sm hover:bg-fill-hover has-[:focus-visible]:bg-fill-hover">
          <input type="checkbox" className="size-4 shrink-0 accent-accent-solid" checked={chosen.some((other) => other.id === one.id)} disabled={disabled} onChange={() => onToggle(one)} data-system-pick={one.id} />
          <bdi className="min-w-0 wrap-anywhere">{one.name}</bdi>
        </label>
      ))}
      {items.length > LISTED && <span className="px-3 py-1 text-label-sm text-secondary">{t('web.settings.systems.pick.more', { number: formatNumber(items.length - LISTED) })}</span>}
    </fieldset>
  )
}

/** The chosen ones, each with a button that takes it out, above a list of all with a search. */
function Picker({ orgId, choice, disabled, onChange }: { orgId: string; choice: Choice; disabled: boolean; onChange(next: Choice): void }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const search = useSettled(text.trim().slice(0, 100), 250)
  const workspaces = useLoaded(`system-workspaces:${orgId}`, () => allWorkspaces(orgId))
  const repositories = useLoaded<Repository[]>(`system-repositories:${orgId}:${search}`, async () => (await platform.call('repositories.list', { params: { orgId }, query: { limit: 100, ...(search ? { query: search } : {}) } })).items)
  const [listed, asked] = useMemo(
    () => [
      workspaces.state.status === 'ready' ? found(workspaces.state.data, text) : [],
      repositories.state.status === 'ready' ? repositoryChoices(repositories.state.data, new Set()) : [],
    ],
    [workspaces.state, repositories.state, text],
  )
  const isLoading = workspaces.state.status === 'loading' || repositories.state.status === 'loading'
  const failed = [workspaces, repositories].find((one) => one.state.status === 'error')
  const chosen = [...choice.workspaces.map((one) => ({ ...one, kind: 'workspaces' as const })), ...choice.repositories.map((one) => ({ ...one, kind: 'repositories' as const }))]
  const toggle = (kind: 'workspaces' | 'repositories') => ({ id, name }: Named) => onChange({ ...choice, [kind]: toggled(choice[kind], { id, name }) })
  return (
    <div className="flex min-w-0 flex-col gap-3" data-system-picker="">
      {chosen.length > 0 && (
        <ul aria-label={t('web.settings.systems.pick.chosen')} className="flex min-w-0 flex-wrap gap-2">
          {chosen.map((one) => (
            <li key={one.id} className="flex min-w-0 items-center gap-1 rounded-md border border-border bg-sunken ps-2.5 text-label-sm">
              <bdi className="min-w-0 wrap-anywhere">{one.name}</bdi>
              <button type="button" disabled={disabled} className="grid size-8 shrink-0 place-items-center rounded-md text-secondary hover:text-foreground" aria-label={t('web.settings.systems.pick.remove', { name: one.name })} onClick={() => toggle(one.kind)(one)} data-system-unpick={one.id}>
                <X aria-hidden="true" className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <ListSearch label={t('web.settings.systems.pick.search')} value={text} onChange={setText} />
      <div className="flex max-h-64 min-w-0 flex-col overflow-y-auto rounded-md border border-border py-1" role="group" aria-label={t('web.settings.systems.pick.list')}>
        <Rows name="workspaces" title={t('web.settings.systems.pick.workspaces')} items={listed} chosen={choice.workspaces} disabled={disabled} onToggle={toggle('workspaces')} />
        <Rows name="repositories" title={t('web.settings.systems.pick.repositories')} items={asked} chosen={choice.repositories} disabled={disabled} onToggle={toggle('repositories')} />
        {isLoading && <span role="status" className="px-3 py-2 text-label-sm text-secondary">{t('web.shell.loading')}</span>}
        {!isLoading && !failed && listed.length + asked.length === 0 && <span role="status" className="px-3 py-2 text-label-sm text-secondary">{t(text.trim() ? 'web.settings.table.noMatch' : 'web.settings.systems.pick.none')}</span>}
      </div>
      {failed?.state.status === 'error' && <LoadFailed error={failed.state.error} onRetry={failed.reload} name="system-picker" />}
    </div>
  )
}

export interface SystemAccessDialogProps {
  orgId: string
  system: NetworkSystem
  onClose(): void
  onSaved(system: NetworkSystem): void
  /** The list is not what the page shows any more. */
  onChanged(): void
}

export function SystemAccessDialog({ orgId, system: given, onClose, onSaved, onChanged }: SystemAccessDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [system, setSystem] = useState(given)
  const [choice, setChoice] = useState<Choice>(() => choiceOf(given))
  const [isBusy, setIsBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [isTold, setIsTold] = useState(false)
  const [meanwhile, setMeanwhile] = useState<string | null>(null)
  const cannotOpen = system.problem === 'gone' || system.problem === 'name_taken'
  const names = otherNames(system)
  const isTooMany = choice.workspaces.length > NETWORK_LIMITS.openings || choice.repositories.length > NETWORK_LIMITS.openings
  const missing = isUnfinished(choice) ? t('web.settings.systems.pick.missing') : isTooMany ? t('web.settings.systems.pick.tooMany', { max: NETWORK_LIMITS.openings }) : null

  const describe = ({ access }: NetworkSystem) =>
    access.openFor === 'all' ? t('web.settings.systems.all') : access.openFor === 'nobody' ? t('web.settings.systems.closed') : formatList([...access.workspaces, ...access.repositories].map((one) => one.name), { locale })

  async function save() {
    if (isBusy) return
    setIsTold(true)
    if (missing) return
    if (isSame(choice, system)) return onClose()
    setIsBusy(true)
    setProblem(null)
    setMeanwhile(null)
    try {
      onSaved((await platform.call('network.systems.setAccess', { params: { orgId, systemId: system.id }, body: bodyOf(choice, system.version) })).system)
    } catch (error) {
      const said = accessProblem(error)
      if (said.meanwhile) {
        setSystem(said.meanwhile)
        setMeanwhile(t('web.settings.systems.changedMeanwhile', { now: describe(said.meanwhile) }))
        onChanged()
      } else {
        setProblem(said.problem)
        if (said.problem.gone || said.problem.key === problemKey('gone')) onChanged()
      }
      setIsBusy(false)
    }
  }

  const pick = (openFor: OpenFor) => {
    setChoice({ ...choice, openFor })
    setIsTold(false)
  }
  return (
    <SettingsDialog
      name="system-access"
      wide="lg"
      scrollBody
      busy={isBusy}
      title={t('web.settings.systems.dialogTitle', { name: system.name })}
      description={
        <>
          <p dir="ltr" className="font-mono wrap-anywhere">{system.address}</p>
          {names.length > 0 && <p className="wrap-anywhere">{t('web.settings.systems.otherNames', { names: formatList(names, { locale }) })}</p>}
          <p className="text-secondary">{t(system.signsIn ? 'web.settings.systems.relaySignsIn' : 'web.settings.systems.programSignsIn')}{(system.readsOnly || system.limited) && ` ${t(system.readsOnly ? 'web.settings.systems.readsHelp' : 'web.settings.systems.limitedHelp')}`}</p>
          {system.access.by && system.access.at && !system.access.changed && <p className="text-secondary" data-system-by="">{t(system.access.openFor === 'nobody' ? 'web.settings.systems.closedBy' : 'web.settings.systems.openedBy', { name: system.access.by.name, date: formatDate(system.access.at, locale) ?? '' })}</p>}
        </>
      }
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton disabled={isBusy} onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy} aria-disabled={isBusy} data-system-save="">{isBusy ? t('web.settings.network.saving') : t('web.settings.network.save')}</PrimaryButton>
        </>
      }
    >
      {system.problem && <Notice>{t(problemKey(system.problem))}</Notice>}
      {system.access.changed && <Notice tone="info">{t('web.settings.systems.changedHelp')}</Notice>}
      {system.databases.length > 0 && <p className="text-label-sm text-secondary wrap-anywhere" data-system-databases-help="">{t('web.settings.systems.databasesHelp', { names: databaseNames(system, t, locale) })}</p>}
      <div className="@container flex min-w-0 flex-col gap-3">
        <h3 id={`${id}-who`} className="text-label-sm font-medium">{t('web.settings.systems.who')}</h3>
        <ChoiceCards<OpenFor>
          labelledBy={`${id}-who`}
          name="system"
          value={choice.openFor}
          disabled={isBusy}
          onPick={pick}
          choices={[
            { value: 'nobody', name: t('web.settings.systems.choice.nobody'), hint: t('web.settings.systems.choice.nobodyHint') },
            ...(cannotOpen
              ? []
              : [
                  { value: 'all' as const, name: t('web.settings.systems.all'), hint: t('web.settings.systems.choice.allHint') },
                  { value: 'some' as const, name: t('web.settings.systems.choice.some'), hint: t('web.settings.systems.choice.someHint') },
                ]),
          ]}
        />
        {choice.openFor === 'some' && !cannotOpen && <Picker orgId={orgId} choice={choice} disabled={isBusy} onChange={(next) => { setChoice(next); setIsTold(false) }} />}
      </div>
      {isTold && missing && <Notice>{missing}</Notice>}
      {meanwhile && <Notice>{meanwhile}</Notice>}
      <ProblemNotice problem={problem} inline />
      {isWeb(system) || choice.openFor === 'nobody' || system.signsIn ? null : <p className="text-label-sm text-secondary">{t('web.settings.systems.databaseHelp')}</p>}
    </SettingsDialog>
  )
}
