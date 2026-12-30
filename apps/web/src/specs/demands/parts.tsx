/** Small pieces the page of demands and the document's side panel share (SCP-1): badges, a requirement's name, fields. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Demand, DemandState, DocumentDemand, FoundRequirement, PlatformClient } from '@nexgile/platform-client'
import { partHash } from '../contents/spec-tree'
import { featurePath, isDocumentKind, specPath } from '../paths'
import { ShellLink } from '../components/parts'
import { KIND_KEYS, stateKey, type DemandKind } from './model'

export type DemandsClient = Pick<PlatformClient, 'call' | 'download'>

export const SELECT = 'h-9 max-w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'
export const FIELD = 'min-h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 py-1.5 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'

const STATE_LOOKS: Readonly<Record<DemandState, string>> = {
  open: 'border-border text-foreground/70',
  met: 'border-success/40 text-success',
  partly_met: 'border-accent/40 text-accent',
  refused: 'border-destructive/40 text-destructive',
  not_a_demand: 'border-border text-foreground/70',
}

/** The state in words, never by colour alone. */
export function StateBadge({ state, isControl = false }: { state: DemandState; isControl?: boolean }) {
  const { t } = useTranslation()
  return <span className={`shrink-0 rounded border px-1.5 py-0.5 text-label-sm ${STATE_LOOKS[state]}`} data-demand-state={state}>{t(stateKey(state, isControl))}</span>
}

export function KindBadge({ kind }: { kind: DemandKind }) {
  const { t } = useTranslation()
  return <span className={`shrink-0 rounded bg-foreground/[0.06] px-1.5 py-0.5 text-label-sm ${kind === 'must' ? 'font-medium' : ''}`} data-demand-kind={kind}>{t(KIND_KEYS[kind])}</span>
}

/** The source's own words. `scrolls`: a long text scrolls in its own box, which the keyboard reaches under this name. */
export function Quote({ children, className = '', scrolls }: { children: string; className?: string; scrolls?: string }) {
  const box = scrolls === undefined ? {} : { tabIndex: 0, role: 'group', 'aria-label': scrolls }
  return (
    <blockquote className={`min-w-0 border-l-2 border-border pl-3 text-label-sm whitespace-pre-wrap wrap-anywhere ${scrolls === undefined ? '' : 'overflow-y-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'} ${className}`} dir="auto" {...box}>
      {children}
    </blockquote>
  )
}

type Place = Pick<FoundRequirement, 'documentKind' | 'title' | 'specSlug' | 'documentName' | 'anchor'>

/** A heading of a feature document has a slug (`#payment-rules`), which says less than its words. */
const placeWords = (anchor: string) => (anchor.startsWith('#') ? '' : ` ${anchor}`)

/** The page of a requirement's document, at the requirement. */
export function requirementPath(orgSlug: string, projectKey: string, r: Place): string | null {
  if (r.specSlug !== null) return `${specPath(orgSlug, projectKey, r.specSlug, isDocumentKind(r.documentKind) ? r.documentKind : null)}${partHash(r.anchor)}`
  if (r.documentName === null) return null
  return `${featurePath(orgSlug, projectKey, r.documentName)}${partHash(r.anchor)}`
}

/** "Checkout 1.2: The system shall …", with a link to its document. */
export function RequirementName({ orgSlug, projectKey, requirement: r }: { orgSlug: string; projectKey: string; requirement: Place & { text: string; isGone?: boolean } }) {
  const { t } = useTranslation()
  const href = requirementPath(orgSlug, projectKey, r)
  const name = `${r.title}${placeWords(r.anchor)}`
  return (
    <span className="min-w-0 wrap-anywhere" dir="auto">
      {href && !r.isGone ? <ShellLink href={href} className="font-medium underline-offset-2 hover:underline">{name}</ShellLink> : <span className="font-medium">{name}</span>}
      {r.text && `: ${r.text}`}
      {r.isGone && <span className="text-destructive"> {t('specs.demands.requirement.gone')}</span>}
    </span>
  )
}

export const demandName = (d: Pick<Demand | DocumentDemand, 'number' | 'text'>, max = 60): string => {
  if (d.number !== null) return d.number
  const words = Array.from(d.text.replace(/\s+/g, ' ').trim())
  return words.length > max ? `${words.slice(0, max - 1).join('')}…` : words.join('')
}

/** A field with its name above it. */
export function Labelled({ id, label, hint, fault, children, className = '' }: { id: string; label: string; hint?: string | null; fault?: string | null; children: ReactNode; className?: string }) {
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      {children}
      {fault && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">{fault}</p>}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>}
    </div>
  )
}
/** `aria-describedby` of a `Labelled` field. */
export const describedBy = (id: string, { hint, fault }: { hint?: string | null; fault?: string | null }): { 'aria-describedby'?: string; 'aria-invalid'?: true } => {
  const said = [fault ? `${id}-fault` : '', hint ? `${id}-hint` : ''].filter(Boolean).join(' ')
  return { ...(said ? { 'aria-describedby': said } : {}), ...(fault ? { 'aria-invalid': true as const } : {}) }
}
