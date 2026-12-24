/**
 * `<Trans>` for values that people typed, a scheduled task's name for example (#1226). Trans looks for tags in the
 * sentence after the values are in it, so a name with a `<` in it was shown as `&lt;`, and one that holds `<strong>`
 * became bold. Here the values show as they were typed.
 */
import type { ReactElement } from 'react'
import { Trans } from 'react-i18next'
import { escapeHtml } from '@nexgile/shared/i18n/html'

export function TypedTextTrans({ i18nKey, values, components }: { i18nKey: string; values: Record<string, string>; components: Record<string, ReactElement> }) {
  const escaped = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, escapeHtml(value)]))
  return <Trans i18nKey={i18nKey} values={escaped} components={components} shouldUnescape />
}
