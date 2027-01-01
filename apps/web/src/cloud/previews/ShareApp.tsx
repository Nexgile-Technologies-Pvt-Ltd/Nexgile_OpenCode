/**
 * SHW-2: **Share** beside an app that runs in the workspace (`HostPreviews`), in the Browser panel, on the card of a thread whose app runs, and beside a
 * workstream's Run. The card behind it is `ShareCard`.
 */
import { lazy, Suspense, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { i18n } from '@nexgile/shared/i18n'
import { Share2 } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { HostPreviews, HostPreviewsProps } from '@/host/types'
import { withCoworkStrings } from '../../app-strings'
import { useSetFlag } from '../../shell/flags'
import type { SharePlace } from './ShareCard'
import { sharedAlready } from './share-model'
import { createShareStore, useShares } from './share-store'

const ShareCard = lazy(withCoworkStrings(i18n, () => import('./ShareCard')))

/** The part of the shared app that shows **Share**, for the apps of one workspace. */
export function workspacePreviews({ workspaceId, ...place }: SharePlace & { workspaceId: string }): HostPreviews {
  const store = createShareStore({ client: place.client, orgId: place.orgId, workspaceId })
  return {
    useIsOffered() {
      const isOn = useSetFlag('cloud.previews', place.orgId)
      return (useShares(isOn ? store : null, false).list?.may.audiences.length ?? 0) > 0
    },
    Share: function ShareApp(of: HostPreviewsProps) {
      const { t } = useTranslation()
      const id = useId()
      const isOn = useSetFlag('cloud.previews', place.orgId)
      const { list } = useShares(isOn ? store : null, false)
      const [isOpen, setOpen] = useState(false)
      if (!isOn || !list) return null
      const existing = sharedAlready(list.previews, of)
      // Nothing to look at, and nothing to do
      if (list.may.audiences.length === 0 && !existing) return null
      const label = t('cloud.share.button')
      return (
        <Popover open={isOpen} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            {of.look === 'icon' ? (
              <button type="button" aria-label={label} title={label} data-share="" data-shared={existing ? '' : undefined} className="relative flex size-8 shrink-0 items-center justify-center rounded-md text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground aria-expanded:bg-fill-hover">
                <Share2 aria-hidden="true" className="size-[17px]" strokeWidth={1.75} />
                {existing && <span className="absolute right-1 top-1 size-1.5 rounded-full bg-accent-solid" aria-hidden="true" />}
              </button>
            ) : (
              <button type="button" data-share="" data-shared={existing ? '' : undefined} className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-label-sm font-medium hover:bg-fill-hover aria-expanded:bg-fill-hover max-sm:min-h-11 pointer-coarse:min-h-11">
                <Share2 aria-hidden="true" className="size-3" />
                {existing ? t('cloud.share.buttonShared') : t('cloud.share.buttonShort')}
              </button>
            )}
          </PopoverTrigger>
          <PopoverContent align="end" collisionPadding={12} aria-labelledby={`${id}-title`} className="max-h-(--radix-popover-content-available-height) w-[min(24rem,calc(100vw-1.5rem))] overflow-y-auto">
            {isOpen && (
              <Suspense fallback={<p id={`${id}-title`} role="status" className="text-label-sm text-secondary">{t('web.shell.loading')}</p>}>
                <ShareCard of={of} store={store} place={place} titleId={`${id}-title`} />
              </Suspense>
            )}
          </PopoverContent>
        </Popover>
      )
    },
  }
}
