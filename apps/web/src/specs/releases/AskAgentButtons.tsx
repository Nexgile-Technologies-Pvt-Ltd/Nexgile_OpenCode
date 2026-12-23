/** RPO-10: **Ask about this release** and **Compare the code** (`ask-agent.ts`), each there only while it can be used. */
import { useTranslation } from 'react-i18next'
import type { Release } from '@nexgile/platform-client'
import { Bot } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { askAboutRelease, askReleaseShown, compareCode, compareCodeShown } from './ask-agent'

type Named = Pick<Release, 'projectId' | 'name' | 'repositories'>

/** `of`: the button's name says the release too, where a page lists several. */
export function AskAboutRelease({ orgId, release, of = false }: { orgId: string; release: Named; of?: boolean }) {
  const { t } = useTranslation()
  // the page is drawn again when the switches are known
  useFlag('specs.code_releases', orgId)
  if (!askReleaseShown(orgId, release)) return null
  return (
    <SecondaryButton className="gap-1.5" onClick={() => askAboutRelease(orgId, release.projectId, release)} aria-label={of ? t('specs.releases.code.askOf', { name: release.name }) : undefined} data-release-ask="">
      <Bot aria-hidden="true" className="size-4 shrink-0" />
      {t('specs.releases.code.ask')}
    </SecondaryButton>
  )
}

export function CompareCode({ orgId, from, to }: { orgId: string; from: Named; to: Named | null }) {
  const { t } = useTranslation()
  useFlag('specs.code_releases', orgId)
  if (!compareCodeShown(orgId, from, to)) return null
  return (
    <SecondaryButton className="gap-1.5" onClick={() => compareCode(orgId, from.projectId, from, to)} data-release-compare-code="">
      <Bot aria-hidden="true" className="size-4 shrink-0" />
      {t('specs.releases.code.compare')}
    </SecondaryButton>
  )
}
