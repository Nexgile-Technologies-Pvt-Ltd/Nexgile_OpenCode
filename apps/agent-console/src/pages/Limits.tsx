/**
 * `areas/<area>/limits`: how much people, agents, keys, units and the whole organisation may use in which time, how full each limit is, and what happens at its end
 * (docs/agents/budgets.md). `?new=yes`: with the box for a new one, `?open=help-desk-day`: with this one open. `areas/<area>/cost/budgets` led here before, and still does.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { Answer } from '../api/client.ts'
import { askedOf, pathToLimit, pathToNew } from '../budgets/asked.ts'
import type { BudgetSettings } from '../budgets/pages/BudgetDialogs.tsx'
import { BudgetList } from '../budgets/pages/BudgetList.tsx'
import { GiveMore, type Sent } from '../budgets/pages/GiveMore.tsx'
import { Heard } from '../budgets/pages/Heard.tsx'
import { MoreForOnce } from '../budgets/pages/MoreForOnce.tsx'
import { NewLimit } from '../budgets/pages/NewLimit.tsx'
import { amountIn, onlyNow, partsOf, stoppedParts, subjectName, waitingIn, whenGivenEnds } from '../budgets/words.ts'
import { NoSettingsHere } from '../new-parts/NoSettingsHere.tsx'
import { useSettings } from '../settings/pages/state.ts'
import { areaPath } from '../state/address.ts'
import { type Shown, useAnswer, useConsole, useNow, usePlace, useTexts, useWayOn } from '../state/console.tsx'
import { AreaClock } from '../ui/AreaClock.tsx'
import { Link, LinkButton } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { Page } from '../ui/Page.tsx'
import { Said } from '../ui/Voice.tsx'
import { type AreaOfMe, type ConsolePageProps, maySee } from './index.ts'

type Known = Shown<Answer<'budgets.list'>>
type Props = Pick<ConsolePageProps, 'area' | 'me'>

/** Cards beside the list. The others are found in it by their red line. */
const MOST_CARDS = 3

export function Limits({ area, me }: ConsolePageProps) {
  usePlace()
  const known = useAnswer('budgets.list', { params: { area: area.id } })
  return area.features?.includes('settings') && maySee({ needs: 'settings.set' }, area.roles) ? <Changeable key={area.id} area={area} me={me} known={known} /> : <All key={area.id} area={area} me={me} known={known} settings={null} />
}

/** Whoever changes a limit has to name its newest change. */
function Changeable({ known, ...props }: Props & { known: Known }) {
  const { known: ofSettings, settings, shared } = useSettings(props.area, props.me, () => void known.refresh())
  return <All {...props} known={known} settings={ofSettings.data ? { ...shared, settings: settings.filter(({ name }) => name.startsWith('budgets.')), proposals: shared.proposals.filter(({ name }) => name.startsWith('budgets.')) } : null} waits={!ofSettings.data} />
}

