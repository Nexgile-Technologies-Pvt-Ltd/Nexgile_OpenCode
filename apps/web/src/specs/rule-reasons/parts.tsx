/** SOU-5: small pieces of the page of the reasons, which other places show too: a number as a bar, and a ticket with the way to it. */
import { useTranslation } from 'react-i18next'
import type { RuleWish } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { SPECS_LINK_WRAP } from '../components/specs-styles'
import { knowledgeFilePath } from '../paths'
import { toneOf, wishLine } from './model'
import './rule-reasons.css'

/** How well a reason fits, 0 to 100: the bar for the eye, the number for everybody. */
export function FitBar({ fit }: { fit: number | null }) {
  const { t } = useTranslation()
  return (
    <span className="reasons-fit" data-reason-fit={fit ?? ''}>
      <span aria-hidden="true" className="reasons-bar" data-tone={fit === null ? undefined : toneOf(fit)}>{fit !== null && <i style={{ width: `${fit}%` }} />}</span>
      {fit !== null && <b aria-hidden="true">{fit}</b>}
      {fit !== null && <span className="sr-only">{t('specs.ruleReasons.fit.of', { fit })}</span>}
    </span>
  )
}

/** The name and the title of a wish, with the way to where it stands: over there, or in Knowledge. */
export function WishName({ wish, orgSlug, projectKey, linked = false }: { wish: RuleWish; orgSlug: string; projectKey: string; linked?: boolean }) {
  const name = <span {...nameProps(wishLine(wish), 300)} />
  if (!linked) return name
  if (wish.url && /^https?:\/\//.test(wish.url)) return <a href={wish.url} target="_blank" rel="noopener noreferrer" className={SPECS_LINK_WRAP} data-wish-link={wish.kind}>{name}</a>
  if (wish.file) return <ShellLink href={knowledgeFilePath(orgSlug, projectKey, wish.file.id)} className={SPECS_LINK_WRAP} data-wish-link={wish.kind}>{name}</ShellLink>
  return name
}
