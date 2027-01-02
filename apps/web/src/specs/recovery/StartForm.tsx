/**
 * WHL-6: the one start of a run over the whole product (docs/specs/recovery-runs.md, "The start"). It says what an agent will read, asks only what
 * nobody can know (`start-model.ts`), and names what is missing with the way to get it. Whoever may start none reads what it does and who may.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CodeXml, FileText, Inbox, Lock, Play, Ticket, type LucideIcon } from 'lucide-react'
import { createIdempotencyKey, OLD_SYSTEM_LIMITS, RECOVERY_LIMITS, trackerName, type RecoveryRun, type RecoveryRunList, type RecoveryRunSummary, type RecoveryStart, type RecoveryStartRead } from '@nexgile/platform-client'
import { formatDate, formatLanguageName, formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { wayFromHere } from '../../shell/router'
import { WritesIn } from '../agent/chat/WritesIn'
import { OrConnectAi } from '../agent/missing-ai'
import { NOT_READY_KEYS } from '../agent/model'
import { LineSearch, useHasSearch } from '../components/ListSearch'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import { useModelWords } from '../model-words/use-model-words'
import { oldSystemProblem } from '../old-system/model'
import { describedBy, Field } from '../parity/parts'
import { knowledgePath, oldSystemStepPath, projectSettingsPath, takeOverPath, templatesPath } from '../paths'
import { projectAllows } from '../permissions'
import type { SpecsProblem } from '../specs-errors'
import { AmountInput, useAmountFault, type ProjectParams } from './dialogs'
import { recoveryProblem, usd } from './model'
import { Tick } from './parts'
import { sourceIcon, sourceName } from './ProductTreeCards'
import { readInOrder, readWords } from './product-tree'
import { asksOf, chosenCode, codeFor, faultsOf, firstAnswers, keepAnswers, keptAnswers, leaveKey, missingFor, oldSystemsOf, runBody, stillThere, type StartAnswers, type StartFault, type StartMissing } from './start-model'
import { WorkModelField } from './WorkModel'
import { holdsWords } from '../../shell/find-words'

const LINK = 'inline-flex min-h-9 w-fit items-center font-medium text-accent underline underline-offset-4 pointer-coarse:min-h-11'
/** Rows of documents before the others are folded. */
const SHOWN = 8

interface StartPlace {
  orgSlug: string
  project: Parameters<typeof projectAllows>[0] & { key: string; name: string }
}

const DOES = ['specs.wholeProduct.does.read', 'specs.wholeProduct.does.tree', 'specs.wholeProduct.does.write', 'specs.wholeProduct.does.report'] as const
/** The same for a product that nobody built: nothing about code. */
const DOES_WITHOUT_CODE = ['specs.wholeProduct.does.readTexts', 'specs.wholeProduct.does.tree', 'specs.wholeProduct.does.write', 'specs.wholeProduct.does.reportTexts'] as const

/** What happens, in four steps. */
function WhatItDoes({ hasCode }: { hasCode: boolean }) {
  const { t } = useTranslation()
  return (
    <ol className="flex min-w-0 list-decimal flex-col gap-1.5 ps-5 text-label-sm marker:text-secondary" data-start-does="">
      {(hasCode ? DOES : DOES_WITHOUT_CODE).map((key) => <li key={key} className="ps-1 wrap-anywhere">{t(key)}</li>)}
    </ol>
  )
}

/** For somebody who may start none. */
export function StartReader({ starters }: { starters: readonly string[] }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  return (
    <section className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} aria-label={t('specs.wholeProduct.does.title')} data-start-reader="">
      <WhatItDoes hasCode />
      <p className="text-label-sm text-secondary wrap-anywhere" data-start-who={starters.length}>
        {starters.length > 0 ? who('specs.wholeProduct.who', { names: formatList([...starters], { type: 'disjunction' }) }) : who('specs.wholeProduct.whoNobody')}
      </p>
    </section>
  )
}

