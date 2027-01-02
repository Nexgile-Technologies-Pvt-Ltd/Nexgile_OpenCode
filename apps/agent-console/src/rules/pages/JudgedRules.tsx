/** The rules in words that a model of the area judges, how often it is right about each, and what follows from how bad a rule is (GRD-4, docs/agents/checks-by-a-model.md). */
import type { Texts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import type { Content, Place } from '../../pages/kinds.ts'
import { fromOf, OfOrganization } from '../../pages/organization.tsx'
import { amountIn } from '../../runs/lengths.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed } from '../../ui/Page.tsx'
import { SeverityMark } from '../../ui/SeverityMark.tsx'
import { Said } from '../../ui/Voice.tsx'
import { mayMeasure, type MeasuredRule, measureWords, type Measuring, useMeasures } from '../measuring.ts'
import { ownKey, severitiesWorstFirst } from '../words.ts'
import { SetMarks } from './parts.tsx'

type Judged = Pick<NonNullable<Content['judged']>, 'questions' | 'own'>
interface Shown {
  key: string
  name: string
  rule: string
  sets: readonly string[]
  severity: Judged['own'][number]['severity']
  places: readonly Place[]
  isOfOrganization: boolean
}

/** Those of the area, or of a package: the ready questions first. */
const rulesOf = ({ language }: Pick<Texts, 'language'>, { questions, own }: Judged, from: ReadonlySet<string>): Shown[] => [
  ...questions.map(({ id, names, rule, sets, severity, places }, index) => ({ key: id, name: names[language], rule, sets, severity, places, isOfOrganization: from.has(`judged.questions.${index}`) })),
  ...own.map(({ name, rule, severity, places }, index) => ({ key: ownKey(name), name: visible(name), rule: visible(rule), sets: [], severity, places, isOfOrganization: from.has(`judged.own.${index}`) })),
]

export function JudgedRules({ area, judged, severity, organization }: Pick<Content, 'judged' | 'severity' | 'organization'> & { area: AreaOfMe }) {
  const { t, language } = useTexts()
  if (!judged) return null
  const { hasModel, model, away, most } = judged
  return (
    <section aria-labelledby="judged-rules" data-judged={judged.questions.length + judged.own.length}>
      <h3 id="judged-rules" className="mt-4 mb-1 font-medium">
        {t('rules.judged')}
      </h3>
      <p className="mb-2 max-w-3xl text-secondary">
        {t('rules.judged.about')} {t(`rules.judged.away.${away}`, { amount: amountIn(language, most.usd), seconds: most.seconds })}
      </p>
      {!hasModel && (
        <div className="mb-3">
          <Notice kind="bad" title={t('rules.judged.noModel', { role: visible(model) })}>
            <p>{t(`rules.judged.noModel.${away}`)}</p>
          </Notice>
        </div>
      )}
      <RulesInWords area={area} judged={judged} from={fromOf({ organization })} />
      <WhatFollows severity={severity} from={fromOf({ organization })} />
      <p className="mt-2 text-label">
        <Link to={areaPath(area.id, 'problems', 'rules')} className="font-medium underline underline-offset-2">
          {t('rules.found.go')}
        </Link>
      </p>
    </section>
  )
}

/** `name`: of a package, for the rules that it has beside those of the area. */
export function RulesInWords({ area, judged, from = new Set(), name }: { area: AreaOfMe; judged: Judged; from?: ReadonlySet<string>; name?: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const measures = useMeasures(area, name)
  const { data, running } = measures
  const rules = rulesOf(texts, judged, from)
  const left = data?.rules.filter(({ texts: all, measure }) => all > 0 && (measure?.of ?? 0) < all).map(({ rule }) => rule) ?? []
  const [ended, itsMeasure] = [rules.find(({ key }) => key === measures.last), data?.rules.find(({ rule }) => rule === measures.last)]
  const result = ended && itsMeasure ? { name: ended.name, measured: itsMeasure } : null
  const isAllowed = mayMeasure(area.roles) && data != null && data.model !== null
  return (
    <>
      {data?.model != null && (
        <p className="mb-2 max-w-3xl text-secondary">
          {t('rules.measure.about', { model: visible(data.model) })} {data.costOf1000 !== null && t('rules.measure.cost', { amount: amountIn(language, data.costOf1000) })}
        </p>
      )}
      <ul className="divide-y divide-subtle rounded-lg border bg-paper">
        {rules.map(({ key, ...rule }) => (
          <OneRule key={key} {...rule} measured={data?.rules.find((one) => one.rule === key)} measuring={running?.rule === key ? running : null} isAllowed={isAllowed} isBusy={running !== null} go={(again) => measures.go([key], again)} />
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-3 empty:hidden">
        {isAllowed && left.length > 1 && running === null && <Button onClick={() => measures.go(left)}>{t('rules.measure.all', { count: left.length })}</Button>}
        {running !== null && <Button onClick={measures.stop}>{t('rules.measure.stop')}</Button>}
      </div>
      <Said isAnswer className="mt-2 max-w-3xl empty:hidden">{measures.problem && <Notice kind="bad">{t(`rules.measure.${measures.problem}`)}</Notice>}</Said>
      <Said className="sr-only">{result && `${result.name}: ${measureWords(texts, result.measured, null).text}`}</Said>
      <Failed error={measures.error} />
    </>
  )
}

interface OneRuleProps extends Shown {
  measured: MeasuredRule | undefined
  measuring: Measuring | null
  isAllowed: boolean
  /** One rule after the other. */
  isBusy: boolean
  go(again?: boolean): void
}
function OneRule({ name, rule, sets, severity, places, isOfOrganization, measured, measuring, isAllowed, isBusy, go }: OneRuleProps) {
  const texts = useTexts()
  const { t } = texts
  const said = measured && measureWords(texts, measured, measuring)
  const isDone = measured?.measure != null && measured.measure.of >= measured.texts
  return (
    <li className="grid gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_15rem]">
      <div className="min-w-0">
        <h4 className="font-medium break-words">
          {name} <SeverityMark severity={severity} /> {isOfOrganization && <OfOrganization />}
        </h4>
        {/* the ready ones are written in English, as the model reads them */}
        <p lang={sets.length > 0 ? 'en' : undefined} className="my-1 text-label break-words text-secondary">
          {rule}
        </p>
        <SetMarks sets={sets} />
        <p className="mt-1 text-label text-secondary">{places.map((place) => t(`content.place.${place}`)).join(', ')}</p>
      </div>
      <div className="text-label" data-verdict={measured?.measure?.verdict}>
        {said && (
          <p className={said.tone === 'bad' ? 'font-medium text-destructive' : said.tone === 'good' ? 'font-medium' : 'text-secondary'}>
            {said.text}
          </p>
        )}
        {said?.more && <p className="text-secondary">{said.more}</p>}
        {isAllowed && measured !== undefined && measured.texts > 0 && !isBusy && (
          <Button onClick={() => go(isDone)} className="mt-1">
            {t(isDone ? 'rules.measure.again' : (measured.measure?.of ?? 0) > 0 ? 'rules.measure.goOn' : 'rules.measure.start')}
            <span className="sr-only">: {name}</span>
          </Button>
        )}
      </div>
    </li>
  )
}

/** What the area does from which severity on, and what counts as better or worse here than usual. */
function WhatFollows({ severity: { then, asks }, from }: Pick<Content, 'severity'> & { from: ReadonlySet<string> }) {
  const { t } = useTexts()
  return (
    <>
      <h4 className="mt-4 mb-1 font-medium">{t('rules.follows')}</h4>
      <dl className="divide-y divide-subtle rounded-lg border bg-paper">
        {severitiesWorstFirst.map((one) => (
          <div key={one} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-2" data-follows={then[one]}>
            <dt className="w-24">
              <SeverityMark severity={one} />
            </dt>
            <dd className="min-w-0 flex-1 text-secondary">
              {then[one] === 'ask' && asks !== null ? t('rules.follows.asks', { role: visible(asks) }) : t(`rules.follows.${then[one]}`)} {from.has(`severity.then.${one}`) && <OfOrganization />}
            </dd>
          </div>
        ))}
      </dl>
    </>
  )
}
