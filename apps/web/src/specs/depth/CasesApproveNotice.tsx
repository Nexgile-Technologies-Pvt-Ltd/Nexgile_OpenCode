/**
 * What the Approve dialog of requirements says about cases without an answer (DPH-6): how many there are, the first ones by their names, and
 * the way to them. It keeps nobody from approving. Nothing where none is known to be open, and nothing when they cannot be read.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DocumentCaseStates } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useFlag } from '../../shell/flags'
import { ShellLink } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { DEPTH_PARAM, showDepth } from './depth-view'
import { isOpenCase, pageCases } from './model'
import { requirementName } from './words'

/** So many requirements stand there with their cases; the cases of the rest are counted. */
const NAMED = 5

export interface OpenCases {
  count: number
  requirements: ReadonlyArray<{ anchor: string; cases: readonly string[] }>
}

/** Null: none is known to be open. */
export function openCasesOf(said: DocumentCaseStates): OpenCases | null {
  const { requirements, depth } = pageCases(said, null)
  if (depth.open === 0) return null
  return { count: depth.open, requirements: requirements.flatMap(({ anchor, cases }) => (cases.some(isOpenCase) ? [{ anchor, cases: cases.filter(isOpenCase).map(({ name }) => name) }] : [])) }
}

export function CasesApproveView({ value, href, onLeave }: { value: OpenCases; href: string; onLeave?: () => void }) {
  const { t } = useTranslation()
  const named = value.requirements.slice(0, NAMED)
  const more = value.count - named.reduce((sum, { cases }) => sum + cases.length, 0)
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" data-approve-open-cases={value.count}>
      <p>{t('specs.depth.approve.says', { count: value.count, number: formatNumber(value.count) })}</p>
      <ul className="ms-4 list-disc">
        {named.map(({ anchor, cases }) => <li key={anchor} className="wrap-anywhere"><span className="font-medium">{requirementName(anchor, t)}</span>: <span dir="auto">{cases.join(', ')}</span></li>)}
        {more > 0 && <li>{t('specs.depth.approve.more', { count: more, number: formatNumber(more) })}</li>}
      </ul>
      <ShellLink href={href} onClick={onLeave} className={`${SPECS_LINK} w-fit`} data-approve-cases-link="">{t('specs.depth.approve.show', { count: value.count })}</ShellLink>
    </div>
  )
}

export function CasesApproveNotice({ client, orgId, documentId, href, onLeave }: { client: Pick<SpecsClient, 'call'>; orgId: string; documentId: string; /** The page of the document. */ href: string; /** Closes the dialog. */ onLeave(): void }) {
  const [value, setValue] = useState<OpenCases | null>(null)
  const on = useFlag('specs.full_depth', orgId)
  useEffect(() => {
    if (!on) return
    let live = true
    client.call('specs.caseStates.get', { params: { orgId, documentId } }).then(
      (said) => live && setValue(openCasesOf(said)),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, on, orgId, documentId])
  if (!on || !value) return null
  const leave = () => {
    onLeave()
    // the dialog gives the focus back as it goes; the panel gets it after that
    setTimeout(() => showDepth(documentId, 'open'))
  }
  return <CasesApproveView value={value} href={`${href}?${DEPTH_PARAM}=open`} onLeave={leave} />
}
