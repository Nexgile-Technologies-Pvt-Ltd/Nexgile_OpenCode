/**
 * The answer of an agent, sentence by sentence (SAF-5): behind each one the sources that say it, or that none does. Whoever is asked about the answer reads it here,
 * and opens at a sentence what stands in its source. Below it stands what was asked, and which of it is in the answer.
 */
import { Fragment, useId } from 'react'
import { type AskLine, askLinesOf, linesOf, type SentenceLine } from '@nexgile/agent-spec/claims'
import { InBrackets } from '@nexgile/ui/in-brackets'
import { onWeb, pageOfDocument } from '../../chat/source-place.ts'
import { Translated } from '../../inbox/in-language.tsx'
import type { Approval } from '../../inbox/words.ts'
import type { TextKey, Texts } from '../../i18n/index.ts'
import { sourceName } from '../../runs/source-name.ts'
import { useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Icon } from '../../ui/Icon.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { isAboutAsks, isAboutWork, isWorkWrong, lacksAnswers } from '../share.ts'
import { noSourceKey } from '../words.ts'
import { Pill } from '../../ui/Pill.tsx'

export type Checked = Approval['sentences'][number]
type Passage = SentenceLine['by'][number]

const MARK = 'mx-0.5 inline-flex max-w-full min-h-6 items-center gap-1 rounded-full px-2 align-baseline text-start text-label leading-tight font-medium whitespace-normal underline-offset-2 hover:underline pointer-coarse:min-h-11'
const LOOK = { held: 'bg-success-tint', none: 'bg-info-tint', unknown: 'bg-info-tint', nothing: '' } as const

/** Each source once, with everything of it that belongs to the sentence. */
function bySource(texts: Texts, by: readonly Passage[]): Array<{ name: string; passages: Passage[] }> {
  const all = new Map<string, Passage[]>()
  for (const one of by) {
    const name = visible(sourceName(texts, one))
    all.set(name, [...(all.get(name) ?? []), one])
  }
  return [...all].map(([name, passages]) => ({ name, passages }))
}

const SAID = {
  enough: 'sentences.became.enough', said: 'sentences.became.said', again: 'sentences.became.again', asks: 'sentences.became.asks', let_go: 'sentences.became.letGo', taken_out: 'sentences.became.takenOut', stopped: 'sentences.became.stopped',
} as const satisfies Record<Checked['became'], string>

/** The same, when it is about what the answer says of its own work. */
const OF_WORK = {
  enough: null, said: 'sentences.work.said', again: 'sentences.work.again', asks: 'sentences.work.asks', let_go: 'sentences.state.letGo', taken_out: 'sentences.work.takenOut', stopped: 'sentences.work.stopped',
} as const satisfies Record<Checked['became'], TextKey | null>

/** And when it is the text of an action, such as a mail. */
const OF_TEXT = {
  enough: null, said: 'sentences.text.said', again: 'sentences.text.again', asks: 'sentences.text.asks', let_go: 'sentences.text.letGo', taken_out: 'sentences.work.takenOut', stopped: 'sentences.text.stopped',
} as const satisfies Record<Checked['became'], TextKey | null>

/** When it is about what was asked. */
const OF_ASKS = {
  enough: null, said: 'sentences.asked.said', again: 'sentences.work.again', asks: 'sentences.work.asks', let_go: 'sentences.state.letGo', taken_out: 'sentences.asked.takenOut', stopped: 'sentences.work.stopped',
} as const satisfies Record<Checked['became'], TextKey | null>

/** Without the signs of its sources that an agent writes, such as `[source 2]`: behind each sentence stands which ones they are. */
const wordsOf = (text: string): string => visible(text.replace(/ ?\[source \d{1,6}\]/g, ''))

/** What became of the answer, with the share and its limit. */
function whatBecame(texts: Texts, view: Checked, isOver: boolean): string {
  const { t, language } = texts
  const percent = (part: number): string => new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { style: 'percent', maximumFractionDigits: 0 }).format(part)
  if (isAboutAsks(view) || lacksAnswers(view)) {
    const came = (view.action ? { ...OF_TEXT, taken_out: OF_ASKS.taken_out } : OF_ASKS)[isOver && view.became === 'asks' ? 'enough' : view.became]
    return [
      view.claims > 0 && !isAboutWork(view) && t('sentences.work.sourced', { percent: percent(view.percent / 100) }), view.deeds && view.deeds.said > 0 && t('sentences.work.share', { held: view.deeds.held, claims: view.deeds.said }),
      shareOfAsks(texts, view), came && t(came), view.without !== null && view.held < view.claims && t('sentences.state.without'),
    ].filter(Boolean).join(' ')
  }
  // everything that was asked is in it, so the rest is about its sentences
  const all = view.asks?.asked ? ` ${t(view.action ? 'sentences.asked.text.all' : 'sentences.asked.all')}` : ''
  return `${ofSentences(texts, view, isOver, percent)}${all}`
}

