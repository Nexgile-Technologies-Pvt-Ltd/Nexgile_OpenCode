/**
 * RPO-15 with SCP-10: a difference of a fork suggested in the feature that all customers share, for the variant that the fork
 * is; and what became of the suggestion, which is decided in the document.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { ForkCellDetail, ForkSuggestion } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { LINK, once } from '../compare-systems/parts'
import { ShellLink } from '../components/parts'
import { featurePath, projectSettingsPath, suggestionHref } from '../paths'
import { SUGGESTION_WORDS } from '../what-changed/model'
import type { ForksPlace } from './model'
import { maySuggest } from './model'

export interface SuggestProps {
  detail: ForkCellDetail
  place: ForksPlace
  busy: boolean
  /** The difference by its place in the list; null: that the feature is not for the fork. */
  onSuggest(finding: number | null): void
}

/** The button of one difference, or what became of its suggestion. */
export function Suggest({ detail: d, place, busy, onSuggest, finding, title, canSuggest, suggestion }: SuggestProps & { finding: number | null; title: string; canSuggest: boolean; suggestion: ForkSuggestion | null }) {
  const { t } = useTranslation()
  const says = useRef<HTMLParagraphElement>(null)
  const pressed = useRef(false)
  const id = suggestion?.id
  // the button that was pressed is gone: what came of it takes its place
  useEffect(() => {
    if (!pressed.current || !id) return
    pressed.current = false
    says.current?.focus()
  }, [id])
  const name = d.variant?.name ?? d.name
  return (
    <>
      {suggestion && (
        <p ref={says} tabIndex={-1} className="min-w-0 wrap-anywhere focus-visible:outline-none" data-fork-suggestion={suggestion.status}>
          {suggestion.status === 'pending' && d.feature ? <ShellLink href={suggestionHref(featurePath(place.orgSlug, place.projectKey, d.feature.name), suggestion.id)} className={LINK}>{t(SUGGESTION_WORDS.pending)}</ShellLink> : t(SUGGESTION_WORDS[suggestion.status])}
        </p>
      )}
      {maySuggest(d, canSuggest, suggestion) && (
        <SecondaryButton
          className="w-fit max-w-full"
          disabled={busy}
          aria-label={finding === null ? undefined : `${t('specs.forks.suggest.button', { name })}: ${title}`}
          onClick={once(() => {
            pressed.current = true
            onSuggest(finding)
          })}
          data-fork-suggest={finding ?? 'feature'}
        >
          <span className="min-w-0 wrap-anywhere">{finding === null ? t('specs.forks.suggest.whole', { name }) : t('specs.forks.suggest.button', { name })}</span>
        </SecondaryButton>
      )}
    </>
  )
}

/** What a suggestion does, once for the whole cell; or what the project needs before one can be made. */
export function SuggestHelp({ detail: d, place }: Pick<SuggestProps, 'detail' | 'place'>) {
  const { t } = useTranslation()
  if (d.suggest === 'no') return null
  if (d.suggest === 'yes') return <p className="min-w-0 text-foreground/70 wrap-anywhere" data-fork-suggest-help="yes">{t('specs.forks.suggest.help', { name: d.variant?.name ?? d.name })}</p>
  return (
    <p className="min-w-0 text-foreground/70 wrap-anywhere" data-fork-suggest-help="no_variant">
      {t('specs.forks.suggest.noVariant', { name: d.name })} <ShellLink href={projectSettingsPath(place.orgSlug, place.projectKey, 'variants')} className={LINK}>{t('specs.forks.suggest.variants')}</ShellLink>
    </p>
  )
}
