/**
 * OLD-5: the work of the step **Experts** of an old system (docs/specs/rule-checks.md, "How sure can we be"): the next rule to grade on the
 * left, **How sure can we be?** beside it, and below what was graded. Who may edit the documents draws a sample and says who grades.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCheck, Dices } from 'lucide-react'
import type { RuleSample, RuleSampleShow, RuleToGrade, SpecProjectDetail } from '@nexgile/platform-client'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import type { UsesPlace } from '../code-uses/UsesPanel'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useLinkedInView } from '../hooks/useStaysInSight'
import { readOldSystemQuery } from '../old-system/model'
import type { ProjectParams } from '../old-system/useOldSystem'
import { oldSystemStepPath, openPointPath } from '../paths'
import { readsRecords } from '../permissions'
import { keepKeys, keysAreOn } from '../rule-checks/keys'
import { DrawDialog, PeopleDialog } from './dialogs'
import { GradeCard, type GradeForm } from './GradeCard'
import { GradedList } from './GradedList'
import { effectKey, firstList, GRADED_KEYS, myAnswerNow, readSampleQuery, sampleProblem, sampleSearch } from './model'
import { SurePanel } from './SurePanel'
import type { LastGrade } from './grading'
import { useGrading, useSample, type Grading } from './useSample'
import { VerdictFiles } from './verdicts/VerdictFiles'

const BOX = `${SPECS_PANEL} flex min-w-0 flex-col items-start gap-3 p-4 sm:p-5`

/** What became of the last answer, and the way back to it. */
function LastAnswer({ last, place, onChange }: { last: LastGrade; place: UsesPlace; onChange: (() => void) | null }) {
  const { t } = useTranslation()
  const more = effectKey({ answer: last.body.answer, effect: last.effect, nobodyKnows: last.nobodyKnows })
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-grade-last={last.body.answer} data-grade-effect={last.effect}>
      <p className="min-w-0 wrap-anywhere"><span className="font-medium">{t('specs.ruleChecks.last.answer', { answer: t(GRADED_KEYS[last.body.answer]) })}</span> <span className="text-foreground/70" dir="auto">{ruleWords(last.text)}</span></p>
      {last.rule === null && <p data-grade-was-kept="">{t('specs.ruleSamples.did.sentNow')}</p>}
      {more && <p className="min-w-0 text-foreground/70 wrap-anywhere">{t(more)}{last.point !== null && <> <ShellLink href={openPointPath(place.orgSlug, place.projectKey, last.point)} className={SPECS_LINK} data-grade-point={last.point}>{t('specs.ruleSamples.did.toPoint')}</ShellLink></>}</p>}
      {onChange && <SecondaryButton className="mt-1 w-fit" onClick={onChange} data-grade-change="">{t('specs.ruleChecks.last.change')}</SecondaryButton>}
    </div>
  )
}

/** An answer that could not be sent: it is kept, and goes by itself. */
function KeptNotice({ grading }: { grading: Grading }) {
  const { t } = useTranslation()
  const { kept, isStored, status, tryAgain } = grading
  if (!kept) return null
  return (
    <div role="status" className="flex min-w-0 flex-col items-start gap-2 rounded-lg border border-info/40 bg-info-tint p-3 text-label-sm" data-grade-kept={kept.body.answer}>
      <p className="font-medium">{t(isStored ? 'specs.ruleSamples.kept.title' : 'specs.ruleSamples.kept.titleHere')}</p>
      <p className="min-w-0 wrap-anywhere">{t(GRADED_KEYS[kept.body.answer])}: <span dir="auto">{kept.text}</span></p>
      <SecondaryButton disabled={status === 'sending'} onClick={tryAgain} data-grade-send-now="">{t(status === 'sending' ? 'specs.ruleSamples.card.sending' : 'specs.ruleSamples.kept.send')}</SecondaryButton>
    </div>
  )
}

/** The rule that was just graded, with the answer it has now. */
const withAnswer = ({ body }: LastGrade, rule: RuleToGrade, userId: string): RuleToGrade => ({
  ...rule,
  answers: [{ by: { id: userId, name: null }, expert: null, sure: null, remark: null, answer: body.answer, right: 'right' in body ? body.right : null, at: new Date().toISOString(), counts: false, replacedAt: null }],
})

const WAITS = {
  others: ['specs.ruleSamples.wait.others', 'specs.ruleSamples.wait.othersHow'],
  unknown: ['specs.ruleSamples.wait.unknown', 'specs.ruleSamples.wait.unknownHow'],
  none: ['specs.ruleSamples.wait.none', 'specs.ruleSamples.wait.noneHow'],
} as const

const ruleToGrade = (id: string) => document.querySelector(`[data-grade-rule="${id}"]`)

