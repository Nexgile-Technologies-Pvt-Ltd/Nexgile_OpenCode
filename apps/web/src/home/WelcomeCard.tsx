/**
 * What somebody who was invited sees first (docs/cloud/organisations-and-roles.md#what-they-see-first): the spec, the page or
 * the agent that the invitation named, and what they may do there. On their first page it is a link; "Invite people" shows the
 * same card, before anything is sent, as a picture.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows, type MemberStanding, type OrgHomeWelcomeEntry } from '@nexgile/platform-client'
import { ShellLink } from '../shell/ShellLink'
import { ownDocPath, specPath } from '../specs/paths'
import { studioProjectPath } from '../studio/paths'
import { PRODUCTS } from './products'
import './welcome.css'

type Start = NonNullable<OrgHomeWelcomeEntry['start']>
type Kind = Start['kind']

/** What they may do there, by their rights: an administrator approves too, a viewer only reads. */
const MAY: Readonly<Record<Kind, Readonly<Record<'reads' | 'writes' | 'runs', string>>>> = {
  spec: { reads: 'web.home.welcome.spec.reads', writes: 'web.home.welcome.spec.writes', runs: 'web.home.welcome.spec.runs' },
  document: { reads: 'web.home.welcome.spec.reads', writes: 'web.home.welcome.spec.writes', runs: 'web.home.welcome.document.runs' },
  agent: { reads: 'web.home.welcome.agent.reads', writes: 'web.home.welcome.agent.writes', runs: 'web.home.welcome.agent.runs' },
}
/** What it takes to do more there than to write. */
const RUNS: Readonly<Record<Kind, string>> = { spec: 'specs.manage', document: 'specs.manage', agent: 'studio.release.approve' }
const OPEN: Readonly<Record<Kind, Readonly<Record<'reads' | 'writes', string>>>> = {
  spec: { reads: 'web.home.welcome.spec.read', writes: 'web.home.welcome.spec.open' },
  document: { reads: 'web.home.welcome.document.read', writes: 'web.home.welcome.document.open' },
  agent: { reads: 'web.home.welcome.agent.look', writes: 'web.home.welcome.agent.open' },
}

/** Who invited them, as one sentence. */
export const invitedLine = (invitedBy: string | null): string => (invitedBy ? 'web.home.welcome.invitedBy' : 'web.home.welcome.invited')

export interface WelcomeCardProps {
  kind: Kind
  name: string
  mayWrite: boolean
  who: MemberStanding
  /** Above the name when the page has no other place for it. */
  line?: string
  /** Where it leads; without it the card is a picture. */
  href?: string
}

export function WelcomeCard({ kind, name, mayWrite, who, line, href }: WelcomeCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const area = kind === 'agent' ? 'studio' : 'specs'
  const { Icon, name: product } = PRODUCTS[area]
  const open = t(OPEN[kind][mayWrite ? 'writes' : 'reads'])
  return (
    <section className="welcome" aria-labelledby={id} data-area={area} data-welcome={kind}>
      <p className="welcome-product"><Icon aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />{t(product)}</p>
      <h2 id={id}>{name}</h2>
      {line && <p>{line}</p>}
      <p>{t(MAY[kind][!mayWrite ? 'reads' : memberAllows(who, RUNS[kind]) ? 'runs' : 'writes'])}</p>
      {href ? <ShellLink href={href} className="welcome-open" data-welcome-open="">{open}</ShellLink> : <span className="welcome-open" data-welcome-picture="">{open}</span>}
    </section>
  )
}

/** Where the card leads. */
export const welcomePath = (orgSlug: string, start: Start): string =>
  start.kind === 'spec' ? specPath(orgSlug, start.projectKey, start.specSlug)
    : start.kind === 'document' ? ownDocPath(orgSlug, start.projectKey, { kind: start.documentKind, name: start.docName })
      : studioProjectPath(orgSlug, start.studioProjectId)
