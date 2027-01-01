/** A judge to read: one that comes with the program, an older version, and any judge for whoever may not change it (QUA-1). */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { judgeOf, judgeText, JUDGE_ROLE, kindsOf, PAGES, READY, READY_KINDS, severityScale, type AnyJudge, type CodeJudge } from '@nexgile/agent-spec/judges'
import { JudgeSchema, rangeOfScale, type JudgeScale, type Json } from '@nexgile/agent-spec/schema'
import type { WorkKind } from '@nexgile/agent-spec/work-kinds'
import type { StudioJudgeInfo } from '@nexgile/platform-client'
import type { TFunction } from 'i18next'
import { Check, X } from 'lucide-react'
import { formatList, formatNumber } from '../../format'
import { written } from '@nexgile/agent-spec/signs'
import { FOCUS } from '../changes/parts'
import { judgeCheck, scriptLimits } from '../changes/values'
import { dollars } from '../runtimes/runtime-words'
import { severityWords } from './severity-fields'
import { goodFromWords, kindOfScale, resultWords, valueWords } from './words'

/** What a file of the service says. It was read by the format there, so null is a file of a newer version. */
export function readFile(file: Record<string, unknown>): ReadJudge | null {
  const { data } = JudgeSchema.safeParse(file)
  const judge = data ? judgeOf(data) : null
  return judge && { ...judge, realWork: kindsOf(data!) }
}
/** With the real work that it judges (EVA-3). */
export type ReadJudge = AnyJudge & { realWork: readonly WorkKind[] }
const workWords = (t: TFunction, kinds: readonly WorkKind[]): string => (kinds.length === 0 ? t('studio.judges.realWork.none') : formatList(kinds.map((one) => t(`studio.judges.realWork.${one}`))))

function Fact({ title, children, name }: { title: string; children: ReactNode; name: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-judge-fact={name}>
      <dt className="text-label-sm font-medium text-secondary">{title}</dt>
      <dd dir="auto" className="min-w-0 whitespace-pre-line wrap-anywhere">{children}</dd>
    </div>
  )
}

const LINES = 'flex min-w-0 list-decimal flex-col gap-1 ps-6 marker:text-secondary'

export function Scale({ scale }: { scale: JudgeScale }) {
  const { t } = useTranslation()
  if (typeof scale === 'string') return t(scale === 'yes_no' ? 'studio.judges.form.scales.yesNo' : 'studio.judges.form.scales.percent')
  const texts = 'points' in scale ? judgeText(scale) : scale.levels
  return (
    <>
      {'points' in scale && <span className="block">{t('studio.judges.form.scales.pointsOf', { count: texts.length, number: formatNumber(texts.length) })}</span>}
      <ol className={LINES}>{texts.map((text, index) => <li key={index} dir="auto" className="wrap-anywhere">{text}</li>)}</ol>
    </>
  )
}

/** A program of one's own (EVA-5): the code itself where the page has it, its own values, what it sees and how it counts. */
function CodeFacts({ judge: { language, values, limits, scale, goodFrom, sees }, code, children }: { judge: CodeJudge; code: string | undefined; children: ReactNode }) {
  const { t } = useTranslation()
  const own = Object.entries(values)
  return (
    <dl className="flex min-w-0 flex-col gap-3">
      <Fact name="code" title={t('studio.judges.code.title')}>
        {t(`studio.form.choice.language_${language}`)} · {t('studio.judges.code.runs', { limits: scriptLimits(limits as unknown as Json, { t, titles: new Map() }) })}
        {code !== undefined && <pre dir="ltr" tabIndex={0} role="group" aria-label={t('studio.judges.code.title')} className={`mt-1 max-h-96 min-w-0 overflow-auto rounded-lg bg-sunken px-3 py-2 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere ${FOCUS}`} data-judge-code={language}>{written(code)}</pre>}
      </Fact>
      {own.length > 0 && <Fact name="values" title={t('studio.judges.code.values')}><ul role="list">{own.map(([name, value]) => <li key={name} dir="auto" className="wrap-anywhere">{t('studio.judges.code.value', { name, value: valueWords(t, value) })}</li>)}</ul></Fact>}
      <Fact name="scale" title={t('studio.judges.form.scale')}><Scale scale={scale} /></Fact>
      {scale !== 'yes_no' && <Fact name="good-from" title={t('studio.judges.form.goodFrom')}>{goodFromWords(t, { kind: kindOfScale(scale), ...rangeOfScale(scale), goodFrom })}</Fact>}
      <Fact name="sees" title={t('studio.judges.form.sees')}>{sees.length === 0 ? t('studio.judges.sees.nothing') : formatList(sees.map((one) => t(`studio.judges.sees.${one}`)))}</Fact>
      {children}
    </dl>
  )
}