function GradeNow({ client, params, place, sample, userId, seq, changing, onChanging, onSample, onStale }: {
  client: SpecsClient
  params: ProjectParams
  place: UsesPlace
  sample: RuleSample
  userId: string
  seq: number
  /** A rule that the person graded before and grades again. */
  changing: RuleToGrade | null
  onChanging(rule: RuleToGrade | null): void
  onSample(sample: RuleSample): void
  onStale(): void
}) {
  const { t, i18n } = useTranslation()
  const grading = useGrading({ client, params, userId, sampleId: sample.id, seq, onSample, onStale })
  const { rule: next, waits, status, kept, problem, last, grade } = grading
  const [keysOn, setKeysOn] = useState(keysAreOn)
  const empty = useRef<HTMLHeadingElement>(null)
  /** The next rule takes the focus: the person did something that brought it. */
  const acted = useRef(false)
  const shown = useRef<string | null>(null)
  const rule = changing ?? next
  const before = changing && myAnswerNow(changing, userId)
  // the change is stored once its answer is the last one
  const wasLast = useRef(last)
  useEffect(() => {
    if (wasLast.current === last) return
    wasLast.current = last
    if (changing && last?.ruleId === changing.id) onChanging(null)
  }, [changing, last, onChanging])
  /** What was begun for a rule, by its id: it is there again once the change of the last answer is done. */
  const begun = useRef(new Map<string, GradeForm>())
  const atRule = rule ? `${rule.id}:${changing ? 'again' : ''}` : null
  const onForm = useCallback((form: GradeForm | null) => {
    if (!atRule) return
    if (form) begun.current.set(atRule, form)
    else begun.current.delete(atRule)
  }, [atRule])
  const focus = acted.current || changing !== null || (shown.current !== null && shown.current !== rule?.id && typeof document !== 'undefined' && isFocusLost())
  useEffect(() => {
    shown.current = rule?.id ?? null
    if (rule) acted.current = false
  }, [rule])
  // Who comes by a link to this step, such as from the home, sees what to press too: in a low window the answers lay below its edge
  const [isLed] = useState(() => readOldSystemQuery(window.location.search).step === 'experts')
  const [first, setFirst] = useState<string | null>(null)
  if (first === null && rule) setFirst(rule.id)
  useLinkedInView(ruleToGrade, isLed ? first : null)
  const isDone = !rule && status === 'ready' && waits !== null
  useEffect(() => {
    if (isDone && acted.current) empty.current?.focus()
  }, [isDone])
  return (
    <div className="flex min-w-0 flex-col gap-3" data-grading={status}>
      <p role="status" className="sr-only" data-grade-said="">{last ? `${t('specs.ruleChecks.said', { answer: t(GRADED_KEYS[last.body.answer]) })} ${t('specs.ruleSamples.card.left', { count: sample.mine.left, number: formatNumber(sample.mine.left, { locale: i18n.language || 'en' }) })}` : ''}</p>
      <KeptNotice grading={grading} />
      {rule ? (
        <GradeCard
          key={atRule}
          rule={rule}
          size={sample.size}
          left={changing || sample.mine.left === 0 ? null : sample.mine.left}
          client={client}
          place={place}
          keysOn={keysOn && kept === null}
          busy={status === 'sending' || kept !== null}
          problem={problem}
          focus={focus}
          before={before && { answer: before.answer, right: before.right, onKeep: () => {
            acted.current = true
            onChanging(null)
          } }}
          begun={atRule ? begun.current.get(atRule) : undefined}
          onForm={onForm}
          onGrade={(body) => {
            acted.current = true
            if (atRule) begun.current.delete(atRule)
            grade(rule, body)
          }}
        />
      ) : status === 'reading' || (status === 'sending' && !kept) ? (
        <SkeletonRows rows={5} label={t('specs.ruleSamples.card.loading')} />
      ) : kept ? null : problem && waits === null ? (
        <SpecsProblemNotice problem={problem} onRetry={grading.tryAgain} />
      ) : (
        <div className={BOX} data-grade-waits={waits ?? ''}>
          <h3 ref={empty} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t(WAITS[waits ?? 'none'][0])}</h3>
          <p className="text-label-sm text-foreground/70">{t(WAITS[waits ?? 'none'][1])}</p>
          <SpecsProblemNotice problem={problem} />
        </div>
      )}
      {last && !changing && <LastAnswer last={last} place={place} onChange={last.rule && sample.state === 'open' && status === 'ready' ? () => onChanging(withAnswer(last, last.rule!, userId)) : null} />}
      {rule && (
        <label className="flex w-fit min-w-0 items-start gap-2 text-label-sm text-foreground/70 [@media(pointer:coarse)]:hidden">
          <input
            type="checkbox"
            className="mt-0.5 shrink-0"
            checked={keysOn}
            onChange={(event) => {
              setKeysOn(event.target.checked)
              keepKeys(event.target.checked)
            }}
            data-grade-keys=""
          />
          <span className="min-w-0 wrap-anywhere">{t('specs.ruleSamples.card.keys')}</span>
        </label>
      )}
    </div>
  )
}

