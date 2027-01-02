/** What came of a text (SAF-2): the text as a model reads it, and a line for each thing that was found in it. */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ContentPlace } from '@nexgile/agent-spec/content'
import type { StudioTriedText } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { JudgedFinds } from './JudgedFinds'
import { Card, SMALL_BUTTON } from './parts'
import { SeverityMark } from './SeverityMark'
import { endWords, foundLines, gapLines, readsTitle, signWords, type Tone, toneOfKind } from './try-words'
import type { Answered } from './use-try'

const TONES: Readonly<Record<Tone, string>> = { good: 'bg-success-tint text-success', quiet: 'bg-fill-selected text-secondary', attention: 'bg-info-tint text-info', stop: 'bg-destructive-tint text-destructive' }
export const Mark = ({ tone, children }: { tone: Tone; children: string }) => <span className={`inline-block rounded-xl px-2 py-0.5 text-label-sm font-medium wrap-break-word ${TONES[tone]}`} data-tone={tone}>{children}</span>

const BOX = 'min-w-0 rounded-md border border-border bg-background px-3 py-2 text-label whitespace-pre-wrap wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent'
/** A long text has more signs than a browser draws at once. */
const PARTS = 1_000

/** `isOld`: the text or a choice is another one by now. */
export function ReadsCard({ of, place, isOld }: { of: Answered | null; place: ContentPlace; isOld: boolean }) {
  const { t } = useTranslation()
  const title = readsTitle(t, of?.asked.place ?? place)
  const tried = of?.answer.tried
  const ends = tried ? endWords(t, tried, of.asked.place) : []
  return (
    <Card title={title} name="reads" aside={tried && <span className="text-label-sm text-secondary tabular-nums" data-rules-took={tried.tookMs}>{t('studio.contentRules.try.took', { number: formatNumber(Math.round(tried.tookMs)) })}</span>}>
      {!tried && <p className="text-label-sm text-secondary" data-rules-nothing-tried="">{t('studio.contentRules.try.reads.nothing')}</p>}
      {tried && isOld && <p className="text-label-sm text-secondary" data-rules-is-old="">{t('studio.contentRules.try.old')}</p>}
      {of?.in && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-rules-looked-in={of.in.area}>{t('studio.contentRules.try.inRuntime', { name: of.in.name, area: of.in.area })}</p>}
      {ends.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-1">
          {ends.map(({ key, text, tone }) => <li key={key} className={`text-label-sm font-medium ${tone === 'stop' ? 'text-destructive' : ''}`} data-rules-end={key}>{text}</li>)}
        </ul>
      )}
      {tried?.fit?.agent === 'none' && tried.verdict !== 'refuse' && <p className="text-label-sm font-medium" data-rules-end="fit">{t('studio.contentRules.fit.notRead')}</p>}
      {tried && tried.verdict !== 'refuse' && <Reads key={of.asked.text} reads={tried.reads} title={title} />}
      {tried && of.asked.place === 'to_system' && tried.verdict !== 'refuse' && <p className="text-label-sm text-secondary">{t('studio.contentRules.try.reads.goesOut')}</p>}
    </Card>
  )
}

/** The text with signs in the place of what is hidden. */
export function Reads({ reads, title }: { reads: StudioTriedText['reads']; title: string }) {
  const { t } = useTranslation()
  const [shown, setShown] = useMoreLines(PARTS)
  const isLong = reads.length > shown || reads.reduce((sum, part) => sum + (typeof part === 'string' ? part.length : 0), 0) > 2_000
  return (
    <>
      <div dir="auto" className={`${BOX} min-h-24 ${isLong ? 'max-h-[28rem] overflow-y-auto' : ''}`} {...(isLong && { role: 'region', 'aria-label': title, tabIndex: 0 })} data-rules-reads={reads.length}>
        {/* a sign that begins on the next line would look like the beginning of a sentence */}
        {reads.slice(0, shown).map((part, at) => (typeof part === 'string' ? part : (
          <bdi key={at} className={`mx-0.5 inline-block rounded-full px-1.5 text-label-sm font-medium ${TONES[toneOfKind(part.kind)]}`} data-rules-sign={`${part.kind} ${part.number}`}>{signWords(t, part)}</bdi>
        )))}
      </div>
      {reads.length > shown && <SecondaryButton onClick={() => setShown((now) => now + 5 * PARTS)} className={`${SMALL_BUTTON} self-start`} data-rules-reads-more="">{t('studio.contentRules.try.reads.more')}</SecondaryButton>}
    </>
  )
}

