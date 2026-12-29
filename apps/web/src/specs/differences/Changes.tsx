/**
 * DFT-4: what the agent suggests after the answer that a text is wrong, or beside the bug for the code: the documents with their suggestions, each a link to the first one
 * that waits; what it left as it is, with its reason; and what it would change in tests, which a person takes over one at a time. Where it
 * could not suggest anything, the documents are there for a person, with why and "Try again".
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, LoaderCircle, TriangleAlert } from 'lucide-react'
import type { Difference, DifferenceChanges, DifferenceDocument } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { documentPath } from '../agent/chat/answer-changes'
import { JobTrouble } from '../agent/JobTrouble'
import { ShellLink } from '../components/parts'
import { SPECS_HEADING, SPECS_LINK } from '../components/specs-styles'
import { suggestionHref, testCasePath } from '../paths'
import { documentWords, partWords, problemKey, standOf } from './follows'

type T = (key: string, values?: Record<string, unknown>) => string
interface Place {
  orgSlug: string
  projectKey: string
}

export interface ChangesProps {
  projectId: string
  difference: Difference & { changes: DifferenceChanges }
  place: Place
  /** What is being done now: nothing else can be pressed meanwhile. */
  doing: string | null
  /** Starts the suggestions again. */
  onAgain(): Promise<boolean>
  onTakeTest(testId: string): Promise<boolean>
}

const PRESS = 'min-h-9 min-w-0 max-w-full text-center text-label-sm wrap-anywhere max-sm:min-h-11 pointer-coarse:min-h-11'
const LIST = 'flex min-w-0 flex-col gap-1.5'

