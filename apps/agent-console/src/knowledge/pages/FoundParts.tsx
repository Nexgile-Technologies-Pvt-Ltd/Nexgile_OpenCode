/** What a search in a knowledge base has found (KBS-5): each part with its score and why it is there, and what an agent does not get. Whoever changes the documents says what is right. */
import { useId, useState, type ReactNode } from 'react'
import { OutsideText } from '../../inbox/pages/Values.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { changedDayIn, dateIn, dayIn } from '../../ui/time.ts'
import { useMoves } from '../../ui/use-moves.ts'
import { documentPath } from '../address.ts'
import { weightText } from '../age.ts'
import { nameOfIndex } from '../name-of-index.ts'
import { type Answered, BY_TONES, countBy, type Found, isInOwnOrder, lacksOf, msText, scoreText, type Sent, whyText } from '../testing.ts'
import { type OneBase, quotedList, standsOutside } from '../words.ts'
import { placeText } from '../place-text.ts'
import { NotAsked } from './NotAsked.tsx'
import { Refused } from './Refused.tsx'

interface FoundProps {
  area: AreaOfMe
  base: OneBase
  sent: Sent
  found: Answered
  onMarked(next: (now: Answered) => Answered): void
}

export function FoundParts(props: FoundProps) {
  const { area, base, sent, found, onMarked } = props
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const { parts, under, underCount, alike, ms, mayNot, isHeld, draft, more, waiting, outside } = found
  const lacks = lacksOf(found)
  const { id: ofBase, inUse, timeZone } = base
  const list = (of: readonly Found[], from: number) => (
    <PartList>
      {of.map((part, at) => (
        <PartCard
          key={keyOf(part)}
          area={area.id}
          base={{ id: ofBase, inUse, timeZone, mayMark: base.may.change && !standsOutside(base) }}
          question={sent.question}
          version={found.version}
          part={part}
          place={from + at}
          onMarked={(is, known) => {
            const marked = (one: Found): Found => (keyOf(one) === keyOf(part) ? { ...one, is } : one)
            onMarked((now) => ({ ...now, known, parts: now.parts.map(marked), under: now.under.map(marked), alike: now.alike.map(marked) }))
          }}
        />
      ))}
    </PartList>
  )
  if (found.version === 0 && outside === null && !mayNot) return <Notice>{t('bases.documents.none')}</Notice>
  if (mayNot) return <Notice>{t('bases.test.mayNot')}</Notice>
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-2 flex flex-wrap items-center gap-2 text-label text-secondary">
        {parts.length === 0 ? t('bases.test.nothing') : t('bases.test.foundIn', { time: msText(texts, ms) })}
        {countBy(parts).map(({ by, count }) => (
          <Pill key={by} tone={BY_TONES[by]}>
            {t(`bases.test.by.${by}`, { count })}
          </Pill>
        ))}
        {outside ? <span className="min-w-0 wrap-anywhere">{t('bases.outside.in', { index: nameOfIndex(outside) })}</span> : found.version !== base.inUse && <span>{t('bases.test.inVersion', { version: found.version })}</span>}
      </h2>
      {isInOwnOrder(found) && <p className="mb-3 text-label text-secondary">{t('bases.test.order')}</p>}
      {isHeld && (
        <div className="mb-3">
          <Notice>{outside ? t('bases.test.heldOutside') : t('bases.test.held', { version: found.version })}</Notice>
        </div>
      )}
      <NotAsked sources={found.notAsked} />
      {found.onlyOwn.length > 0 && <p className="mb-3 text-label text-secondary">{t('bases.onlyOwn', { sources: quotedList(texts, found.onlyOwn) })}</p>}
      {waiting > 0 && <p className="mb-3 text-label font-medium">{t('bases.test.waiting', { count: waiting })}</p>}
      {lacks.length > 0 && (
        <ul className="mb-3 space-y-1 text-label font-medium">
          {lacks.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ul>
      )}
      {/* the Runtime says it to agents in the same words */}
      {outside && outside.said.length > 0 && (
        <ul lang="en" className="mb-3 list-disc space-y-1 ps-5 text-label wrap-anywhere">
          {outside.said.map((one) => (
            <li key={one}>{one}</li>
          ))}
        </ul>
      )}
      {draft !== null && (
        <details className="mb-3 rounded-lg border border-subtle bg-paper px-4 py-2 text-label">
          <summary className="cursor-pointer font-medium pointer-coarse:py-3">{t('bases.test.draft')}</summary>
          <p className="my-1 text-secondary">{t('bases.test.draft.more')}</p>
          <p dir="auto" className="break-words whitespace-pre-wrap">
            <OutsideText text={draft} />
          </p>
        </details>
      )}
      {parts.length === 0 ? <p className="text-label text-secondary">{t((found.least ?? 0) > 0 ? 'bases.test.nothing.more' : 'bases.test.nothing.other')}</p> : list(parts, 1)}
      {more && <p className="mt-3 text-label text-secondary">{t('bases.test.more', { count: parts.length })}</p>}
      {underCount > 0 && (
        <Also text={t('bases.test.under', { count: underCount, least: scoreText({ language }, found.least) })} label={t('bases.test.show', { count: underCount })}>
          {list(under, parts.length + 1)}
          {underCount > under.length && <p className="mt-2 text-label text-secondary">{t('bases.test.under.best', { count: under.length })}</p>}
        </Also>
      )}
      {alike.length > 0 && (
        <Also text={t('bases.test.alike', { count: alike.length })} label={t('bases.test.show', { count: alike.length })}>
          {list(alike, parts.length + under.length + 1)}
        </Also>
      )}
    </section>
  )
}

