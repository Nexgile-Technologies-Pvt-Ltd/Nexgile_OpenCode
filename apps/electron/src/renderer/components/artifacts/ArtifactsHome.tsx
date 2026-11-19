import * as React from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { LoadingIndicator } from '@nexgile/ui'
import { useCompensateForStoplight } from '@/context/StoplightContext'
import { useNavigation } from '@/contexts/NavigationContext'
import { routes } from '@/lib/navigate'
import { artifactsAtom, artifactsLoadedAtom } from '@/atoms/artifacts'
import { formatShortAge } from '@/utils/session'
import { artifactTypeIcon } from './artifact-icons'
import { artifactTime } from './artifact-view-model'

/**
 * The artifacts list the viewer's "Back to artifacts" leads to (ART-16 #249). The gallery
 * (ART-27 #260) replaces it with tabs, search, filters and cards.
 */
export function ArtifactsHome() {
  const { t } = useTranslation()
  const { navigate } = useNavigation()
  const compensateForStoplight = useCompensateForStoplight()
  const artifacts = useAtomValue(artifactsAtom)
  const loaded = useAtomValue(artifactsLoadedAtom)
  const sorted = React.useMemo(
    () => [...artifacts].sort((a, b) => artifactTime(b.updatedAt) - artifactTime(a.updatedAt)),
    [artifacts],
  )

  return (
    <div className="flex h-full flex-col" data-testid="artifacts-home">
      <div
        data-panel-header=""
        className="flex h-12 shrink-0 items-center px-4"
        style={compensateForStoplight ? { paddingLeft: 'var(--titlebar-left-inset, 84px)' } : undefined}
      >
        <h1 className="text-label-lg font-semibold">{t('sidebar.artifacts')}</h1>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-3 pb-3">
        {!loaded ? (
          <div className="flex h-full items-center justify-center"><LoadingIndicator label={t('common.loading')} /></div>
        ) : sorted.length === 0 ? (
          <div className="flex h-full items-center justify-center text-label text-tertiary">{t('artifacts.home.empty')}</div>
        ) : (
          <ul className="mx-auto flex max-w-3xl flex-col gap-1">
            {sorted.map(a => {
              const Icon = artifactTypeIcon(a.type)
              return (
                <li key={a.id}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => navigate(routes.view.artifacts(a.id))}
                  >
                    <Icon className="size-4 shrink-0 text-secondary" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-label font-medium">{a.name}</span>
                      <span className="block truncate text-label-sm text-tertiary">{a.description}</span>
                    </span>
                    <span className="shrink-0 text-label-sm tabular-nums text-tertiary">{formatShortAge(artifactTime(a.updatedAt))}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
