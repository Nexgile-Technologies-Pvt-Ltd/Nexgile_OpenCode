/**
 * Examples that must stay right (SAF-2): a text and what has to become of it. They run with each change of the rules. Those that are not right any more
 * stand first, with what is wrong, so that nobody hears of it from a customer.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { CONTENT_PLACES, type ContentPlace } from '@nexgile/agent-spec/content'
import { type StudioRuleExample, StudioRuleExampleConflict, type StudioRuleExampleRun, type StudioRuleExamples, type StudioRuleExampleText, STUDIO_RULE_TRY_LIMITS as L } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { codeOf, detailsOf } from '../../shell/errors'
import { MoreButton } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { FIELD, LABEL, useStep } from '../release/parts'
import { useUnsentFields } from '../unsent'
import { Card, Choice, Refused, SMALL_BUTTON } from './parts'
import { exampleProblems, faultWords, hiddenLines, shortText, tryProblem } from './try-words'
import { Mark } from './TriedText'
import type { ExampleRuns } from './use-examples'

const FIRST = 3
const PAGE = 50

/** Beside an example: how it is with the rules that the page shows now. Null: nobody knows yet, or it was another example then. */
const runOf = (runs: ExampleRuns, { id, revision }: StudioRuleExample): StudioRuleExampleRun | null => {
  const run = runs.results.get(id)
  return run?.revision === revision ? run : null
}
/** What is wrong with it, in one sentence, with why it is an example. */
export function brokenWords(t: TFunction, { faults }: StudioRuleExampleRun, example: StudioRuleExampleText): string {
  const [first, ...more] = faults
  const what = first ? faultWords(t, first, example) : ''
  const others = more.length > 0 ? ` ${t('studio.contentRules.example.fault.more', { count: more.length, number: formatNumber(more.length) })}` : ''
  return t(example.note === '' ? 'studio.contentRules.example.brokenLine' : 'studio.contentRules.example.brokenBecause', { what, note: example.note.replace(/[.\s]+$/, '') }) + others
}

export function CountMark({ runs }: { runs: ExampleRuns }) {
  const { t } = useTranslation()
  const { counts, isRunning } = runs
  if (!counts || counts.of === 0) return null
  return <span data-rules-examples-right={counts.right} data-of={counts.of} aria-busy={isRunning || undefined} className={isRunning ? 'opacity-60' : ''}><Mark tone={counts.right === counts.of ? 'good' : 'attention'}>{t('studio.contentRules.example.count', { right: formatNumber(counts.right), of: formatNumber(counts.of) })}</Mark></span>
}

export interface ExamplesCardProps {
  client: StudioClient
  orgId: string
  /** Null: they are being read. */
  list: StudioRuleExamples | null
  runs: ExampleRuns
  /** The page looks at a text already, and looks at one at a time. */
  isBusy: boolean
  /** Each time it is kept, changed or deleted. */
  onChanged(): void
  /** The text of the page as an example. It resolves with what the form shows first, or null when the page says why there is none. */
  onKeep(): Promise<StudioRuleExampleText | null>
  onTry(example: StudioRuleExampleText): void
  onSay(words: string): void
}

type Open = { is: 'all' } | { is: 'one'; example: StudioRuleExample | null; first: StudioRuleExampleText; back: boolean }