function Part({ title, icon: Icon, children, ...data }: { title: string; icon: LucideIcon; children: ReactNode; [data: `data-${string}`]: string | number | undefined }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5" {...data}>
      <h3 id={id} className="flex items-center gap-2 text-label font-semibold"><Icon aria-hidden="true" className="size-4 shrink-0 text-secondary" />{title}</h3>
      {children}
    </section>
  )
}

/** Pages of an earlier run that nobody took over: the next run would write them, and somebody pay for them, once more. */
function Waiting({ waiting, place }: { waiting: NonNullable<RecoveryStart['waiting']>; place: StartPlace }) {
  const { t } = useTranslation()
  return (
    <Part title={t('specs.wholeProduct.waiting.title', { count: waiting.pages, n: formatNumber(waiting.pages) })} icon={Inbox} data-start-waiting={waiting.pages}>
      <p className="text-label-sm wrap-anywhere">{t('specs.wholeProduct.waiting.says')}</p>
      <ShellLink href={takeOverPath(place.orgSlug, place.project.key, { run: waiting.runId })} className={`${LINK} text-label-sm`} data-start-take-over="">{t('specs.wholeProduct.waiting.read')}</ShellLink>
    </Part>
  )
}

/** What has to be there first, each with the way to get it. */
function Missing({ missing, start, place }: { missing: readonly StartMissing[]; start: RecoveryStart; place: StartPlace }) {
  const { t } = useTranslation()
  const { orgSlug, project } = place
  const agentKey = start.agent === null ? null : (NOT_READY_KEYS[start.agent] ?? (start.agent === 'feature_disabled' ? 'specs.wholeProduct.missing.off' : 'specs.recovery.errors.agentNotReady'))
  return (
    <div className="flex min-w-0 flex-col gap-3 text-label-sm" data-start-missing={missing.join(' ')}>
      <h3 className="text-label font-semibold">{t('specs.wholeProduct.missing.title')}</h3>
      {missing.includes('source') && (
        <div className="flex min-w-0 flex-col gap-1">
          <p>{t('specs.wholeProduct.missing.source')}</p>
          <ul className="flex min-w-0 flex-col">
            {projectAllows(project, 'repositories.manage') && <li><ShellLink href={projectSettingsPath(orgSlug, project.key, 'repositories')} className={LINK} data-start-connect="">{t('specs.wholeProduct.connectCode')}</ShellLink></li>}
            <li><ShellLink href={knowledgePath(orgSlug, project.key)} className={LINK} data-start-add="">{t('specs.wholeProduct.addText')}</ShellLink></li>
            {projectAllows(project, 'project.manage') && <li><ShellLink href={projectSettingsPath(orgSlug, project.key, 'general')} className={LINK} data-start-describe="">{t('specs.recovery.newProduct.toDescription')}</ShellLink></li>}
          </ul>
        </div>
      )}
      {agentKey && missing.includes('agent') && <OrConnectAi problem={{ key: agentKey }}><p>{t(agentKey)}</p></OrConnectAi>}
      {missing.includes('machines') && <p>{t('specs.codeRead.errors.noMachines')} {t('specs.wholeProduct.missing.machinesHow')}</p>}
    </div>
  )
}

const FAULTS = {
  code: 'specs.recovery.plan.repositoryMissing',
  codeGone: 'specs.wholeProduct.fault.codeGone',
  text: 'specs.wholeProduct.fault.text',
  tooMany: 'specs.wholeProduct.fault.tooMany',
  name: 'specs.oldSystem.name.missing',
  nameLong: 'specs.oldSystem.name.tooLong',
} as const satisfies Record<Exclude<StartFault, 'budget'>, string>
/** The part of the form that a fault is about. */
const PART_OF = { code: 'code', codeGone: 'code', text: 'text', tooMany: 'text', budget: 'budget', name: 'name', nameLong: 'name' } as const satisfies Record<StartFault, string>

/** Said before the press: a run would read nothing of this code. */
function Gone() {
  const { t } = useTranslation()
  return <span className="block text-foreground/70" data-start-gone="">{t('specs.wholeProduct.code.gone')}</span>
}

