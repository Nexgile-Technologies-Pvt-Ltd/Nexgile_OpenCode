/** The card "Against standards" (GRD-4): which standards a model asks about, where, which model, what follows from a severity, and what it may cost. */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { FOLLOWS, type Follow, JUDGED_AWAY, JUDGED_LIMITS, type JudgedAway, type QuestionId, SEVERITIES, type Severity } from '@nexgile/agent-spec/content-rules'
import { JUDGE_ROLE } from '@nexgile/agent-spec/judges'
import { formatDollars, formatNumber } from '../../format'
import { FIELD, LABEL, SUMMARY } from '../release/parts'
import {
  asksAnything, asksWhom, awayOf, followsOf, isSetAsked, mostOf, otherSeverities, placesAsked, questionLines, type QuestionLine, roleOf, SETS_WITH_QUESTIONS, type Shared, sharedOf, type WhereAsked, whereAsked, WHERE_ASKED, withAsks, withAway, withFollow, withMost, withQuestion,
  withRole, withSetAsked, withSeverityOf, withWhere,
} from './judged'
import { followsWord, whereWord } from './judged-words'
import { Card, type CardProps, Choice } from './parts'
import { SeverityMark } from './SeverityMark'
import { findName, lawTitle, roleWord, rolesWith, severityWord } from './severity-words'
import { placesWord } from './words'

const CHIP = 'inline-flex min-h-8 items-center gap-1 rounded-full border px-3 py-0.5 text-label-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent max-md:min-h-11'

/** `models`: what stands behind each role in the areas for tests, so that nobody has to know the settings of a Runtime by heart. */
export function AgainstStandards({ rules, edit, roles }: CardProps & { roles: ReadonlyArray<{ role: string; models: string }> }) {
  const { t } = useTranslation()
  const isOn = asksAnything(rules)
  // what the person said of all rules together stays while they change from one standard to another
  const kept = useRef<Shared>({})
  if (isOn) kept.current = sharedOf(rules)
  const where = whereAsked(rules)
  const role = roleOf(rules)
  const known = [...new Map([[JUDGE_ROLE, ''], ...roles.map(({ role: one, models }) => [one, models] as const), ...(roles.some((one) => one.role === role) || role === JUDGE_ROLE ? [] : [[role, ''] as const])])]
  const roleWords = (one: string, models: string): string => (models === '' ? one : t('studio.contentRules.judged.model.of', { role: one, models }))
  const lines = questionLines(rules)
  const most = mostOf(rules)
  return (
    <Card title={t('studio.contentRules.judged.standards.title')} name="judged-standards">
      <div role="group" aria-label={t('studio.contentRules.judged.standards.label')} className="flex min-w-0 flex-wrap gap-2">
        {SETS_WITH_QUESTIONS.map((set) => {
          const isAsked = isSetAsked(rules, set)
          const look = isAsked ? 'border-transparent bg-accent-tint text-accent' : 'border-border bg-raised'
          const words = <>{lawTitle(t, set)}{isAsked && <Check aria-hidden="true" className="size-3.5 shrink-0" />}</>
          if (!edit) return isAsked && <span key={set} className={`${CHIP} ${look}`} data-judged-set={set}>{words}</span>
          return <button key={set} type="button" aria-pressed={isAsked} className={`${CHIP} ${look} hover:bg-fill-hover`} onClick={() => edit.choose(withSetAsked(set, !isAsked, kept.current))} data-judged-set={set}>{words}</button>
        })}
      </div>
      {!isOn && <p className="text-label-sm text-secondary" data-judged-none="">{t(edit ? 'studio.contentRules.judged.standards.begin' : 'studio.contentRules.judged.standards.none')}</p>}
      {lines.length > 0 && <Questions lines={lines} edit={edit} />}
      {isOn && (
        <div className="grid min-w-0 items-start gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))' }}>
          {edit ? (
            <>
              <Choice<WhereAsked>
                isLong name="judged-where" label={t('studio.contentRules.where')} value={where ?? ''}
                options={[...(where === null ? [['', placesWord(t, placesAsked(rules) ?? [])] as const] : []), ...(['usual', ...(Object.keys(WHERE_ASKED) as Array<keyof typeof WHERE_ASKED>)] as const).map((one) => [one, whereWord(t, one)] as const)]}
                onChange={(next) => edit.choose(withWhere(next))}
              />
              <Choice isLong name="judged-model" label={t('studio.contentRules.judged.model')} value={role} options={known.map(([one, models]) => [one, roleWords(one, models)] as const)} onChange={(next) => edit.choose(withRole(next))} />
            </>
          ) : (
            <>
              <Said label={t('studio.contentRules.where')}>{where === null ? placesWord(t, placesAsked(rules) ?? []) : whereWord(t, where)}</Said>
              <Said label={t('studio.contentRules.judged.model')}>{roleWords(role, roles.find((one) => one.role === role)?.models ?? '')}</Said>
            </>
          )}
        </div>
      )}
      <Follows rules={rules} edit={edit} />
      <OtherSeverities rules={rules} edit={edit} />
      {isOn && (
        <div className="grid min-w-0 items-start gap-3 sm:grid-cols-2">
          {edit ? (
            <>
              <Choice<JudgedAway> isLong name="judged-away" label={t('studio.contentRules.judged.away')} value={awayOf(rules)} options={JUDGED_AWAY.toReversed().map((one) => [one, t(`studio.contentRules.judged.away.${one}`)] as const)} onChange={(next) => edit.choose(withAway(next))} />
              <Most most={most} onChange={(next) => edit.choose(withMost(next))} />
            </>
          ) : (
            <>
              <Said label={t('studio.contentRules.judged.away')}>{t(`studio.contentRules.judged.away.${awayOf(rules)}`)}</Said>
              <Said label={t('studio.contentRules.judged.most')}>{t('studio.contentRules.judged.most.is', { usd: formatDollars(Number(most.usd)), seconds: formatNumber(most.seconds) })}</Said>
            </>
          )}
        </div>
      )}
    </Card>
  )
}