export function ExamplesCard({ client, orgId, list, runs, isBusy, onChanged, onKeep, onTry, onSay }: ExamplesCardProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<Open | null>(null)
  const [isPreparing, setPreparing] = useState(false)
  const { counts, isRunning, error, again } = runs
  const examples = list?.examples ?? []
  const mayWrite = list?.mayWrite === true
  const maySee = mayWrite || examples.some(({ example }) => example !== null)
  const broken = examples.filter((one) => runOf(runs, one)?.state === 'broken')
  const change = (example: StudioRuleExample, back: boolean) => { if (example.example) setOpen({ is: 'one', example, first: example.example, back }) }
  const keep = async () => {
    setPreparing(true)
    const first = await onKeep()
    setPreparing(false)
    if (first) setOpen({ is: 'one', example: null, first, back: false })
  }
  return (
    <Card title={t('studio.contentRules.example.title')} name="examples" aside={<CountMark runs={runs} />}>
      {list && examples.length === 0 && <p className="text-label-sm" data-rules-no-examples="">{t(mayWrite ? 'studio.contentRules.example.none' : 'studio.contentRules.example.noneRead')}</p>}
      {counts && counts.of > 0 && counts.right === counts.of && <p className="text-label-sm" data-rules-all-right="">{t('studio.contentRules.example.allRight')}</p>}
      {counts && counts.notRun > 0 && <Notice tone="info"><span data-rules-not-run={counts.notRun}>{t('studio.contentRules.example.notRun', { count: counts.notRun, number: formatNumber(counts.notRun) })}</span></Notice>}
      {counts && counts.broken > 0 && !maySee && <p className="text-label-sm text-secondary" data-rules-secret-examples="">{t('studio.contentRules.example.secret')}</p>}
      {broken.length > 0 && maySee && (
        <ul role="list" className="flex min-w-0 flex-col gap-2">
          {broken.slice(0, FIRST).map((one) => one.example && (
            <li key={one.id} className="flex min-w-0 flex-col items-start gap-1 text-label-sm" data-rules-broken={one.id}>
              <p dir="auto" className="min-w-0 wrap-anywhere">{brokenWords(t, runOf(runs, one)!, one.example)}</p>
              <p dir="auto" className="min-w-0 text-secondary wrap-anywhere">{t('studio.contentRules.try.found.quote', { words: shortText(one.example.text) })}</p>
            </li>
          ))}
        </ul>
      )}
      <Refused error={error} problemOf={tryProblem} stays />
      <div className="flex min-w-0 flex-wrap gap-2">
        {mayWrite && <SecondaryButton onClick={() => void keep()} disabled={isPreparing || isBusy} className={SMALL_BUTTON} data-rules-keep="">{t('studio.contentRules.example.keep')}</SecondaryButton>}
        {(examples.length > 0 || (counts?.of ?? 0) > 0) && <SecondaryButton onClick={again} disabled={isRunning} className={SMALL_BUTTON} data-rules-run-all="">{t(isRunning ? 'studio.contentRules.example.running' : 'studio.contentRules.example.runAll')}</SecondaryButton>}
        {examples.length > 0 && maySee && <SecondaryButton onClick={() => setOpen({ is: 'all' })} className={SMALL_BUTTON} data-rules-all-examples="">{t('studio.contentRules.example.see')}</SecondaryButton>}
      </div>
      {open?.is === 'all' && (
        <AllExamples
          examples={examples} runs={runs} mayWrite={mayWrite} onClose={() => setOpen(null)} onChange={(example) => change(example, true)}
          onTry={(example) => { setOpen(null); onTry(example) }}
        />
      )}
      {open?.is === 'one' && (
        <ExampleDialog
          client={client} orgId={orgId} kept={open.example} first={open.first} onClose={() => setOpen(open.back ? { is: 'all' } : null)}
          onDone={(words) => { setOpen(open.back ? { is: 'all' } : null); onSay(words); onChanged() }}
        />
      )}
    </Card>
  )
}

const STATES = { broken: { word: 'studio.contentRules.example.state.broken', tone: 'attention' }, not_run: { word: 'studio.contentRules.example.state.notRun', tone: 'quiet' }, right: { word: 'studio.contentRules.example.state.right', tone: 'good' } } as const
const ORDER = { broken: 0, not_run: 1, right: 2 } as const

