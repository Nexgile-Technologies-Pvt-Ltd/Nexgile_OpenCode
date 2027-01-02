/** OLD-1: what is asked before something is made, changed or paid for. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_SORT_LIMITS, createIdempotencyKey, OLD_SYSTEM_LIMITS, type CodeSort, type OldSystem, type OldSystemView } from '@nexgile/platform-client'
import { amountText } from '../typed-numbers'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useWithoutPrice, WithoutPrice } from '../agent/without-price'
import { SpecsProblemNotice } from '../components/parts'
import { BothChanged } from '../components/SavedMeanwhile'
import { SPECS_FIELD } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import { budgetFault, budgetOffered } from '../old-specs/model'
import { describedBy, Field } from '../parity/parts'
import { aboutCost, amountOf, usd } from '../recovery/model'
import { useOpened, writtenMeanwhile } from '../../shell/opened'
import { autoFault, nameFault, oldSystemProblem, repositoryChoices, wholeWords } from './model'
import type { ProjectParams } from './useOldSystem'

/** Names a system and says which repositories it is in: a new one, or `system`, which then is changed. */
export function SystemDialog({ client, params, system, free, name: first, onClose, onStale, onSaved }: {
  client: SpecsClient
  params: ProjectParams
  system: Pick<OldSystem, 'id' | 'name' | 'repositories'> | null
  free: OldSystemView['free']
  /** The name to begin with. */
  name: string
  onClose(): void
  onStale(): void
  onSaved(view: OldSystemView): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSendOf(oldSystemProblem, onStale)
  const [name, setName] = useState(first)
  const own = system?.repositories ?? []
  const { opened, theirs, heard } = useOpened(() => ({ name: first, repositoryIds: own.map((r) => r.id) }))
  // somebody else may have taken one meanwhile: what can be chosen is what there is now, and what was sent without an answer
  const [asked, setAsked] = useState<OldSystemView['free']>([])
  const choices = repositoryChoices(own, free, busy || (problem && !problem.stale) ? asked : [])
  const [left, setLeft] = useState<ReadonlySet<string>>(() => new Set(system ? free.map((r) => r.id) : []))
  const chosen = choices.filter((r) => !left.has(r.id)).map((r) => r.id)
  const [touched, setTouched] = useState(false)
  // the same words sent twice make one system, also when the first answer got lost
  const sent = useRef({ words: '', key: '' })
  const keyOf = (body: object) => {
    const words = JSON.stringify(body)
    if (sent.current.words !== words) sent.current = { words, key: createIdempotencyKey() }
    return { idempotencyKey: sent.current.key }
  }
  const fault = touched ? nameFault(name) : null
  const noneChosen = touched && chosen.length === 0
  const tooMany = chosen.length > OLD_SYSTEM_LIMITS.repositories
  const save = () => {
    setTouched(true)
    if (nameFault(name)) return void document.getElementById(id)?.focus()
    if (chosen.length === 0 || tooMany) return void document.getElementById(`${id}-repositories`)?.focus()
    const body = { name: name.trim(), repositoryIds: chosen }
    setAsked(choices.filter((r) => chosen.includes(r.id)))
    void send(async () => {
      if (!system) return onSaved(await client.call('specs.oldSystem.create', { params, body }, keyOf(body)))
      // only what this person changed: what somebody else changed meanwhile stays
      const isSame = chosen.length === opened.repositoryIds.length && chosen.every((one) => opened.repositoryIds.includes(one))
      const change = { ...(body.name !== opened.name && { name: body.name }), ...(!isSame && { repositoryIds: chosen }) }
      if (Object.keys(change).length === 0) return onClose()
      try {
        onSaved(await client.call('specs.oldSystem.update', { params: { ...params, systemId: system.id }, body: { ...change, was: opened } }))
      } catch (error) {
        heard(error)
        // together it would be none, or too many: the list shows what is in it now, and the person chooses again
        const now = (writtenMeanwhile(error) as { repositoryIds?: string[] } | null)?.repositoryIds
        if (now) setLeft((before) => new Set([...before].filter((one) => !now.includes(one))))
        throw error
      }
    })
  }
  return (
    <SettingsDialog
      name="old-system"
      title={t(system ? 'specs.oldSystem.edit.title' : 'specs.oldSystem.new.title')}
      description={t(system ? 'specs.oldSystem.edit.text' : 'specs.oldSystem.new.text')}
      busy={busy}
      onClose={onClose}
      onSubmit={save}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-old-system-save="">{t(system ? (busy ? 'specs.oldSystem.edit.busy' : 'specs.oldSystem.edit.save') : busy ? 'specs.oldSystem.new.busy' : 'specs.oldSystem.new.save')}</PrimaryButton>
        </>
      }
    >
      <Field id={id} label={t('specs.oldSystem.name.label')} hint={t('specs.oldSystem.name.hint')} fault={fault && t(fault === 'missing' ? 'specs.oldSystem.name.missing' : 'specs.oldSystem.name.tooLong', { max: formatNumber(OLD_SYSTEM_LIMITS.nameChars) })}>
        <input id={id} className={SPECS_FIELD} autoComplete="off" value={name} disabled={busy} onChange={(event) => setName(event.target.value)} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(id, true, fault !== null)} />
      </Field>
      <fieldset id={`${id}-repositories`} tabIndex={-1} className="flex min-w-0 flex-col gap-1 outline-none" aria-describedby={noneChosen || tooMany ? `${id}-none` : undefined} data-old-system-repositories={choices.length}>
        <legend className="mb-1 text-label-sm font-medium">{t('specs.oldSystem.repositories.label')}</legend>
        <div className="max-h-60 min-w-0 overflow-y-auto">
          {choices.map((r) => (
            <label key={r.id} className="flex min-h-11 min-w-0 items-center gap-2 text-label-sm wrap-anywhere">
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-accent"
                checked={!left.has(r.id)}
                disabled={busy}
                onChange={(event) => {
                  const next = new Set(left)
                  if (event.target.checked) next.delete(r.id)
                  else next.add(r.id)
                  setLeft(next)
                }}
              />
              <bdi>{r.fullName}</bdi>
            </label>
          ))}
        </div>
        {(noneChosen || tooMany) && <p id={`${id}-none`} className="text-label-sm text-destructive">{tooMany ? t('specs.oldSystem.repositories.tooMany', { max: formatNumber(OLD_SYSTEM_LIMITS.repositories) }) : t('specs.oldSystem.repositories.none')}</p>}
      </fieldset>
      <SpecsProblemNotice problem={problem} />
      {theirs?.name !== undefined && <BothChanged fields={[[t('specs.oldSystem.name.label'), theirs.name]]} />}
    </SettingsDialog>
  )
}

