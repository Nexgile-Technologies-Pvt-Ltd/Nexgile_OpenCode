/** Below the places in document systems: how each of them says what is new, what came in, and what an administrator can open so that it says more (KNW-7, #2161). */
import { guideAddress } from '@nexgile/agent-spec/guides'
import { Fragment, type ReactNode, useId } from 'react'
import { type Shown, useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { agoIn, dayOf, nearDayIn } from '../../ui/time.ts'
import { basePath, sourcePath } from '../address.ts'
import { lastLook, type News, newsPill, untilFound, whatCameIn, whenIn, whyNoNews } from '../news.ts'
import { LOOK_MINUTES, senderOf } from '../notices.ts'
import { repeatText, type SystemSource } from '../sources.ts'
import { systemCalled } from '../systems.ts'
import { useAct } from './act.tsx'
import type { OfBase } from './BasePage.tsx'
import type { SourcesAnswer } from './SourceCard.tsx'
import { SystemMark } from './SystemMark.tsx'
import { useAskAgain } from './use-ask-again.ts'

const GUIDE = 'document-systems#within-minutes'
/** On a card stand the last ones, and on the page of the source more of them. With more cards than this, each of them asks for nothing before somebody opens it. */
const [ON_CARD, ON_PAGE, CARDS_WITH_LIST] = [3, 20, 4]

interface OfNews extends Pick<OfBase, 'area' | 'base'> {
  source: SystemSource
  known: Shown<SourcesAnswer>
}

/** All of them, those that say what came in before the others. */
export function NewsOfSources({ area, base, sources, known }: Pick<OfBase, 'area' | 'base'> & { sources: readonly SystemSource[]; known: Shown<SourcesAnswer> }) {
  const { t } = useTexts()
  const id = useId()
  const [arrive, others] = [sources.filter(({ news }) => news?.state === 'arrive'), sources.filter(({ news }) => news && news.state !== 'arrive')]
  if (arrive.length + others.length === 0) return null
  const cards = (some: readonly SystemSource[]): ReactNode[] => some.map((source) => <Card key={source.id} area={area} base={base} source={source} known={known} hasList={arrive.length <= CARDS_WITH_LIST} />)
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="mb-2 text-label-lg font-semibold">
        {t('bases.sources.news.title')}
      </h3>
      {arrive.length > 0 && others.length > 0 ? (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
          <div className="space-y-4">{cards(arrive)}</div>
          <div className="space-y-4">{cards(others)}</div>
        </div>
      ) : (
        <div className={arrive.length + others.length > 1 ? 'grid items-start gap-4 lg:grid-cols-2' : 'max-w-3xl'}>{cards(arrive.length > 0 ? arrive : others)}</div>
      )}
    </section>
  )
}

function Card({ hasList, ...of }: OfNews & { hasList: boolean }) {
  const { area, base, source } = of
  const { t } = useTexts()
  const to = sourcePath(area.id, base.id, source.id)
  const title = visible(source.title)
  return (
    <section aria-labelledby={`news-${source.id}`} data-news={source.id} className="space-y-3 rounded-lg border bg-paper p-4 text-label">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h4 id={`news-${source.id}`} tabIndex={-1} className="flex min-w-0 flex-1 basis-48 items-center gap-2.5 text-label-lg font-semibold">
          <SystemMark system={source.kind} />
          <span className="min-w-0 wrap-anywhere">
            {systemCalled(source.kind).title} · <bdi>{title}</bdi>
          </span>
        </h4>
        <State news={source.news!} />
      </div>
      <How {...of} />
      {source.news!.state === 'arrive' &&
        (hasList ? (
          <CameInList {...of} limit={ON_CARD} level="h5" />
        ) : (
          <Link to={to} aria-label={t('bases.sources.news.came.of', { source: title })} className="inline-flex min-h-6 items-center font-semibold text-accent underline-offset-2 hover:underline pointer-coarse:min-h-11">
            {t('bases.sources.news.came')}
          </Link>
        ))}
    </section>
  )
}

