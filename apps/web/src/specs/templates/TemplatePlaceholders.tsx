import { useTranslation } from 'react-i18next'
import { DESCRIPTION_PLACEHOLDER, PREFIX_PLACEHOLDER, TITLE_PLACEHOLDER } from '@nexgile/spec-model/template-render'

/** What the words in braces become; `withPrefix` where a template can have the prefix of requirement IDs. */
export function TemplatePlaceholders({ withPrefix = true }: { withPrefix?: boolean }) {
  const { t } = useTranslation()
  return (
    <p className="text-label-sm text-foreground/70" data-template-placeholders="">
      {t('specs.project.templates.placeholders', { titlePlaceholder: TITLE_PLACEHOLDER, descriptionPlaceholder: DESCRIPTION_PLACEHOLDER })}
      {withPrefix && <> {t('specs.project.templates.prefixPlaceholder', { prefixPlaceholder: PREFIX_PLACEHOLDER })}</>}
    </p>
  )
}
