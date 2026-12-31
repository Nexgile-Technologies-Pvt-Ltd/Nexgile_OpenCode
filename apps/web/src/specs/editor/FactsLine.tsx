/**
 * What there is to know of a page besides its text, as one line under its name (PGE-5): "Live in 2 of 5 countries · In Release 3 ·
 * Olivia looks after it · 12 places in the code". A press opens the same facts with their links and their buttons, and closes them
 * again. It is no form: nothing in the line itself is changed.
 *
 * The line has its height while the facts are read, so that the text does not move down when they come. A page of which there is
 * nothing to say has no line.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'

export interface Fact {
  id: string
  /** What the line says. */
  words: string
  /** Whoever reads the text has to know it. */
  isWarning?: boolean
  /** What it is about, and all of it with its links, once the line is open. */
  label: string
  details: ReactNode
}

/** EAS-1: the same facts, all open, in the panel beside the text, so that the page begins with its text. */
export function FactsBeside({ title, facts, isReading = false }: { title: string; facts: ReadonlyArray<Fact | false | null | undefined>; isReading?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const shown = facts.filter((fact): fact is Fact => Boolean(fact))
  if (shown.length === 0 && !isReading) return null
  return (
    <section className="side-section" aria-labelledby={id} aria-busy={isReading} data-facts-beside={shown.length}>
      <h2 id={id}>{title}</h2>
      {shown.length === 0 ? <p className="text-muted-foreground">{t('specs.frame.facts.reading')}</p> : (
        <dl className="side-facts" data-facts="">
          {shown.map((fact) => (
            <div key={fact.id} data-fact-details={fact.id}>
              <dt>{fact.label}</dt>
              <dd>{fact.details}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}

export function FactsLine({ facts, isReading = false }: { facts: ReadonlyArray<Fact | false | null | undefined>; isReading?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const shown = facts.filter((fact): fact is Fact => Boolean(fact))
  if (isReading && !isOpen) return <div className="facts-line" data-facts-line="reading"><span className="facts-wait">{t('specs.frame.facts.reading')}</span></div>
  if (shown.length === 0) return null
  return (
    <div className="facts-line" data-facts-line={isOpen ? 'open' : 'closed'}>
      <button type="button" aria-expanded={isOpen} aria-controls={isOpen ? `${id}-facts` : undefined} onClick={() => setOpen(!isOpen)} data-facts-open="">
        <span className="facts-words">
          {shown.map(({ id: fact, words, isWarning }) => <span key={fact} title={words} data-fact={fact} data-tone={isWarning ? 'warning' : undefined}>{words}</span>)}
        </span>
        <ChevronRight aria-hidden="true" />
      </button>
      {isOpen && (
        <dl id={`${id}-facts`} data-facts="">
          {shown.map((fact) => (
            <div key={fact.id} data-fact-details={fact.id}>
              <dt>{fact.label}</dt>
              <dd>{fact.details}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
