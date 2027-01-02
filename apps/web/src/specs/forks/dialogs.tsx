/** RPO-15: which repository is the base and which are its forks, and which forks the agent reads, with the cost of each. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FORK_LIMITS, type ProductForks, type SetForksBody } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { costWords } from '../agent/model'
import { usePress } from '../compare-systems/parts'
import { WithoutPrice } from '../agent/without-price'
import { SpecsProblemNotice } from '../components/parts'
import { BothChanged, CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useOpened, writtenMeanwhile } from '../../shell/opened'
import { bodyOf, formOf, formProblems, forksProblem, lostBy, startable, type ForkForm, type NamedFork } from './model'

/** The form, apart from its state (unit tests render it with `react-dom/server`). */
export function ForkFields({ form, data, busy, tried, onChange }: { form: ForkForm; data: Pick<ProductForks, 'base' | 'forks' | 'repositories'>; busy: boolean; tried: boolean; onChange(form: ForkForm): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const names = new Map(data.repositories.map((r) => [r.id, r.fullName]))
  const problems = tried ? formProblems(form) : new Map<string | null, { key: string }>()
  const whole = problems.get(null)
  const lost = lostBy(form, data)
  const row = (repositoryId: string, change: Partial<NamedFork>) => onChange({ ...form, rows: form.rows.map((r) => (r.repositoryId === repositoryId ? { ...r, ...change } : r)) })
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-base`} className="text-label-sm font-medium">{t('specs.forks.edit.base')}</label>
        <select id={`${id}-base`} className={SPECS_FIELD} value={form.baseId} disabled={busy} aria-describedby={`${id}-base-hint`} onChange={(e) => onChange({ ...form, baseId: e.target.value })} data-forks-base="">
          <option value="">{t('specs.forks.edit.noBase')}</option>
          {data.repositories.map((r) => <option key={r.id} value={r.id}>{r.fullName}</option>)}
        </select>
        <p id={`${id}-base-hint`} className="text-label-sm text-foreground/70">{t('specs.forks.edit.baseHint')}</p>
      </div>
      {form.baseId && (
        <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={`${id}-forks-hint`}>
          <legend className="text-label-sm font-medium">{t('specs.forks.edit.forks')}</legend>
          <p id={`${id}-forks-hint`} className="text-label-sm text-foreground/70">{t('specs.forks.edit.forksHint')}</p>
          <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
            {form.rows.filter((r) => r.repositoryId !== form.baseId).map((r) => {
              const problem = problems.get(r.repositoryId)
              const field = `${id}-${r.repositoryId}`
              return (
                <li key={r.repositoryId} className="flex min-w-0 flex-col gap-2 p-3 text-label-sm" data-fork-choice={names.get(r.repositoryId)}>
                  <label className="flex min-w-0 items-start gap-2">
                    <input type="checkbox" className="mt-0.5 shrink-0" checked={r.isFork} disabled={busy} onChange={(e) => row(r.repositoryId, { isFork: e.target.checked })} />
                    <span className="min-w-0 wrap-anywhere">{names.get(r.repositoryId)}</span>
                  </label>
                  {r.isFork && (
                    <div className="flex min-w-0 flex-col gap-1 ps-6">
                      <label htmlFor={field} className="font-medium">{t('specs.forks.edit.name')}<span className="sr-only"> ({names.get(r.repositoryId)})</span></label>
                      <input id={field} type="text" className={SPECS_FIELD} value={r.name} maxLength={FORK_LIMITS.nameChars} disabled={busy} autoComplete="off" dir="auto" aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${field}-problem` : undefined} onChange={(e) => row(r.repositoryId, { name: e.target.value })} data-fork-name="" />
                      {problem && <p id={`${field}-problem`} className="text-destructive" data-fork-name-problem="">{t(problem.key)}</p>}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </fieldset>
      )}
      {lost.length > 0 && <p className="rounded-md border border-info/50 bg-info/10 px-3 py-2 text-label-sm wrap-anywhere" role="status" data-forks-lost={lost.length}>{t('specs.forks.edit.lost', { names: formatList(lost, { locale: i18n.language || 'en' }) })}</p>}
      {whole && <p className="text-label-sm text-destructive" role="alert" data-forks-problem="">{t(whole.key, 'values' in whole ? (whole.values as Record<string, number>) : undefined)}</p>}
    </>
  )
}

type ForksSeen = NonNullable<SetForksBody['was']>