/** The same on the page of one source, with more of what came in. */
export function NewsOfSource(of: OfNews) {
  const { source } = of
  const { t } = useTexts()
  if (!source.news) return null
  return (
    <section aria-labelledby={`news-${source.id}`} data-news={source.id} className="space-y-3 rounded-lg border bg-paper p-4 text-label">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 id={`news-${source.id}`} tabIndex={-1} className="text-label-lg font-semibold">
          {t('bases.sources.news.title')}
        </h2>
        <State news={source.news} />
      </div>
      <div className="max-w-3xl space-y-3">
        <How {...of} />
      </div>
      <CameInList {...of} limit={ON_PAGE} level="h3" />
    </section>
  )
}

function State({ news }: { news: News }) {
  const { tone, text } = newsPill(useTexts(), news)
  return (
    <span data-state={news.state} className="shrink-0">
      <Pill tone={tone}>{text}</Pill>
    </span>
  )
}

/** An address breaks before a part of its path, and not in the middle of a word. */
const Breaks = ({ text }: { text: string }) => text.split(/(?<![/:])(?=\/)/).map((part, nth) => <Fragment key={nth}>{nth > 0 && <wbr />}{part}</Fragment>)
const Line = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-2.5 first:pt-0 last:pb-0">
    <dt className="text-secondary wrap-anywhere">{name}</dt>
    <dd className="min-w-0 wrap-anywhere">{children}</dd>
  </div>
)

