/** What a person fills in: where and how far back to look, their own words in place of the proposed ones, and why they say no. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { CHANGE_LIMITS, IMPROVE_LIMITS, type ProposedEdit } from '@nexgile/agent-spec/improve'
import { STUDIO_IMPROVE_LIMITS as L, type StudioImprovePlace, type StudioWrongLook } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { StudioClient } from '../home-store'
import { FIELD, Labelled, saidOf, Segments } from '../judges/parts'
import { useStep } from '../release/parts'
import { keepUnsent, unsentOf, useUnsentText } from '../unsent'
import { amountOf, type Draft, draftsOf, firstPlace, isDraftOf, ownOf, placeKey, proposalOf, triedOf } from './improve'
import { MostUsd, Refused } from './parts'
import { TakeInto } from './TakeInto'
import type { OpenChange } from './use-change'
import { editWords, improveProblem, limitWords, placeWords, type TitleOf, titleOfTool } from './words'

const DAYS = [7, 14, 30, L.days] as const

interface LookAgainProps {
  places: readonly StudioImprovePlace[]
  last: StudioWrongLook | null
  onClose(): void
  onLook(asked: { place: StudioImprovePlace; days: number; usd: string }): Promise<void>
}

/** The same as the last time stands in it, so one press is enough. */
export function LookAgain({ places, last, onClose, onLook }: LookAgainProps) {
  const { t } = useTranslation()
  const id = useId()
  const [key, setKey] = useState(() => { const first = firstPlace(places, last); return first ? placeKey(first) : '' })
  const [days, setDays] = useState(String(last?.days ?? 14))
  const [usd, setUsd] = useState(last ? Number(last.usd).toFixed(2) : '1.00')
  const { busy, error, run } = useStep(undefined, improveProblem)
  const place = places.find((one) => placeKey(one) === key) ?? null
  const amount = amountOf(usd)
  const can = place !== null && place.isThere && amount !== null
  const choices = [...new Set([...DAYS, Number(days)])].sort((a, b) => a - b)
  return (
    <SettingsDialog
      name="look-again" wide busy={busy !== null} title={t('studio.improve.ask.title')} description={<p>{t('studio.improve.ask.about')}</p>} onClose={onClose}
      onSubmit={() => { if (can) void run('look', () => onLook({ place, days: Number(days), usd: amount })) }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy !== null || !can} data-start-look="">{t(busy ? 'studio.improve.ask.starting' : 'studio.improve.ask.start')}</PrimaryButton>
        </>
      }
    >
      <Labelled id={`${id}-place`} label={t('studio.improve.ask.where')} hint={place ? t('studio.improve.ask.triedIn', { area: place.testArea }) : undefined}>
        <select id={`${id}-place`} aria-describedby={place ? `${id}-place-hint` : undefined} value={key} disabled={busy !== null} onChange={(event) => setKey(event.target.value)} className={`${FIELD} select-long-label h-9 w-full truncate`} data-look-place="">
          {places.map((one) => <option key={placeKey(one)} value={placeKey(one)}>{placeWords(t, one)}</option>)}
        </select>
      </Labelled>
      {place && !place.isThere && <p className="text-label-sm" data-place-problem="away">{t('studio.releases.run.away')}</p>}
      {place && place.isThere && !place.hasPackage && <p className="text-label-sm" data-place-problem="no-package">{t('studio.improve.place.none')}</p>}
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-label-sm font-medium">{t('studio.improve.ask.days')}</p>
        <Segments label={t('studio.improve.ask.days')} name="days" value={days} disabled={busy !== null} onChange={setDays} options={choices.map((one) => [String(one), t('studio.improve.ask.daysOf', { count: one, number: formatNumber(one) })] as const)} />
      </div>
      <MostUsd id={`${id}-usd`} value={usd} disabled={busy !== null} onChange={setUsd} />
      <Refused error={error} />
    </SettingsDialog>
  )
}

/** The titles that the files give themselves. */
export const titlesOf = (model: PackageModel): TitleOf => (kind, id) => {
  const all: Record<string, { title?: string }> = { agent: model.agents, object: model.objects, rule: model.rules, read: model.reads, action: model.actions }[kind]
  return (Object.hasOwn(all, id) && all[id]?.title) || id
}

