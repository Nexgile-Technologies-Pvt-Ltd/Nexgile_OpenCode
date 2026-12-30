/**
 * `<Trans>` for values that people typed, a scheduled task's name for example (#1226): only text for a value, so a name
 * with a `<` in it shows as it was typed. react-i18next does this by itself since version 18; before, a name that held
 * `<strong>` became bold.
 */
import type { ReactElement } from 'react'
import { Trans } from 'react-i18next'

export function TypedTextTrans({ i18nKey, values, components }: { i18nKey: string; values: Record<string, string>; components: Record<string, ReactElement> }) {
  return <Trans i18nKey={i18nKey} values={values} components={components} />
}