function AllExamples({ examples, runs, mayWrite, onClose, onChange, onTry }: { examples: readonly StudioRuleExample[]; runs: ExampleRuns; mayWrite: boolean; onClose(): void; onChange(example: StudioRuleExample): void; onTry(example: StudioRuleExampleText): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [search, setSearch] = useState('')
  const [shown, setShown] = useState(PAGE)
  const wanted = search.trim().toLowerCase()
  const found = examples
    .flatMap((one) => (one.example && (wanted === '' || [one.example.text, one.example.note].some((text) => text.toLowerCase().includes(wanted))) ? [{ one, example: one.example, run: runOf(runs, one) }] : []))
    .toSorted((a, b) => (a.run ? ORDER[a.run.state] : 1) - (b.run ? ORDER[b.run.state] : 1))
  return (
    <SettingsDialog name="rules-examples" title={t('studio.contentRules.example.title')} description={<p>{t('studio.contentRules.example.about')}</p>} wide="xl" onClose={onClose} actions={<SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>}>
      <TextField id={`${id}-search`} type="search" dir="auto" label={t('studio.contentRules.example.search')} value={search} autoComplete="off" className="w-full" onChange={(event) => { setSearch(event.target.value); setShown(PAGE) }} data-rules-example-search="" />
      <p role="status" className="text-label-sm text-secondary">{t('studio.contentRules.example.found', { count: found.length, number: formatNumber(found.length) })}</p>
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
        {found.slice(0, shown).map(({ one, example, run }) => (
          <li key={one.id} className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 py-2.5" data-rules-example={one.id} data-state={run?.state}>
            <div className="min-w-0 flex-1 basis-72 text-label-sm">
              <p dir="auto" className="wrap-anywhere">{t('studio.contentRules.try.found.quote', { words: shortText(example.text, 200) })}</p>
              <p dir="auto" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-secondary">
                {run && <Mark tone={STATES[run.state].tone}>{t(STATES[run.state].word)}</Mark>}
                <span className="min-w-0 wrap-anywhere">{t(`studio.contentRules.at.${example.place}`)} · {t(`studio.contentRules.example.then.${example.then}`)}{example.agent && ` · ${t(`studio.contentRules.example.agent.${example.agent}`)}`}</span>
              </p>
              {run?.state === 'broken' ? <p dir="auto" className="wrap-anywhere">{brokenWords(t, run, example)}</p> : example.note !== '' && <p dir="auto" className="text-secondary wrap-anywhere">{example.note}</p>}
            </div>
            <div className="flex shrink-0 gap-2">
              <SecondaryButton onClick={() => onTry(example)} className={SMALL_BUTTON} aria-label={t('studio.contentRules.example.tryOf', { words: shortText(example.text, 40) })} data-rules-try-example="">{t('studio.contentRules.example.try')}</SecondaryButton>
              {mayWrite && <SecondaryButton onClick={() => onChange(one)} className={SMALL_BUTTON} aria-label={t('studio.contentRules.checks.changeOf', { name: shortText(example.text, 40) })} data-rules-change-example="">{t('studio.contentRules.change')}</SecondaryButton>}
            </div>
          </li>
        ))}
      </ul>
      {found.length > shown && <MoreButton reading={false} onMore={() => setShown((now) => now + PAGE)} className={`${SMALL_BUTTON} self-start`} data-rules-more-examples="">{t('studio.contentRules.example.more')}</MoreButton>}
    </SettingsDialog>
  )
}

const AGENT = ['any', 'all', 'part', 'none'] as const
const AREA = `${FIELD} w-full py-1.5`

/** `kept`: the example that somebody changes. Null: a new one. */
function ExampleDialog({ client, orgId, kept, first, onDone, onClose }: { client: StudioClient; orgId: string; kept: StudioRuleExample | null; first: StudioRuleExampleText; onDone(words: string): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  /** The example that this form writes over: another one after somebody else was faster. */
  const [over, setOver] = useState(kept)
  const { fields: { text, lines, note }, type, forget } = useUnsentFields(`rules.example.${orgId}.${kept?.id ?? ''}`, { text: first.text, lines: first.hidden.join('\n'), note: first.note })
  const [place, setPlace] = useState(first.place)
  const [then, setThen] = useState(first.then)
  const [waits, setWaits] = useState(first.waits)
  const [agent, setAgent] = useState<StudioRuleExampleText['agent']>(first.agent)
  const [isTouched, setTouched] = useState(false)
  const [isDeleting, setDeleting] = useState(false)
  const [there, setThere] = useState<StudioRuleExampleConflict | null>(null)
  const { busy, error, run } = useStep(undefined, tryProblem)
  const close = () => { forget(); onClose() }
  const hidden = hiddenLines(lines)
  const problems = exampleProblems(t, text, hidden)
  /** Only what comes in is held against the topics of an agent, and only when it goes on. */
  const saysAgent = place === 'input' && then !== 'refuse'
  const wrong = isTouched ? problems : {}
  const show = (example: StudioRuleExampleText) => {
    type('text', example.text); type('lines', example.hidden.join('\n')); type('note', example.note); setPlace(example.place); setThen(example.then); setWaits(example.waits); setAgent(example.agent)
  }
  const save = () => run('save', async () => {
    const example: StudioRuleExampleText = { place, text, then, waits, hidden, ...(saysAgent && agent !== undefined && { agent }), note: note.trim() }
    try {
      if (over) await client.call('studio.contentRules.changeExample', { params: { orgId, exampleId: over.id }, body: { revision: over.revision, example } })
      else await client.call('studio.contentRules.addExample', { params: { orgId }, body: example })
    } catch (caught) {
      const { data } = StudioRuleExampleConflict.safeParse(detailsOf(caught))
      if (!data) throw caught
      // the form stays as it is, and the person decides which of the two it shall be
      setThere(data)
      setOver(data.example)
      return
    }
    forget()
    onDone(t(kept ? 'studio.contentRules.example.done.changed' : 'studio.contentRules.example.done.kept'))
  })
  const remove = () => run('delete', async () => {
    try {
      await client.call('studio.contentRules.deleteExample', { params: { orgId, exampleId: kept!.id } })
    } catch (caught) {
      // somebody was faster, or it is the second press after a line that broke off
      if (codeOf(caught) !== 'not_found') throw caught
    }
    forget()
    onDone(t('studio.contentRules.example.done.deleted'))
  })
  if (isDeleting) {
    return (
      <SettingsDialog
        key="delete" name="rules-delete-example" title={t('studio.contentRules.example.delete.title')} description={<p dir="auto" className="wrap-anywhere">{t('studio.contentRules.example.delete.about', { words: shortText(first.text) })}</p>} busy={busy !== null} onClose={() => setDeleting(false)}
        actions={<><SecondaryButton onClick={() => setDeleting(false)} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><DangerButton onClick={() => void remove()} disabled={busy !== null} data-rules-delete-now="">{t('studio.contentRules.example.delete.press')}</DangerButton></>}
      >
        <Refused error={error} problemOf={tryProblem} />
      </SettingsDialog>
    )
  }
  return (
    <SettingsDialog
      key="write" name="rules-example" title={t(kept ? 'studio.contentRules.example.change' : 'studio.contentRules.example.keep')} description={<p>{t('studio.contentRules.example.formAbout')}</p>} wide="lg" busy={busy !== null} onClose={close}
      onSubmit={() => {
        setTouched(true)
        if (!problems.text && !problems.hidden) void save()
      }}
      actions={(
        <>
          {kept && <DangerButton onClick={() => setDeleting(true)} disabled={busy !== null} className="me-auto" data-rules-delete-example="">{t('studio.contentRules.example.delete.open')}</DangerButton>}
          <SecondaryButton onClick={close} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy !== null} data-rules-save-example="">{t(busy === 'save' ? 'studio.contentRules.saving' : there ? 'studio.contentRules.example.saveOver' : 'studio.contentRules.example.save')}</PrimaryButton>
        </>
      )}
    >
      {there && (
        <Notice tone="info">
          <div className="flex min-w-0 flex-col items-start gap-2" data-rules-example-there={there.reason}>
            <p>{t(there.reason === 'example_there' ? 'studio.contentRules.example.refused.there' : 'studio.contentRules.example.refused.changed')}</p>
            {there.example.example && <p dir="auto" className="wrap-anywhere">{summaryOfExample(t, there.example.example)}</p>}
            {there.example.example && <SecondaryButton onClick={() => { show(there.example.example!); setThere(null) }} className={SMALL_BUTTON} data-rules-take-theirs="">{t('studio.contentRules.example.takeTheirs')}</SecondaryButton>}
          </div>
        </Notice>
      )}
      <Area id={`${id}-text`} name="text" label={t('studio.contentRules.try.text.title')} value={text} rows={4} problem={wrong.text} onChange={(value) => type('text', value)} />
      <Choice<ContentPlace> name="example-place" label={t('studio.contentRules.try.place')} value={place} options={CONTENT_PLACES.map((one) => [one, t(`studio.contentRules.try.at.${one}`)] as const)} onChange={setPlace} />
      <Area id={`${id}-hidden`} name="hidden" label={t('studio.contentRules.example.hidden.label')} hint={t('studio.contentRules.example.hidden.hint')} value={lines} rows={3} problem={wrong.hidden} onChange={(value) => type('lines', value)} />
      <Choice<StudioRuleExampleText['then']> name="example-then" label={t('studio.contentRules.example.then.label')} value={then} options={(['pass', 'ask', 'refuse'] as const).map((one) => [one, t(`studio.contentRules.example.then.${one}`)] as const)} onChange={setThen} />
      <label className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 text-label-sm max-md:min-h-11">
        <input type="checkbox" checked={waits} onChange={(event) => setWaits(event.target.checked)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-rules-example-waits="" />
        <span>{t('studio.contentRules.example.waits')}</span>
      </label>
      {saysAgent && <Choice<(typeof AGENT)[number]> name="example-agent" label={t('studio.contentRules.example.agent.label')} value={agent ?? 'any'} options={AGENT.map((one) => [one, t(`studio.contentRules.example.agent.${one}`)] as const)} onChange={(one) => setAgent(one === 'any' ? undefined : one)} />}
      <Area id={`${id}-note`} name="note" label={t('studio.contentRules.example.note')} hint={t('studio.contentRules.example.noteHint')} value={note} rows={2} maxLength={L.note} onChange={(value) => type('note', value)} />
      <Refused error={error} problemOf={tryProblem} />
    </SettingsDialog>
  )
}

/** "It goes on. Hidden: 4 May, Jonas Weber.": what the example that is there wants. */
function summaryOfExample(t: TFunction, { then, waits, hidden, agent, note }: StudioRuleExampleText): string {
  return [
    `${t(`studio.contentRules.example.then.${then}`)}.`,
    ...(waits ? [`${t('studio.contentRules.example.waits')}.`] : []),
    t(hidden.length > 0 ? 'studio.contentRules.example.wants.hidden' : 'studio.contentRules.example.wants.nothing', { words: shortText(hidden.join(', '), 200) }),
    ...(agent === undefined ? [] : [`${t(`studio.contentRules.example.agent.${agent}`)}.`]),
    ...(note === '' ? [] : [note]),
  ].join(' ')
}

function Area({ id, name, label, hint, value, rows, problem, maxLength, onChange }: { id: string; name: string; label: string; hint?: string; value: string; rows: number; problem?: string | undefined; maxLength?: number; onChange(text: string): void }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{label}</label>
      {hint && <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>}
      <textarea
        id={id} dir="auto" rows={rows} value={value} maxLength={maxLength} aria-invalid={problem ? true : undefined} aria-describedby={[hint ? `${id}-hint` : '', problem ? `${id}-problem` : ''].filter(Boolean).join(' ') || undefined}
        onChange={(event) => onChange(event.target.value)} className={AREA} data-rules-example-field={name}
      />
      {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive wrap-anywhere" data-rules-problem="">{problem}</p>}
    </div>
  )
}