const Said = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-1"><p className={LABEL}>{label}</p><p className="text-label-sm text-secondary wrap-anywhere">{children}</p></div>
)

/** What exactly is asked, and how bad it is. A question that two standards have stands here once. */
function Questions({ lines, edit }: { lines: readonly QuestionLine[]; edit: CardProps['edit'] }) {
  const { t } = useTranslation()
  const asked = lines.filter(({ isAsked }) => isAsked).length
  return (
    <details className="min-w-0" data-judged-questions={lines.length}>
      <summary className={SUMMARY}>{t('studio.contentRules.judged.questions', { count: lines.length, number: formatNumber(lines.length), asked: formatNumber(asked) })}</summary>
      <ul role="list" className="mt-1 flex min-w-0 flex-col divide-y divide-border">
        {lines.map((line) => <Question key={line.question.id} {...line} edit={edit} />)}
      </ul>
    </details>
  )
}

function Question({ question, sets, isAsked, severity, places, edit }: QuestionLine & { edit: CardProps['edit'] }) {
  const { t } = useTranslation()
  const id = useId()
  const from = sets.map((set) => {
    const { place } = question.sets[set]!
    return place === '' ? lawTitle(t, set) : t('studio.contentRules.judged.from', { law: lawTitle(t, set), place })
  })
  const about = <span id={id} className="block text-label-sm text-secondary wrap-anywhere">{from.join(' · ')} · {placesWord(t, [...places])}</span>
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5" data-judged-question={question.id} data-asked={isAsked}>
      {edit ? (
        <label className="flex min-w-0 flex-1 basis-56 cursor-pointer items-start gap-2 text-label-sm max-md:min-h-11">
          <input type="checkbox" checked={isAsked} aria-describedby={id} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" onChange={() => edit.choose(withQuestion(question.id as QuestionId, !isAsked))} />
          <span className="min-w-0"><span className="font-medium wrap-anywhere">{question.name}</span>{about}</span>
        </label>
      ) : (
        <div className="min-w-0 flex-1 basis-56 text-label-sm"><p className="font-medium wrap-anywhere">{question.name}</p>{about}{!isAsked && <p className="text-secondary">{t('studio.contentRules.judged.notAsked')}</p>}</div>
      )}
      {edit ? (
        <Choice<Severity>
          hidesLabel name={`severity ${question.id}`} label={t('studio.contentRules.judged.severityOf', { name: question.name })} value={severity} disabled={!isAsked} className="w-28"
          options={SEVERITIES.map((one) => [one, severityWord(t, one)] as const)} onChange={(next) => edit.choose(withSeverityOf(question.id, next))}
        />
      ) : isAsked && <SeverityMark severity={severity} />}
    </li>
  )
}