export interface StartFormProps {
  client: SpecsClient
  params: ProjectParams
  userId: string
  place: StartPlace
  start: RecoveryStart
  may: Pick<RecoveryRunList, 'maySetBudget'>
  /** What the page shows is no longer what is there. */
  onStale(): void
  onStarted(run: RecoveryRun): void
  /** Null: there is nothing to go back to. */
  onCancel: (() => void) | null
}

/** Whose run it is, and what does not count for it, stands on the page then (`StartedByOther`). */
const ACTIVE = 'specs.recovery.errors.active'

export function StartForm({ client, params, userId, place, start, may, onStale, onStarted, onCancel }: StartFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId, projectId } = params
  const { project, orgSlug } = place
  const of = useMemo(() => ({ userId, projectId }), [userId, projectId])
  const [typed, setTyped] = useState<StartAnswers>(() => keptAnswers(of, firstAnswers(start, project.name)))
  // somebody else may take a repository or a document away meanwhile
  const answers = useMemo(() => stillThere(typed, start), [typed, start])
  const set = (next: Partial<StartAnswers>) => {
    const now = { ...answers, ...next }
    setTyped(now)
    keepAnswers(of, now)
  }
  const isOld = answers.purpose === 'old'
  const words = useModelWords(client, orgId, projectId, start.repositories.length > 0 ? 'agent' : undefined)
  const unusedOn = useFlag('specs.unused_code', orgId)
  const asks = asksOf(start, may, words)
  const missing = missingFor(start)
  const inOrder = useMemo(() => readInOrder(start.read), [start])
  const amountFault = useAmountFault()
  const [touched, setTouched] = useState(false)
  const faults = faultsOf(start, answers, (amount) => amountFault(amount) === null)
  const faultOf = (part: string): string | null => {
    const fault = touched ? faults.find((one) => PART_OF[one] === part) : undefined
    if (!fault) return null
    return fault === 'budget' ? amountFault(answers.budget) : t(FAULTS[fault], { max: formatNumber(fault === 'tooMany' ? RECOVERY_LIMITS.leftOutFiles : OLD_SYSTEM_LIMITS.nameChars) })
  }
  const { busy, problem, send } = useSendOf<SpecsProblem & { stale?: boolean }>(isOld ? oldSystemProblem : recoveryProblem, onStale, { isSaid: (found) => found.key === ACTIVE })
  // the same words sent twice make one run, also when the first answer got lost
  const sent = useRef({ words: '', key: '' })
  const keyOf = (body: object) => {
    const said = JSON.stringify(body)
    if (sent.current.words !== said) sent.current = { words: said, key: createIdempotencyKey() }
    return { idempotencyKey: sent.current.key }
  }
  const save = () => {
    setTouched(true)
    const [first] = faults
    if (first) return void document.getElementById(`${id}-${PART_OF[first]}`)?.focus()
    void send(async () => {
      const leadOn = wayFromHere()
      if (isOld) {
        const body = { name: answers.name.trim(), repositoryIds: chosenCode(start, answers).map((r) => r.id) }
        const { system } = await client.call('specs.oldSystem.create', { params, body }, keyOf(body))
        keepAnswers(of, null)
        if (system) leadOn(oldSystemStepPath(orgSlug, project.key, system.id, 'read'))
        return
      }
      const body = runBody(start, answers, { words, unusedOn })
      const run = await client.call('specs.recovery.create', { params, body }, keyOf(body))
      keepAnswers(of, null)
      onStarted(run)
    })
  }
  const code = codeFor(start, answers.purpose)
  const mayConnect = projectAllows(project, 'repositories.manage')
  const connect = mayConnect && <ShellLink href={projectSettingsPath(orgSlug, project.key, 'repositories')} className={`${LINK} text-label-sm`} data-start-connect="">{t('specs.wholeProduct.connectCode')}</ShellLink>
  const canStart = missing.length === 0
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (canStart) save()
      }}
      className={`${SPECS_PANEL} flex min-w-0 flex-col gap-6 p-4 sm:p-5`}
      aria-label={t('specs.wholeProduct.title')}
      data-start-form={answers.purpose}
    >
      <WhatItDoes hasCode={start.repositories.length > 0} />
      {start.waiting && !isOld && <Waiting waiting={start.waiting} place={place} />}
      {!canStart && <Missing missing={missing} start={start} place={place} />}
      {canStart && asks.purpose && <Purpose id={`${id}-purpose`} answers={answers} busy={busy} start={start} place={place} onChange={set} />}
      {canStart && isOld && (
        <Field id={`${id}-name`} label={t('specs.oldSystem.name.label')} hint={t('specs.oldSystem.name.hint')} fault={faultOf('name')}>
          <input id={`${id}-name`} className={SPECS_FIELD} autoComplete="off" value={answers.name} disabled={busy} onChange={(event) => set({ name: event.target.value })} aria-invalid={faultOf('name') ? true : undefined} aria-describedby={describedBy(`${id}-name`, true, faultOf('name') !== null)} data-start-name="" />
        </Field>
      )}
      <Part title={t('specs.wholeProduct.code.title')} icon={CodeXml} data-start-code={asks.code}>
        {code.length === 0 && <p className="text-label-sm text-secondary">{t(isOld ? 'specs.oldSystem.new.notNow' : 'specs.wholeProduct.code.none')}</p>}
        {code.length === 1 && start.repositories.length === 1 && <p id={`${id}-code`} tabIndex={-1} className="text-label-sm wrap-anywhere outline-none" aria-describedby={describedBy(`${id}-code`, false, faultOf('code') !== null)} data-start-known={code[0]!.fullName}><bdi>{code[0]!.fullName}</bdi>{code[0]!.isGone && <Gone />}</p>}
        {start.repositories.length > 1 && code.length > 0 && (
          <fieldset id={`${id}-code`} tabIndex={-1} disabled={!canStart} className="flex min-w-0 flex-col outline-none" aria-label={t('specs.wholeProduct.code.title')} aria-describedby={describedBy(`${id}-code`, false, faultOf('code') !== null)}>
            {code.map((r) => (
              <Tick key={r.id} checked={!answers.withoutCode.includes(r.id)} busy={busy} data-start-repository={r.fullName} onChange={(on) => set({ withoutCode: on ? answers.withoutCode.filter((one) => one !== r.id) : [...answers.withoutCode, r.id] })}>
                <bdi>{r.fullName}</bdi>
                {r.oldSystem && <span className="block text-secondary">{t('specs.wholeProduct.code.old', { name: r.oldSystem.name })}</span>}
                {r.isGone && <Gone />}
              </Tick>
            ))}
          </fieldset>
        )}
        {faultOf('code') && <p id={`${id}-code-fault`} className="text-label-sm text-destructive">{faultOf('code')}</p>}
        {connect}
      </Part>
      {!isOld && (
        <Part title={t('specs.wholeProduct.text.title')} icon={FileText} data-start-text={asks.text}>
          <Documents id={`${id}-text`} read={inOrder} isNew={start.repositories.length === 0} without={answers.withoutText} busy={busy || !canStart} fault={faultOf('text')} onChange={(withoutText) => set({ withoutText })} />
          <Tickets tickets={start.tickets} />
          <ShellLink href={knowledgePath(orgSlug, project.key)} className={`${LINK} text-label-sm`} data-start-add="">{t('specs.wholeProduct.addText')}</ShellLink>
        </Part>
      )}
      {canStart && !isOld && (
        <>
          {/* whoever wrote the brief in another language sees in time in which one the pages come, and changes it here */}
          <div className="flex min-w-0 flex-col">
            <WritesIn client={client} orgId={params.orgId} project={{ ...project, id: params.projectId }} language={start.sourcesLanguage && { sources: start.sourcesLanguage, documents: start.language }} onChanged={async () => onStale()} />
            {!start.sourcesLanguage && (
              <p className="text-label-sm wrap-anywhere" data-start-language={start.language}>
                {t('specs.wholeProduct.language', { language: formatLanguageName(start.language) })}{' '}
                {projectAllows(project, 'project.manage') && <ShellLink href={templatesPath(orgSlug, project.key, 'change')} className={LINK}>{t('specs.wholeProduct.toLanguage')}</ShellLink>}
              </p>
            )}
          </div>
          {asks.budget && (
            <Field
              id={`${id}-budget`}
              label={t('specs.recovery.budget.label')}
              hint={start.repositories.length > 0 ? t('specs.recovery.plan.budgetHintTree', { low: usd(RECOVERY_LIMITS.readingLeastUsd), high: usd(RECOVERY_LIMITS.readingMostUsd) }) : t('specs.recovery.newProduct.budgetHint', { amount: usd(RECOVERY_LIMITS.readingLeastUsd) })}
              fault={faultOf('budget')}
            >
              <AmountInput id={`${id}-budget`} value={answers.budget} busy={busy} fault={faultOf('budget')} hint onChange={(budget) => set({ budget })} />
            </Field>
          )}
          <WorkModelField words={words} value={answers.model} busy={busy} onChange={(model) => set({ model })} />
          {start.repositories.length > 0 && (
            <details className="min-w-0 text-label-sm" data-start-more="">
              <summary className="cursor-pointer py-2.5 font-medium">{t('specs.wholeProduct.more')}</summary>
              <Tick checked={answers.withTests} busy={busy} onChange={(withTests) => set({ withTests })} data-recovery-with-tests="">{t('specs.recovery.plan.withTests')}</Tick>
              <Tick checked={answers.withCovered} busy={busy} onChange={(withCovered) => set({ withCovered })} data-recovery-with-covered="">{t('specs.recovery.plan.withCovered')}</Tick>
              {unusedOn && <Tick checked={answers.withUnused} busy={busy} onChange={(withUnused) => set({ withUnused })} data-recovery-with-unused="">{t('specs.recovery.plan.withUnused')}</Tick>}
            </details>
          )}
        </>
      )}
      <SpecsProblemNotice problem={problem} />
      {(canStart || onCancel) && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 pointer-coarse:[&>button]:min-h-11">
          {canStart && (
            <PrimaryButton type="submit" className="gap-2" disabled={busy} aria-disabled={busy} data-start-go="">
              <Play aria-hidden="true" className="size-4 shrink-0" />
              {t(busy ? 'specs.wholeProduct.starting' : isOld ? 'specs.wholeProduct.goOld' : 'specs.wholeProduct.go')}
            </PrimaryButton>
          )}
          {onCancel && <SecondaryButton onClick={onCancel} disabled={busy} data-start-cancel="">{t('specs.project.cancel')}</SecondaryButton>}
          {canStart && <p className="min-w-0 flex-1 basis-60 text-label-sm text-secondary">{t(isOld ? 'specs.wholeProduct.freeOld' : 'specs.wholeProduct.free')}</p>}
        </div>
      )}
    </form>
  )
}

