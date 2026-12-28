/** The page Cost in an area with budgets: what is at its end stands beside it, and the budgets below it. */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { type AreaOfMe, type ConsolePageProps, maySee } from '../../pages/index.ts'
import { useSettings } from '../../settings/pages/state.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useAnswer, useTexts } from '../../state/console.tsx'
import type { Answer } from '../../api/client.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Said } from '../../ui/Voice.tsx'
import { amountIn, partsOf, stoppedParts, subjectName, waitingIn } from '../words.ts'
import { BudgetList } from './BudgetList.tsx'
import { type BudgetSettings, NewBudget } from './BudgetDialogs.tsx'
import { GiveMore, type Sent } from './GiveMore.tsx'

/** Of the heading, for a link to it. */
export const BUDGETS_ID = 'budgets'
/** Cards beside the page. The others are found in the list by their red line. */
const MOST_CARDS = 3

interface AroundProps extends Pick<ConsolePageProps, 'me'> {
  area: AreaOfMe
  /** The address asks for the budgets: they get the focus when they are there. */
  isWanted: boolean
  children: ReactNode
  /** Below the budgets. */
  end: ReactNode
}
type Budgets = Shown<Answer<'budgets.list'>>

export function AroundBudgets(props: AroundProps) {
  const known = useAnswer('budgets.list', { params: { area: props.area.id } })
  const { roles, features } = props.area
  return features?.includes('settings') && maySee({ needs: 'settings.set' }, roles) ? <WithSettings {...props} known={known} /> : <Around {...props} known={known} settings={null} />
}

/** Whoever changes a budget has to name its newest change. */
function WithSettings({ known, ...props }: AroundProps & { known: Budgets }) {
  const { known: ofSettings, settings, shared } = useSettings(props.area, props.me, () => void known.refresh())
  return <Around {...props} known={known} settings={ofSettings.data ? { ...shared, settings: settings.filter(({ name }) => name.startsWith('budgets.')), proposals: shared.proposals.filter(({ name }) => name.startsWith('budgets.')) } : null} />
}

function Around({ area, me, isWanted, children, end, known, settings }: AroundProps & { known: Budgets; settings: BudgetSettings | null }) {
  const texts = useTexts()
  const { t } = texts
  const heading = useRef<HTMLHeadingElement>(null)
  const [picked, setPicked] = useState<{ budget: string; subject: string } | null>(null)
  /** What was tried stays, with what became of it, also when the budget is not at its end any more. */
  const [tried, setTried] = useState<string | null>(null)
  const [given, setGiven] = useState<Sent | null>(null)
  /** What is on its way, or whose answer got lost. */
  const sent = useRef<Sent | null>(null)
  const { data, refresh } = known
  const mayGive = maySee({ needs: 'budgets.give' }, area.roles)
  const isThere = data !== undefined
  useEffect(() => {
    if (isWanted && isThere) heading.current?.focus()
  }, [isWanted, isThere])
  const wasGiven = (one: Sent): void => {
    sent.current = null
    setPicked(null)
    setTried(null)
    setGiven(one)
  }
  // no answer came, and what the page knows now has it
  useEffect(() => {
    const one = sent.current
    const budget = one && data?.budgets.find((now) => now.id === one.budget.id)
    if (one && budget && partsOf(budget).some((part) => part.given.some((more) => !one.before.has(more.id) && more.by.id === me.id && more.reason === one.reason && Number(more.amount) === Number(one.amount)))) wasGiven(one)
  }, [data])

  const budgets = data?.budgets ?? []
  const stopped = budgets.filter((budget) => stoppedParts(budget).length > 0).toSorted((a, b) => waitingIn(b) - waitingIn(a))
  const chosen = budgets.find((budget) => budget.id === (picked?.budget ?? tried))
  const cards = [...(chosen ? [chosen] : []), ...stopped.filter((budget) => budget !== chosen)].slice(0, MOST_CARDS)
  const hasAside = cards.length > 0 || given !== null
  const isWaitingNew = settings?.proposals.filter(({ name }) => !budgets.some((budget) => name === `budgets.${budget.id}`)).length ?? 0
  return (
    <div className={hasAside ? 'max-w-6xl gap-8 xl:grid xl:grid-cols-[minmax(0,1fr)_20rem]' : 'max-w-3xl'}>
      {/* the first thing that somebody has to know, so it comes first on a narrow page and for a screen reader */}
      <div className={hasAside ? 'mb-8 space-y-4 xl:col-start-2 xl:row-start-1' : ''}>
        <Said isAnswer>{given && <Notice kind="good">{givenText(texts, given)}</Notice>}</Said>
        {data &&
          cards.map((budget) => (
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
                setGiven(null)
                setTried(one.budget.id)
              }}
              onGiven={wasGiven}
            />
          ))}
        {stopped.length > MOST_CARDS && (
          <p className="text-label">
            <Link to={areaPath(area.id, 'cost', 'budgets')} className="underline underline-offset-2">
              {t('budgets.moreStopped', { count: stopped.length - cards.filter((budget) => stopped.includes(budget)).length })}
            </Link>
          </p>
        )}
      </div>
      <div className="min-w-0 space-y-8 xl:row-start-1">
        {children}
        <section aria-labelledby={BUDGETS_ID}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
            <h2 id={BUDGETS_ID} ref={heading} tabIndex={-1} className="text-label-lg font-semibold">
              {t('budgets.title')}
            </h2>
            {data && settings && !data.locked && <NewBudget {...settings} area={area} isTwo={data.twoPeople} />}
          </div>
          <KnownPart known={known} isSecond>
            {data && (
              <>
                {isWaitingNew > 0 && (
                  <p className="mb-3 text-label">
                    <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
                      {t('budgets.new.waits', { count: isWaitingNew })}
                    </Link>
                  </p>
                )}
                {budgets.length === 0 ? (
                  <Notice title={t('budgets.none')}>
                    <p>{t(settings && !data.locked ? 'budgets.none.you' : 'budgets.none.other')}</p>
                  </Notice>
                ) : (
                  <BudgetList area={area} budgets={budgets} timeZone={data.timeZone} settings={settings} onPick={mayGive ? (budget, subject) => setPicked({ budget, subject }) : null} />
                )}
              </>
            )}
          </KnownPart>
        </section>
        {end}
      </div>
    </div>
  )
}

function givenText(texts: ReturnType<typeof useTexts>, { budget, subject, amount }: Sent): string {
  const { t } = texts
  const part = partsOf(budget).find((one) => one.subject?.id === subject)
  const values = { amount: amountIn(texts, budget.what, amount), only: t(`budgets.only.${budget.per}`) }
  const said = part ? t('budgets.given.now.one', { ...values, name: subjectName(texts, part) }) : t('budgets.given.now', values)
  return waitingIn(budget) > 0 ? `${said} ${t('budgets.given.begin')}` : said
}