export function FoundCard({ of, place, children }: { of: Answered | null; place: ContentPlace; children?: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const tried = of?.answer.tried
  const lines = tried ? foundLines(t, tried, of.asked.place) : []
  const gaps = tried ? gapLines(t, tried) : []
  return (
    <Card title={t('studio.contentRules.try.found.title')} name="found" isResult={tried !== undefined}>
      {!tried && <p className="text-label-sm text-secondary">{t(place === 'to_system' ? 'studio.contentRules.try.found.laterOut' : 'studio.contentRules.try.found.later')}</p>}
      {of?.answer.rules === null && <p className="text-label-sm text-secondary" data-rules-no-version="">{t('studio.contentRules.try.found.noRules')}</p>}
      {tried && lines.length === 0 && !tried.judged && <p className="text-label-sm" data-rules-found-nothing="">{t(gaps.length > 0 ? 'studio.contentRules.try.found.noneOfRest' : tried.fit && tried.fit.agent !== 'all' ? 'studio.contentRules.fit.noneFound' : 'studio.contentRules.try.found.none')}</p>}
      {lines.length > 0 && (
        <div className="max-h-[32rem] min-w-0 overflow-y-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent" role="group" aria-label={t('studio.contentRules.try.found.title')} tabIndex={0}>
          <table className="w-full border-collapse text-start text-label-sm" data-rules-found={lines.length}>
            <thead className="sticky top-0 bg-raised">
              <tr className="text-secondary">{(['rule', 'where', 'result'] as const).map((column) => <th key={column} scope="col" className="py-2 pe-3 text-start font-normal">{t(`studio.contentRules.try.found.column.${column}`)}</th>)}</tr>
            </thead>
            <tbody>
              {lines.map(({ key, rule, words, more, severity, result, tone }) => (
                <tr key={key} className="border-t border-border align-top" data-rules-find="">
                  <th scope="row" dir="auto" className="min-w-0 py-2.5 pe-3 text-start font-normal wrap-anywhere">{rule}{severity && <span className="mt-1 block"><SeverityMark severity={severity} /></span>}</th>
                  <td className="min-w-0 py-2.5 pe-3 wrap-anywhere">
                    {words !== null && <span dir="auto" className="block">{t('studio.contentRules.try.found.quote', { words })}</span>}
                    {more.map((line) => <span key={line} dir="auto" className="block text-secondary">{line}</span>)}
                  </td>
                  <td className="py-2.5"><Mark tone={tone}>{result}</Mark></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {tried && tried.more > 0 && <p className="text-label-sm" data-rules-found-more={tried.more}>{t('studio.contentRules.try.found.more', { count: tried.more, number: formatNumber(tried.more) })}</p>}
      {tried?.judged && (
        <section aria-labelledby={`${id}-judged`} className="flex min-w-0 flex-col gap-2 border-t border-border pt-3 first:border-0" data-rules-judged="">
          <h3 id={`${id}-judged`} className="text-label-sm font-medium">{t('studio.contentRules.judged.title')}</h3>
          <JudgedFinds judged={tried.judged} />
        </section>
      )}
      {gaps.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1 border-t border-border pt-3 text-label-sm" data-rules-gaps={gaps.length}>
          <p id={id} className="font-medium">{t('studio.contentRules.try.gap.title')}</p>
          <ul aria-labelledby={id} className="flex min-w-0 list-disc flex-col gap-1 ps-4 text-secondary">{gaps.map(({ key, text }) => <li key={key} dir="auto" className="wrap-anywhere" data-rules-gap={key}>{text}</li>)}</ul>
        </div>
      )}
      {children}
    </Card>
  )
}