/** Our product, or a system that is replaced: the second has a page of its own, with the steps until experts trust its rules. */
function Purpose({ id, answers, busy, start, place, onChange }: { id: string; answers: StartAnswers; busy: boolean; start: RecoveryStart; place: StartPlace; onChange(next: Partial<StartAnswers>): void }) {
  const { t } = useTranslation()
  const old = oldSystemsOf(start)
  const choices = [
    { purpose: 'product', label: t('specs.wholeProduct.for.product'), says: t('specs.wholeProduct.for.productSays') },
    { purpose: 'old', label: t('specs.wholeProduct.for.old'), says: t('specs.wholeProduct.for.oldSays') },
  ] as const
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" data-start-purpose={answers.purpose}>
      <legend className="mb-1.5 text-label font-semibold">{t('specs.wholeProduct.for.title')}</legend>
      {choices.map(({ purpose, label, says }) => (
        <label key={purpose} className="flex min-h-11 min-w-0 cursor-pointer items-start gap-2 text-label-sm">
          <input
            type="radio" name={id} value={purpose} checked={answers.purpose === purpose} disabled={busy} data-start-for={purpose}
            className="mt-0.5 size-4 shrink-0 accent-[var(--color-accent)]"
            // what was left out for the one is not what is left out for the other
            onChange={() => onChange({ purpose, withoutCode: purpose === 'old' ? [] : start.repositories.filter((r) => r.oldSystem !== null).map((r) => r.id) })}
          />
          <span className="min-w-0 wrap-anywhere"><b className="font-medium">{label}</b><span className="block text-secondary">{says}</span></span>
        </label>
      ))}
      {answers.purpose === 'old' && old.length > 0 && (
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 ps-6 text-label-sm" data-start-old={old.length}>
          {t('specs.wholeProduct.for.oldThere')}
          {old.map((one) => <ShellLink key={one.id} href={oldSystemStepPath(place.orgSlug, place.project.key, one.id, 'read')} className={`${LINK} wrap-anywhere`}><bdi>{one.name}</bdi></ShellLink>)}
        </p>
      )}
    </fieldset>
  )
}

