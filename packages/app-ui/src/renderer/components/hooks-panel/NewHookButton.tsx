/** The Hooks navigator's header buttons: starter hooks (the gallery) and "+" (the new-hook form). */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LayoutGrid, Plus } from 'lucide-react'
import { HeaderIconButton } from '@/components/ui/HeaderIconButton'
import { useRoleAllows } from '@/host'
import { navigate, routes } from '@/lib/navigate'
import { HookFormDialog } from './HookFormDialog'
import { StarterHooksDialog } from './StarterHooksDialog'

export function NewHookButton({ workspaceId, workingDirectory }: { workspaceId: string; workingDirectory?: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const maySave = useRoleAllows('hooks:save')
  if (!maySave) return null
  return (
    <>
      <HeaderIconButton
        icon={<LayoutGrid className="h-4 w-4" />}
        tooltip={t('hooks.gallery.title')}
        onClick={() => setGalleryOpen(true)}
      />
      <HeaderIconButton
        icon={<Plus className="h-4 w-4" />}
        tooltip={t('hooks.newHook')}
        onClick={() => setOpen(true)}
      />
      <HookFormDialog
        open={open}
        onOpenChange={setOpen}
        workspaceId={workspaceId}
        workingDirectory={workingDirectory}
        onSaved={(saved) => navigate(routes.view.hooks(saved.scope, saved.id))}
      />
      <StarterHooksDialog
        open={galleryOpen}
        onOpenChange={setGalleryOpen}
        workspaceId={workspaceId}
        workingDirectory={workingDirectory}
      />
    </>
  )
}