function shareOfAsks({ t }: Texts, { asks, action }: Pick<Checked, 'asks' | 'action'>): string {
  if (!asks) return t(action ? 'sentences.asked.text.nobody' : 'sentences.asked.nobody')
  if (asks.asked === 0) return t('sentences.asked.nothing')
  if (asks.answered >= asks.asked) return t(action ? 'sentences.asked.text.all' : 'sentences.asked.all')
  return t(action ? 'sentences.asked.text.some' : 'sentences.asked.some', { count: asks.asked, answered: asks.answered })
}

function ofSentences({ t }: Texts, view: Checked, isOver: boolean, percent: (part: number) => string): string {
  if (view.claims === 0) return t(view.became === 'taken_out' ? 'sentences.work.takenOut' : 'sentences.state.nothing')
  if (isAboutWork(view) || isWorkWrong(view)) {
    const of = view.deeds ?? view
    const came = (view.action ? OF_TEXT : OF_WORK)[isOver && view.became === 'asks' ? 'enough' : view.became]
    return [
      !isAboutWork(view) && t('sentences.work.sourced', { percent: percent(view.percent / 100) }), t('sentences.work.share', { held: of.held, claims: 'said' in of ? of.said : of.claims }), came && t(came),
      view.without !== null && view.held < view.claims && t('sentences.state.without'),
    ].filter(Boolean).join(' ')
  }
  const said = t(isOver && view.became === 'asks' ? 'sentences.became.asked' : SAID[view.became], { percent: percent(view.percent / 100), least: percent(Number(view.least)) })
  return view.without !== null && view.held < view.claims ? `${said} ${t('sentences.state.without')}` : said
}

export interface SentenceListProps {
  view: Checked
  /** Whoever was asked about it has answered, or nobody did in time. */
  isOver?: boolean
  /** Which one it is, where a page has several. */
  nth?: number
}

export function SentenceList({ view, isOver = false, nth = 0 }: SentenceListProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [open, setOpen] = useOpened<number | null>(`sentence of ${nth}`, null)
  const lines = linesOf(view)
  const isSourced = view.claims === 0 || (view.held / view.claims >= Number(view.least) - 1e-9 && !isWorkWrong(view))
  const isOfAsks = isAboutAsks(view) || (lacksAnswers(view) && isSourced)
  const isEnough = isSourced && !lacksAnswers(view)
  const asks = askLinesOf(view)
  return (
    <section aria-labelledby={id} className="rounded-lg border bg-paper px-4 py-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id={id} className="text-label-lg font-semibold">{t(isOfAsks ? (view.action ? 'sentences.asked.text.title' : 'sentences.asked.title') : view.action ? 'sentences.text.title' : isAboutWork(view) ? 'sentences.work.title' : 'sentences.title')}</h2>
        {isOfAsks
          ? view.asks && view.asks.asked > 0 && <Pill tone={isEnough ? 'good' : 'info'}>{t('sentences.of', { held: view.asks.answered, claims: view.asks.asked })}</Pill>
          : view.claims > 0 && <Pill tone={isEnough ? 'good' : 'info'}>{t('sentences.of', { held: view.held, claims: view.claims })}</Pill>}
      </div>
      <div className="space-y-4">
        {view.texts.map(({ field, text }) => {
          const own = view.sentences.flatMap((one, number) => (one.field === field ? [{ ...one, number }] : [])).sort((a, b) => a.start - b.start)
          let at = 0
          return (
            <div key={field}>
              {view.texts.length > 1 && field !== '' && <p className="mb-0.5 text-label font-medium break-words">{t('sentences.field', { field: visible(field) })}</p>}
              <div dir="auto" className="leading-7 break-words whitespace-pre-wrap">
                {own.map(({ number, start, end, is, deed }) => {
                  const before = text.slice(at, start)
                  at = end
                  const isOpen = open === number
                  return (
                    <Fragment key={number}>
                      {wordsOf(before)}
                      <span className={`rounded-sm box-decoration-clone ${LOOK[is]}`}>{wordsOf(text.slice(start, end))}</span>
                      {is !== 'nothing' && (
                        <button type="button" data-sentence={is} aria-expanded={isOpen} aria-controls={isOpen ? `${id}-${number}` : undefined} onClick={() => setOpen(isOpen ? null : number)} className={`${MARK} ${LOOK[is]}`}>
                          <span className="min-w-0 break-words"><InBrackets>{is === 'held' ? bySource(texts, lines[number]!.by).map(({ name }) => name).join(' · ') : t(noSourceKey({ is, deed }))}</InBrackets></span>
                          <Icon name="down" className={isOpen ? 'rotate-180' : ''} />
                        </button>
                      )}
                    </Fragment>
                  )
                })}
                {wordsOf(text.slice(at))}
              </div>
              <Translated text={text} />
              {open !== null && own.some(({ number }) => number === open) && <Behind id={`${id}-${open}`} line={lines[open]!} />}
            </div>
          )
        })}
      </div>
      {asks.length > 0 && <Asks asks={asks} />}
      <p className="mt-3 text-label text-secondary">{whatBecame(texts, view, isOver)}</p>
    </section>
  )
}