/** How bad what the other rules find is: a kind of data, and what looks like a hidden order. Most have a usual word, and each company can say another one. */
function OtherSeverities({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const lines = otherSeverities(rules)
  const others = lines.filter(({ severity, usual }) => severity !== usual)
  if (!edit) {
    return others.length > 0 && (
      <ul role="list" aria-label={t('studio.contentRules.judged.others')} className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-judged-others={others.length}>
        {others.map(({ id, severity }) => <li key={id} className="flex min-w-0 items-center gap-2"><SeverityMark severity={severity} /><span className="min-w-0 wrap-anywhere">{findName(t, id)}</span></li>)}
      </ul>
    )
  }
  return (
    <details className="min-w-0" data-judged-others={others.length}>
      <summary className={SUMMARY}>{t('studio.contentRules.judged.others')}</summary>
      <p className="mt-2 text-label-sm text-secondary">{t('studio.contentRules.judged.others.how')}</p>
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
        {lines.map(({ id, severity }) => {
          const name = findName(t, id)
          return (
            <li key={id} className="flex min-w-0 items-center justify-between gap-3 py-1.5 text-label-sm">
              <span className="min-w-0 wrap-anywhere">{name}</span>
              <Choice<Severity>
                hidesLabel name={`severity ${id}`} label={t('studio.contentRules.judged.severityOf', { name })} value={severity} className="w-28 shrink-0" options={SEVERITIES.map((one) => [one, severityWord(t, one)] as const)}
                onChange={(next) => edit.choose(withSeverityOf(id, next))}
              />
            </li>
          )
        })}
      </ul>
    </details>
  )
}

const ANOTHER = ' another'

/** The table holds for every find that has a severity: of the own words and topics too, where they go by it. */
function Follows({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const table = followsOf(rules)
  const whom = asksWhom(rules)
  const asks = SEVERITIES.some((severity) => table[severity] === 'ask')
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <table className="w-full border-collapse text-start text-label-sm" data-judged-follows={SEVERITIES.map((one) => table[one]).join(' ')}>
        <thead><tr className="text-secondary">{(['severity', 'follows'] as const).map((column) => <th key={column} scope="col" className="py-2 pe-3 text-start font-normal">{t(`studio.contentRules.judged.column.${column}`)}</th>)}</tr></thead>
        <tbody>
          {SEVERITIES.map((severity) => (
            <tr key={severity} className="border-t border-border align-middle" data-judged-row={severity}>
              <th scope="row" className="w-28 py-2 pe-3 text-start font-normal"><SeverityMark severity={severity} /></th>
              <td className="py-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  {edit ? (
                    <Choice<Follow>
                      hidesLabel name={`follows ${severity}`} label={t('studio.contentRules.judged.followsOf', { severity: severityWord(t, severity) })} value={table[severity]} options={FOLLOWS.map((follow) => [follow, followsWord(t, follow)] as const)}
                      onChange={(follow) => edit.choose(withFollow(severity, follow))} className="w-44 max-w-full"
                    />
                  ) : <span>{followsWord(t, table[severity])}</span>}
                  {table[severity] === 'ask' && whom !== null && <span dir="auto" className="rounded-full border border-border px-2.5 py-0.5 wrap-anywhere" data-judged-whom={whom}>{roleWord(t, whom)}</span>}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {asks && (edit ? <Whom whom={whom} onChange={(role) => edit.choose(withAsks(role))} /> : whom === null && <p className="text-label-sm text-secondary">{t('studio.contentRules.judged.whom.anybody')}</p>)}
      <p className="text-label-sm text-secondary">{t('studio.contentRules.judged.follows.how')}</p>
    </div>
  )
}

/** A role of the areas. Each company has roles of its own, so its name can be written too. */
function Whom({ whom, onChange }: { whom: string | null; onChange(role: string | null): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOther, setOther] = useState(false)
  const [typed, setTyped] = useState('')
  const isRole = /^[a-z][a-z0-9-]{0,62}$/.test(typed.trim())
  const [isTouched, setTouched] = useState(false)
  const take = () => {
    if (typed.trim() === '') return setOther(false)
    setTouched(true)
    if (!isRole) return
    onChange(typed.trim())
    setOther(false)
  }
  const roles = rolesWith(whom === null ? [] : [whom])
  const isWrong = isTouched && typed.trim() !== '' && !isRole
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Choice
        name="judged-whom" label={t('studio.contentRules.judged.whom')} value={isOther ? ANOTHER : (whom ?? 'nobody else')} options={[['nobody else', t('studio.contentRules.judged.whom.anybody')], ...roles.map((role) => [role, roleWord(t, role)] as const), [ANOTHER, t('studio.contentRules.judged.whom.another')]]}
        onChange={(next) => { setOther(next === ANOTHER); setTyped(''); setTouched(false); if (next !== ANOTHER) onChange(next === 'nobody else' ? null : next) }}
      />
      {isOther && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={id} className={LABEL}>{t('studio.contentRules.judged.whom.name')}</label>
          <input
            id={id} autoFocus value={typed} maxLength={63} enterKeyHint="done" autoComplete="off" spellCheck={false} dir="ltr" aria-invalid={isWrong || undefined} aria-describedby={`${id}-hint`} className={`${FIELD} h-9 w-full text-label-sm max-md:h-11`} data-judged-role=""
            onChange={(event) => { setTyped(event.target.value); setTouched(false) }} onBlur={take} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); take() } }}
          />
          <p id={`${id}-hint`} className={`text-label-sm ${isWrong ? 'text-destructive' : 'text-secondary'}`}>{t('studio.contentRules.judged.whom.hint')}</p>
        </div>
      )}
    </div>
  )
}