export function EditForksDialog({ data, onSave, onClose }: { data: ProductForks; onSave(body: SetForksBody): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const opened = useOpened(() => ({ baseId: data.base?.id ?? null, forks: data.forks.map((f) => ({ repositoryId: f.repository.id, name: f.name })) }))
  const [form, setForm] = useState(() => formOf(data))
  const [tried, setTried] = useState(false)
  const [theirs, setTheirs] = useState<Partial<ForksSeen> | null>(null)
  const { busy, problem, press } = usePress(() => {}, (error) => {
    const now = writtenMeanwhile(error)
    setTheirs(now)
    return now ? CHANGED_MEANWHILE : forksProblem(error)
  })
  const repository = (id: string | null) => data.repositories.find((r) => r.id === id)?.fullName ?? t('specs.forks.edit.noBase')
  const fields = useRef<HTMLDivElement>(null)
  return (
    <SettingsDialog
      name="edit-forks"
      wide
      scrollBody
      title={t('specs.forks.edit.title')}
      description={<p>{t('specs.forks.edit.intro')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (formProblems(form).size === 0) return void press(() => opened.send((was) => onSave({ ...bodyOf(form), was })))
        // the first name that is wrong, once it says so
        requestAnimationFrame(() => fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-forks-save="">{t(busy ? 'specs.forks.edit.saving' : 'specs.forks.edit.save')}</PrimaryButton>
        </>
      }
    >
      <div ref={fields} className="flex min-w-0 flex-col gap-4">
        <ForkFields form={form} data={data} busy={busy} tried={tried} onChange={setForm} />
      </div>
      <SpecsProblemNotice problem={problem} />
      {theirs && (
        <BothChanged
          fields={[
            theirs.baseId !== undefined && [t('specs.forks.edit.base'), repository(theirs.baseId)],
            theirs.forks !== undefined && [t('specs.forks.edit.forks'), theirs.forks.map((f) => `${f.name} (${repository(f.repositoryId)})`).join(', ') || t('specs.meanwhile.empty')],
          ]}
        />
      )}
    </SettingsDialog>
  )
}

/** Each fork with what is left to read and what that costs, apart from its state. */
export function StartFields({ data, isUnpriced = false, chosen, busy, onChange }: { data: Pick<ProductForks, 'forks'>; /** Nobody entered a price for the agent's model. */ isUnpriced?: boolean; chosen: ReadonlySet<string>; busy: boolean; onChange(chosen: Set<string>): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const cost = (low: number, high: number) => t('specs.forks.cost', { low: costWords(low, locale), high: costWords(high, locale) })
  const forks = startable(data)
  const picked = forks.filter((f) => chosen.has(f.compared!.id))
  const sum = (of: 'lowUsd' | 'highUsd') => picked.reduce((all, f) => all + f.compared!.estimate![of], 0)
  return (
    <>
      <fieldset className="min-w-0">
        <legend className="mb-2 text-label-sm font-medium">{t('specs.forks.start.which')}</legend>
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
          {forks.map((f) => {
            const { id, estimate: e } = f.compared!
            return (
              <li key={id} data-fork-start={f.name}>
                <label className="flex min-w-0 items-start gap-2 p-3 text-label-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 shrink-0"
                    checked={chosen.has(id)}
                    disabled={busy}
                    onChange={(event) => {
                      const next = new Set(chosen)
                      if (event.target.checked) next.add(id)
                      else next.delete(id)
                      onChange(next)
                    }}
                  />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-medium wrap-anywhere" dir="auto">{f.name}</span>
                    <span className="text-foreground/70">{t('specs.forks.start.reads', n(e!.items))} {t('specs.forks.start.files', n(e!.files))}</span>
                    {!isUnpriced && <span data-fork-start-cost="">{cost(e!.lowUsd, e!.highUsd)}</span>}
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
      </fieldset>
      <p className="text-label font-semibold" role="status" data-forks-start-sum={picked.length}>{picked.length === 0 ? t('specs.forks.start.nothing') : isUnpriced ? `${t('specs.forks.start.sum', n(picked.length))} ${t('specs.agent.price.costNotKnown')}` : `${t('specs.forks.start.sum', n(picked.length))} ${cost(sum('lowUsd'), sum('highUsd'))}`}</p>
      {isUnpriced && picked.length > 0 && <p className="text-label-sm"><WithoutPrice of="cost" /></p>}
    </>
  )
}

export function StartForksDialog({ data, isUnpriced, onStart, onClose }: { data: ProductForks; isUnpriced: boolean; onStart(comparisonIds: string[]): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const [chosen, setChosen] = useState(() => new Set(startable(data).map((f) => f.compared!.id)))
  const { busy, problem, press } = usePress(() => {}, forksProblem)
  // one that somebody else started meanwhile is not started again
  const ids = startable(data).map((f) => f.compared!.id).filter((id) => chosen.has(id))
  return (
    <SettingsDialog
      name="start-forks"
      wide
      scrollBody
      title={t('specs.forks.start.title')}
      description={<p>{t('specs.forks.start.intro')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        if (ids.length > 0) void press(() => onStart(ids))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || ids.length === 0} aria-disabled={busy || ids.length === 0} data-forks-start-confirm="">{t(busy ? 'specs.forks.start.busy' : 'specs.forks.start.confirm')}</PrimaryButton>
        </>
      }
    >
      <StartFields data={data} isUnpriced={isUnpriced} chosen={chosen} busy={busy} onChange={setChosen} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
