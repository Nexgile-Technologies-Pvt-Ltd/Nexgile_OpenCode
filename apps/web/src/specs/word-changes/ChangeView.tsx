/** OLD-6: one change of words: how far it is, what to do next, what follows from it, and its texts. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCheck, Undo2 } from 'lucide-react'
import { WORD_CHANGE_LIMITS, type WordChange, type WordTextKind, type WordTextShow } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useWithoutPrice, WithoutPrice } from '../agent/without-price'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import { Fact, Facts } from '../old-system/Facts'
import { oldSystemSearch } from '../old-system/model'
import type { ProjectParams } from '../old-system/useOldSystem'
import { describedBy, Field } from '../parity/parts'
import { oldSystemPath, projectSettingsPath } from '../paths'
import { aboutCost, amountOf, usd } from '../recovery/model'
import { budgetFault, budgetOffered, costWords, firstShow, isWorking, listKey, stateWords, titleWords, wordsProblem } from './model'
import { TextList } from './TextList'

const BOX = `${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`

interface At {
  orgSlug: string
  projectKey: string
}

/** What the agents may cost: asked before the rest is made, and again when the amount is spent. */
function BudgetDialog({ client, params, change, onClose, onStale, onChange }: { client: SpecsClient; params: ProjectParams; change: WordChange; onClose(): void; onStale(): void; onChange(change: WordChange): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSendOf(wordsProblem, onStale)
  const spent = change.spentUsd ?? 0
  const [typed, setTyped] = useState(() => String(budgetOffered(change)))
  const [touched, setTouched] = useState(false)
  const fault = budgetFault(typed, spent)
  const shown = !touched || fault === null ? null : fault === 'wrong' ? t('specs.recovery.budget.wrong', { min: usd(WORD_CHANGE_LIMITS.budgetMinUsd), max: usd(WORD_CHANGE_LIMITS.budgetMaxUsd) }) : t('specs.oldSpecs.start.belowSpent', { spent: usd(spent) })
  const cost = costWords(change.estimate)
  const isUnpriced = useWithoutPrice(params.projectId)
  return (
    <SettingsDialog
      name="words-make"
      title={t('specs.wordChanges.make.title')}
      description={<p>{t('specs.wordChanges.make.waiting', { count: change.rules.waiting, number: formatNumber(change.rules.waiting) })}{!isUnpriced && <> {t(cost.key, cost.values)}</>}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return void document.getElementById(id)?.focus()
        void send(async () => onChange(await client.call('specs.wordChanges.make', { params: { ...params, changeId: change.id }, body: { budgetUsd: amountOf(typed)! } })))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-words-make-save="">{t(busy ? 'specs.oldSpecs.start.busy' : 'specs.wordChanges.make.save')}</PrimaryButton>
        </>
      }
    >
      <Field id={id} label={t('specs.recovery.budget.label')} hint={t(spent > 0 ? 'specs.wordChanges.make.hintSpent' : 'specs.wordChanges.make.hint', { spent: usd(spent) })} fault={shown}>
        <input id={id} inputMode="decimal" autoComplete="off" className={SPECS_FIELD} value={typed} disabled={busy} onChange={(event) => setTyped(event.target.value)} aria-invalid={shown ? true : undefined} aria-describedby={describedBy(id, true, shown !== null)} data-words-budget="" />
      </Field>
      {isUnpriced && <p className="text-label-sm"><WithoutPrice of="amount" /></p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** Names, test cases, the comparison with the handbook, and the list of terms: each with its number and what it costs. */
function WhatFollows({ change, at, busy, onFollow, onShow }: { change: WordChange; at: At; busy: boolean; onFollow(kind: 'name' | 'test'): void; onShow(kind: WordTextKind): void }) {
  const { t } = useTranslation()
  const n = (count: number) => ({ count, number: formatNumber(count) })
  const mayFollow = change.allowed.includes('follow')
  const part = (kind: 'name' | 'test') => {
    const c = kind === 'name' ? change.names : change.tests
    if (c.all === 0) return null
    const left = c.made
    return (
      <li key={kind} className="flex min-w-0 flex-col items-start gap-2 rounded-lg border border-border p-3 text-label-sm" data-words-follow={kind}>
        <p className="font-medium">{t(kind === 'name' ? 'specs.wordChanges.count.names' : 'specs.wordChanges.count.tests', n(c.all))}</p>
        <p className="text-foreground/70 wrap-anywhere">
          {c.changed > 0 ? t('specs.wordChanges.follow.changed', n(c.changed)) : t(kind === 'name' ? 'specs.wordChanges.follow.names' : 'specs.wordChanges.follow.tests')}
          {left > 0 && <> {t('specs.wordChanges.cost.none')}</>}
          {c.person > 0 && <> {t('specs.wordChanges.follow.person', n(c.person))}</>}
        </p>
        <div className="flex min-w-0 flex-wrap gap-2">
          {mayFollow && left > 0 && <SecondaryButton disabled={busy} onClick={() => onFollow(kind)} data-words-follow-do={kind}>{t(kind === 'name' ? 'specs.wordChanges.follow.doNames' : 'specs.wordChanges.follow.doTests', n(left))}</SecondaryButton>}
          <SecondaryButton onClick={() => onShow(kind)} data-words-follow-show={kind}>{t(kind === 'name' ? 'specs.wordChanges.follow.showNames' : 'specs.wordChanges.follow.showTests')}</SecondaryButton>
        </div>
      </li>
    )
  }
  const items = [
    part('name'),
    part('test'),
    change.handbook > 0 && (
      <li key="handbook" className="flex min-w-0 flex-col items-start gap-2 rounded-lg border border-border p-3 text-label-sm" data-words-follow="handbook">
        <p className="font-medium">{t('specs.wordChanges.follow.handbook', n(change.handbook))}</p>
        <p className="text-foreground/70 wrap-anywhere">{t('specs.wordChanges.follow.handbookHow')}</p>
        <ShellLink href={`${oldSystemPath(at.orgSlug, at.projectKey)}${oldSystemSearch({ system: null, step: 'compare' })}`} className={SPECS_LINK}>{t('specs.wordChanges.follow.toCompare')}</ShellLink>
      </li>
    ),
    (change.terms === 'kept' || change.terms === 'refused') && (
      <li key="terms" className="flex min-w-0 flex-col items-start gap-2 rounded-lg border border-border p-3 text-label-sm" data-words-follow="terms" data-words-terms={change.terms}>
        <p className="font-medium">{t(change.terms === 'kept' ? 'specs.wordChanges.follow.terms' : 'specs.wordChanges.follow.termsRefused')}</p>
        <p className="text-foreground/70 wrap-anywhere">{t(change.terms === 'kept' ? 'specs.wordChanges.follow.termsHow' : 'specs.wordChanges.follow.termsRefusedHow')}</p>
        <ShellLink href={projectSettingsPath(at.orgSlug, at.projectKey, 'terms')} className={SPECS_LINK}>{t('specs.wordChanges.follow.toTerms')}</ShellLink>
      </li>
    ),
  ].filter(Boolean)
  if (items.length === 0) return null
  return (
    <section className={BOX} aria-labelledby="words-follow-title" data-words-follows="">
      <h2 id="words-follow-title" className="text-label-lg font-semibold">{t('specs.wordChanges.follow.title')}</h2>
      <ul className="grid min-w-0 gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 16rem), 1fr))' }}>{items}</ul>
    </section>
  )
}

export function ChangeView({ client, params, change, at, seq, onChange, onStale, onNew }: { client: SpecsClient; params: ProjectParams; change: WordChange; at: At; seq: number; onChange(change: WordChange): void; onStale(): void; /** Null for who may not change words. */ onNew: (() => void) | null }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const { busy, problem, send } = useSendOf(wordsProblem, onStale)
  const [dialog, setDialog] = useState<'budget' | 'back' | null>(null)
  /** Null: what a person has to look at first, which changes with the state. */
  const [picked, setPicked] = useState<{ of: string; show: WordTextShow; kind: WordTextKind | null } | null>(null)
  const mine = `${change.id} ${change.state === 'trial'}`
  /** The list in which somebody writes: it stays as it is until they are done, whatever a colleague decides meanwhile. */
  const [writing, setWriting] = useState<{ show: WordTextShow; kind: WordTextKind | null } | null>(null)
  const { show, kind } = writing ?? (picked?.of === mine ? picked : { show: firstShow(change), kind: null })
  const pick = (next: { show: WordTextShow; kind: WordTextKind | null }) => {
    setWriting(null)
    setPicked({ of: mine, ...next })
  }
  const list = useRef<HTMLHeadingElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const may = (action: WordChange['allowed'][number]) => change.allowed.includes(action)
  const to = { ...params, changeId: change.id }
  const works = isWorking(change)
  // the button that was pressed is gone with the state it was for: its sentence gets the focus
  const pressed = useRef(false)
  useEffect(() => {
    if (!pressed.current) return
    pressed.current = false
    title.current?.focus()
  }, [change.state, change.pause])
  const run = (action: () => Promise<WordChange>) =>
    void send(async () => {
      const next = await action()
      pressed.current = true
      onChange(next)
    })
  const changed = (next: WordChange) => {
    setDialog(null)
    pressed.current = true
    onChange(next)
  }
  const needsMoney = change.rules.waiting > 0
  const showKind = (next: WordTextKind) => {
    pick({ show: 'all', kind: next })
    list.current?.focus()
    list.current?.scrollIntoView({ block: 'nearest' })
  }
  const all = change.rules.all
  const ready = all - change.rules.waiting
  return (
    <div className="flex min-w-0 flex-col gap-4" data-words-change={change.id} data-words-change-state={change.state} data-words-pause={change.pause ?? undefined}>
      <section className={BOX} aria-labelledby={`${id}-title`}>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 ref={title} id={`${id}-title`} tabIndex={-1} className="text-label-lg font-semibold wrap-anywhere outline-none">{titleWords(change, t, locale)}</h2>
          {change.words.some((w) => w.meaning !== '') && <ul className="text-label-sm text-foreground/70">{change.words.filter((w) => w.meaning !== '').map((w) => <li key={w.from} className="wrap-anywhere">{t('specs.wordChanges.one.means', { word: w.to, meaning: w.meaning })}</li>)}</ul>}
          {change.writing !== '' && <p dir="auto" className="text-label-sm text-foreground/70 whitespace-pre-line wrap-anywhere">{change.writing}</p>}
        </div>
        <div role="status" className="flex min-w-0 flex-col gap-1 text-label wrap-anywhere" data-words-now="">
          {stateWords(change).map((w) => <p key={w.key}>{t(w.key, w.values)}</p>)}
        </div>
        {works && all > 0 && (change.state === 'making' || change.state === 'trial') && <progress className="h-2 w-full accent-accent-solid" value={change.state === 'trial' ? change.trial.all - change.trial.waiting : ready} max={change.state === 'trial' ? change.trial.all : all} aria-label={t('specs.wordChanges.one.progress')} />}
        <Facts>
          <Fact name="rules" label={t('specs.wordChanges.facts.rules')}>{formatNumber(all, { locale })}</Fact>
          {change.rules.person > 0 && <Fact name="person" label={t('specs.wordChanges.facts.person')}>{formatNumber(change.rules.person, { locale })}</Fact>}
          {change.rules.proposed > 0 && <Fact name="proposed" label={t('specs.wordChanges.facts.proposed')}>{formatNumber(change.rules.proposed, { locale })}</Fact>}
          {change.rules.left > 0 && <Fact name="left" label={t('specs.wordChanges.facts.left')}>{formatNumber(change.rules.left, { locale })}</Fact>}
          {change.way === 'exchange' && change.byAgent > 0 && <Fact name="byAgent" label={t('specs.wordChanges.facts.byAgent')}>{formatNumber(change.byAgent, { locale })}</Fact>}
          {change.spentUsd !== null && change.spentUsd >= 0.005 && <Fact name="spent" label={t('specs.recovery.facts.costNow')}>{change.budgetUsd === null ? usd(change.spentUsd) : t('specs.recovery.facts.spentOf', { spent: usd(change.spentUsd), budget: usd(change.budgetUsd) })}</Fact>}
          {change.estimate && needsMoney && <Fact name="left-cost" label={t('specs.codeSort.facts.left')}>{t(...aboutCost(change.estimate))}</Fact>}
        </Facts>
        <div className="flex min-w-0 flex-wrap gap-2">
          {may('make') && <PrimaryButton disabled={busy} onClick={() => (needsMoney ? setDialog('budget') : run(() => client.call('specs.wordChanges.make', { params: to, body: {} })))} data-words-make="">{t(change.state === 'trial' && change.pause === null ? 'specs.wordChanges.make.button' : 'specs.wordChanges.make.on', n(all))}</PrimaryButton>}
          {may('put') && <PrimaryButton className="gap-2" disabled={busy} onClick={() => run(() => client.call('specs.wordChanges.put', { params: to }))} data-words-put=""><CheckCheck aria-hidden="true" className="size-4" />{change.state === 'done' ? t('specs.wordChanges.put.rest') : t('specs.wordChanges.put.button', n(change.rules.made))}</PrimaryButton>}
          {may('stop') && <SecondaryButton disabled={busy} onClick={() => run(() => client.call('specs.wordChanges.stop', { params: to }))} data-words-stop="">{t(change.state === 'ready' || (change.state === 'trial' && !works) ? 'specs.wordChanges.stop.drop' : 'specs.wordChanges.stop.button')}</SecondaryButton>}
          {may('back') && <SecondaryButton className="gap-2" disabled={busy} onClick={() => setDialog('back')} data-words-back=""><Undo2 aria-hidden="true" className="size-4" />{t('specs.wordChanges.back.button')}</SecondaryButton>}
          {onNew && <SecondaryButton onClick={onNew} data-words-new="">{t('specs.wordChanges.one.another')}</SecondaryButton>}
        </div>
        <SpecsProblemNotice problem={problem} />
      </section>
      {change.state === 'done' && <WhatFollows change={change} at={at} busy={busy} onFollow={(next) => run(() => client.call('specs.wordChanges.follow', { params: to, body: { kind: next } }))} onShow={showKind} />}
      <section className={BOX} aria-labelledby={`${id}-list`}>
        <h2 ref={list} id={`${id}-list`} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t(listKey(change, kind))}</h2>
        <TextList {...{ client, params, change, at, show, kind, seq, onStale }} onShow={(next) => pick({ show: next, kind: null })} onWriting={(isWriting) => setWriting(isWriting ? { show, kind } : null)} onDecided={onStale} />
      </section>
      {dialog === 'budget' && <BudgetDialog {...{ client, params, change, onStale }} onClose={() => setDialog(null)} onChange={changed} />}
      {dialog === 'back' && (
        <ConfirmDialog
          name="words-back"
          title={t('specs.wordChanges.back.title')}
          description={t('specs.wordChanges.back.text')}
          confirmLabel={t('specs.wordChanges.back.button')}
          busyLabel={t('specs.wordChanges.back.busy')}
          describe={wordsProblem}
          onClose={() => setDialog(null)}
          onConfirm={async () => changed(await client.call('specs.wordChanges.back', { params: to }))}
        />
      )}
    </div>
  )
}