/** The documents, each with a tick where it can be left out. Many of them have a search, and the rest is folded. */
function Documents({ id, read, isNew, without, busy, fault, onChange }: { id: string; read: readonly RecoveryStartRead[]; isNew: boolean; without: readonly string[]; busy: boolean; fault: string | null; onChange(without: string[]): void }) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [isAll, setAll] = useState(false)
  const hasSearch = useHasSearch(read.length, search)
  const needle = search.trim()
  const found = useMemo(() => read.filter((r) => holdsWords(needle, r.name)), [read, needle])
  const left = useMemo(() => new Set(without), [without])
  const keys = found.flatMap((r) => (r.leave ? [leaveKey(r.leave)] : []))
  const shown = isAll || needle !== '' ? found : found.slice(0, SHOWN)
  // the button is gone once all are there: the focus goes on with the first of them
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (isAll) list.current?.children[SHOWN]?.querySelector('input')?.focus()
  }, [isAll])
  if (read.length === 0) return <p id={id} tabIndex={-1} className="text-label-sm text-secondary outline-none">{t('specs.wholeProduct.text.none')}</p>
  const taken = keys.filter((key) => !left.has(key)).length
  return (
    <fieldset id={id} tabIndex={-1} className="flex min-w-0 flex-col gap-1 outline-none" aria-label={t('specs.wholeProduct.text.title')} aria-describedby={describedBy(id, false, fault !== null)}>
      {hasSearch && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <LineSearch id={`${id}-search`} label={t('specs.wholeProduct.text.search')} placeholder={t('specs.wholeProduct.text.search')} value={search} onChange={(event) => setSearch(event.target.value)} data-start-search="" />
          {keys.length > 1 && (
            <>
              <SecondaryButton disabled={busy || taken === keys.length} onClick={() => onChange(without.filter((key) => !keys.includes(key)))} data-start-take="all">{t('specs.wholeProduct.text.all')}</SecondaryButton>
              <SecondaryButton disabled={busy || taken === 0} onClick={() => onChange([...new Set([...without, ...keys])])} data-start-take="none">{t('specs.wholeProduct.text.nothing')}</SecondaryButton>
            </>
          )}
          <span className="text-label-sm text-secondary" role="status">{needle !== '' && found.length === 0 ? t('specs.wholeProduct.text.notFound') : t('specs.wholeProduct.text.count', { count: keys.length, taken: formatNumber(taken), all: formatNumber(keys.length) })}</span>
        </div>
      )}
      <ul ref={list} className="flex min-w-0 flex-col divide-y divide-border">
        {shown.map((r, i) => {
          const { leave } = r
          const { much, why } = readWords(r, t, isNew, true)
          const Icon = leave ? null : r.why === 'no_access' ? Lock : sourceIcon(r)
          const said = (
            <>
              <span dir="auto">{sourceName(r, t)}</span>
              {!(r.read >= r.files && !r.amount && !r.date) && <span className="text-secondary"> · {much}</span>}
              {why && <span className="block text-secondary" data-start-why={r.why ?? undefined}>{why}</span>}
            </>
          )
          return (
            <li key={leave ? leaveKey(leave) : `${r.kind}:${i}`} className="min-w-0" data-start-read={r.kind}>
              {leave
                ? <Tick checked={!left.has(leaveKey(leave))} busy={busy} data-start-document={leaveKey(leave)} onChange={(on) => onChange(on ? without.filter((key) => key !== leaveKey(leave)) : [...without, leaveKey(leave)])}>{said}</Tick>
                : <p className="flex min-h-11 min-w-0 items-start gap-2 py-1.5 text-label-sm">{Icon && <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />}<span className="min-w-0 wrap-anywhere">{said}</span></p>}
            </li>
          )
        })}
      </ul>
      {found.length > shown.length && (
        <SecondaryButton className="w-fit" onClick={() => setAll(true)} data-start-all="">{t('specs.recovery.tree.read.more', { count: found.length - shown.length, number: formatNumber(found.length - shown.length) })}</SecondaryButton>
      )}
      {fault && <p id={`${id}-fault`} className="text-label-sm text-destructive">{fault}</p>}
    </fieldset>
  )
}

