/**
 * What the bar of a frozen release or baseline says on the new screens (SHL-6): that it is frozen and since when, **Compare**, and
 * the rest of what can be done with it in the menu. What it holds, its date and its code stand on one line under it.
 */
import { useTranslation } from 'react-i18next'
import { Bot, Download, GitCompareArrows, Lock, Package } from 'lucide-react'
import type { Release, SpecProjectDetail } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import type { OwnInBar } from '../components/FrameBar'
import { releaseComparePath, releasesPath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { askAboutRelease, askReleaseShown } from './ask-agent'
import { RELEASE_KIND_KEYS } from './model'
import { useCodeWords, useFrozenWords, useHolds, type ReleaseDownload } from './parts'

/** Null: it is not read yet. */
export function useReleaseInBar(org: CurrentOrg, project: SpecProjectDetail, release: Release | null, download: ReleaseDownload): OwnInBar | undefined {
  const { t } = useTranslation()
  const frozen = useFrozenWords()
  // the menu is made again when the switches are known
  useFlag('specs.code_releases', org.orgId)
  if (!release) return undefined
  return {
    state: { label: t(RELEASE_KIND_KEYS[release.kind]), icon: Lock },
    fact: frozen(release),
    action: { id: 'compare', label: t('specs.releases.compare.button'), icon: GitCompareArrows, primary: false, href: releaseComparePath(org.slug, project.key, release.id), data: { 'data-release-compare': '' } },
    entries: [
      { id: 'download', label: t(download.busy ? 'specs.releases.download.busy' : 'specs.releases.download.button'), icon: Download, busy: download.busy, data: { 'data-release-download': '' }, onSelect: download.start },
      askReleaseShown(org.orgId, release) && { id: 'ask', label: t('specs.releases.code.ask'), icon: Bot, data: { 'data-release-ask': '' }, onSelect: () => askAboutRelease(org.orgId, release.projectId, release) },
      { id: 'releases', label: t('specs.releases.back'), icon: Package, href: releasesPath(org.slug, project.key), data: { 'data-releases-back': '' } },
    ],
  }
}

/** Under the bar: what it holds, its date and the code it stands for; its note; and that nothing here changes. */
export function ReleaseInShort({ release: r }: { release: Release }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const holds = useHolds()
  const code = useCodeWords()
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-release-in-short={r.id}>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1 wrap-anywhere">
        <span className="font-medium">{holds(r)}</span>
        {r.date && <span className="text-foreground/70">{t('specs.releases.form.date')}: <time dateTime={r.date}>{day(r.date)}</time></span>}
        {r.repositories.length > 0 && <span className="text-foreground/70">{t('specs.releases.form.code')}: {code(r)}</span>}
      </p>
      {r.note && <p className="max-w-3xl whitespace-pre-line wrap-anywhere" data-release-note="">{r.note}</p>}
      <p className="text-foreground/70">{t('specs.releases.view.readOnly')}</p>
    </div>
  )
}
