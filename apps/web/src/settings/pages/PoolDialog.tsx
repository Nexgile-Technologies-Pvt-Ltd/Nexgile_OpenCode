/**
 * MCH-10: makes a pool of own machines, or changes it: its name, for whom it is, whether their workspaces run nowhere else, and what happens when it is full.
 * Which machines belong to it is chosen at the machine (`MachineDetails.tsx`).
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MachinePool, PoolUsedBy, PoolWhenFull, Repository } from '@nexgile/platform-client'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { PersonToList } from '../../specs/components/PersonPicker'
import { useOrgPeople } from '../../specs/hooks/useOrgPeople'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { wholeList } from '../../shell/whole-list'
import { repositoryChoices } from '../../shell/repository-choices'
import { ChoiceCards } from '../components/ChoiceCards'
import { Choice } from '../components/form-fields'
import { LoadFailed } from '../components/LoadFailed'
import { PickedChips, PickRows } from '../components/PickRows'
import { toggled } from '../components/picked'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { ListSearch } from '../components/SettingsList'
import { useLoaded } from '../components/use-loaded'
import { useSettled } from '../components/use-settled'
import type { SettingsProblem } from '../settings-errors'
import { useAffected } from './AffectedWorkspaces'
import { bindsNow, formOf, isSamePool, NEW_POOL, poolBody, poolFault, poolProblem, type PoolForm } from './pools-model'

function Repositories({ form, disabled, onChange }: { form: PoolForm; disabled: boolean; onChange(next: Partial<PoolForm>): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [text, setText] = useState('')
  const search = useSettled(text.trim().slice(0, 100), 250)
  const list = useLoaded<Repository[]>(`pool-repositories:${org.orgId}:${search}`, async () => (await platform.call('repositories.list', { params: { orgId: org.orgId }, query: { ...wholeList(org.orgId), limit: 100, ...(search ? { query: search } : {}) } })).items)
  const items = useMemo(() => (list.state.status === 'ready' ? repositoryChoices(list.state.data, new Set()) : []), [list.state])
  const toggle = (one: { id: string; name: string }) => onChange({ repositories: toggled(form.repositories, { id: one.id, name: one.name }) })
  return (
    <div className="flex min-w-0 flex-col gap-2" data-pool-repositories="">
      <PickedChips items={form.repositories} disabled={disabled} onTakeOut={toggle} />
      <ListSearch label={t('web.settings.machines.pools.findRepository')} value={text} onChange={setText} />
      <div className="flex max-h-56 min-w-0 flex-col overflow-y-auto rounded-md border border-border py-1" role="group" aria-label={t('web.settings.machines.pools.repositories')}>
        <PickRows name="repositories" title={t('web.settings.machines.pools.repositories')} items={items} chosen={form.repositories} disabled={disabled} onToggle={toggle} />
        {list.state.status === 'loading' && <span role="status" className="px-3 py-2 text-label-sm text-secondary">{t('web.shell.loading')}</span>}
        {list.state.status === 'ready' && items.length === 0 && <span role="status" className="px-3 py-2 text-label-sm text-secondary">{t(search ? 'web.settings.table.noMatch' : 'web.settings.machines.pools.noRepository')}</span>}
      </div>
      {list.state.status === 'error' && <LoadFailed error={list.state.error} onRetry={list.reload} name="pool-repositories" />}
    </div>
  )
}

function People({ form, disabled, onChange }: { form: PoolForm; disabled: boolean; onChange(next: Partial<PoolForm>): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const members = useOrgPeople(platform, org.orgId)
  const chosen = useMemo(() => new Set(form.people.map((p) => p.id)), [form.people])
  return (
    <div className="flex min-w-0 flex-col gap-2" data-pool-people="">
      <PickedChips items={form.people} disabled={disabled} onTakeOut={(one) => onChange({ people: toggled(form.people, one) })} />
      <PersonToList
        people={members}
        exclude={chosen}
        busy={disabled}
        label={t('web.settings.machines.pools.addPerson')}
        onAdd={(person) => onChange({ people: [...form.people, { id: person.userId, name: person.displayName ?? t('web.settings.machines.people.unnamed') }] })}
      />
    </div>
  )
}

export interface PoolDialogProps {
  /** Null: a new one. */
  pool: MachinePool | null
  onClose(): void
  onSaved(pool: MachinePool): void
  onRemoved(pool: MachinePool): void
  /** The page's list is not what is so any more. */
  onChanged(): void
}