/** Before the first draw: what a sample is for. */
function NoSample({ mayDraw, onDraw }: { mayDraw: boolean; onDraw(): void }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  return (
    <div className={BOX} data-sample-none="">
      <Dices aria-hidden="true" className="size-6 text-foreground/70" />
      <h3 className="text-label-lg font-semibold">{t('specs.ruleSamples.first.title')}</h3>
      <p className="max-w-3xl text-label-sm wrap-anywhere">{t('specs.ruleSamples.first.text')}</p>
      {mayDraw ? <PrimaryButton onClick={onDraw} data-sample-first="">{t('specs.ruleSamples.draw.first')}</PrimaryButton> : <p className="text-label-sm text-foreground/70">{who('specs.ruleSamples.first.reader')}</p>}
    </div>
  )
}

/** The sample is not graded any more, or not by this reader. */
export function NotGrading({ sample, mayDraw, onPeople }: { sample: RuleSample; mayDraw: boolean; onPeople(): void }) {
  const { t, i18n } = useTranslation()
  const isOver = sample.state !== 'open'
  // nobody here was asked: experts without an account get the rules as a table. Only who can draw is told who was asked.
  const isOutside = !isOver && mayDraw && !sample.people.some((p) => p.mayGrade)
  const n = { count: sample.graded, number: formatNumber(sample.graded, { locale: i18n.language || 'en' }) }
  return (
    <div className={BOX} data-sample-idle={sample.state}>
      {isOver && sample.state !== 'ended' && <CheckCheck aria-hidden="true" className="size-6 text-accent" />}
      <h3 className="text-label-lg font-semibold">{t(isOutside ? 'specs.verdictFiles.idle.title' : !isOver ? 'specs.ruleSamples.idle.others' : sample.state === 'ended' ? 'specs.ruleSamples.idle.ended' : 'specs.ruleSamples.idle.enough')}</h3>
      <p className="max-w-3xl text-label-sm text-foreground/70 wrap-anywhere">{t(isOutside ? 'specs.verdictFiles.idle.text' : !isOver ? 'specs.ruleSamples.idle.othersHow' : 'specs.ruleSamples.idle.overHow', n)}</p>
      {!isOver && mayDraw && <SecondaryButton onClick={onPeople} data-sample-join="">{t('specs.ruleSamples.people.button')}</SecondaryButton>}
    </div>
  )
}

type Dialog = 'draw' | 'people' | 'end'

export interface SampleWorkProps {
  client: SpecsClient
  org: CurrentOrg
  project: SpecProjectDetail
  params: ProjectParams
  systemId: string
  seq: number
  /** Below the figure: where code and handbook differ. */
  beside: ReactNode
  /** Below everything: the rules that were sent to people. */
  below: ReactNode
  /** What the step shows where samples are switched off. */
  otherwise: ReactNode
  /** Something changed that the cards of the page show too. */
  onChanged(): void
}