/** The amount and the time are written, and go into the draft when the person leaves the field. */
function Most({ most, onChange }: { most: { usd: string; seconds: number }; onChange(most: Partial<{ usd: string; seconds: number }>): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState<{ usd?: string; seconds?: string }>({})
  // as it is meant. In the field stays what was typed: whoever writes with an input method would lose the word that is not chosen yet
  const meant = (words: string): string => words.trim().replace(',', '.')
  const usd = meant(typed.usd ?? most.usd)
  const seconds = meant(typed.seconds ?? String(most.seconds))
  const usdRight = /^\d{1,3}(?:\.\d{1,6})?$/.test(usd) && Number(usd) > 0 && Number(usd) <= Number(JUDGED_LIMITS.usd)
  const secondsRight = /^\d{1,2}$/.test(seconds) && Number(seconds) >= 1 && Number(seconds) <= JUDGED_LIMITS.seconds
  const isWrong = !usdRight || !secondsRight
  const take = () => {
    if (isWrong) return
    const change = { ...(usd !== most.usd && { usd }), ...(Number(seconds) !== most.seconds && { seconds: Number(seconds) }) }
    setTyped({})
    if (Object.keys(change).length > 0) onChange(change)
  }
  const field = (name: 'usd' | 'seconds', value: string, isRight: boolean) => (
    <span className="flex min-w-0 flex-1 items-center gap-1.5 text-label-sm">
      <input
        value={value} inputMode="decimal" enterKeyHint="done" autoComplete="off" dir="ltr" aria-label={t(`studio.contentRules.judged.most.${name}`)} aria-invalid={!isRight || undefined} aria-describedby={isWrong ? `${id}-problem` : undefined} className={`${FIELD} h-9 w-full text-label-sm max-md:h-11`} data-judged-most={name}
        onChange={(event) => { const next = event.target.value; setTyped((was) => ({ ...was, [name]: next })) }} onBlur={take} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); take() } }}
      />
      <span aria-hidden="true" className="shrink-0 text-secondary">{t(`studio.contentRules.judged.most.unit.${name}`)}</span>
    </span>
  )
  return (
    <fieldset className="flex min-w-0 flex-col gap-1">
      <legend className={`${LABEL} mb-1`}>{t('studio.contentRules.judged.most')}</legend>
      <div className="flex min-w-0 items-center gap-2">{field('usd', typed.usd ?? usd, usdRight)}{field('seconds', typed.seconds ?? seconds, secondsRight)}</div>
      {isWrong && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive" data-rules-problem="">{t('studio.contentRules.judged.most.wrong', { usd: formatDollars(Number(JUDGED_LIMITS.usd)), seconds: formatNumber(JUDGED_LIMITS.seconds) })}</p>}
    </fieldset>
  )
}
