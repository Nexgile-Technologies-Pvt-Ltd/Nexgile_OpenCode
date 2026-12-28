/** OLD-4 on the page of an old file: which of its statements a person decided about, so that whoever reads the file knows what holds. */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OldSpecFileDecision } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { ShellLink } from '../components/parts'
import { SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { testBugPath } from '../paths'
import { bugNumber, quoteWords } from './differences-model'
import { DocumentName, type Place } from './parts'

export function FileDecision({ decision: d, at }: { decision: OldSpecFileDecision; at: Place }) {
  const { t, i18n } = useTranslation()
  const values = { name: d.by?.name ?? t('specs.members.unnamed'), date: formatDate(d.at, { locale: i18n.language || 'en' }) }
  return (
    <li className="flex min-w-0 flex-col gap-1.5 px-4 py-3 text-label-sm wrap-anywhere" data-old-file-decision={d.outcome}>
      {d.headingPath.length > 0 && <p className="text-foreground/70" dir="auto">{d.headingPath.join(' › ')}</p>}
      <blockquote className={`min-w-0 border-s-2 ps-3 whitespace-pre-wrap ${d.outcome === 'code' ? 'border-info' : 'border-accent-solid'}`} dir="auto">{quoteWords(d.quote)}</blockquote>
      <p className="font-medium">{t(d.outcome === 'code' ? 'specs.oldSpecs.difference.file.old' : 'specs.oldSpecs.difference.file.right')}</p>
      {d.outcome === 'code' && d.today !== null && <p><span className="text-foreground/70">{t('specs.oldSpecs.difference.file.today')}</span> <span dir="auto" className="whitespace-pre-wrap">{d.today}</span></p>}
      {d.document && <p><DocumentName document={d.document} at={at} /></p>}
      <p className="text-foreground/70">{t(d.outcome === 'code' ? 'specs.oldSpecs.difference.codeRight' : 'specs.oldSpecs.difference.handbookRight', values)} <span dir="auto" className="whitespace-pre-wrap">{d.reason}</span></p>
      {d.bug && <p><ShellLink href={testBugPath(at.orgSlug, at.projectKey, bugNumber(d.bug.key))} className={SPECS_LINK}>{d.bug.key}</ShellLink></p>}
    </li>
  )
}

/** Decisions that show at once above the text of the file; the others open on request. */
const AT_ONCE = 3
const LIST = 'min-w-0 divide-y divide-border border-t border-border'

export function FileDecisionList({ decisions, at }: { decisions: readonly OldSpecFileDecision[]; at: Place }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  if (decisions.length === 0) return null
  const number = (count: number) => ({ count, number: formatNumber(count, { locale: i18n.language || 'en' }) })
  const rest = decisions.slice(AT_ONCE)
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} min-w-0`} data-old-file-decisions={decisions.length}>
      <div className="flex min-w-0 flex-col gap-1 px-4 py-3">
        <h2 id={id} className="text-label-lg font-semibold">{t('specs.oldSpecs.difference.file.title')}</h2>
        <p className="text-label-sm text-foreground/70">{t('specs.oldSpecs.difference.file.about', number(decisions.length))}</p>
      </div>
      <ul role="list" className={LIST} aria-labelledby={id}>{decisions.slice(0, AT_ONCE).map((d) => <FileDecision key={d.id} decision={d} at={at} />)}</ul>
      {rest.length > 0 && (
        <details className="min-w-0 border-t border-border text-label-sm">
          <summary className="min-h-11 cursor-pointer rounded-sm px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset" data-old-file-decisions-more={rest.length}>{t('specs.oldSpecs.difference.file.more', number(rest.length))}</summary>
          <ul role="list" className={LIST}>{rest.map((d) => <FileDecision key={d.id} decision={d} at={at} />)}</ul>
        </details>
      )}
    </section>
  )
}

interface FileDecisionsProps {
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  fileId: string
  client: SpecsClient
}

export function FileDecisions({ orgId, orgSlug, projectId, projectKey, fileId, client }: FileDecisionsProps) {
  const [decisions, setDecisions] = useState<readonly OldSpecFileDecision[]>([])
  const read = useCallback(() => {
    // the page is there for the text of the file: without the decisions it says nothing of them
    client.call('specs.oldSpecs.ofFile', { params: { orgId, projectId, fileId } }).then((answer) => setDecisions(answer.decisions), () => {})
  }, [client, orgId, projectId, fileId])
  useEffect(read, [read])
  useProjectEvents(orgId, projectId, read)
  return <FileDecisionList decisions={decisions} at={{ orgSlug, projectKey }} />
}