/** The tickets beside the project: nobody chooses among them, so each tracker is one sentence. */
function Tickets({ tickets }: { tickets: RecoveryStart['tickets'] }) {
  const { t } = useTranslation()
  return tickets.map((one) => {
    const name = trackerName(one.kind)
    const tracker = tickets.some((other) => other !== one && trackerName(other.kind) === name) ? `${name} ${one.key}` : name
    return (
      <p key={one.id} className="flex min-w-0 items-start gap-2 py-1.5 text-label-sm" data-start-tickets={one.count}>
        <Ticket aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
        <span className="min-w-0 wrap-anywhere">{t('specs.wholeProduct.text.tickets', { tracker, count: one.count, tickets: formatNumber(one.count) })}</span>
      </p>
    )
  })
}

/** Where the last run ended: another one goes on from there. */
export function useGoOnWords(last: RecoveryStart['last']): { label: string; says: string } | null {
  const { t } = useTranslation()
  if (!last) return null
  const day = formatDate(last.endedAt)
  return last.state === 'done'
    ? { label: t('specs.wholeProduct.again.new'), says: t('specs.wholeProduct.again.newSays', { day }) }
    : { label: t('specs.wholeProduct.again.rest'), says: t('specs.wholeProduct.again.restSays', { day }) }
}

