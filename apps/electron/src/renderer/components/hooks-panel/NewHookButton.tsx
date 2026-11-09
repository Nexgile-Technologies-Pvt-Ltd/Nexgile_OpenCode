/** The Hooks navigator's "+" button: opens the new-hook form, then the saved hook. */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import { HeaderIconButton } from '@/components/ui/HeaderIconButton'
import { navigate, routes } from '@/lib/navigate'
import { HookFormDialog } from './HookFormDialog'

export function NewHookButton({ workspaceId, workingDirectory }: { workspaceId: string; workingDirectory?: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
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
    </>
  )
}