/** What the sorting may cost, before the agents look at the first (or the next) piece. */
export function SortStartDialog({ client, params, sort, onClose, onStale, onStarted }: {
  client: SpecsClient
  params: { orgId: string; projectId: string; sortId: string }
  sort: Pick<CodeSort, 'state' | 'budgetUsd' | 'spentUsd' | 'estimate' | 'waiting'>
  onClose(): void
  onStale(): void
  onStarted(sort: CodeSort): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSendOf(oldSystemProblem, onStale)
  const [typed, setTyped] = useState(() => String(budgetOffered(sort)))
  const [touched, setTouched] = useState(false)
  const fault = budgetFault(typed, sort.spentUsd)
  const shown = !touched || fault === null ? null : fault === 'wrong' ? t('specs.recovery.budget.wrong', { min: usd(CODE_SORT_LIMITS.budgetMinUsd), max: usd(CODE_SORT_LIMITS.budgetMaxUsd) }) : t('specs.oldSpecs.start.belowSpent', { spent: usd(sort.spentUsd) })
  const isFirst = sort.state === 'draft'
  const isUnpriced = useWithoutPrice(params.projectId)
  return (
    <SettingsDialog
      name="code-sort-start"
      title={t(isFirst ? 'specs.codeSort.start.title' : 'specs.codeSort.start.titleRest')}
      description={
        <>
          <p>
            {t('specs.codeSort.start.waiting', { count: sort.waiting.pieces, number: formatNumber(sort.waiting.pieces) })}
            {sort.estimate && !isUnpriced && <> {t(...aboutCost(sort.estimate))}</>}
          </p>
          <p>{t('specs.codeSort.start.text')}</p>
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return void document.getElementById(id)?.focus()
        void send(async () => onStarted(await client.call('specs.codeSorts.start', { params, body: { budgetUsd: amountOf(typed)! } })))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-code-sort-save="">{t(busy ? 'specs.oldSpecs.start.busy' : isFirst ? 'specs.oldSpecs.start.save' : 'specs.oldSpecs.start.continue')}</PrimaryButton>
        </>
      }
    >
      <Field id={id} label={t('specs.recovery.budget.label')} hint={sort.spentUsd > 0 ? t('specs.codeSort.start.hintSpent', { spent: usd(sort.spentUsd) }) : t('specs.codeSort.start.hint')} fault={shown}>
        <input id={id} inputMode="decimal" autoComplete="off" className={SPECS_FIELD} value={typed} disabled={busy} onChange={(event) => setTyped(event.target.value)} aria-invalid={shown ? true : undefined} aria-describedby={describedBy(id, true, shown !== null)} />
      </Field>
      {isUnpriced && <p className="text-label-sm"><WithoutPrice of="amount" /></p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** "Go on by itself up to $…": from now on, for all steps together. */
export function AutoDialog({ client, params, system, onClose, onStale, onSaved }: {
  client: SpecsClient
  params: ProjectParams
  system: Pick<OldSystem, 'id' | 'auto' | 'next' | 'steps'>
  onClose(): void
  onStale(): void
  onSaved(view: OldSystemView): void
}) {
  const { t, i18n } = useTranslation()
  const whole = wholeWords(system, t, i18n.language || 'en')
  const id = useId()
  const { busy, problem, send } = useSendOf(oldSystemProblem, onStale)
  const { auto } = system
  const isUnpriced = useWithoutPrice(params.projectId)
  const [on, setOn] = useState(true)
  const [typed, setTyped] = useState(() => (auto ? amountText(auto.budgetUsd) : ''))
  const [touched, setTouched] = useState(false)
  const shown = touched && on && autoFault(typed) ? t('specs.recovery.budget.wrong', { min: usd(OLD_SYSTEM_LIMITS.autoMinUsd), max: usd(OLD_SYSTEM_LIMITS.autoMaxUsd) }) : null
  return (
    <SettingsDialog
      name="old-system-auto"
      title={t('specs.oldSystem.auto.title')}
      description={
        <>
          <p>{t('specs.oldSystem.auto.text')}</p>
          {auto && <p>{t('specs.oldSystem.auto.again', { spent: usd(auto.spentUsd), budget: usd(auto.budgetUsd) })}</p>}
          {whole !== '' && !isUnpriced && <p data-old-system-auto-whole="">{whole}</p>}
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (on && autoFault(typed)) return void document.getElementById(id)?.focus()
        void send(async () => onSaved(await client.call('specs.oldSystem.update', { params: { ...params, systemId: system.id }, body: { auto: on ? { budgetUsd: amountOf(typed)! } : null } })))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || (!on && !auto)} data-old-system-auto-save="">{t(busy ? 'specs.oldSystem.edit.busy' : 'specs.oldSystem.edit.save')}</PrimaryButton>
        </>
      }
    >
      <label className="flex min-h-11 min-w-0 items-center gap-2 text-label-sm">
        <input type="checkbox" className="size-4 shrink-0 accent-accent" checked={on} disabled={busy} onChange={(event) => setOn(event.target.checked)} data-old-system-auto="" />
        {t('specs.oldSystem.auto.tick')}
      </label>
      {on && (
        <Field id={id} label={t('specs.recovery.budget.label')} hint={t('specs.oldSystem.auto.hint')} fault={shown}>
          <input id={id} inputMode="decimal" autoComplete="off" className={SPECS_FIELD} value={typed} disabled={busy} onChange={(event) => setTyped(event.target.value)} aria-invalid={shown ? true : undefined} aria-describedby={describedBy(id, true, shown !== null)} />
        </Field>
      )}
      {on && isUnpriced && <p className="text-label-sm"><WithoutPrice of="amount" /></p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
