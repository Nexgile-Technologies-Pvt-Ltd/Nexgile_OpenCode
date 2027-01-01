/** How many tests become of these runs, how they are drawn, and the button that makes them. In short it stands beside what judges said of a round, and whole on a page of its own (EVA-6). */
import { serverNow } from '@nexgile/ui/server-clock'
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import type { ApiError } from '../../api/client.ts'
import { newUuid } from '../../api/names-of-requests.ts'
import { tagOf } from '../../runs/lengths.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, isHeard, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { type Asked, MOST_RUNS, type Plan, PLANS } from './address.ts'
import { LeftOutList, Refused } from './parts.tsx'
import { type Look, leftOutOf } from './words.ts'

/** The runs do not become others while somebody looks at them. */
const EVERY_MS = 10 * 60_000
/** A filter can find a hundred thousand runs. */
const LONGEST_MS = 60_000

/** What the Runtime takes. */
export type Which = { filter: Record<string, string> } | { runs: string[] } | { round: { id: string; low: true; reason?: string } }
export const whichOf = ({ runs, filter, round }: Asked): Which =>
  round ? { round: { id: round.id, low: true, ...(round.reason !== null && { reason: round.reason }) } } : runs ? { runs: [...runs] } : { filter: { ...filter } as Record<string, string> }

export interface ChooseTestsProps {
  area: string
  which: Which
  /** The page with more to choose: this is the short form. */
  moreAt?: string
  /** What the set is called when nobody says so. */
  usualName?: string
  onMade(set: string): void
}

export function ChooseTests({ area, which, moreAt, usualName, onMade }: ChooseTestsProps) {
  const { t } = useTexts()
  const params = { area }
  /** The package that somebody has chosen, with the times of the filter as they were then: "since yesterday" does not begin to mean other runs while somebody chooses. */
  const [of, setOf] = useState<{ package: string; filter: Record<string, string> | null } | null>(null)
  const known = useAnswer('case_sets.look', { params, body: { ...(of?.filter && 'filter' in which ? { filter: of.filter } : which), ...(of && { package: of.package }) } }, { every: EVERY_MS, timeoutMs: LONGEST_MS })
  // while the numbers of another package are on their way, those of before stay there
  const before = useRef<Look>(undefined)
  useEffect(() => {
    if (known.data) before.current = known.data
  })
  const isOld = known.data === undefined && known.error === null && before.current !== undefined
  /** What stood there when the set was sent off. As soon as the Runtime has made it, none of its runs is left to choose, and the page would forget what it waits for. */
  const [sent, setSent] = useState<Look | null>(null)
  const look = sent ?? known.data ?? (isOld ? before.current : undefined)
  useHeard(() => (known.data ? t('caseSets.heard.able', { count: known.data.able }) : null), { when: of?.package ?? '' })
  return (
    <KnownPart known={isOld ? { ...known, data: look, at: null } : known} isSecond>
      {look && (look.caseTests !== 'on' ? <Notice>{t(`caseTests.is.${look.caseTests}`)}</Notice> : look.able === 0 ? (
        <Notice title={t(look.found === 0 ? 'caseSets.nothing' : 'caseSets.nothing.able')}><LeftOutList leftOut={look.leftOut} /></Notice>
      ) : (
        <Choosing area={area} which={which} look={look} isOld={isOld} moreAt={moreAt} usualName={usualName} onMade={onMade} onPackage={(name) => setOf({ package: name, filter: look.filter })} onSent={(is) => setSent(is ? look : null)} />
      ))}
    </KnownPart>
  )
}

interface ChoosingProps extends ChooseTestsProps {
  look: Look
  /** What stands there is about another package than the one that is asked for now. */
  isOld: boolean
  onPackage(name: string): void
  /** It is on its way, or only its answer is lost. False: it was refused. */
  onSent(is: boolean): void
}