const TONES = { answered: 'good', put_off: 'none', left_out: 'info' } as const

/** What was asked, in the order of the letter: in its own words, as far as this reader reads them, and the sentence of the answer that deals with it. */
function Asks({ asks }: { asks: readonly AskLine[] }) {
  const id = useId()
  const { t } = useTexts()
  return (
    <div className="mt-4 border-t border-subtle pt-3">
      <h3 id={id} className="text-label font-semibold">{t('sentences.asked.list')}</h3>
      <ul aria-labelledby={id} className="mt-1 divide-y divide-subtle">
        {asks.map(({ quote, says, is, by }, index) => (
          <li key={index} data-ask={is} className="space-y-1 py-2 text-label">
            <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <bdi className="min-w-0 font-medium break-words">{visible(says || quote || '')}</bdi>
              <Pill tone={TONES[is]}>{t(`sentences.asked.is.${is}`)}</Pill>
            </p>
            {quote !== null && says !== '' && <blockquote dir="auto" className="border-s-4 border-control ps-3 break-words whitespace-pre-wrap text-secondary">{visible(quote)}</blockquote>}
            {by.length > 0 && <p dir="auto" className="break-words">{t('sentences.asked.answeredBy', { text: wordsOf(by.join(' ')) })}</p>}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** What stands in the sources of one sentence, and what they say instead when it has none. */
function Behind({ id, line: { is, deed, missing, says, by } }: { id: string; line: SentenceLine }) {
  const texts = useTexts()
  const { t, language } = texts
  const sources = bySource(texts, by)
  return (
    <div id={id} role="group" aria-label={t(deed ? 'sentences.work.about' : is === 'held' ? 'sentences.passages' : 'sentences.about')} className="mt-2 space-y-3 rounded-lg border border-subtle bg-sunken px-3 py-2 text-label">
      {missing.length > 0 && <p className="break-words">{t(deed ? 'sentences.work.missing' : 'sentences.missing', { missing: new Intl.ListFormat(language, { type: 'conjunction' }).format(missing.map(visible)) })}</p>}
      {is !== 'held' && says !== '' && <p className="break-words">{t(deed ? 'sentences.work.says' : 'sentences.says', { says: visible(says) })}</p>}
      {sources.length === 0 && missing.length === 0 && says === '' && <p className="text-secondary">{t(deed ? 'sentences.work.nothingAbout' : 'sentences.nothingAbout')}</p>}
      {sources.map(({ name, passages }, at) => (
        <div key={name}>
          <p id={`${id}-${at}`} className="font-medium break-words">{name}</p>
          {passages.map(({ quote }, index) => (quote === null ? <p key={index} className="text-secondary">{t('sentences.notShown')}</p> : <blockquote key={index} dir="auto" className="mt-1 border-s-4 border-control ps-3 break-words whitespace-pre-wrap">{visible(quote)}</blockquote>))}
          <OpensAt address={passages[0]!.document?.address ?? null} of={`${id}-${at}`} />
        </div>
      ))}
    </div>
  )
}

/** The whole document: in the Console for one of a knowledge base, else where it is kept. */
function OpensAt({ address, of }: { address: string | null; of: string }) {
  const { t } = useTexts()
  const page = pageOfDocument(address)
  const web = page === null && address !== null ? onWeb(address) : null
  if (page !== null) return <p className="mt-1"><Link to={page} aria-describedby={of} className="underline underline-offset-2">{t('sentences.open')}</Link></p>
  return web && <p className="mt-1"><a href={web.href} target="_blank" rel="noopener noreferrer" aria-describedby={of} className="underline underline-offset-2">{t('sentences.openAt', { host: web.host })}</a></p>
}
