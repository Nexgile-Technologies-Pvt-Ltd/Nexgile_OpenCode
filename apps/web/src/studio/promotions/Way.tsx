/**
 * The way of the organisation as this project goes it (BLD-9, docs/agents/ways.md): a box for each step with its branch, its area and the values that differ, and between two steps what
 * must be true. Below it the values of the steps, each of which can be changed for one step alone.
 */
import { Fragment, useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ArrowRight, ArrowDown, Pencil, Trash2, Undo2 } from 'lucide-react'
import type { StudioProjectStep, StudioProjectWay, StudioStepSingle, StudioStepValue, StudioStepValues, StudioWayChoice } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { apart } from '../../shell/display'
import { reasonOf } from '../../shell/errors'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, SaidHere } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE, SUMMARY } from '../layout'
import { usePress, type ProblemOf } from '../meanwhile'
import { useOnce } from '../once'
import { studioProjectPath, studioWaysPath } from '../paths'
import { isNewer, useSeen } from '../seen'
import { studioProblem, untilGone, type StudioProblem } from '../studio-errors'
import { useKeptFresh } from '../tests/use-kept'
import { SELECT } from './Bring'
import { placeOf, settingWords, type Around } from './decide'
import type { Params } from './use-look'
import { averageWords, bringPath } from './words'

const REFUSED: Readonly<Record<string, string>> = {
  newer_version: 'studio.ways.refused.newer', name_taken: 'studio.ways.refused.nameTaken', named_already: 'studio.ways.refused.named', no_such_place: 'studio.ways.refused.noPlace', no_way: 'studio.ways.refused.noWay',
  changed_meanwhile: 'studio.errors.changedChoice',
}
export const wayProblem = (error: unknown): StudioProblem => (Object.hasOwn(REFUSED, reasonOf(error) ?? '') ? { key: REFUSED[reasonOf(error)!]! } : studioProblem(error))
const problemOf: ProblemOf = (_, error) => wayProblem(error)

/** Values that a box names. All of them stand in the table below. */
const IN_BOX = 3
type SettingAt = Pick<StudioStepValue, 'file' | 'path'>
const NO_VALUE: Readonly<Record<Exclude<StudioStepValue['cells'][number]['state'], 'value'>, string>> = { file: 'studio.ways.value.file', missing: 'studio.ways.value.missing', secret: 'studio.ways.value.secret' }
const cellWords = (around: Around, at: SettingAt, { state, value }: StudioStepValue['cells'][number]): string => (state === 'value' ? settingWords(value, at, around) : around.t(NO_VALUE[state]))
/** "limit › max": the last names that lead there. */
const shortName = (around: Around, { file, path }: SettingAt): string => (path.length === 0 ? placeOf({ file, path }, around).at(-1)! : placeOf({ file, path }, around).at(-1)!.replace(/^\S+ (?=\S+ › )/, ''))

/** What must be true before something comes into a step: "tests green, judges over 4.2, second person". Empty: nothing. */
export function needsWords(t: TFunction, { tests, judge, second, title, people, gone }: StudioProjectStep['needs']): string[] {
  return [
    ...(tests ? [t('studio.ways.needs.tests')] : []), ...(judge === null ? [] : [t('studio.ways.needs.judge', { least: averageWords(judge) })]), ...(second ? [t('studio.ways.needs.second')] : []),
    ...(people.length + gone > 0 ? [title ?? (people.length > 0 ? formatList(people.map(({ name }) => name ?? t('studio.releases.somebody')), { type: 'disjunction' }) : t('studio.ways.needs.nobody'))] : []),
  ]
}
export const branchWords = (t: TFunction, branch: StudioProjectStep['branch']): string => (branch.kind === 'others' ? t('studio.ways.branch.others') : branch.kind === 'main' ? t('studio.ways.branch.main') : branch.name)