/** `saysHowBad`: false where the page says it in a part of its own. `code`: of one that is a program, when the page has it. */
export function JudgeFacts({ judge, code, saysHowBad = true }: { judge: ReadJudge; code?: string | undefined; saysHowBad?: boolean }) {
  const { t } = useTranslation()
  const bad = saysHowBad && judge.severity && (
    <Fact name="severity" title={t('studio.judges.severity.title')}>{formatList(severityWords(t, judge.severity, { kind: judge.kind === 'program' ? 'program' : kindOfScale(judge.scale), ...severityScale(judge) }))}</Fact>
  )
  const work = <Fact name="real-work" title={t('studio.judges.form.realWork')}>{workWords(t, judge.realWork)}</Fact>
  if (judge.kind === 'program') return <dl className="flex min-w-0 flex-col gap-3"><Fact name="check" title={t('studio.judges.form.program')}>{judgeCheck(judge.check as unknown as Json, { t, titles: new Map() })}</Fact>{bad}{work}</dl>
  if (judge.kind === 'code') return <CodeFacts judge={judge} code={code}>{bad}{work}</CodeFacts>
  const { question, scale, goodFrom, role, judges, mayBeWriter, sees, examples, bySentences } = judge
  return (
    <dl className="flex min-w-0 flex-col gap-3">
      <Fact name="question" title={t('studio.judges.form.question')}>{question}</Fact>
      {bySentences && <Fact name="looks" title={t('studio.judges.form.looks')}>{t('studio.judges.form.bySentences')}</Fact>}
      <Fact name="scale" title={t('studio.judges.form.scale')}><Scale scale={scale} /></Fact>
      <Fact name="good-from" title={t('studio.judges.form.goodFrom')}>{goodFromWords(t, { kind: kindOfScale(scale), ...rangeOfScale(scale), goodFrom })}</Fact>
      {bad}
      <Fact name="model" title={t('studio.judges.form.model')}>{t(mayBeWriter ? 'studio.judges.form.roleAny' : 'studio.judges.form.role', { role: role || JUDGE_ROLE })}</Fact>
      <Fact name="many" title={t('studio.judges.form.howOften')}>{t(judges === 2 ? 'studio.judges.form.two' : 'studio.judges.form.one')}</Fact>
      <Fact name="sees" title={t('studio.judges.form.sees')}>{sees.length === 0 ? t('studio.judges.sees.nothing') : formatList(sees.map((one) => t(`studio.judges.sees.${one}`)))}</Fact>
      {work}
      {examples.length > 0 && (
        <Fact name="examples" title={t('studio.judges.form.examples')}>
          <ul role="list" className="flex min-w-0 flex-col gap-2">
            {examples.map(({ answer, result, because }, index) => (
              <li key={index} className="min-w-0 rounded-md bg-sunken px-3 py-2">
                <p dir="auto" className="whitespace-pre-line wrap-anywhere">{answer}</p>
                <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{because ? t('studio.judges.exampleBecause', { result: resultWords(t, { kind: kindOfScale(scale) }, result), because }) : t('studio.judges.exampleAlone', { result: resultWords(t, { kind: kindOfScale(scale) }, result) })}</p>
              </li>
            ))}
          </ul>
        </Fact>
      )}
    </dl>
  )
}

/** The page of a judge that comes with the program (EVA-1): one good and one bad example, for which agents it is made, what it cannot see, and what it costs. */
export function ReadyFacts({ judge }: { judge: StudioJudgeInfo }) {
  const { t } = useTranslation()
  const page = Object.hasOwn(PAGES, judge.id) ? PAGES[judge.id as keyof typeof PAGES] : null
  const news = READY.find((one) => one.id === judge.id && one.version === judge.version)?.news
  const each = judge.agreement?.eachUsd ?? null
  const facts = [
    ...(page ? [['fits', page.fits], ['cannotSee', page.cannotSee], ['realWork', workWords(t, READY_KINDS[judge.id as keyof typeof READY_KINDS])]] as const : []),
    ['costs', judge.counts.kind === 'program' ? t('studio.judges.page.costsNothing') : each === null ? t('studio.judges.page.costsUnknown') : t('studio.judges.page.costsEach', { cost: dollars(each) })],
    ['version', news ? t('studio.judges.page.versionNews', { version: judge.version, news }) : String(judge.version)],
  ] as const
  return (
    <div className="flex min-w-0 flex-col gap-3" data-judge-page={judge.id}>
      {page && (
        <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
          {(['good', 'bad'] as const).map((one) => (
            <div key={one} className="min-w-0 rounded-lg border border-border bg-sunken px-3 py-2" data-judge-example={one}>
              <dt className="flex items-center gap-2 font-semibold">
                <span aria-hidden="true" className={`grid size-5 shrink-0 place-items-center rounded-full ${one === 'good' ? 'bg-accent-tint text-accent' : 'bg-destructive/10 text-destructive'}`}>{one === 'good' ? <Check className="size-3.5" /> : <X className="size-3.5" />}</span>
                {t(`studio.judges.page.${one}`)}
              </dt>
              <dd dir="auto" className="mt-1 text-label-sm wrap-anywhere">{page[one]}</dd>
            </div>
          ))}
        </dl>
      )}
      <dl className="flex min-w-0 flex-col divide-y divide-border border-y border-border">
        {facts.map(([name, words]) => (
          <div key={name} className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3 py-2" data-judge-fact={name}>
            <dt className="text-secondary">{t(`studio.judges.page.${name}`)}</dt>
            <dd dir="auto" className="min-w-0 wrap-anywhere">{words}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
