/** What somebody should look at in all approved facts (KNW-5): each line says how many there are, opens the first of them, and leads to where it is repaired. */
import { type ReactNode, useEffect, useId } from 'react'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Failed, Waiting } from '../../ui/Page.tsx'
import { factsPath } from '../address.ts'
import { calledIn, kindName, linkWords } from '../facts.ts'
import type { Answer } from '../../api/client.ts'
import { Sentence } from './fact-parts.tsx'
import { NextPair } from './SameNames.tsx'
import type { OfWhole } from './WholeFacts.tsx'

type Looks = Answer<'knowledge_facts.whole_looks'>
const SUBJECTS = ['pairs', 'alone', 'contradictions', 'single'] as const
type Subject = (typeof SUBJECTS)[number]
/** The Runtime counts names no further. */
const MOST_PAIRS = 1_000
/** Facts in this state are in this list of a document. */
const STATES = { waits: '', gone: 'gone', refused: 'refused' } as const

const countOf = (looks: Looks, subject: Subject): number => (subject === 'pairs' ? looks.pairs : subject === 'single' ? looks.single.length : looks[subject].count)

export function WorthALook({ decided, onDecided, children, ...of }: OfWhole & { /** As the picture gets it. */ decided: number; onDecided(): void; children: ReactNode }) {
  const { area, base, view, go } = of
  const { t, language } = useTexts()
  const id = useId()
  const known = useAnswer('knowledge_facts.whole_looks', { params: { area: area.id, base: base.id } }, { every: 120_000 })
  const { data, refresh } = known
  const [open, setOpen] = useOpened<Subject | null>('worth a look', null)
  // what is repaired on this page, or in another window, leaves the list
  useEffect(() => void ((open !== null || decided > 0) && refresh()), [open, decided])
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  const show = (thing: string): void => go({ view: 'whole', thing })
  return (
    <section aria-labelledby={id} data-looks="" className="space-y-3 rounded-lg border bg-paper p-4 text-label">
      <h2 id={id} className="font-semibold">
        {t('bases.whole.looks')}
      </h2>
      {!data && (known.error ? <Failed {...known} /> : <Waiting isLost={known.isLost} />)}
      {data && (
        <ul className="divide-y divide-subtle">
          {SUBJECTS.map((subject) => {
            const count = countOf(data, subject)
            // whoever has joined the last two can still take it back
            const isOpen = open === subject && (count > 0 || subject === 'pairs')
            return (
              <li key={subject} data-look={subject} className="py-2 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-3">
                  <span className="min-w-0 wrap-anywhere">{t(`bases.whole.looks.${subject}`)}</span>
                  <span className="flex shrink-0 items-center gap-3">
                    <span className="tabular-nums">{subject === 'pairs' && count >= MOST_PAIRS ? t('bases.whole.looks.orMore', { number: number(MOST_PAIRS) }) : number(count)}</span>
                    {(count > 0 || isOpen) && (
                      <Button aria-expanded={isOpen} aria-label={t(isOpen ? 'bases.whole.looks.close.about' : subject === 'pairs' && view.may.decide ? 'bases.whole.looks.join.about' : 'bases.whole.looks.open.about', { what: t(`bases.whole.looks.${subject}`) })} onClick={() => setOpen(isOpen ? null : subject)}>
                        {t(isOpen ? 'bases.whole.looks.close' : subject === 'pairs' && view.may.decide ? 'bases.whole.looks.join' : 'bases.whole.looks.open')}
                      </Button>
                    )}
                  </span>
                </div>
                {isOpen && (
                  <div className="mt-3">
                    {subject === 'pairs' ? <Pairs {...of} onPress={show} onDecided={() => (onDecided(), void refresh())} /> : <Found {...of} looks={data} subject={subject} onPress={show} />}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {data?.isPart && <p className="text-secondary">{t('bases.whole.part')}</p>}
      <div className="border-t border-subtle pt-3">{children}</div>
    </section>
  )
}

function Pairs({ area, base, view, onPress, onDecided }: OfWhole & { onPress(thing: string): void; onDecided(): void }) {
  const { t } = useTexts()
  if (view.may.decide) return <NextPair area={area.id} base={base} view={view} onPress={onPress} onDecided={onDecided} />
  return (
    <Link to={factsPath(area.id, base.id, 'names')} className="underline underline-offset-2">
      {t('bases.facts.same.all')}
    </Link>
  )
}

/** The first ones, each with the way to where somebody can put it right. */
function Found({ area, base, view, looks, subject, onPress }: OfWhole & { looks: Looks; subject: Exclude<Subject, 'pairs'>; onPress(thing: string): void }) {
  const { t, language } = useTexts()
  const { alone, contradictions, single } = looks
  const around = (thing: string): string => factsPath(area.id, base.id, '', { thing })
  const left = countOf(looks, subject) - (subject === 'single' ? single.length : looks[subject].first.length)
  const name = (thing: { id: string; kind: string; name: string }): ReactNode => (
    <button type="button" onClick={() => onPress(thing.id)} className="inline max-w-full text-start font-medium underline decoration-control underline-offset-2 wrap-anywhere hover:decoration-current pointer-coarse:min-h-11">
      <bdi>{calledIn(view, thing)}</bdi>
    </button>
  )
  return (
    <>
      <p className="mb-2 text-secondary">{t(`bases.whole.looks.${subject}.about`)}</p>
      <ul className="max-h-96 space-y-3 overflow-y-auto">
        {subject === 'contradictions' &&
          contradictions.first.map(({ thing, link, side, others }) => (
            <li key={`${thing.id} ${link} ${side}`} className="space-y-1 wrap-anywhere">
              <p id={`look-${thing.id}-${link}-${side}`}>
                {name(thing)}{' '}
                <span className="text-secondary">{t('bases.whole.looks.contradictions.one', { link: linkWords(view, link, side === 'to'), count: others, number: new Intl.NumberFormat(language).format(others) })}</span>
              </p>
              <LinkButton to={around(thing.id)} aria-describedby={`look-${thing.id}-${link}-${side}`}>{t('bases.whole.itsFacts')}</LinkButton>
            </li>
          ))}
        {subject === 'alone' &&
          alone.first.map(({ thing, why, fact, document }) => (
            <li key={thing.id} className="space-y-1 wrap-anywhere">
              <p id={`look-${thing.id}`}>
                <bdi className="font-medium">{calledIn(view, thing)}</bdi> <span className="text-secondary">{t(`bases.whole.looks.alone.${why}`)}</span>
              </p>
              <p className="text-secondary">
                <Sentence map={view} fact={fact} />
              </p>
              <LinkButton to={factsPath(area.id, base.id, 'waiting', { document, state: STATES[why] })} aria-describedby={`look-${thing.id}`}>{t(why === 'waits' && view.may.decide ? 'bases.whole.looks.alone.decide' : 'bases.facts.ofDocument')}</LinkButton>
            </li>
          ))}
        {subject === 'single' &&
          single.map(({ kind, thing }) => (
            <li key={kind} className="wrap-anywhere">
              <span className="text-secondary">{kindName(view, kind)}:</span> {name(thing)}
            </li>
          ))}
      </ul>
      {left > 0 && <p className="mt-2 text-secondary">{t('bases.whole.looks.more', { count: left, number: new Intl.NumberFormat(language).format(left) })}</p>}
      {subject === 'single' && (
        <LinkButton className="mt-3" to={factsPath(area.id, base.id, 'kinds')}>
          {t('bases.facts.kinds')}
        </LinkButton>
      )}
    </>
  )
}
