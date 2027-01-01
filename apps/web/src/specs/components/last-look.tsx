/**
 * Before something goes for good in which several people work: with it goes what the others put in, and nobody can bring it back. The
 * page behind the dialog can be older than what is stored, and the number in the dialog's sentence too. So the press reads it once more.
 * When something was put in or changed since the person read what goes, nothing is deleted: the dialog says what is other now, and the
 * next press is about that. What nobody touched goes with one press.
 *
 * Not for what comes back (the list of deleted documents) or keeps its history: there the way back is the help.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { dropSecondClick } from '../../settings/components/second-click'
import { otherwise, type Inside, type Part } from '../inside'
import { ChangedInside, unlessGone } from '../specs-errors'

const PART_KEYS: Readonly<Record<Part, string>> = {
  answers: 'specs.meanwhile.part.answers',
  cases: 'specs.meanwhile.part.cases',
  comments: 'specs.meanwhile.part.comments',
  decisions: 'specs.meanwhile.part.decisions',
  demands: 'specs.meanwhile.part.demands',
  exceptions: 'specs.meanwhile.part.exceptions',
  files: 'specs.meanwhile.part.files',
  links: 'specs.meanwhile.part.links',
  notes: 'specs.meanwhile.part.notes',
  pictures: 'specs.meanwhile.part.pictures',
  projects: 'specs.meanwhile.part.projects',
  questions: 'specs.meanwhile.part.questions',
  results: 'specs.meanwhile.part.results',
  rows: 'specs.meanwhile.part.rows',
  rules: 'specs.meanwhile.part.rules',
  runs: 'specs.meanwhile.part.runs',
  screens: 'specs.meanwhile.part.screens',
  states: 'specs.meanwhile.part.states',
  steps: 'specs.meanwhile.part.steps',
  tries: 'specs.meanwhile.part.tries',
  versions: 'specs.meanwhile.part.versions',
}

/** A program that goes on writing into it cannot keep a person from deleting it: told this often, they know. */
const TOLD_AT_MOST = 2

/** What is other in it than when the dialog opened. */
export function OtherInside({ before, now }: { before: Inside; now: Inside }) {
  const { t, i18n } = useTranslation()
  const parts = otherwise(before, now)
  if (parts === null) return null
  const number = (n = 0) => formatNumber(n, { locale: i18n.language || 'en' })
  return (
    <div data-other-inside={parts.join(' ')}>
      <Notice tone="info">
        {parts.length === 0 ? (
          <p>{t('specs.meanwhile.inside')}</p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {parts.map((part) => <li key={part}>{t('specs.meanwhile.insideNow', { what: t(PART_KEYS[part]), now: number(now.parts[part]), before: number(before.parts[part]) })}</li>)}
          </ul>
        )}
      </Notice>
    </div>
  )
}

export interface LastLook<Row> {
  /** What the sentence of the dialog counts. */
  seen: Row
  /** Belongs before the request that deletes: throws when something is other. */
  look(): Promise<void>
  /** What changed; null while nothing did. */
  since: ReactNode
}

/** `row`: what goes, as the page shows it when the dialog opens. `read`: the same as it is stored now; null when it is gone. */
export function useLastLook<Row>(row: Row, read: () => Promise<Row | null>, inside: (row: Row) => Inside): LastLook<Row> {
  const [opened] = useState(row)
  const [seen, setSeen] = useState(row)
  const told = useRef(0)
  const look = async () => {
    if (told.current >= TOLD_AT_MOST) return
    const now = await unlessGone(read())
    if (now === null || otherwise(inside(seen), inside(now)) === null) return
    told.current += 1
    setSeen(now)
    // the second half of a double click is no answer to what they are told
    dropSecondClick(window)
    throw new ChangedInside()
  }
  return { seen, look, since: seen === opened ? null : <OtherInside before={inside(opened)} now={inside(seen)} /> }
}