function Step({ step, isHere, values, around, orgSlug }: { step: StudioProjectStep; isHere: boolean; values: readonly StudioStepValue[]; around: Around; orgSlug: string }) {
  const { t } = useTranslation()
  const own = values.filter(({ differs }) => differs).flatMap((value) => { const cell = value.cells.find((one) => one.step === step.id); return cell && cell.state === 'value' ? [`${apart(shortName(around, value))} ${cellWords(around, value, cell)}`] : [] })
  return (
    <li className={`flex min-w-0 flex-1 basis-0 flex-col gap-1 rounded-lg border px-4 py-3 ${isHere ? 'border-accent bg-accent-tint' : 'border-border bg-sunken'}`} data-way-step={step.name} data-here={isHere || undefined}>
      <p className="flex min-w-0 flex-wrap items-center gap-2">
        <span dir="auto" className="min-w-0 text-label font-semibold wrap-anywhere">{step.name}</span>
        {step.at
          ? <ShellLink href={studioProjectPath(orgSlug, step.at.id, 'git')} dir="auto" className="max-w-full rounded-full border border-border bg-background px-2 py-0.5 text-label-sm font-medium wrap-anywhere outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent" data-step-branch="">{step.at.name}</ShellLink>
          : <span dir="auto" className="max-w-full rounded-full border border-dashed border-[color:var(--border-control)] px-2 py-0.5 text-label-sm text-secondary wrap-anywhere" data-step-branch="missing">{step.branch.kind === 'others' ? branchWords(t, step.branch) : t('studio.ways.branch.missing', { name: branchWords(t, step.branch) })}</span>}
        {isHere && <span className="sr-only">{t('studio.branches.here')}</span>}
      </p>
      {step.places.length > 0 && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-step-areas={step.places.length}>{t('studio.ways.areas', { count: step.places.length, areas: formatList(step.places.map(({ area, name }) => (name ? t('studio.ways.areaOf', { area, runtime: name }) : `“${area}”`))) })}</p>}
      {step.places.some(({ isThere }) => !isThere) && <p className="text-label-sm text-destructive" data-area-gone="">{t('studio.ways.areaGone')}</p>}
      {own.length > 0 && <p dir="auto" className="text-label-sm wrap-anywhere" data-step-values={own.length}>{own.slice(0, IN_BOX).join(', ')}{own.length > IN_BOX && `, ${t('studio.git.others.more', { count: own.length - IN_BOX, number: formatNumber(own.length - IN_BOX) })}`}</p>}
      {step.waits !== null && step.waits > 0 && <p className="text-label-sm" data-step-waits={step.waits}>{t('studio.ways.waits', { count: step.waits, number: formatNumber(step.waits) })}</p>}
      {step.release && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.ways.release', { version: step.release.version })}</p>}
    </li>
  )
}

/** Changes the value of one step: a version of that branch is saved with it. */
function EditValue({ client, params, value, cell: newest, name, step, onClose, onRefused, onDone }: { client: StudioClient; params: Params; value: StudioStepValue; cell: StudioStepValue['cells'][number]; name: string; step: string; onClose(): void; onRefused(): void; onDone(next: StudioStepValues): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [cell, orTold] = useSeen(newest, (one) => JSON.stringify([one.branch.id, one.value]))
  const was = cell.value
  const [typed, setTyped] = useState(was === null ? '' : String(was))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<unknown>(null)
  const [isAsked, setAsked] = useState(false)
  const press = usePress(problemOf)
  // what stands there says what it is: a number stays a number, and yes or no stays that
  const next: StudioStepSingle | undefined = typeof was === 'number' ? (typed.trim() !== '' && Number.isFinite(Number(typed.normalize('NFKC'))) ? Number(typed.normalize('NFKC')) : undefined) : typeof was === 'boolean' ? typed === 'true' : typed
  const submit = async () => {
    setAsked(true)
    if (busy || next === undefined) return
    if (next === was) return onClose()
    const now = press()
    setBusy(true)
    setFailed(null)
    try {
      onDone(await orTold(client.call('studio.ways.putValue', { params: { ...params, valueId: value.id }, body: { branch: cell.branch.id, version: cell.branch.version, value: next } })))
    } catch (caught) {
      setFailed(caught)
      setBusy(false)
      now.failed(caught)
      onRefused()
    }
  }
  const problem = failed === null ? null : wayProblem(failed)
  return (
    <SettingsDialog
      name="step-value" title={t('studio.ways.edit.title', { step })} description={<p dir="auto" className="wrap-anywhere">{name}</p>} busy={busy} onClose={onClose} onSubmit={() => void submit()}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{t(busy ? 'studio.ways.edit.busy' : 'studio.ways.edit.button')}</PrimaryButton></>}
    >
      {typeof was === 'boolean' ? (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={id} className="text-label-sm font-medium">{t('studio.ways.edit.value')}</label>
          <select id={id} value={typed} disabled={busy} onChange={(event) => setTyped(event.target.value)} className={SELECT} data-step-single=""><option value="true">{t('studio.changes.value.yes')}</option><option value="false">{t('studio.changes.value.no')}</option></select>
        </div>
      ) : <TextField id={id} label={t('studio.ways.edit.value')} autoFocus value={typed} disabled={busy} maxLength={4_000} dir="auto" autoComplete="off" inputMode={typeof was === 'number' ? 'decimal' : 'text'} error={isAsked && next === undefined ? t('studio.ways.edit.number') : null} onChange={(event) => setTyped(event.target.value)} data-step-single="" />}
      <p className="text-label-sm text-secondary">{t('studio.ways.edit.about', { branch: cell.branch.name })}</p>
      {problem && !problem.silent && <div data-way-refused={problem.key}><RequestError problem={problem} /></div>}
    </SettingsDialog>
  )
}

/** Names a place of the files as a value of the step. What stands there now is shown, so that nobody has to know how the files are written. */
function AddValue({ client, params, around, onClose, onDone }: { client: StudioClient; params: Params; around: Around; onClose(): void; onDone(next: StudioStepValues): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const { value: found, error, again, reading } = useRead(useCallback(async (signal: AbortSignal) => {
    await new Promise((resolve) => setTimeout(resolve, 200))
    signal.throwIfAborted()
    return client.call('studio.ways.settings', { params, query: { search: search.trim() } }, { signal })
  }, [client, params, search]))
  const press = usePress(problemOf)
  const once = useOnce()
  const take = async (file: string, path: string[]) => {
    if (busy) return
    const now = press()
    setBusy(`${file} ${path.join(' ')}`)
    setFailed(null)
    try {
      onDone(await once([file, path], (idempotencyKey) => client.call('studio.ways.addValue', { params, body: { file, path } }, { idempotencyKey })))
    } catch (caught) {
      setFailed(caught)
      setBusy(null)
      now.failed(caught)
    }
  }
  const problem = failed === null ? null : wayProblem(failed)
  return (
    <SettingsDialog name="add-step-value" title={t('studio.ways.add.title')} description={<p>{t('studio.ways.add.about')}</p>} wide="lg" scrollBody busy={busy !== null} onClose={onClose} actions={<SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.close')}</SecondaryButton>}>
      <TextField id={id} type="search" label={t('studio.ways.add.find')} autoFocus autoComplete="off" maxLength={200} value={search} onChange={(event) => setSearch(event.target.value)} data-find-setting="" />
      {problem && !problem.silent && <div data-way-refused={problem.key}><RequestError problem={problem} /></div>}
      {error !== null ? <Problem error={error} onRetry={again} reading={reading} /> : !found ? <LoadingRows label={t('studio.ways.add.reading')} /> : (
        <>
          <p role="status" className="text-label-sm text-secondary" data-settings-found={found.total}>{found.total > found.settings.length ? t('studio.ways.add.first', { shown: formatNumber(found.settings.length), all: formatNumber(found.total) }) : t('studio.ways.add.found', { count: found.total, number: formatNumber(found.total) })}</p>
          <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
            {found.settings.map(({ file, path, state, value }) => {
              const names = placeOf({ file, path }, around)
              const key = `${file} ${path.join(' ')}`
              return (
                <li key={key} className="flex min-w-0 items-center justify-between gap-3 py-2 text-label-sm" data-setting={key}>
                  <span dir="auto" className="min-w-0 wrap-anywhere"><span className="font-medium">{names.join(' › ')}</span><span className="line-clamp-2 text-secondary">{state === 'file' ? t('studio.ways.value.file') : settingWords(value, { file, path }, around)}</span></span>
                  <SecondaryButton onClick={() => void take(file, path)} disabled={busy !== null} aria-label={t('studio.ways.add.takeOf', { name: names.join(', ') })} className="min-h-8 shrink-0" data-take-setting="">{t(busy === key ? 'studio.ways.add.busy' : 'studio.ways.add.take')}</SecondaryButton>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </SettingsDialog>
  )
}

function Values({ client, params, way, values, around, onAgain, onNext }: { client: StudioClient; params: Params; way: NonNullable<StudioProjectWay['way']>; values: StudioStepValues; around: Around; /** Reads them again. */ onAgain(): void; onNext(next: StudioStepValues | null, said: string): void }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState<{ value: StudioStepValue; step: string } | null>(null)
  const [isAdding, setAdding] = useState(false)
  const [failed, setFailed] = useState<unknown>(null)
  const press = usePress(problemOf)
  const steps = way.steps.filter(({ id }) => values.values.length === 0 || values.values.some(({ cells }) => cells.some(({ step }) => step === id)))
  const edited = editing && (values.values.find(({ id }) => id === editing.value.id) ?? editing.value)
  const cell = edited?.cells.find(({ step }) => step === editing?.step)
  const remove = async (value: StudioStepValue) => {
    const now = press()
    setFailed(null)
    try {
      await untilGone(client.call('studio.ways.removeValue', { params: { ...params, valueId: value.id } }))
      onNext(null, t('studio.ways.said.removed'))
    } catch (caught) {
      setFailed(caught)
      now.failed(caught)
    }
  }
  const problem = failed === null ? null : wayProblem(failed)
  const differing = values.values.filter(({ differs }) => differs).length
  return (
    <details className="min-w-0" data-step-values-table={values.values.length}>
      <summary className={SUMMARY}>{values.values.length === 0 ? t('studio.ways.values.none') : `${t('studio.ways.values.title', { count: values.values.length, number: formatNumber(values.values.length) })}${differing > 0 ? `, ${t('studio.ways.values.differ', { count: differing, number: formatNumber(differing) })}` : ''}`}</summary>
      <div className="mt-3 flex min-w-0 flex-col gap-3">
        <p className="text-label-sm text-secondary">{t('studio.ways.values.about')}</p>
        {problem && !problem.silent && <div data-way-refused={problem.key}><RequestError problem={problem} /></div>}
        {values.values.length > 0 && (
          <div className="@container min-w-0">
            <table role="table" className="w-full table-fixed border-collapse text-label-sm @max-2xl:block">
              <caption className="sr-only">{t('studio.ways.values.caption')}</caption>
              <thead role="rowgroup" className="@max-2xl:sr-only"><tr role="row"><th role="columnheader" scope="col" className="w-[34%] py-1.5 pe-3 text-start font-medium text-secondary">{t('studio.ways.values.place')}</th>{steps.map(({ id, name }) => <th key={id} role="columnheader" scope="col" dir="auto" className="px-2 py-1.5 text-start font-medium text-secondary wrap-anywhere">{name}</th>)}{values.may.change && <th role="columnheader" scope="col" className="w-12"><span className="sr-only">{t('studio.branches.column.do')}</span></th>}</tr></thead>
              <tbody role="rowgroup" className="@max-2xl:block">
                {values.values.map((value) => {
                  const names = placeOf(value, around)
                  return (
                    <tr key={value.id} role="row" className="border-t border-border @max-2xl:relative @max-2xl:flex @max-2xl:flex-col @max-2xl:gap-1 @max-2xl:py-2.5" data-step-value={`${value.file} ${value.path.join('.')}`} data-differs={value.differs || undefined}>
                      <th role="rowheader" scope="row" dir="auto" className="py-2 pe-3 text-start align-top font-medium wrap-anywhere @max-2xl:py-0 @max-2xl:pe-10">{names.at(-1)}<span className="block font-normal text-secondary">{names.slice(0, -1).join(' › ')}</span>{!value.differs && <span className="block font-normal text-secondary" data-same="">{t('studio.ways.values.same')}</span>}</th>
                      {steps.map(({ id, name }) => {
                        const own = value.cells.find(({ step }) => step === id)
                        return (
                          <td key={id} role="cell" className="px-2 py-1.5 align-top @max-2xl:px-0 @max-2xl:py-0" data-of-step={name} data-state={own?.state ?? 'no_branch'}>
                            <span className="flex min-w-0 items-start gap-1">
                              <span aria-hidden="true" className="hidden shrink-0 text-secondary @max-2xl:inline">{name}:</span>
                              <span dir="auto" className={`line-clamp-4 min-w-0 pt-0.5 wrap-anywhere ${own?.state === 'value' ? '' : 'text-secondary'}`}>{own ? cellWords(around, value, own) : t('studio.ways.value.no_branch')}</span>
                              {own?.mayChange && own.state === 'value' && <button type="button" onClick={() => setEditing({ value, step: id })} aria-label={t('studio.ways.edit.of', { name: names.at(-1), step: name })} title={t('studio.ways.edit.button')} className="grid size-7 shrink-0 place-items-center rounded-md text-secondary outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent" data-edit-value=""><Pencil aria-hidden="true" className="size-3.5" /></button>}
                            </span>
                          </td>
                        )
                      })}
                      {values.may.change && <td role="cell" className="py-1.5 text-end align-top @max-2xl:absolute @max-2xl:end-0 @max-2xl:top-1"><button type="button" onClick={() => void remove(value)} aria-label={t('studio.ways.values.removeOf', { name: names.at(-1) })} title={t('studio.ways.values.remove')} className="grid size-8 place-items-center rounded-md text-secondary outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent" data-remove-value=""><Trash2 aria-hidden="true" className="size-4" /></button></td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {values.may.change && <p><SecondaryButton onClick={() => setAdding(true)} data-add-value="">{t('studio.ways.values.add')}</SecondaryButton></p>}
      </div>
      {isAdding && <AddValue client={client} params={params} around={around} onClose={() => setAdding(false)} onDone={(next) => { setAdding(false); onNext(next, t('studio.ways.said.added')) }} />}
      {editing && edited && cell && <EditValue client={client} params={params} value={edited} cell={cell} onRefused={onAgain} name={placeOf(edited, around).join(' › ')} step={way.steps.find(({ id }) => id === editing.step)!.name} onClose={() => setEditing(null)} onDone={(next) => { setEditing(null); onNext(next, t('studio.ways.said.saved', { branch: cell.branch.name })) }} />}
    </details>
  )
}

export function Way({ client, params, orgSlug, around, news, last, onChanged }: { client: StudioClient; params: Params; orgSlug: string; around: Around; /** Another text when a branch has something newer. */ news: string; /** What came into a branch last and can be brought back. */ last: { id: string; target: string } | null; /** A branch has another version now. */ onChanged(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { value: way, error, again, reading } = useKeptFresh(useCallback((signal: AbortSignal) => client.call('studio.ways.get', { params }, { signal }), [client, params, news])) // eslint-disable-line react-hooks/exhaustive-deps
  const wayId = way?.way?.id ?? null
  const read = useMemo(() => (wayId === null ? null : (signal: AbortSignal) => client.call('studio.ways.values', { params }, { signal })), [client, params, news, wayId]) // eslint-disable-line react-hooks/exhaustive-deps
  const { value: values, error: valuesError, again: valuesAgain } = useKeptFresh(read)
  const [said, setSaid] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<unknown>(null)
  const press = usePress(problemOf)
  const choose = async (chosen: string, was: string) => {
    if (busy) return
    const now = press()
    setBusy(true)
    setFailed(null)
    try {
      const named = (one: string): NonNullable<StudioWayChoice['was']> => (one === 'default' || one === 'none' ? { choice: one } : { choice: 'own', wayId: one })
      await client.call('studio.ways.choose', { params, body: { ...named(chosen), was: named(was) } })
      setSaid(t('studio.ways.said.chosen'))
      again()
      onChanged()
    } catch (caught) {
      setFailed(caught)
      now.failed(caught)
      if (isNewer(caught)) again()
    }
    setBusy(false)
  }
  if (!way) return <section className={CARD} aria-label={t('studio.ways.title')}>{error !== null ? <Problem error={error} onRetry={again} reading={reading} /> : <LoadingRows label={t('studio.ways.reading')} />}</section>
  const { ways, may, choice, here } = way
  const chosen = choice === 'own' ? (wayId ?? 'none') : choice
  const steps = way.way?.steps ?? []
  const standard = ways.find(({ isDefault }) => isDefault)
  const problem = failed === null ? null : wayProblem(failed)
  return (
    <section className={CARD} aria-label={t('studio.ways.title')} data-way={way.way?.name ?? ''} data-way-choice={choice} data-ready="">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className={SECTION_TITLE}>{t('studio.ways.title')}</h2>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-label-sm">
          {may.choose && ways.length > 0 && (
            <span className="flex min-w-0 items-center gap-2">
              <label htmlFor={`${id}-way`} className="shrink-0 font-medium">{t('studio.ways.goes')}</label>
              <select id={`${id}-way`} value={chosen} disabled={busy} onChange={(event) => void choose(event.target.value, chosen)} className={SELECT} data-choose-way="">
                <option value="default">{standard ? t('studio.ways.default', { name: standard.name }) : t('studio.ways.defaultNone')}</option>
                {ways.map(({ id: one, name }) => <option key={one} value={one}>{name}</option>)}
                <option value="none">{t('studio.ways.none')}</option>
              </select>
            </span>
          )}
          {(may.change || ways.length > 0) && <ShellLink href={studioWaysPath(orgSlug)} className={LINK} data-to-ways="">{t(may.change ? 'studio.ways.manage' : 'studio.ways.see')}</ShellLink>}
        </div>
      </div>
      <SaidHere isResult>{said !== '' && <p className="rounded-md bg-fill-selected px-3 py-2 text-label-sm" data-way-said="">{said}</p>}</SaidHere>
      {error !== null && <Problem error={error} onRetry={again} reading={reading} />}
      {problem && !problem.silent && <div data-way-refused={problem.key}><RequestError problem={problem} /></div>}
      {steps.length === 0 && <p className="text-label" data-no-way="">{t(ways.length === 0 ? (may.change ? 'studio.ways.emptyMake' : 'studio.ways.empty') : 'studio.ways.goesNone')}</p>}
      {steps.length > 0 && (
        <div className="flex min-w-0 flex-col gap-3 min-[64rem]:flex-row min-[64rem]:items-center">
          <ol role="list" className="flex min-w-0 flex-1 flex-col gap-2 min-[64rem]:flex-row min-[64rem]:items-stretch" data-way-steps={steps.length}>
            {steps.map((step, at) => {
              const needs = needsWords(t, step.needs)
              return (
                <Fragment key={step.id}>
                  {at > 0 && (
                    <li className="flex min-w-0 shrink-0 items-center justify-center gap-1.5 px-1 text-center text-label-sm text-secondary min-[64rem]:max-w-44" data-way-needs={needs.length}>
                      <span dir="auto" className="min-w-0 wrap-anywhere"><span className="sr-only">{t('studio.ways.needs.before', { step: step.name })} </span>{needs.length > 0 ? needs.join(', ') : <span className="sr-only">{t('studio.ways.needs.nothing')}</span>}</span>
                      <ArrowRight aria-hidden="true" className="size-4 shrink-0 max-[64rem]:hidden rtl:-scale-x-100" /><ArrowDown aria-hidden="true" className="size-4 shrink-0 min-[64rem]:hidden" />
                    </li>
                  )}
                  <Step step={step} isHere={here === step.id} values={values?.values ?? []} around={around} orgSlug={orgSlug} />
                </Fragment>
              )
            })}
          </ol>
          {last && <ShellLink href={bringPath(orgSlug, params.projectId, { bring: last.id, undo: '1' })} title={t('studio.ways.bringBack', { target: last.target })} className="inline-flex min-h-9 shrink-0 items-center gap-1.5 self-start rounded-lg border border-border bg-background px-3 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent min-[64rem]:self-center" data-bring-last-back=""><Undo2 aria-hidden="true" className="size-4" />{t('studio.promotions.undo.button')}</ShellLink>}
        </div>
      )}
      {way.way && valuesError !== null && <Problem error={valuesError} onRetry={valuesAgain} />}
      {way.way && values && <Values client={client} params={params} way={way.way} values={values} around={around} onAgain={valuesAgain} onNext={(_, words) => { setSaid(words); valuesAgain(); onChanged() }} />}
    </section>
  )
}
