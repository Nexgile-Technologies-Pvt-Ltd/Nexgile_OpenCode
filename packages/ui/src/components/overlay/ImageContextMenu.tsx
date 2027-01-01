import type { CSSProperties, ReactElement } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { usePlatform, type ImageContextAction, type ImageContextSource } from '../../context/PlatformContext'
import { useTranslation } from 'react-i18next'

/** The same image actions in chat, the composer, and image previews. */
export function ImageContextMenu({ children, image, onNavigateAway }: {
  children: ReactElement
  image: ImageContextSource
  onNavigateAway?: () => void
}) {
  const { t } = useTranslation()
  const { onImageContextAction, fileManagerName, revealLabel } = usePlatform()
  if (!onImageContextAction) return children

  const actions: [ImageContextAction, string][] = [
    ['open-tab', t('preview.image.openImageInNewTab')],
    ['add-to-chat', t('preview.image.addToChat')],
    ['copy', t('preview.image.copyImage')],
    ['reveal', revealLabel ?? t('preview.image.openIn', { manager: fileManagerName || 'Explorer' })],
    ['download', t('preview.image.downloadACopy')],
  ]

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className="popover-styled min-w-52 p-1 font-sans text-foreground"
          style={{ zIndex: 'var(--z-floating-menu, 400)', WebkitAppRegion: 'no-drag' } as CSSProperties}
          onClick={event => event.stopPropagation()}
        >
          {actions.map(([action, label]) => (
            <ContextMenu.Item
              key={action}
              className="relative flex min-h-row-menu cursor-default select-none items-center rounded-md px-3 text-label outline-hidden focus:bg-fill-hover"
              onSelect={() => {
                void onImageContextAction(action, image).then(success => {
                  if (success && (action === 'open-tab' || action === 'add-to-chat')) onNavigateAway?.()
                })
              }}
            >{label}</ContextMenu.Item>
          ))}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
