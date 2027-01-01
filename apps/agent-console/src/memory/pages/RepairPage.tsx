/**
 * What the nightly look has found in the memory of the area (docs/agents/memory.md, "What is wrong in the memory"): entries that say the same or contradict each other, old
 * ones, those that nobody keeps up to date, and those about people who have left. Nothing changes by itself: an operator says it with one press for each.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useRef } from 'react'
import type { Answer, ApiError } from '../../api/client.ts'
import { isBlocked, useSend } from '../../inbox/use-send.ts'
import { MemoryTabs } from '../../kept/pages/MemoryTabs.tsx'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts, useWayOn } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Button } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { FINDINGS, type Health, isWhat, type What } from '../findings.ts'
import { isAtIt, lookText, notReadText, undecidedText } from '../health.ts'
import { begunText } from '../words.ts'
import { SOON_MS } from './AroundMemory.tsx'
import { NotDone } from './entry.tsx'
import { FindingList } from './Findings.tsx'

const PAGE = 20
type Single = 'old' | 'no_source' | 'left'
const isSingle = (what: What): what is Single => what !== 'same' && what !== 'against'

export function RepairPage({ area: ofPerson }: { area: AreaOfMe }) {
  const area = ofPerson.id
  const texts = useTexts()
  const { t, language } = texts
  const { address, client } = useConsole()
  const leadOn = useWayOn()
  usePlace()
  const mayRepair = maySee({ needs: 'memory.repair' }, ofPerson.roles)
  const query = address.query()
  const [asked, after] = [query.get('what'), query.get('after') ?? '']
  const health = useAnswer('memory.health', { params: { area } }, { every: (last) => (last && isAtIt(last, serverNow()) ? SOON_MS : 30_000) })
  const { data: now } = health
  /** Without a word in the address, the first kind of which there is something. It stays when its last one is repaired. */
  const first = useRef<What | null>(null)
  if (now) first.current ??= FINDINGS.find((what) => now.open[what] > 0) ?? null
  const what = isWhat(asked) ? asked : (first.current ?? 'same')
  const known = useAnswer('memory.findings', { params: { area }, query: { what, limit: PAGE, ...(after && { after }) } }, { waits: now === undefined && !isWhat(asked) })
  const { data } = known
  const begun = useRef<Answer<'memory.delete_found'> | null>(null)
  const pathOf = (more: Record<string, string>): string => `${areaPath(area, 'memory', 'repair')}?${new URLSearchParams({ what, ...more }).toString()}`
  const refresh = async (): Promise<void> => void (await Promise.all([known.refresh(), health.refresh()]))
  // a look that has just ended has found something else, and one that goes on or waits for its model finds one thing after the other
  const seen = useRef<{ what: What; lookedAt: string | null; open: number } | null>(null)
  const [lookedAt, open] = [now?.lookedAt, now?.open[what]]
  useEffect(() => {
    if (lookedAt === undefined || open === undefined) return
    const before = seen.current
    if (before?.what === what && (before.lookedAt !== lookedAt || before.open !== open)) void known.refresh()
    seen.current = { what, lookedAt, open }
  }, [what, lookedAt, open])
  const left = now ? [undecidedText(texts, now), notReadText(texts, now, serverNow())].filter((text) => text !== null) : []
  return (
    <Page title={t('memory.title')} open={t('keeps.parts.repair')}>
      <MemoryTabs area={ofPerson} shown="repair" />
      <div className="max-w-4xl">
        <p className="mb-4 max-w-prose text-secondary">{t('memoryRepair.explained')}</p>
        <KnownPart known={health}>
          {now && (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                <p className="text-label">{lookText(texts, now, serverNow())}</p>
                {mayRepair && now.rules !== null && <LookNow area={area} at={health.at} health={now} refresh={health.refresh} />}
              </div>
              {left.map((text) => (
                <div key={text} className="mb-4">
                  <Notice>{text}</Notice>
                </div>
              ))}
              <nav aria-label={t('memoryRepair.kinds')} className="mb-4">
                <ul className="flex flex-wrap gap-2">
                  {FINDINGS.map((one) => (
                    <li key={one} className="min-w-0">
                      <Link
                        to={pathOf({ what: one })} aria-current={one === what ? 'true' : undefined}
                        className={`inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-full border px-3 text-label pointer-coarse:min-h-11 ${one === what ? 'border-accent bg-accent-tint font-semibold text-accent' : 'border-control bg-paper hover:bg-fill-hover'}`}
                      >
                        <span className="min-w-0 wrap-anywhere">{t(`memoryRepair.${one}`)}</span> <span className="tabular-nums">{now.open[one].toLocaleString(language)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            </>
          )}
        </KnownPart>
        <KnownPart known={known}>
          {data && (
            <>
              <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                <p className="max-w-prose min-w-0 flex-1 basis-72 text-label text-secondary">{t(`memoryRepair.${what}.more`, { count: now?.rules?.days ?? 0 })}</p>
                {isSingle(what) && mayRepair && data.findings.some(({ entries }) => !entries[0]!.isHeld) && (
                  <ReasonDialog
                    key={what}
                    label={t('memoryRepair.deleteAll')}
                    confirmLook="danger"
                    title={t(`memoryRepair.${what}.deleteAll`)}
                    confirm={t('memoryRepair.deleteAll.now')}
                    reasonLabel={t('memory.reason')}
                    send={(reason) => client('memory.delete_found', { params: { area }, body: { what, reason } }).then((answer) => (begun.current = answer))}
                    failed={(failure) => <NotDone failure={failure} />}
                    refresh={() => void refresh()}
                    at={known.at}
                    said={() => (begun.current ? begunText(texts, begun.current) : t('memoryRepair.deleteAll.done'))}
                    onDone={() => {
                      if (after !== '') leadOn(pathOf({}), { replace: true })
                      void refresh()
                    }}
                    goesAway
                  >
                    <p className="text-label">{t('memoryRepair.deleteAll.more')}</p>
                    <p className="text-label">{t('memories.held.stays')}</p>
                  </ReasonDialog>
                )}
              </div>
              {data.findings.length === 0 && <Notice>{nothingOn(t, after, t('memoryRepair.nothing'))}</Notice>}
              <FindingList key={what} area={area} timeZone={data.timeZone} findings={data.findings} mayRepair={mayRepair} at={known.at} refresh={refresh} />
              <AreaClock timeZone={data.timeZone} />
              <ListPages
                label={t('memoryRepair.pages')}
                back={after ? { text: t('memory.newest'), go: () => address.go(pathOf({})) } : null}
                on={data.next === null ? null : { text: t('agents.list.more'), go: () => address.go(pathOf({ after: data.next! })) }}
              />
            </>
          )}
        </KnownPart>
      </div>
    </Page>
  )
}

/** Somebody does not wait for the night. */
function LookNow({ area, at, health, refresh }: { area: string; at: number | null; health: Health; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const { state, send } = useSend(refresh)
  const isLooking = isAtIt(health, serverNow())
  /** When somebody had looked last as the person pressed. Undefined: nobody has pressed, or they know that it is over. */
  const before = useRef<string | null>()
  const look = () => {
    before.current = health.lookedAt
    return send(() => client('memory.look', { params: { area } }), async () => {
      voice.say(t('memoryRepair.look.asked'))
      await refresh()
    })
  }
  // no answer came, and yet somebody looks now, or has looked
  const isBegun = state.kind === 'unsure' && isHeard(at, state.since) && (isLooking || health.lookedAt !== before.current)
  useEffect(() => {
    if (isBegun) voice.say(t('memoryRepair.look.asked'))
  }, [isBegun])
  useEffect(() => {
    if (before.current === undefined || health.lookedAt === before.current) return
    before.current = undefined
    voice.say(t('memoryRepair.look.over'))
  }, [health.lookedAt])
  return (
    <>
      <Button disabled={isLooking || isBlocked(state, at)} onClick={() => void look()}>
        {t('memoryRepair.look.ask')}
      </Button>
      <div role="alert" className="basis-full empty:hidden">
        {state.kind === 'unsure' && !isBegun && <NoAnswer text="documents.unsure" at={at} lost={{ since: state.since }} />}
        {state.kind === 'error' && (isLookingAlready(state.error) ? <Notice>{t('memoryRepair.look.now')}</Notice> : <ErrorWords error={state.error} />)}
      </div>
    </>
  )
}
const isLookingAlready = (error: ApiError): boolean => error.reason === 'looking'