function How({ area, base, source, known }: OfNews) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const now = useNow()
  const act = useAct(known)
  const news = source.news!
  const { state, why, address, noticeAt, renewsAt, lookedAt, rightsAt, refused, repeated } = news
  const system = systemCalled(source.kind).title
  const at = (moment: string): string => whenIn(language, moment, now, base.timeZone)
  const look = lastLook(texts, source, now)
  const trouble = whyNoNews(texts, source.kind, news)
  const notTaken = [refused > 0 && t('bases.sources.news.refused', { count: refused }), repeated > 0 && t('bases.sources.news.repeated', { count: repeated })].filter((one) => one !== false)
  if (state === 'off') return <p className="text-secondary">{t(why === 'paused' ? 'bases.sources.news.paused.more' : source.repeats === null ? 'bases.sources.news.off.asked' : 'bases.sources.news.off.more')}</p>
  if (state === 'arrive')
    return (
      <dl className="divide-y divide-subtle">
        <Line name={t('bases.sources.news.notice')}>{noticeAt === null ? t('bases.sources.news.notice.none') : agoIn(language, now - Date.parse(noticeAt))}</Line>
        {renewsAt !== null && <Line name={t('bases.sources.news.ends')}>{t('bases.sources.news.renews', { day: nearDayIn(language, dayOf(Date.parse(renewsAt), base.timeZone)) })}</Line>}
        <Line name={t('bases.sources.news.without')}>{lookedAt === null ? repeatText(texts, source.repeats) : t('bases.sources.news.without.last', { repeats: repeatText(texts, source.repeats), at: at(lookedAt) })}</Line>
        <Line name={t('bases.sources.news.rights')}>
          {source.system.rights === 'base' ? t('bases.sources.news.rights.base') : rightsAt === null ? t('bases.sources.news.rights.same') : t('bases.sources.news.rights.last', { at: at(rightsAt) })}
        </Line>
        {notTaken.length > 0 && <Line name={t('bases.sources.news.notTaken')}>{new Intl.ListFormat(language, { type: 'unit' }).format(notTaken)}</Line>}
      </dl>
    )
  if (why === 'no_notices')
    return (
      <p>
        {t('bases.sources.news.list')} {look}
      </p>
    )
  const isAsked = state === 'asked'
  return (
    <>
      <p>
        {trouble ?? t('bases.sources.news.asked.more', { system })} {t(isAsked ? 'bases.sources.news.until' : 'bases.sources.news.so', { minutes: LOOK_MINUTES })} {look}
      </p>
      {(why === 'not_reached' || why === 'no_address') && address !== null && (
        <dl className="divide-y divide-subtle">
          <Line name={t('bases.sources.news.open')}>
            <code className="font-mono" translate="no">
              {/* where the address in the settings is wrong, only its end is right */}
              <Breaks text={why === 'no_address' ? new URL(address).pathname : address} />
            </code>
          </Line>
          <Line name={t('bases.sources.news.from')}>{t('bases.sources.news.from.more', { system: senderOf(source.kind) })}</Line>
          {notTaken.length > 0 && <Line name={t('bases.sources.news.notTaken')}>{new Intl.ListFormat(language, { type: 'unit' }).format(notTaken)}</Line>}
        </dl>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          // the keyboard stays on it until the system has answered
          aria-disabled={isAsked || act.isBusy || undefined}
          aria-label={t('bases.sources.news.again.of', { source: visible(source.title) })}
          className="aria-disabled:cursor-default aria-disabled:opacity-50"
          onClick={() => {
            if (isAsked || act.isBusy) return
            void act.run(() => client('knowledge_bases.ask_for_notices', { params: { area: area.id, base: base.id, source: source.id } }), {
              isDone: ({ sources }) => sources.some((one) => one.id === source.id && one.news !== null && (one.news.state !== 'looks' || one.news.since !== news.since)),
              said: t('bases.sources.news.again.said', { system }),
              // the button goes as soon as notices arrive, so the keyboard goes to what stands above it
              onDone: () => document.getElementById(`news-${source.id}`)?.focus(),
            })
          }}
        >
          {t('bases.sources.news.again')}
        </Button>
        <ButtonLink href={guideAddress(GUIDE)} target="_blank" rel="noreferrer">
          {t('bases.sources.news.guide')}
        </ButtonLink>
      </div>
      {act.trouble}
    </>
  )
}

/** Only what has brought something: the readings that found nothing stand below, with all others. */
function CameInList({ area, base, source, limit, level: Heading }: OfNews & { limit: number; level: 'h3' | 'h5' }) {
  const texts = useTexts()
  const { t, language } = texts
  const now = useNow()
  const id = useId()
  const known = useAnswer('knowledge_bases.source_news', { params: { area: area.id, base: base.id, source: source.id }, query: { limit } }, { every: source.open ? 5_000 : 30_000 })
  useAskAgain(source.last?.number ?? 0, known.refresh)
  const { news = [] } = known.data ?? {}
  return (
    <section aria-labelledby={Heading === 'h5' ? `${id} news-${source.id}` : id}>
      <Heading id={id} className="mt-1 mb-2 font-semibold">
        {t('bases.sources.news.came')}
      </Heading>
      <KnownPart known={known} isSecond>
        {known.data && news.length === 0 && <p className="text-secondary">{t('bases.sources.news.came.none')}</p>}
        {news.length > 0 && (
          <Table label={t('bases.sources.news.came.of', { source: visible(source.title) })} look="short" isInCard columns={[{ id: 'when', name: t('bases.sources.news.when'), className: '@md:w-28' }, { id: 'what', name: t('bases.sources.news.what') }, { id: 'until', name: t('bases.sources.news.found'), className: '@md:w-36' }]}>
            {news.map((one) => {
              const [first, ...more] = whatCameIn(texts, one)
              return (
                <Row key={one.number} data-came-in={String(one.number)}>
                  <RowName>{whenIn(language, one.endedAt ?? one.begunAt, now, base.timeZone)}</RowName>
                  <Cell of="what" className="wrap-anywhere">
                    <bdi>{first}</bdi>
                    {more.map((line) => (
                      <span key={line} className="block text-secondary">
                        {line}
                      </span>
                    ))}
                    {/* the report below speaks of the last reading only, and the next one can come a moment later and find nothing */}
                    {one.change !== null && one.change > 1 && (
                      <Link to={basePath(area.id, base.id, 'versions', { from: one.change - 1, to: one.change })} className="block underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                        {t('bases.sources.news.different', { version: one.change })}
                      </Link>
                    )}
                  </Cell>
                  <Cell of="until" className="font-medium">
                    {untilFound(language, one) ?? <span className="font-normal text-secondary">{t('bases.sources.news.found.unknown')}</span>}
                  </Cell>
                </Row>
              )
            })}
          </Table>
        )}
      </KnownPart>
    </section>
  )
}