function Choosing({ area, which, look, isOld, moreAt, usualName, onMade, onPackage, onSent }: ChoosingProps) {
  const { t, language } = useTexts()
  const { client, voice } = useConsole()
  const zone = useAnswer('area.get', { params: { area } }).data?.timeZone ?? 'UTC'
  const id = useId()
  const isShort = moreAt !== undefined
  const usually: Plan = 'round' in which && look.plans.reasons > 0 ? 'reasons' : 'lot'
  const [chosen, setChosen] = useState<Plan | null>(null)
  const plan = chosen !== null && look.plans[chosen] > 0 ? chosen : usually
  const [written, setWritten] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [isSending, setSending] = useState(false)
  const isBusy = useRef(false)
  const [failure, setFailure] = useState<ApiError | Lost | null>(null)
  /** The Runtime makes one set of it, however often it hears of it. */
  const [set, setSet] = useState(newUuid)
  const all = Math.min(look.plans[plan], look.most)
  const most = written === null ? all : /^\d{1,3}$/.test(written.trim()) ? Number(written) : 0
  const isWrong = most < 1 || most > MOST_RUNS
  const runs = isWrong ? all : Math.min(most, all)
  const number = (of: number): string => of.toLocaleString(tagOf(language))
  const named = usualName ?? t('caseSets.name.usual', { at: momentIn(language, serverNow(), zone) })
  // only the answer got lost: whether the set is there, the Runtime says
  const lost = failure instanceof Lost ? failure : null
  const there = useAnswer('case_sets.get', { params: { area, set } }, { waits: lost === null, every: 5_000 })
  const hasArrived = lost !== null && there.data !== undefined
  const made = (): void => {
    voice.say(t('caseSets.heard.begun'))
    onMade(set)
  }
  useEffect(() => {
    if (hasArrived) made()
  }, [hasArrived])
  const make = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (isBusy.current || isOld || isWrong) return
    isBusy.current = true
    setSending(true)
    onSent(true)
    setFailure(null)
    try {
      await client('case_sets.make', { params: { area }, body: { ...(look.filter ? { filter: look.filter } : which), ...(look.package !== null && { package: look.package }), id: set, name: name.trim() || named, plan, most: Math.max(1, Math.min(most, MOST_RUNS)) } }, { timeoutMs: LONGEST_MS })
      made()
    } catch (error) {
      const why = failureOf(error)
      setFailure(why)
      if (!(why instanceof Lost)) {
        setSet(newUuid())
        onSent(false)
      }
      setSending(false)
    } finally {
      isBusy.current = false
    }
  }
  const out = leftOutOf(look.leftOut).reduce((sum, { count }) => sum + count, 0)
  return (
    <form onSubmit={(event) => void make(event)} aria-label={t('caseSets.choose')} aria-busy={isOld || undefined} data-choose-tests className="space-y-3 text-label">
      {!isShort && (
        <p>
          <strong className="font-semibold tabular-nums">{number(look.able)}</strong> {t('caseSets.able', { count: look.able, found: number(look.found) })}
        </p>
      )}
      {!isShort && look.packages.length > 1 && (
        <div>
          <label htmlFor={`${id}-package`} className="mb-1 block font-medium">{t('caseSets.package')}</label>
          <select id={`${id}-package`} value={look.package ?? ''} onChange={(event) => onPackage(event.target.value)} aria-describedby={`${id}-package-hint`} className={FIELD}>
            {look.packages.map((one) => <option key={one.package} value={one.package}>{t('caseSets.package.count', { package: visible(one.title ?? one.package), count: one.able })}</option>)}
          </select>
          <p id={`${id}-package-hint`} className="mt-1 text-secondary">{t('caseSets.package.what')}</p>
        </div>
      )}
      <div>
        <label htmlFor={`${id}-plan`} className="mb-1 block font-medium">{t('caseSets.plan')}</label>
        <select id={`${id}-plan`} value={plan} onChange={(event) => { setChosen(event.target.value as Plan); setWritten(null) }} aria-describedby={`${id}-plan-hint`} className={FIELD}>
          {PLANS.filter((one) => one !== 'reasons' || 'round' in which).map((one) => <option key={one} value={one} disabled={look.plans[one] === 0}>{t('caseSets.plan.count', { plan: t(`caseSets.plan.${one}`), count: look.plans[one] })}</option>)}
        </select>
        <p id={`${id}-plan-hint`} className="mt-1 text-secondary">{t(`caseSets.plan.${plan}.what`)}</p>
      </div>
      {!isShort && (
        <>
          <div data-field="most">
            <label htmlFor={`${id}-most`} className="mb-1 block font-medium">{t('caseSets.most')}</label>
            <input id={`${id}-most`} inputMode="numeric" autoComplete="off" maxLength={3} value={written ?? String(all)} aria-invalid={isWrong} aria-describedby={`${id}-most-hint`} onChange={(event) => setWritten(event.target.value)} className={`${FIELD} max-w-28`} />
            <p id={`${id}-most-hint`} className={`mt-1 ${isWrong ? 'font-medium text-destructive' : 'text-secondary'}`}>{isWrong ? t('caseSets.most.wrong', { most: MOST_RUNS }) : t('caseSets.most.what', { most: MOST_RUNS })}</p>
          </div>
          <div>
            <label htmlFor={`${id}-name`} className="mb-1 block font-medium">{t('caseSets.name')}</label>
            <input id={`${id}-name`} value={name} maxLength={200} autoComplete="off" placeholder={named} aria-describedby={`${id}-name-hint`} onChange={(event) => setName(event.target.value)} className={FIELD} />
            <p id={`${id}-name-hint`} className="mt-1 text-secondary">{t('caseSets.name.what')}</p>
          </div>
        </>
      )}
      <div role="alert" className="empty:hidden">
        {failure && (failure instanceof Lost ? <NoAnswer text="caseSets.make.unsure" at={isHeard(there.heardAt, failure.since) && there.data === undefined ? there.heardAt : null} lost={failure} /> : <Refused error={failure} />)}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="submit" look={isShort ? 'usual' : 'main'} disabled={isSending || isOld}>{isSending ? t('caseSets.make.sending') : t('caseSets.make.now', { count: runs })}</Button>
        {moreAt !== undefined && <Link to={moreAt} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('caseSets.make.more')}</Link>}
      </div>
      {!isShort && out > 0 && (
        <div className="border-t border-subtle pt-3">
          <p className="mb-1 font-medium">{t('caseSets.leftOut', { count: out })}</p>
          <LeftOutList leftOut={look.leftOut} />
        </div>
      )}
    </form>
  )
}