/** The best one first. A part that gets another place moves there, so that somebody sees what the slider does. */
export function PartList({ children }: { children: ReactNode }) {
  return (
    <ol ref={useMoves<HTMLOListElement>('[data-part]')} className="space-y-3">
      {children}
    </ol>
  )
}

/** What no agent gets, for whoever asks for it. */
export function Also({ text, label, children }: { text: string; label: string; children: ReactNode }) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(false)
  return (
    <div className="mt-3">
      <p className="text-label text-secondary">
        {text}{' '}
        <button type="button" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)} className="min-h-6 font-semibold text-accent underline-offset-2 hover:underline pointer-coarse:min-h-11">
          {isOpen ? t('bases.test.hide') : label}
        </button>
      </p>
      {isOpen && <div className="mt-2">{children}</div>}
    </div>
  )
}

interface PartProps {
  area: string
  base: {
    id: string
    /** The version that answers now. */
    inUse: number
    timeZone: string
    /** This person says which part answers a question. */
    mayMark: boolean
  }
  /** Of several bases that were searched as one: those in which this text stands. */
  bases?: readonly string[]
  question: string
  /** The one that was searched. 0: an index of the company, which has none. */
  version: number
  part: Found
  /** Its number in the list. */
  place: number
  /** `known`: the known question that has the mark now. */
  onMarked(is: Found['is'], known: string | null): void
}

const keyOf = ({ document, number }: Pick<Found, 'document' | 'number'>): string => `${number} ${document.name}`
/** A longer text shows its beginning first: a part can have 4,000 characters. */
const LONG_TEXT = 420

