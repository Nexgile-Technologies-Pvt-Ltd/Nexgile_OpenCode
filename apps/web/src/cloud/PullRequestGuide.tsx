/** The link to the guide for administrators about pull requests (#2296, docs/cloud/pull-requests.md), at the part that the page is about. */
import { useTranslation } from 'react-i18next'
import { guidePath } from '../guides/guides'
import { GUIDE_LINK } from './looks'

/** The headings of the guide, as its addresses have them. */
export const PULL_REQUEST_PARTS = {
  review: 'the-automatic-review',
  approvals: 'approving-small-texts-by-a-rule',
  page: 'reading-and-deciding',
  names: 'the-name-on-a-commit',
} as const

export function PullRequestGuide({ part }: { part: keyof typeof PULL_REQUEST_PARTS }) {
  const { t } = useTranslation()
  return (
    <p>
      <a href={`${guidePath('pull-requests')}#${PULL_REQUEST_PARTS[part]}`} target="_blank" rel="noreferrer noopener" className={GUIDE_LINK} data-pull-request-guide={part}>{t('web.pullRequestGuide.link')}</a>
    </p>
  )
}
