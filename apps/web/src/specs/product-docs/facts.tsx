/** Facts that several kinds of pages have under their name, and how a longer list of them is shown (PGE-5, `editor/FactsLine.tsx`). */
import type { ReactNode } from 'react'
import type { DesignMark, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK_ACTION } from '../components/specs-styles'
import { LookedAfterLine } from '../differences/LooksAfterThis'
import { MarksBlock } from '../do-not-touch/MarksBlock'
import type { Fact } from '../editor/FactsLine'
import { showSpecSidePanel } from '../editor/registries'
import type { ReadState } from '../feature-rules/useQuietRead'
import { PointsList, type usePointsOfDocument } from '../open-points/PointsOfDocument'
import { projectAllows, seesLess } from '../permissions'
import { specsProblem } from '../specs-errors'

export type T = (key: string, values?: Record<string, unknown>) => string

/** So many are listed where they stand; the rest is one press away. */
export const FACTS_LISTED = 5

/** `more`: how many are not listed here. */
export function FactList({ more, children }: { more?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <ul className="flex min-w-0 max-w-full flex-col gap-1 pointer-coarse:[&>li>a]:inline-flex pointer-coarse:[&>li>a]:min-h-11 pointer-coarse:[&>li>a]:items-center">{children}</ul>
      {more}
    </div>
  )
}

/** Goes to the part beside the text that has all of it. */
export function ShowAll({ panel, children }: { panel: string; children: ReactNode }) {
  return <button type="button" className={`${SPECS_LINK_ACTION} min-h-6 text-start pointer-coarse:min-h-11`} onClick={() => showSpecSidePanel(panel)} data-fact-all={panel}>{children}</button>
}

/** What nobody has decided yet and what the page says rests on. */
export function pointsFact(list: ReturnType<typeof usePointsOfDocument>['list'], place: { orgSlug: string; projectKey: string }, t: T): Fact | null {
  const count = list?.counts.open ?? 0
  if (!list || list.items.length === 0) return null
  return {
    id: 'points',
    words: t('specs.frame.facts.points', { count, formatted: formatNumber(count) }),
    isWarning: true,
    label: t('specs.frame.facts.label.points'),
    details: <PointsList points={list.items} more={count - list.items.length} {...place} />,
  }
}

/** The places in the code that a page names. That some of them are gone is what whoever reads the page has to know. */
export function codeFact(places: readonly string[], count: number, missing: number, t: T): Fact | null {
  if (count === 0) return null
  const values = { count, formatted: formatNumber(count), missing: formatNumber(missing) }
  return {
    id: 'code',
    words: t(missing > 0 ? 'specs.frame.facts.codeMissing' : 'specs.frame.facts.code', values),
    isWarning: missing > 0,
    label: t('specs.frame.facts.label.code'),
    details: (
      <FactList more={<ShowAll panel="design-docs.links">{t('specs.frame.facts.codeAll')}</ShowAll>}>
        {places.slice(0, FACTS_LISTED).map((place, at) => <li key={at}><code className="font-mono break-all">{place}</code></li>)}
      </FactList>
    ),
  }
}

/** MAP-5: what must not be touched in the code of the part or the piece that a design is about; that it could not be read is said too. */
export function marksFact(state: ReadState<DesignMark[]>, { orgSlug, project, again }: { orgSlug: string; project: SpecProjectDetail; again: () => void }, t: T): Fact | null {
  if (state.status === 'loading') return null
  const fact = { id: 'marks', isWarning: true, label: t('specs.doNotTouch.title') }
  if (state.status === 'error') {
    const problem = specsProblem(state.error)
    // a document that the map does not have, and rights that changed, are said by the page
    return problem.gone || problem.notAllowed ? null : { ...fact, words: t('specs.doNotTouch.notRead'), details: <SpecsProblemNotice problem={problem} onRetry={again} /> }
  }
  const marks = state.value.filter((mark) => mark.isOfDocument)
  if (marks.length === 0) return null
  return {
    ...fact,
    words: t('specs.doNotTouch.sign', { count: marks.length }),
    details: <MarksBlock at={{ orgSlug, projectKey: project.key }} marks={marks} mayDecide={projectAllows(project, 'document.edit') && !seesLess(project)} heading={null} />,
  }
}

/** DFT-5: who is asked first when the code or another document says something else. Nobody: only for whoever may choose somebody. */
export function personFact(of: Omit<Parameters<typeof LookedAfterLine>[0], 'isFact' | 'className'>, me: string | null, t: T): Fact | null {
  const { state } = of.read
  if (state.status !== 'ready' || !state.value || (!state.value.person && !state.value.mayChange)) return null
  const { person } = state.value
  return {
    id: 'person',
    words: !person ? t('specs.frame.facts.person.nobody') : person.userId !== null && person.userId === me ? t('specs.frame.facts.person.you') : t('specs.frame.facts.person.other', { name: person.name ?? t('specs.members.unnamed') }),
    label: t('specs.frame.facts.label.person'),
    details: <LookedAfterLine {...of} isFact />,
  }
}
