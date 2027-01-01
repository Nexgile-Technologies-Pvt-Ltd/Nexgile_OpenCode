import type { TFunction } from 'i18next'
import { FileDown, FileText, Plus, Workflow } from 'lucide-react'
import { SPEC_FEATURE_LIMITS } from '@nexgile/platform-client'
import type { OwnInBar } from '../components/FrameBar'

/** What the bar of the page of the features has. A project without a feature has the button in its empty place, and one that is full has none. */
export function featuresInBar(t: TFunction, { count, mayCreate, usesAi = true, isOnePage = false, downloads = null, onNew, onDesigns }: { count: number; mayCreate: boolean; /** DPH-7: a feature has its page before anything of it is built, so nothing is said of today. */ isOnePage?: boolean; /** The list of designs is for having the agent write them; each feature's page names its own. */ usesAi?: boolean; /** WLK-1: the whole specification as a file, for whoever sees all of the project. */ downloads?: { files: boolean; one(): void; file(): void } | null; onNew(): void; onDesigns(): void }): OwnInBar {
  const isStarted = count > 0
  return {
    fact: isOnePage ? t('specs.onePage.featuresFact') : t('specs.features.page.fact'),
    action: isStarted && count < SPEC_FEATURE_LIMITS.perProject && mayCreate && { id: 'new', label: t('specs.features.page.newFeature'), icon: Plus, data: { 'data-new-feature': '' }, onSelect: onNew },
    entries: [
      isStarted && usesAi && { id: 'designs', label: t('specs.featureDesigns.dialog.title'), icon: Workflow, data: { 'data-feature-designs-open': '' }, onSelect: onDesigns },
      isStarted && downloads?.files && { id: 'wordFile', label: t('specs.docFiles.action'), icon: FileText, data: { 'data-document-file-button': 'page' }, onSelect: downloads.file },
      isStarted && downloads && { id: 'oneFile', label: t('specs.repo.combined.button'), icon: FileDown, data: { 'data-combined-download': 'complete' }, onSelect: downloads.one },
    ],
  }
}