interface ChangeFirstProps {
  changeId: string
  edits: readonly ProposedEdit[]
  model: PackageModel
  /** What the last one was allowed to cost. */
  lastUsd: string
  onClose(): void
  onTry(own: ProposedEdit[], usd: string): Promise<void>
}

/** Somebody writes it in their own words, and it is tried in the same way. */
export function ChangeFirst({ changeId, edits, model, lastUsd, onClose, onTry }: ChangeFirstProps) {
  const { t } = useTranslation()
  const id = useId()
  const place = `improve.own.${changeId}`
  const [drafts, setDrafts] = useState<Draft[]>(() => unsentOf(place, isDraftOf(edits)) ?? draftsOf(edits))
  const [usd, setUsd] = useState(() => Number(lastUsd).toFixed(2))
  const { busy, error, run } = useStep(undefined, improveProblem)
  const [own, amount, titleOf] = [ownOf(drafts), amountOf(usd), titlesOf(model)]
  const put = (at: number, change: Partial<Draft>) => {
    const all = drafts.map((one, index) => (index === at ? { ...one, ...change } : one))
    setDrafts(all)
    keepUnsent(place, all)
  }
  return (
    <SettingsDialog
      name="change-first" wide="lg" scrollBody busy={busy !== null} title={t('studio.improve.own.title')} description={<p>{t('studio.improve.own.about')}</p>} onClose={onClose}
      onSubmit={() => { if (own && amount) void run('try', () => onTry(own, amount).then(() => keepUnsent(place, null))) }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy !== null || own === null || amount === null} data-try-own="">{t(busy ? 'studio.improve.own.starting' : 'studio.improve.own.start')}</PrimaryButton>
        </>
      }
    >
      {drafts.map(({ edit, isIn }, at) => (
        <fieldset key={at} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3" data-own-edit={edit.do}>
          <legend className="sr-only">{t('studio.improve.own.part', { number: formatNumber(at + 1) })}</legend>
          {drafts.length > 1 && (
            <label className="flex min-w-0 items-center gap-2 text-label-sm font-medium">
              <input type="checkbox" className="size-4 shrink-0" checked={isIn} disabled={busy !== null} onChange={(event) => put(at, { isIn: event.target.checked })} />{t('studio.improve.own.with')}
            </label>
          )}
          {isIn && edit.do === 'say' && (
            <>
              {edit.insteadOf !== undefined && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.improve.own.insteadOf', { text: edit.insteadOf })}</p>}
              <Words id={`${id}-${at}-text`} label={t('studio.improve.own.say', { agent: titleOf('agent', edit.agent) })} value={edit.text} disabled={busy !== null} onChange={(text) => put(at, { edit: { ...edit, text } })} />
            </>
          )}
          {isIn && edit.do === 'example' && (
            <>
              <Words id={`${id}-${at}-asked`} label={t('studio.improve.own.asked')} value={edit.asked} disabled={busy !== null} onChange={(asked) => put(at, { edit: { ...edit, asked } })} />
              <Words id={`${id}-${at}-answer`} label={t('studio.improve.own.answer')} value={edit.answer} disabled={busy !== null} onChange={(answer) => put(at, { edit: { ...edit, answer } })} />
            </>
          )}
          {isIn && edit.do === 'limit' && <LimitField id={`${id}-${at}-limit`} label={limitWords(t, edit.limit)} value={edit.to} disabled={busy !== null} onChange={(to) => put(at, { edit: { ...edit, to } })} />}
          {isIn && edit.do === 'describe' && <Words id={`${id}-${at}-describe`} label={t('studio.improve.own.describe', { tool: titleOfTool(titleOf, edit.tool) })} value={edit.text} disabled={busy !== null} onChange={(text) => put(at, { edit: { ...edit, text } })} />}
          {isIn && edit.do === 'search' && edit.limit !== undefined && <LimitField id={`${id}-${at}-parts`} label={t('studio.improve.own.parts', { tool: titleOfTool(titleOf, edit.tool) })} value={edit.limit} disabled={busy !== null} onChange={(limit) => put(at, { edit: { ...edit, limit } })} />}
          {(!isIn || edit.do === 'know' || (edit.do === 'search' && edit.by !== undefined)) && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{editWords(t, edit, titleOf)}</p>}
        </fieldset>
      ))}
      <MostUsd id={`${id}-usd`} value={usd} disabled={busy !== null} onChange={setUsd} />
      <Refused error={error} />
    </SettingsDialog>
  )
}