export function SampleWork({ client, org, project, params, systemId, seq, beside, below, otherwise, onChanged }: SampleWorkProps) {
  const { t } = useTranslation()
  const { session } = useSession()
  const me = session?.user.id ?? ''
  const search = useShellSearch()
  const asked = readSampleQuery(search)
  const { view, isOther, isOff, problem, readAgain, show } = useSample(client, params, systemId, asked, seq)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [changing, setChanging] = useState<RuleToGrade | null>(null)
  const [list, setList] = useState<RuleSampleShow | null>(null)
  const [version, setVersion] = useState(0)
  const work = useRef<HTMLDivElement>(null)
  const place = useMemo<UsesPlace>(() => ({ orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key }), [org.orgId, org.slug, project.id, project.key])
  const go = useCallback((id: string | null) => navigateShell(`${window.location.pathname}${sampleSearch(id, window.location.search)}`, { replace: true }), [])
  const onSample = useCallback(
    (sample: RuleSample) => {
      show(sample)
      setVersion((n) => n + 1)
    },
    [show],
  )
  const onStale = useCallback(() => {
    setChanging(null)
    readAgain()
    onChanged()
  }, [onChanged, readAgain])
  if (isOff) return otherwise
  if (!view) return problem ? <SpecsProblemNotice problem={problem} onRetry={asked ? () => go(null) : readAgain} /> : <SkeletonRows rows={6} label={t('specs.ruleSamples.loading')} />

  const { sample, samples, allowed } = view
  const mayDraw = allowed.includes('draw')
  /** Everybody's answers: for who draws, and still once the project's system was switched off. */
  const seesAll = mayDraw || readsRecords(project)
  const open = samples.find((s) => s.state === 'open') ?? null
  const isMine = sample !== null && (sample.mine.isAsked || sample.mine.graded > 0)
  const shows: RuleSampleShow[] = [...(isMine ? (['mine'] as const) : []), ...(seesAll ? (['not_right', 'differ', 'unknown', 'all'] as const) : [])]
  const shownList = list && shows.includes(list) ? list : firstList(sample, shows)
  const onSaved = (next: RuleSample) => {
    setDialog(null)
    onSample(next)
    onChanged()
  }
  return (
    <div className="@container flex min-w-0 flex-col gap-4" data-sample={sample?.id ?? ''} aria-busy={isOther || undefined}>
      {problem && <SpecsProblemNotice problem={problem} onRetry={readAgain} />}
      {/* wide, what was graded stands below the rule, beside the figure; narrow, the figure comes before it */}
      <div className={`grid min-w-0 gap-4 ${sample ? '@3xl:grid-cols-[minmax(0,1fr)_minmax(16rem,21rem)] @3xl:grid-rows-[auto_1fr]' : ''}`}>
        <div ref={work} className="flex min-w-0 flex-col gap-3">
          {!sample ? (
            <NoSample mayDraw={mayDraw} onDraw={() => setDialog('draw')} />
          ) : sample.state === 'open' && sample.mine.isAsked ? (
            <GradeNow key={sample.id} {...{ client, params, place, sample, seq, changing, onStale }} userId={me} onChanging={setChanging} onSample={onSample} />
          ) : project.switchedOff && sample.state === 'open' ? null : (
            <NotGrading sample={sample} mayDraw={mayDraw} onPeople={() => setDialog('people')} />
          )}
          {sample && (seesAll || allowed.includes('grade')) && <VerdictFiles key={`files:${sample.id}`} client={client} params={params} sample={sample} at={place} seq={seq} mayBring={mayDraw} seesFiles={seesAll} />}
        </div>
        {(sample || beside) && (
          <div className={`flex min-w-0 flex-col gap-4 ${sample ? '@3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1' : ''}`}>
            {sample && <SurePanel sample={sample} samples={samples} mayDraw={mayDraw} onSample={(id) => go(id === samples[0]!.id ? null : id)} onDraw={() => setDialog('draw')} onPeople={() => setDialog('people')} onEnd={() => setDialog('end')} />}
            {beside}
          </div>
        )}
        {sample && shownList && sample.graded + sample.unknown + sample.mine.graded > 0 && (
          <section className="flex min-w-0 flex-col gap-3" aria-label={t('specs.ruleSamples.list.title')}>
            <h3 className="text-label-lg font-semibold">{t('specs.ruleSamples.list.title')}</h3>
            <GradedList
              client={client}
              params={params}
              sample={sample}
              show={shownList}
              shows={shows}
              me={me}
              at={place}
              seq={seq + version}
              onShow={setList}
              onChange={sample.mine.isAsked ? (rule) => {
                setChanging(rule)
                work.current?.scrollIntoView({ block: 'nearest' })
              } : null}
            />
          </section>
        )}
      </div>
      {below}
      {dialog === 'draw' && (
        <DrawDialog
          client={client}
          params={params}
          systemId={systemId}
          checkHref={oldSystemStepPath(org.slug, project.key, systemId, 'check')}
          open={open && { id: open.id, graded: open.graded }}
          onClose={() => setDialog(null)}
          onStale={readAgain}
          onDrawn={(next) => {
            setChanging(null)
            go(null)
            onSaved(next)
            readAgain()
          }}
        />
      )}
      {dialog === 'people' && sample && <PeopleDialog client={client} params={params} sample={sample} onClose={() => setDialog(null)} onStale={readAgain} onSaved={onSaved} />}
      {dialog === 'end' && sample && (
        <ConfirmDialog
          name="rule-sample-end"
          title={t('specs.ruleSamples.end.title')}
          description={t('specs.ruleSamples.end.text')}
          confirmLabel={t('specs.ruleSamples.end.save')}
          busyLabel={t('specs.ruleSamples.end.busy')}
          describe={sampleProblem}
          onClose={() => setDialog(null)}
          onConfirm={async () => onSaved(await client.call('specs.ruleSamples.update', { params: { ...params, sampleId: sample.id }, body: { end: true } }))}
        />
      )}
    </div>
  )
}