export function PoolDialog({ pool, onClose, onSaved, onRemoved, onChanged }: PoolDialogProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [before] = useState<PoolForm>(() => (pool ? formOf(pool, t('web.settings.machines.people.unnamed')) : NEW_POOL))
  const [form, setForm] = useState(before)
  const [doing, setDoing] = useState<'save' | 'remove' | null>(null)
  const isBusy = doing !== null
  const [isTold, setTold] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const { attempt, dialog } = useAffected()
  const fault = poolFault(form)
  const change = (next: Partial<PoolForm>) => {
    setForm({ ...form, ...next })
    setProblem(null)
  }

  const run = async (what: 'save' | 'remove', act: () => Promise<boolean>) => {
    if (isBusy) return
    setDoing(what)
    setProblem(null)
    try {
      if (await act()) return
    } catch (error) {
      setProblem(poolProblem(error))
      onChanged()
    }
    setDoing(null)
  }
  const save = () => {
    setTold(true)
    if (fault) return
    if (pool && isSamePool(form, before)) return onClose()
    const body = poolBody(form)
    const params = { orgId: org.orgId }
    void run('save', async () => {
      const answer = await attempt((accepted) =>
        pool ? platform.call('machines.pools.update', { params: { ...params, poolId: pool.id }, body: { ...body, version: pool.version, ...accepted } }) : platform.call('machines.pools.create', { params, body: { ...body, ...accepted } }))
      if (answer) onSaved(answer.pool)
      return answer !== null
    })
  }
  const remove = (gone: MachinePool) =>
    void run('remove', async () => {
      const done = await attempt(async (accepted) => {
        await platform.call('machines.pools.remove', { params: { orgId: org.orgId, poolId: gone.id }, body: accepted })
        return true
      })
      if (done) onRemoved(gone)
      return done !== null
    })

  return (
    <>
      <SettingsDialog
        name="machine-pool"
        wide="lg"
        scrollBody
        busy={isBusy}
        title={pool ? t('web.settings.machines.pools.changeTitle', { name: pool.name }) : t('web.settings.machines.pools.new')}
        description={<p>{t('web.settings.machines.pools.text')}</p>}
        onClose={onClose}
        onSubmit={save}
        actions={
          <>
            {pool && <DangerButton className="sm:me-auto" disabled={isBusy} onClick={() => remove(pool)} data-pool-remove="">{t('web.settings.machines.pools.remove')}</DangerButton>}
            <SecondaryButton disabled={isBusy} onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
            <PrimaryButton type="submit" disabled={isBusy} aria-disabled={isBusy} data-pool-save="">{t(doing === 'save' ? 'web.settings.network.saving' : 'common.save')}</PrimaryButton>
          </>
        }
      >
        <TextField
          id={`${id}-name`}
          label={t('web.settings.machines.pools.name')}
          placeholder={t('web.settings.machines.pools.namePlaceholder')}
          value={form.name}
          maxLength={100}
          disabled={isBusy}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => change({ name: event.target.value })}
        />
        <div className="@container flex min-w-0 flex-col gap-3">
          <h3 id={`${id}-for`} className="text-label-sm font-medium">{t('web.settings.machines.pools.columnFor')}</h3>
          <ChoiceCards<PoolUsedBy>
            labelledBy={`${id}-for`}
            name="pool"
            value={form.usedBy}
            disabled={isBusy}
            onPick={(usedBy) => change({ usedBy })}
            choices={[
              { value: 'asked', name: t('web.settings.machines.pools.for.asked'), hint: t('web.settings.machines.pools.for.askedHint') },
              { value: 'listed', name: t(org.personal ? 'web.settings.machines.pools.for.listedRepositories' : 'web.settings.machines.pools.for.listed'), hint: t('web.settings.machines.pools.for.listedHint') },
              { value: 'all', name: t('web.settings.machines.pools.for.all'), hint: t('web.settings.machines.pools.for.allHint') },
            ]}
          />
          {form.usedBy === 'listed' && <Repositories form={form} disabled={isBusy} onChange={change} />}
          {form.usedBy === 'listed' && !org.personal && <People form={form} disabled={isBusy} onChange={change} />}
        </div>
        {form.usedBy !== 'asked' && (
          <label className="flex min-w-0 cursor-pointer items-start gap-2.5 text-label-sm">
            <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent-solid" checked={form.onlyHere} disabled={isBusy} aria-describedby={`${id}-only`} onChange={(event) => change({ onlyHere: event.target.checked })} data-pool-only="" />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{t('web.settings.machines.pools.only')}</span>
              <span id={`${id}-only`} className="text-secondary">{t(form.usedBy === 'all' ? 'web.settings.machines.pools.onlyAllHint' : 'web.settings.machines.pools.onlyListedHint')}</span>
            </span>
          </label>
        )}
        {!bindsNow(form) && (
          <Choice<PoolWhenFull>
            legend={t('web.settings.machines.pools.full.title')}
            name="full"
            value={form.whenFull}
            busy={isBusy}
            onPick={(whenFull) => change({ whenFull })}
            options={[
              { value: 'wait', label: t('web.settings.machines.pools.full.waitChoice'), hint: t('web.settings.machines.pools.full.waitHint') },
              { value: 'cloud', label: t('web.settings.machines.pools.full.cloudChoice') },
            ]}
          />
        )}
        {isTold && fault && <Notice>{t(fault.key, fault.values)}</Notice>}
        <ProblemNotice problem={problem} inline />
      </SettingsDialog>
      {dialog}
    </>
  )
}
