/**
 * Other open points about the same sentence of a source (docs/specs/open-points.md, The same question twice).
 *
 * On the page of a point they stand below its sides, those that wait first, each with what was decided there; that answer can be given here
 * too, in the dialog it was given in. In a dialog they are listed with what becomes of each, and are answered with the point unless the
 * person takes them out. Only what the reader may decide is offered, and only what the answer really answers (`answersToo`).
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { answersToo, OPEN_POINT_LIMITS, sentenceAnswer, type AnsweredToo, type OpenPoint, type OpenPointAlike, type SentenceAnswer } from '@nexgile/platform-client'
import { ruleKey } from '@nexgile/spec-model/feature-rules'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useKeptOpen } from '../../shell/kept-place'
import { ShellLink } from '../components/parts'
import { SPECS_LINK_WRAP, SPECS_SECTION } from '../components/specs-styles'
import { openPointPath } from '../paths'
import { PointStateBadge, type Place } from './parts'

export const waits = (point: Pick<OpenPoint, 'state'>): boolean => point.state === 'open' || point.state === 'proposed'

type Says = SentenceAnswer | 'dismissed'
/** What a dialog needs to offer the others. */
export interface AlikeOfPoint {
  points: readonly OpenPointAlike[]
  /** Whether rules can be decided, and bugs filed, now. */
  rulesOn: boolean
  bugsOn: boolean
}

/** What a rule comes to that is decided with a rule or with a contradiction. */
function becomes(point: OpenPointAlike, says: Says, right: string | undefined, bugsOn: boolean): { key: string; values?: { text: string } } {
  if (says === 'dismissed') return { key: 'specs.openPoints.alike.then.dismissed' }
  if (point.kind === 'behaviour') {
    if (says === 'stays') return { key: 'specs.openPoints.alike.then.keep' }
    // the server keeps a rule that has the right words already
    if (right !== undefined && point.rule && ruleKey(right) === ruleKey(ruleWords(point.rule.text))) return { key: 'specs.openPoints.alike.then.right' }
    return { key: bugsOn ? 'specs.openPoints.alike.then.sameBug' : 'specs.openPoints.alike.then.fix' }
  }
  return says === 'stays' && point.today ? { key: 'specs.openPoints.alike.then.today', values: { text: point.today } } : { key: 'specs.openPoints.alike.then.same' }
}

/** Those of the points that an answer to this one answers too. */
export const answeredWith = (alike: AlikeOfPoint | undefined, says: (point: OpenPointAlike) => Says | null): Array<{ point: OpenPointAlike; says: Says }> =>
  (alike?.points ?? []).flatMap((point) => {
    const said = waits(point) && (point.kind !== 'behaviour' || alike!.rulesOn) ? says(point) : null
    return said && answersToo(said, point) ? [{ point, says: said }] : []
  })

export interface AnsweredWith {
  /** What goes with the decision. */
  also: { also?: AnsweredToo }
  chosen: readonly OpenPointAlike[]
  fields: ReactNode
  /** The words of the button: it says for how many points it is, also while the list is out of sight. */
  submit(action: string): string
}

/**
 * The list in a dialog that decides, below what the person writes. `says`: what the answer, as it is now, says of the sentence; null
 * while nothing is chosen. `right`: what is right, where the person writes it.
 */