/** `waits`: this person may make one, and what stands in the settings has not come. */
function All({ area, me, known, settings, waits = false }: Props & { known: Known; settings: BudgetSettings | null; waits?: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const leadOn = useWayOn()
  const now = useNow()
  const asked = askedOf(address.query())
  const [picked, setPicked] = useState<{ budget: string; subject: string } | null>(null)
  /** What was tried stays, with what became of it, also when the limit is not at its end any more. */
  const [tried, setTried] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  /** What is on its way, or whose answer got lost. */
  const sent = useRef<Sent | null>(null)
  const { data, refresh } = known
  const mayGive = maySee({ needs: 'budgets.give' }, area.roles)
  const wasGiven = (one: Sent): void => {
    sent.current = null
    setPicked(null)
    setTried(null)
    setSaid(givenText(one))
  }
  // no answer came, and what the page knows now has it
  useEffect(() => {
    const one = sent.current
    const budget = one && data?.budgets.find((now) => now.id === one.budget.id)
    if (one && budget && partsOf(budget).some((part) => part.given.some((more) => !one.before.has(more.id) && more.by.id === me.id && more.reason === one.reason && Number(more.amount) === Number(one.amount)))) wasGiven(one)
  }, [data])
  const givenText = ({ budget, subject, amount, ends }: Sent): string => {
    const part = partsOf(budget).find((one) => one.subject?.id === subject)
    const values = { amount: amountIn(texts, budget.what, amount), only: ends === null ? onlyNow(texts, budget) : t('budgets.given.until', { until: whenGivenEnds(texts, budget, { until: ends }, data!.timeZone) }) }
    const text = part ? t('budgets.given.now.one', { ...values, name: subjectName(texts, part) }) : t('budgets.given.now', values)
    return waitingIn(budget) > 0 ? `${text} ${t('budgets.given.begin')}` : text
  }

  const budgets = data?.budgets ?? []
  const stopped = budgets.filter((budget) => stoppedParts(budget).length > 0).toSorted((a, b) => waitingIn(b) - waitingIn(a))
  const chosen = budgets.find((budget) => budget.id === (picked?.budget ?? tried))
  const cards = [...(chosen ? [chosen] : []), ...stopped.filter((budget) => budget !== chosen)].slice(0, MOST_CARDS)
  const waitingNew = settings?.proposals.filter(({ name }) => !budgets.some((budget) => name === `budgets.${budget.id}`)).length ?? 0
  const mayMake = data !== undefined && settings !== null && !data.locked
  const hasBox = mayMake && (asked.isNew || budgets.length === 0)
  return (
    <Page
      title={t('budgets.title')}
      known={known}
      actions={
        mayMake && (
          <span data-tour-at="budgets-line" className="inline-flex">
            <LinkButton look="main" to={pathToNew(area.id)}>
              {t('budgets.new')}
            </LinkButton>
          </span>
        )
      }
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('budgets.what')}</p>
      {data && <div className="mb-6 max-w-4xl empty:hidden"><NoSettingsHere area={area} /></div>}
      {data && (
        <div className="grid max-w-7xl items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem] xl:grid-rows-[auto_1fr] xl:gap-y-0">
          {/* what somebody has to know first stands above the list on a narrow page, and beside it on a wide one */}
          <div className="min-w-0 space-y-4 xl:col-start-2 xl:row-start-1 xl:mb-4 [&:not(:has(>:not(:empty)))]:hidden">
            <Said isAnswer className="empty:hidden">{said !== null && <Notice kind="good">{said}</Notice>}</Said>
            {cards.map((budget) => (
              <GiveMore
                key={budget.id}
                area={area}
                budget={budget}
                timeZone={data.timeZone}
                mayGive={mayGive}
                picked={picked?.budget === budget.id ? picked : null}
                at={known.at}
                refresh={refresh}
                onSend={(one) => {
                  sent.current = one
                  if (one === null) return
                  setSaid(null)
                  setTried(one.budget.id)
                }}
                onGiven={wasGiven}
              />
            ))}
            {stopped.length > MOST_CARDS && <p className="text-label">{t('budgets.moreStopped', { count: stopped.length - cards.filter((budget) => stopped.includes(budget)).length })}</p>}
          </div>
          <section aria-label={t('budgets.title')} className="min-w-0 xl:col-start-1 xl:row-span-2 xl:row-start-1">
            {waitingNew > 0 && (
              <p className="mb-3 text-label">
                <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
                  {t('budgets.new.waits', { count: waitingNew })}
                </Link>
              </p>
            )}
            {budgets.length === 0 ? (
              <Notice title={t('budgets.none')} data-tour-at="no-budgets">
                {!waits && <p>{t(mayMake ? 'budgets.none.you' : 'budgets.none.other')}</p>}
              </Notice>
            ) : (
              <BudgetList area={area} budgets={budgets} timeZone={data.timeZone} wanted={asked.open} settings={settings} onPick={mayGive ? (budget, subject) => setPicked({ budget, subject }) : null} />
            )}
          </section>
          <Side>
            {hasBox && (
              <NewLimit
                {...settings}
                area={area}
                isTwo={data.twoPeople}
                close={budgets.length === 0 ? null : () => address.go(areaPath(area.id, 'limits'))}
                onKept={(id) => {
                  setSaid(t(id === null ? 'changes.said.waits' : 'budgets.new.done'))
                  leadOn(id === null ? areaPath(area.id, 'limits') : pathToLimit(area.id, id))
                }}
              />
            )}
            <MoreForOnce area={area.name} budgets={budgets} timeZone={data.timeZone} mayGive={mayGive} />
          </Side>
          <div className="min-w-0 xl:col-span-2 xl:mt-6">
            <Heard area={area} budgets={budgets} now={now} />
          </div>
        </div>
      )}
      {budgets.length > 0 && <AreaClock timeZone={data?.timeZone} />}
    </Page>
  )
}

const Side = ({ children }: { children: ReactNode }) => <div className="min-w-0 space-y-4 xl:col-start-2 xl:row-start-2">{children}</div>