export function PartCard({ area, base, bases = [], question, version, part, place, onMarked }: PartProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { document, text, by, score, alsoIn, aged } = part
  const [isWhole, setWhole] = useState(false)
  const isLong = text.length > LONG_TEXT
  const id = useId()
  // an index has no versions, and says when a document was changed there
  const at = document.at === null ? null : document.version === 0 ? changedDayIn(language, document.at, base.timeZone) : dateIn(language, Date.parse(document.at), base.timeZone)
  return (
    <li data-part={keyOf(part)} aria-labelledby={id} className="rounded-lg border bg-paper px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <h3 id={id} className="min-w-0 text-label wrap-anywhere">
          <span className="font-semibold">
            {place}.{' '}
            <Link to={documentPath(area, base.id, { name: document.name, version: version === base.inUse || version === 0 ? null : version, ...(version !== 0 && { part: part.number }) })} className="underline-offset-2 hover:underline">
              <bdi>{visible(document.title)}</bdi>
            </Link>
          </span>{' '}
          {bases.length > 0 && (
            <>
              <Pill>{bases.map(visible).join(' · ')}</Pill>{' '}
            </>
          )}
          <span className="text-secondary">
            {/* the heading of a short document is its title, which stands in front */}
            {[part.place !== '' && part.place !== document.title && placeText(texts, part.place), version === 0 ? at !== null && t('documents.changed', { day: at }) : at === null ? t('bases.version.short', { version: document.version }) : t('bases.test.version', { version: document.version, day: at })].filter(Boolean).join(' · ')}
            {part.address !== null && /^https?:\/\//.test(part.address) && (
              <>
                {' · '}
                <a href={part.address} target="_blank" rel="noreferrer" aria-label={t('bases.test.original.of', { title: visible(document.title) })} className="underline underline-offset-2">
                  {t('bases.document.original')}
                </a>
              </>
            )}
          </span>
        </h3>
        <div className="shrink-0 text-end text-label">
          <Pill tone={BY_TONES[by]}>
            <span className="sr-only">{t('bases.test.score')} </span>
            {scoreText(texts, score)}
          </Pill>
          {aged && (
            <p data-weight={aged.weight.toFixed(2)} className="mt-1">
              <span className="sr-only">{t('bases.age.weight')} </span>
              <span className="block font-semibold whitespace-nowrap">{weightText(texts, aged.weight)}</span>
              <span className="block whitespace-nowrap text-secondary">{aged.day === null ? t('bases.age.noDay') : dayIn(language, aged.day)}</span>
            </p>
          )}
        </div>
      </div>
      <p dir="auto" className={`mt-1 text-label break-words whitespace-pre-wrap ${isLong && !isWhole ? 'line-clamp-4' : ''}`}>
        <OutsideText text={text} />
      </p>
      {isLong && (
        <button type="button" aria-expanded={isWhole} onClick={() => setWhole(!isWhole)} className="min-h-6 text-label font-medium underline underline-offset-2 pointer-coarse:min-h-11">
          {t(isWhole ? 'bases.test.less' : 'bases.test.whole')}
        </button>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 text-label text-secondary wrap-anywhere">
          {t('bases.test.why', { why: whyText(texts, part) })}
          {aged && <span className="block">{t('bases.age.why', { fits: scoreText(texts, aged.fits), weight: weightText(texts, aged.weight), score: scoreText(texts, score), place: aged.place })}</span>}
          {alsoIn.length > 0 && <span className="block">{t('bases.test.alsoIn', { documents: new Intl.ListFormat(language, { type: 'conjunction' }).format(alsoIn.map(visible)) })}</span>}
        </p>
        {base.mayMark && <Marks area={area} base={base.id} question={question} version={version} part={part} onMarked={onMarked} />}
      </div>
    </li>
  )
}

const MARKS = ['right', 'wrong'] as const
type Mark = (typeof MARKS)[number]

/** One press keeps the question with this part as its right one, and the same press again takes it back. */
function Marks({ area, base, question, version, part, onMarked }: Pick<PartProps, 'area' | 'question' | 'version' | 'part' | 'onMarked'> & { base: string }) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const [state, setState] = useState<'no' | 'sends' | ReturnType<typeof failureOf>>('no')
  const id = useId()
  const send = async (mark: Mark): Promise<void> => {
    if (state === 'sends') return
    const is = part.is === mark ? null : mark
    setState('sends')
    try {
      const { question: known } = await client('knowledge_bases.mark_part', { params: { area, base }, body: { question, document: part.document.name, version, part: part.number, is } })
      setState('no')
      onMarked(is, known?.id ?? null)
      voice.say(t(is === null ? 'bases.test.marked.no' : `bases.test.marked.${is}`))
    } catch (error) {
      setState(failureOf(error))
    }
  }
  const failure = typeof state === 'string' ? null : state
  return (
    <div className="flex flex-wrap items-center gap-2">
      {MARKS.map((mark) => (
        <Button key={mark} aria-pressed={part.is === mark} aria-describedby={failure ? id : undefined} onClick={() => void send(mark)} className={part.is === mark ? (mark === 'right' ? 'border-success! bg-success-tint!' : 'border-destructive! bg-destructive-tint!') : ''}>
          {part.is === mark && <span aria-hidden>✓</span>}
          {t(`bases.test.${mark}`)}
        </Button>
      ))}
      {failure && (
        <div id={id} role="alert" className="basis-full">
          {failure instanceof Lost ? <Notice kind="bad">{t('bases.test.marked.unsure')}</Notice> : <Refused failure={{ error: failure, isHeard: true }} />}
        </div>
      )}
    </div>
  )
}
