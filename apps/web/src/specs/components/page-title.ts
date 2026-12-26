/**
 * The title of the tab on a page of Specs: what the page's heading says, then the project, so that several tabs and the browser's history can
 * be told apart. The shell adds the organisation, and a screen reader hears each new title (`shell/titles.ts`).
 */
import { isValidElement, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { shortName } from '../../shell/display'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { shellTitle, useWholeTitle } from '../../shell/titles'

/** The words of a heading: its texts one after the other, whatever elements they stand in. */
export function wordsOfHeading(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node).trim()
  if (Array.isArray(node)) return node.map(wordsOfHeading).filter(Boolean).join(' ')
  return isValidElement<{ children?: ReactNode }>(node) ? wordsOfHeading(node.props.children) : ''
}

/** `heading` null: the page has none yet, and the title of its route stands. `priority`: see `useWholeTitle`. */
export function useSpecsTitle(heading: ReactNode, project: string | null = null, priority: 0 | 1 = 1): void {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  const words = wordsOfHeading(heading)
  const page = [words, project].filter(part => !!part).map(part => shortName(part!)).join(' · ')
  useWholeTitle(words ? shellTitle(page, t('web.shell.productName'), org?.name) : null, priority)
}
