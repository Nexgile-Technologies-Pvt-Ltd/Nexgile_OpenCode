/**
 * The look at the work of many agents, turned on with one press (EVA-8): which ones, how often, and one limit of money for all of them together. It shows the agents
 * that the page finds, each once for every area with real work; those whose area does not let its work be used stand there with the reason. Those that nobody looks
 * at yet are chosen when it opens. A limit that is there can be taken again: then its agents are chosen, and more money or more agents go to it.
 */
import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_ALL_FINDINGS_LIMITS as L, type StudioAgentInPlace, type StudioAgentOfFindings, type StudioFindingsPlace, type StudioLooksSet, type StudioSharedLimit, type StudioWatch } from '@nexgile/platform-client'
import { browserTimeZone, formatDollars, formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { apart } from '../../../shell/display'
import { LoadingRows } from '../../../shell/LoadingState'
import { holdsWords } from '../../../shell/find-words'
import { LINK, Problem } from '../../changes/parts'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { findingsProblem, Refused } from '../problems'
import { FIELD, Labelled, saidOf } from '../../judges/parts'
import { useOnce } from '../../once'
import { useStep } from '../../release/parts'
import { PROPOSE_FROM, PROPOSES, rhythmKey, rhythms, rhythmWords, type Rhythm } from '../words'
import { queryOf, type Asked } from './address'
import { LEFT_WORDS, nameOfAgent } from './words'

/** Pages that it reads at most. The words of the page find the others. */
const PAGES = 10
const NEW = 'new'
const FIRST: Rhythm = { every: 'day', afterLow: null }
const USD = '200'

/** An agent in one area with real work. */
export interface Choice {
  key: string
  agent: StudioAgentOfFindings
  place: StudioFindingsPlace
}
export const choicesOf = (agents: readonly StudioAgentOfFindings[]): Choice[] =>
  agents.flatMap((agent) => (agent.agent === null ? [] : agent.places.filter(({ version, look }) => version !== null || look !== null).map((place) => ({ key: `${agent.project.id} ${agent.agent} ${place.runtime.id} ${place.area}`, agent, place }))))
const refOf = ({ agent: { project, agent }, place: { runtime, area } }: Choice): StudioAgentInPlace => ({ projectId: project.id, agent: agent!, runtimeId: runtime.id, area })
/** Those that nobody looks at, as many as go at once. */
export const firstChosen = (choices: readonly Choice[]): Set<string> => new Set(choices.filter(({ place }) => place.canLook && place.look?.isOn !== true).slice(0, L.many).map(({ key }) => key))

interface ManyDialogProps {
  client: StudioClient
  orgId: string
  asked: Asked
  limits: readonly StudioSharedLimit[]
  onClose(): void
  /** It is done, with what to say about it. */
  onDone(words: string): void
}

export default function ManyDialog({ client, orgId, asked, limits, onClose, onDone }: ManyDialogProps) {
  const { t } = useTranslation()
  const { value, error, reading, again } = useRead(useCallback(async (signal: AbortSignal) => {
    const agents: StudioAgentOfFindings[] = []
    let after: number | null = 0
    for (let pages = 0; pages < PAGES && after !== null; pages++) {
      const page: { agents: StudioAgentOfFindings[]; next: number | null } = await client.call('studio.findings.agents', { params: { orgId }, query: { ...queryOf(asked), after, timeZone: browserTimeZone() ?? 'UTC' } }, { signal })
      agents.push(...page.agents)
      after = page.next
    }
    return { choices: choicesOf(agents), isCut: after !== null }
    // the question of the page when the dialog opened
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, orgId]))
  if (value) return <Many client={client} orgId={orgId} choices={value.choices} isCut={value.isCut} limits={limits} onClose={onClose} onDone={onDone} />
  return (
    <SettingsDialog name="look-at-many" wide="xl" title={t('studio.findings.many.title')} onClose={onClose} actions={<SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>}>
      {error === null ? <LoadingRows label={t('studio.findings.many.reading')} /> : <Problem error={error} reading={reading} onRetry={again} />}
    </SettingsDialog>
  )
}

function Many({ client, orgId, choices, isCut, limits, onClose, onDone }: Omit<ManyDialogProps, 'asked'> & { choices: readonly Choice[]; isCut: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => firstChosen(choices))
  const [words, setWords] = useState('')
  const [limitId, setLimitId] = useState(NEW)
  // the same press twice sets the same limit
  const [newId] = useState(() => crypto.randomUUID())
  const [rhythm, setRhythm] = useState<Rhythm>(FIRST)
  const [usd, setUsd] = useState(USD)
  const [from, setFrom] = useState<StudioWatch['proposeFrom']>('high')
  const [set, setSet] = useState<StudioLooksSet | null>(null)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, findingsProblem)
  const isBusy = busy !== null
  const limit = limits.find((one) => one.id === limitId)
  const shown = useMemo(() => choices.filter(({ agent, place }) => holdsWords(words, [nameOfAgent(t, agent), agent.agent ?? '', agent.project.title, agent.unit?.name ?? '', place.runtime.name, place.area].join('\n'))), [t, choices, words])
  const open = shown.filter(({ place }) => place.canLook)
  const those = choices.filter(({ key }) => chosen.has(key))
  const amount = /^\d{1,6}(?:[.,]\d{1,2})?$/.test(usd.trim()) ? Number(usd.trim().replace(',', '.')) : 0
  const wrongUsd = amount > 0 && amount <= L.sharedUsd ? undefined : t('studio.findings.many.wrongUsd', { most: formatNumber(L.sharedUsd) })
  const tooMany = those.length > L.many ? t('studio.findings.many.tooMany', { most: formatNumber(L.many), number: formatNumber(those.length) }) : undefined
  const choose = (keys: readonly string[], isChosen: boolean) => setChosen(new Set(isChosen ? [...chosen, ...keys] : [...chosen].filter((key) => !keys.includes(key))))
  const takeLimit = (next: string) => {
    setLimitId(next)
    const one = limits.find((known) => known.id === next)
    setUsd(one ? String(Number(one.monthUsd)) : USD)
    // what is set for its agents stays as it is until somebody changes it here
    const look = one && choices.find(({ place }) => place.look?.limitId === next)?.place.look
    setRhythm(look ? { every: look.every, afterLow: look.afterLow } : FIRST)
    setFrom(look ? look.proposeFrom : 'high')
    setChosen(one ? new Set(choices.filter(({ place }) => place.canLook && place.look?.limitId === next).map(({ key }) => key)) : firstChosen(choices))
  }
  const saidOfSet = ({ set: count, limit: { monthUsd } }: StudioLooksSet) => t('studio.findings.many.done', { count, number: formatNumber(count), usd: formatDollars(Number(monthUsd), { short: true }) })
  const send = () => {
    if (those.length === 0 || tooMany || wrongUsd) return
    void run('many', async () => {
      const params = { orgId, limitId: limit?.id ?? newId }
      const wish = { agents: those.map(refOf), isOn: true, ...rhythm, proposeFrom: from, monthUsd: String(amount), timeZone: browserTimeZone() ?? 'UTC' }
      const answer = await once({ params, wish }, (idempotencyKey, body) => client.call('studio.findings.lookAtMany', { params, body }, { idempotencyKey }), { ...wish, version: limit?.version ?? 0 })
      if (answer.left.length === 0) onDone(saidOfSet(answer))
      else setSet(answer)
    })
  }
  if (set) {
    const nameOf = (left: StudioLooksSet['left'][number]) => {
      const one = choices.find(({ agent, place }) => agent.project.id === left.projectId && agent.agent === left.agent && place.runtime.id === left.runtimeId && place.area === left.area)
      return one ? `${apart(nameOfAgent(t, one.agent))} · ${apart(written(one.agent.project.title))}` : left.agent
    }
    const close = () => onDone(saidOfSet(set))
    return (
      <SettingsDialog name="look-at-many" wide="lg" scrollBody title={t('studio.findings.many.title')} onClose={close} onSubmit={close} actions={<PrimaryButton type="submit">{t('common.close')}</PrimaryButton>}>
        <p role="status" className="text-label" data-many-set={set.set}>{saidOfSet(set)}</p>
        <p className="text-label-sm font-medium">{t('studio.findings.many.left', { count: set.left.length, number: formatNumber(set.left.length) })}</p>
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
          {set.left.map((left) => <li key={`${left.projectId} ${left.agent} ${left.runtimeId} ${left.area}`} dir="auto" className="px-3 py-2 text-label-sm wrap-anywhere" data-left={left.why}><strong className="font-semibold">{nameOf(left)}</strong>: {t(LEFT_WORDS[left.why])}</li>)}
        </ul>
      </SettingsDialog>
    )
  }
  return (
    <SettingsDialog
      name="look-at-many" wide="xl" scrollBody busy={isBusy} title={t('studio.findings.many.title')} description={<p>{t('studio.findings.many.about')}</p>} onClose={onClose} onSubmit={send}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={isBusy}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy || those.length === 0} data-many-send={those.length}>{isBusy ? t('studio.findings.watch.saving') : t('studio.findings.many.send', { count: those.length, number: formatNumber(those.length) })}</PrimaryButton>
        </>
      }
    >
      <Refused error={error} />
      {limits.length > 0 && (
        <Labelled id={`${id}-limit`} label={t('studio.findings.many.limit')} hint={limit ? t('studio.findings.many.limitHint') : undefined}>
          <select {...saidOf(`${id}-limit`, limit, undefined)} value={limitId} disabled={isBusy} onChange={({ target }) => takeLimit(target.value)} className={`${FIELD} h-10 w-full truncate`} data-many-limit="">
            <option value={NEW}>{t('studio.findings.many.newLimit')}</option>
            {limits.map((one) => <option key={one.id} value={one.id}>{t('studio.findings.many.limitOf', { count: one.agents, number: formatNumber(one.agents), usd: formatDollars(Number(one.monthUsd), { short: true }), used: formatDollars(Number(one.spentUsd)) })}</option>)}
          </select>
        </Labelled>
      )}
      <div className="grid min-w-0 items-start gap-3 sm:grid-cols-3">
        <Labelled id={`${id}-often`} label={t('studio.findings.watch.often')}>
          <select id={`${id}-often`} value={rhythmKey(rhythm)} disabled={isBusy} onChange={({ target }) => setRhythm(rhythms(rhythm).find((one) => rhythmKey(one) === target.value)!)} className={`${FIELD} h-10 w-full truncate`} data-many-often="">
            {rhythms(rhythm).map((one) => <option key={rhythmKey(one)} value={rhythmKey(one)}>{rhythmWords(t, one)}</option>)}
          </select>
        </Labelled>
        <Labelled id={`${id}-usd`} label={t('studio.findings.many.usd')} problem={wrongUsd}>
          <input {...saidOf(`${id}-usd`, null, wrongUsd)} type="text" inputMode="decimal" autoComplete="off" value={usd} disabled={isBusy} onChange={({ target }) => setUsd(target.value)} className={`${FIELD} h-10 w-full tabular-nums`} data-many-usd="" />
        </Labelled>
        <Labelled id={`${id}-from`} label={t('studio.findings.watch.propose')}>
          <select id={`${id}-from`} value={from ?? ''} disabled={isBusy} onChange={({ target }) => setFrom((target.value || null) as typeof from)} className={`${FIELD} h-10 w-full truncate`} data-many-from="">
            {PROPOSES.map((one) => <option key={one} value={one}>{t(PROPOSE_FROM[one])}</option>)}
            <option value="">{t('studio.findings.watch.from.never')}</option>
          </select>
        </Labelled>
      </div>
      <fieldset disabled={isBusy} className="flex min-w-0 flex-col gap-2">
        <legend className="pb-1 text-label-sm font-medium">{t('studio.findings.many.which')}</legend>
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <span className="relative flex min-w-0 max-sm:w-full"><Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" /><input type="search" dir="auto" aria-label={t('studio.findings.all.find')} placeholder={t('studio.findings.all.find')} maxLength={200} value={words} onChange={({ target }) => setWords(target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} className={`${FIELD} h-9 w-64 max-w-full ps-8 text-label-sm max-sm:h-11 max-sm:w-full`} data-many-find="" /></span>
          <button type="button" onClick={() => choose(open.map(({ key }) => key), true)} className={`${LINK} min-h-8 outline-none`} data-many-all="">{t('studio.findings.many.all', { count: open.length, number: formatNumber(open.length) })}</button>
          <button type="button" onClick={() => choose(shown.map(({ key }) => key), false)} className={`${LINK} min-h-8 outline-none`} data-many-none="">{t('studio.findings.many.none')}</button>
          <span role="status" className="text-label-sm text-secondary" data-many-chosen={those.length}>{t('studio.findings.many.chosen', { count: those.length, number: formatNumber(those.length) })}</span>
        </div>
        {tooMany && <Notice><p data-many-too-many="">{tooMany}</p></Notice>}
        {choices.length === 0 && <p className="text-label-sm text-secondary" data-many-nobody="">{t('studio.findings.many.nobody')}</p>}
        {choices.length > 0 && shown.length === 0 && <p className="text-label-sm">{t('studio.agents.foundNone')}</p>}
        {shown.length > 0 && (
          <ul role="list" className="flex max-h-[min(24rem,45vh)] min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {shown.map(({ key, agent, place }) => (
              <li key={key} className="min-w-0">
                <label className={`flex min-w-0 items-start gap-3 px-3 py-2 text-label-sm ${place.canLook ? 'cursor-pointer hover:bg-fill-hover' : 'text-secondary'}`}>
                  <input type="checkbox" checked={chosen.has(key)} disabled={!place.canLook} onChange={({ target }) => choose([key], target.checked)} className="mt-0.5 size-4 shrink-0 accent-[color:var(--accent-solid)]" data-many-agent={agent.agent!} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span dir="auto" className="font-medium wrap-anywhere">{nameOfAgent(t, agent)}</span>
                    <span dir="auto" className="text-secondary wrap-anywhere">{[written(agent.project.title), t('studio.findings.watch.where', { runtime: written(place.runtime.name), area: place.area })].join(' · ')}</span>
                    <span className="text-secondary">
                      {!place.canLook ? t(LEFT_WORDS.not_allowed) : place.look?.isOn ? t(place.look.limitId === null ? 'studio.findings.many.isOn' : place.look.limitId === limitId ? 'studio.findings.many.isInThis' : 'studio.findings.many.isInOther') : t('studio.findings.many.isOff')}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {isCut && <p className="text-label-sm text-secondary">{t('studio.findings.many.cut', { number: formatNumber(PAGES * L.page) })}</p>}
      </fieldset>
    </SettingsDialog>
  )
}