export interface RunOfOther {
  runId: string
  /** What stood in the form that this run took the place of. */
  isAny: boolean
  budgetUsd: number | null
}

/**
 * Whose run stands where the form stood a moment ago, and that what was chosen there does not count for it. Without this a limit that somebody typed was
 * lost without a word, and a run without a budget went on. Of one's own run of another tab it is said only when that began with another budget.
 */
export function StartedByOther({ run, other, userId, maySetBudget }: { run: Pick<RecoveryRunSummary, 'createdBy' | 'budgetUsd'>; other: RunOfOther; userId: string; maySetBudget: boolean }) {
  const { t } = useTranslation()
  const isOwn = run.createdBy?.id === userId
  const wants = maySetBudget && run.budgetUsd === null ? other.budgetUsd : null
  if (isOwn && wants === null) return null
  return (
    <Notice tone="info">
      <span data-recovery-other={isOwn ? 'tab' : 'person'}>
        {t(isOwn ? 'specs.wholeProduct.other.tab' : 'specs.wholeProduct.other.person', { name: run.createdBy?.name ?? t('specs.project.activity.formerMemberDid') })}
        {other.isAny && ` ${t('specs.wholeProduct.other.chosen')}`}
        {wants !== null && ` ${t('specs.wholeProduct.other.budget', { amount: usd(wants), button: t('specs.recovery.budget.button') })}`}
      </span>
    </Notice>
  )
}