function Words({ id, label, value, disabled, onChange }: { id: string; label: string; value: string; disabled: boolean; onChange(value: string): void }) {
  const { t } = useTranslation()
  const problem = value.trim() === '' ? t('studio.improve.own.empty') : undefined
  return (
    <Labelled id={id} label={label} problem={problem}>
      <textarea {...saidOf(id, null, problem)} rows={4} dir="auto" maxLength={CHANGE_LIMITS.text} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className={`${FIELD} w-full py-1.5`} data-own-words="" />
    </Labelled>
  )
}

/** A whole number. While what is typed is none, the one before holds. */
function LimitField({ id, label, value, disabled, onChange }: { id: string; label: string; value: number; disabled: boolean; onChange(value: number): void }) {
  const { t } = useTranslation()
  const [typed, setTyped] = useState(String(value))
  const isWrong = !/^[1-9]\d{0,6}$/.test(typed.trim())
  const problem = isWrong ? t('studio.improve.own.number') : undefined
  return (
    <Labelled id={id} label={label} problem={problem}>
      <input
        {...saidOf(id, null, problem)} type="text" inputMode="numeric" autoComplete="off" value={typed} disabled={disabled} className={`${FIELD} h-9 w-full`} data-own-limit="" onBlur={() => { if (isWrong) setTyped(String(value)) }}
        onChange={(event) => { setTyped(event.target.value); if (/^[1-9]\d{0,6}$/.test(event.target.value.trim())) onChange(Number(event.target.value)) }}
      />
    </Labelled>
  )
}

/** Why somebody says no. It stays with the project, and the next one who writes a change reads it. */
export function SayNo({ changeId, onClose, onSay }: { changeId: string; onClose(): void; onSay(why: string): Promise<void> }) {
  const { t } = useTranslation()
  const id = useId()
  const [why, setWhy] = useUnsentText(`improve.no.${changeId}`)
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep(undefined, improveProblem)
  const problem = isTouched && why.trim() === '' ? t('studio.improve.no.missing') : undefined
  return (
    <SettingsDialog
      name="say-no" wide busy={busy !== null} title={t('studio.improve.no.title')} description={<p>{t('studio.improve.no.about')}</p>} onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (why.trim() !== '') void run('no', () => onSay(why.trim()).then(() => setWhy('')))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy !== null} data-save-no="">{t('studio.improve.no.save')}</PrimaryButton>
        </>
      }
    >
      <Labelled id={`${id}-why`} label={t('studio.improve.no.why')} hint={t('studio.improve.no.whyHint')} problem={problem}>
        <textarea {...saidOf(`${id}-why`, 'x', problem)} rows={3} dir="auto" maxLength={Math.min(L.why, IMPROVE_LIMITS.whyChars)} value={why} disabled={busy !== null} onChange={(event) => setWhy(event.target.value)} className={`${FIELD} w-full py-1.5`} data-why-not="" />
      </Labelled>
      <Refused error={error} />
    </SettingsDialog>
  )
}

/** What a person says about the change that is open: other words in it, the branch into which it goes, or why they say no. */
export function ChangeDialogs({ open: { look, dialog, setDialog, refresh, tryOwn, refuse, takeInto }, model, client, params }: { open: OpenChange; model: PackageModel; client: StudioClient; params: { orgId: string; projectId: string } }) {
  if (!look) return null
  const { id, usd } = look.change
  const edits = proposalOf(triedOf(look))?.edits
  return (
    <>
      {dialog === 'own' && edits && <ChangeFirst changeId={id} edits={edits} model={model} lastUsd={usd} onClose={() => setDialog(null)} onTry={tryOwn} />}
      {dialog === 'into' && <TakeInto client={client} params={params} onClose={() => setDialog(null)} onTake={takeInto} />}
      {dialog === 'no' && <SayNo changeId={id} onClose={() => { setDialog(null); refresh() }} onSay={refuse} />}
    </>
  )
}
