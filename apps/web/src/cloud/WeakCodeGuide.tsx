/** The link to the guide for administrators about everything that looks for weak code (#2300, docs/cloud/weak-code.md), at the part that the page is about. */
import { useTranslation } from 'react-i18next'
import { guidePath } from '../guides/guides'
import { GUIDE_LINK } from './looks'

/** The headings of the guide, as its addresses have them. */
export const WEAK_CODE_PARTS = {
  findings: 'the-list-of-findings',
  searches: 'searches-of-a-whole-repository',
  scanners: 'scanners-that-you-have-already',
  packages: 'a-new-weakness-this-morning',
  attackTests: 'attack-tests-on-a-test-system',
  publicCode: 'passages-of-public-code',
} as const

export function WeakCodeGuide({ part }: { part: keyof typeof WEAK_CODE_PARTS }) {
  const { t } = useTranslation()
  return (
    <p>
      <a href={`${guidePath('weak-code')}#${WEAK_CODE_PARTS[part]}`} target="_blank" rel="noreferrer noopener" className={GUIDE_LINK} data-weak-code-guide={part}>{t('web.weakCode.guide')}</a>
    </p>
  )
}