export function Changes({ projectId, difference: d, place, doing, onAgain, onTakeTest }: ChangesProps) {
  const { t } = useTranslation()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const { changes: c } = d
  const isOver = d.state === 'gone'
  const again = async () => {
    // the button goes when it worked
    if (await onAgain()) heading.current?.focus()
  }
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 text-label-sm shadow-lift-1" data-difference-changes={c.status} data-changes-outdated={c.outdated || undefined}>
      <h2 ref={heading} id={`${id}-title`} tabIndex={-1} className={`${SPECS_HEADING} outline-none`}>{t('specs.differences.changes.title')}</h2>
      <div role="status" className="flex min-w-0 flex-col gap-1">
        {c.status === 'writing' && (
          <p className="flex min-w-0 items-start gap-2">
            <LoaderCircle aria-hidden="true" className="mt-px size-4 shrink-0 motion-safe:animate-spin" />
            <span className="min-w-0 wrap-anywhere">{t('specs.differences.changes.writing')}</span>
          </p>
        )}
        {c.status === 'failed' && (
          <p className="flex min-w-0 items-start gap-2" data-changes-problem={c.problem}>
            <TriangleAlert aria-hidden="true" className="mt-px size-4 shrink-0 text-info" />
            <span className="min-w-0 wrap-anywhere">{t(problemKey(c.problem))} {c.documents.length > 0 && t('specs.differences.changes.byHand')}</span>
          </p>
        )}
        {c.status === 'failed' && c.problem && <JobTrouble projectId={projectId} errorCode={c.problem} at={d.updatedAt} />}
        {c.status === 'written' && <p className="wrap-anywhere" data-changes-stand="">{stand(d, t)}</p>}
        {c.outdated && !isOver && <p className="wrap-anywhere" data-changes-old="">{t('specs.differences.changes.outdated')}</p>}
      </div>
      {c.documents.length > 0 && (
        <ul className={LIST} aria-label={t('specs.differences.changes.documents')}>
          {c.documents.map(({ document, suggestions, waiting, first }) => (
            <li key={document.id} className="flex min-w-0 flex-wrap items-baseline gap-x-3" data-changes-document={document.kind} data-changes-waiting={waiting}>
              <DocumentLink document={document} place={place} suggestion={first} />
              {suggestions > 0 && <span className="text-foreground/70">{t(waiting > 0 ? 'specs.differences.changes.inDocument' : 'specs.differences.changes.doneDocument', { count: waiting })}</span>}
            </li>
          ))}
        </ul>
      )}
      {c.left.length > 0 && (
        <div className={LIST}>
          <h3 className="font-medium">{t('specs.differences.changes.left')}</h3>
          <ul className={LIST}>
            {c.left.map(({ document, why, isRequirement }, i) => (
              <li key={i} className="min-w-0 wrap-anywhere" data-changes-left={isRequirement ? 'requirement' : ''}>
                <DocumentLink document={document} place={place} suggestion={null} />: {isRequirement ? t('specs.differences.changes.leftRequirement') : <span dir="auto">{why}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {c.tests.length > 0 && (
        <div className={LIST}>
          <h3 className="font-medium">{t('specs.differences.changes.tests')}</h3>
          <ul className="flex min-w-0 flex-col gap-3">
            {c.tests.map((test) => <Test key={test.id} test={test} place={place} doing={doing} mayTake={d.may.takeTests} onTake={() => onTakeTest(test.id)} />)}
          </ul>
        </div>
      )}
      {d.may.again && !(d.state === 'code_wrong' && !d.item) && (
        <div>
          <SecondaryButton className={PRESS} disabled={doing !== null} aria-busy={doing === 'again' || undefined} onClick={() => void again()} data-changes-again="">
            {doing === 'again' && <Waiting t={t} />}
            {t(c.outdated && c.status === 'written' ? 'specs.differences.changes.again' : 'specs.differences.changes.retry')}
          </SecondaryButton>
        </div>
      )}
    </section>
  )
}

/** How far it is, and that nothing changes by itself while something waits. */
function stand(d: Difference & { changes: DifferenceChanges }, t: T): string {
  const { key, values } = standOf(d.changes)
  const words = t(key, values)
  if (d.changes.waiting > 0) return `${words} ${t(d.state === 'gone' ? 'specs.differences.changes.waitOn' : 'specs.differences.changes.nothingYet')}`
  return words
}

function Waiting({ t }: { t: T }) {
  return (
    <>
      <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />
      <span className="sr-only">{t('specs.pieces.waiting')}</span>
    </>
  )
}

function DocumentLink({ document, place, suggestion }: { document: DifferenceDocument; place: Place; suggestion: string | null }) {
  const path = documentPath({ documentId: document.id, specSlug: document.specSlug, kind: document.kind as never, name: document.name ?? '' }, place)
  const words = documentWords(document)
  if (path === null) return <span className="min-w-0 font-medium wrap-anywhere">{words}</span>
  return <ShellLink href={suggestion ? suggestionHref(path, suggestion) : path} className={`${SPECS_LINK} min-w-0 font-medium wrap-anywhere`} data-changes-link="">{words}</ShellLink>
}

function Test({ test, place, doing, mayTake, onTake }: { test: DifferenceChanges['tests'][number]; place: Place; doing: string | null; mayTake: boolean; onTake(): Promise<boolean> }) {
  const { t } = useTranslation()
  const id = useId()
  const box = useRef<HTMLLIElement>(null)
  const [isMine, setMine] = useState(false)
  const take = async () => {
    setMine(true)
    if (await onTake()) box.current?.focus()
    setMine(false)
  }
  const number = Number(test.key.replace(/^\D+/, ''))
  return (
    <li ref={box} tabIndex={-1} className="flex min-w-0 flex-col gap-1.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent" data-changes-test={test.key} data-test-state={test.state}>
      <p className="min-w-0 wrap-anywhere"><ShellLink id={`${id}-name`} href={testCasePath(place.orgSlug, place.projectKey, number)} className={`${SPECS_LINK} font-medium`}>{test.key} {test.title}</ShellLink></p>
      <ul className="flex min-w-0 flex-col gap-1 border-s-2 border-border ps-3">
        {test.changes.map((change, i) => {
          const part = partWords(change)
          return (
            <li key={i} className="min-w-0 whitespace-pre-line wrap-anywhere">
              <span className="text-foreground/70">{t(part.key, part.values)}: </span>
              <span className="sr-only">{t('specs.suggestions.panel.before')} </span>
              <del dir="auto" className="text-foreground/70">{change.was}</del>{' '}
              <span className="sr-only">{t('specs.suggestions.panel.after')} </span>
              <ins dir="auto" className="underline decoration-2 underline-offset-2">{change.now}</ins>
            </li>
          )
        })}
      </ul>
      {test.state === 'waiting' && mayTake && (
        <SecondaryButton className={`${PRESS} self-start`} disabled={doing !== null} aria-busy={isMine || undefined} aria-describedby={`${id}-name`} onClick={() => void take()} data-changes-take="">
          {isMine && <Waiting t={t} />}
          {t('specs.differences.changes.takeTest')}
        </SecondaryButton>
      )}
      {test.state === 'taken' && (
        <p className="flex items-center gap-1.5">
          <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-success" />
          {t('specs.differences.changes.testTaken')}
        </p>
      )}
      {test.state === 'changed' && <p className="text-foreground/80">{t('specs.differences.changes.testChanged')}</p>}
    </li>
  )
}