export function useAnswered(alike: AlikeOfPoint | undefined, says: (point: OpenPointAlike) => Says | null, busy: boolean, right?: string): AnsweredWith {
  const { t } = useTranslation()
  const id = useId()
  /** Those that the person took out; one that comes while the dialog is open is there with the others. */
  const [out, setOut] = useState<ReadonlySet<number>>(new Set())
  const found = answeredWith(alike, says)
  const chosen = found.map((f) => f.point).filter((p) => !out.has(p.number))
  const toggle = (number: number, on: boolean) => setOut((now) => new Set(on ? [...now].filter((n) => n !== number) : [...now, number]))
  return {
    chosen,
    also: chosen.length === 0 ? {} : { also: chosen.map((p) => ({ number: p.number, updatedAt: p.updatedAt, ...(p.rule ? { rule: p.rule.text } : {}) })) },
    submit: (action) => (chosen.length === 0 ? action : t('specs.openPoints.alike.submit', { action, count: chosen.length + 1 })),
    fields: found.length > 0 && (
      <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={`${id}-count`} data-point-also={chosen.length}>
        <legend className="mb-1 text-label-sm font-medium">{t('specs.openPoints.alike.too')}</legend>
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
          {found.map(({ point, says: said }) => {
            const { key, values } = becomes(point, said, right, alike!.bugsOn)
            return (
              <li key={point.number} className="min-w-0">
                <label className="flex min-w-0 cursor-pointer items-start gap-2 p-2 text-label-sm hover:bg-foreground/5">
                  <input type="checkbox" className="mt-1 shrink-0" checked={!out.has(point.number)} disabled={busy} onChange={(e) => toggle(point.number, e.target.checked)} data-point-also-choice={point.key} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="min-w-0 font-medium wrap-anywhere"><span className="font-mono">{point.key}</span> <span dir="auto">{point.title}</span></span>
                    {point.rule && <span className="line-clamp-3 min-w-0 wrap-anywhere" dir="auto">{point.rule.ref} {ruleWords(point.rule.text)}</span>}
                    <span className="line-clamp-3 min-w-0 wrap-anywhere text-foreground/70" data-point-also-then={key.split('.').at(-1)}>{t(key, values)}</span>
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
        <p id={`${id}-count`} className="text-label-sm text-foreground/70" role="status">{t('specs.openPoints.alike.chosen', { count: chosen.length })}</p>
      </fieldset>
    ),
  }
}

/** What a dialog starts with when the person takes over the answer of another point. */
export interface SameAnswer {
  /** Of a contradiction: the side that is right; `other` for a third answer; null when that has to be chosen. */
  choice: string | null
  text: string
  reason: string
}

const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')

/** The answer of another point, as this one gets it, and the dialog that gives it. Null when it answers nothing here. */
export function sameAnswer(point: OpenPoint, other: OpenPointAlike, { isOldDifference, reason }: { isOldDifference: boolean; reason: string }): { dialog: 'decide' | 'keep' | 'fix' | 'code' | 'handbook'; start: SameAnswer } | null {
  const { decision } = other
  if (!decision || !answersToo(decision.says, { kind: point.kind, rule: point.rule?.now ?? null })) return null
  const start = { choice: null, text: cut(decision.text ?? '', OPEN_POINT_LIMITS.decisionChars), reason: cut(reason, OPEN_POINT_LIMITS.reasonChars) }
  if (isOldDifference && decision.says !== 'other') return { dialog: decision.says === 'stays' ? 'code' : 'handbook', start }
  if (point.kind === 'behaviour') return { dialog: decision.says === 'stays' ? 'keep' : 'fix', start }
  if (decision.says === 'right') return { dialog: 'decide', start: { ...start, choice: other.sideId } }
  if (decision.says === 'other') return { dialog: 'decide', start: { ...start, choice: 'other' } }
  // the sentence is out of date: what the document of this point says holds, when it is against one
  const others = point.sides.filter((s) => s.id !== other.sideId)
  const document = others.length === 1 && others[0]!.kind === 'document' ? others[0]! : null
  return { dialog: 'decide', start: { ...start, choice: document?.id ?? null, text: document ? cut(document.says ?? '', OPEN_POINT_LIMITS.decisionChars) : '' } }
}

const SAID_KEYS = { stays: 'specs.openPoints.alike.said.stays', right: 'specs.openPoints.alike.said.right', other: 'specs.openPoints.alike.said.other' } as const satisfies Record<SentenceAnswer, string>
/** At first; the others are one press away. */
const SHOWN = 5

export interface AlikeSectionProps {
  at: Place
  alike: readonly OpenPointAlike[]
  busy: boolean
  /** Gives the answer of that point here too; null while the reader may not, or the point is decided. */
  onSame: ((other: OpenPointAlike) => (() => void) | null) | null
}

export function AlikeSection({ at, alike, busy, onSame }: AlikeSectionProps) {
  const { t } = useTranslation()
  const id = useId()
  const [all, setAll] = useKeptOpen('points-alike')
  if (alike.length === 0) return null
  const shown = all ? alike : alike.slice(0, SHOWN)
  return (
    <section aria-labelledby={`${id}-alike`} className={SPECS_SECTION} data-point-alike={alike.length}>
      <h3 id={`${id}-alike`} className="text-label font-semibold">{t('specs.openPoints.alike.title')}</h3>
      <p className="text-label-sm text-foreground/70">{t(onSame !== null && alike.some(waits) ? 'specs.openPoints.alike.textDecide' : 'specs.openPoints.alike.text')}</p>
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        {shown.map((other) => {
          const { decision } = other
          const same = onSame?.(other) ?? null
          return (
            <li key={other.number} className="flex min-w-0 flex-col gap-1 py-3 text-label-sm first:pt-0 last:pb-0" data-point-alike-of={other.key}>
              <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                <ShellLink href={openPointPath(at.orgSlug, at.projectKey, other.number)} className={SPECS_LINK_WRAP}><span className="font-mono">{other.key}</span> <span dir="auto">{other.title}</span></ShellLink>
                <PointStateBadge state={other.state} />
              </p>
              {other.rule && <p className="line-clamp-3 min-w-0 wrap-anywhere" dir="auto">{other.rule.ref} {ruleWords(other.rule.text)}</p>}
              {!other.rule && other.today && <p className="line-clamp-3 min-w-0 wrap-anywhere" dir="auto">{other.today}</p>}
              {decision && (
                <>
                  <p className="min-w-0 wrap-anywhere" data-point-alike-said={decision.says}>
                    <span className="font-medium">{t(SAID_KEYS[decision.says])}</span> {decision.reason && <span dir="auto">{t('specs.openPoints.because', { reason: decision.reason })}</span>}
                  </p>
                  {decision.says !== 'stays' && decision.text && <p className="line-clamp-3 min-w-0 wrap-anywhere" dir="auto">{t('specs.openPoints.list.right', { text: decision.text })}</p>}
                  <p className="text-foreground/70">{t('specs.openPoints.page.decidedBy', { name: decision.byName ?? t('specs.members.unnamed'), day: formatDate(decision.at) })}</p>
                </>
              )}
              {same && <div><SecondaryButton onClick={same} disabled={busy} data-point-same={other.key}>{t('specs.openPoints.alike.same', { key: other.key })}</SecondaryButton></div>}
            </li>
          )
        })}
      </ul>
      {shown.length < alike.length && <SecondaryButton className="w-fit" onClick={() => setAll(true)} data-point-alike-all="">{t('specs.openPoints.alike.all', { count: alike.length })}</SecondaryButton>}
    </section>
  )
}
