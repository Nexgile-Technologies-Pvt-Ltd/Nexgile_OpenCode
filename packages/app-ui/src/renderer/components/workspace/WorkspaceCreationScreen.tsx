import { useState, useCallback } from "react"
import { useTranslation } from "react-i18next"
import { X } from "lucide-react"
import { motion } from "motion/react"
import { TITLE_BAR_CAPTION_INSET } from '../app-shell/TitleBar'
import { FullscreenOverlayBase } from "@nexgile/ui"
import { cn } from "@/lib/utils"
import { overlayTransitionIn } from "@/lib/animations"
import { AddWorkspaceStep_Choice } from "./AddWorkspaceStep_Choice"
import { AddWorkspaceStep_CreateNew } from "./AddWorkspaceStep_CreateNew"
import { AddWorkspaceStep_OpenFolder } from "./AddWorkspaceStep_OpenFolder"
import { AddWorkspaceStep_OpenCloud } from "./AddWorkspaceStep_OpenCloud"
import { useHostCapabilities } from "@/host"
import type { CloudWorkspaceChoice } from "@nexgile/shared/cloud/types"
import type { Workspace } from "../../../shared/types"
import { toast } from "sonner"

type CreationStep = 'choice' | 'create' | 'open' | 'cloud'

interface WorkspaceCreationScreenProps {
  /** Callback when a workspace is created successfully */
  onWorkspaceCreated: (workspace: Workspace) => void
  /** Callback when the screen is dismissed */
  onClose: () => void
  className?: string
}

/**
 * WorkspaceCreationScreen - Full-screen overlay for creating workspaces
 *
 * Obsidian-style flow:
 * 1. Choice: Create new workspace OR Open existing folder
 * 2a. Create: Enter name + choose location (default or custom)
 * 2b. Open: Browse folder OR create new folder at location
 * 2c. Cloud: Open a workspace that runs in Nexgile Cloud (HND-05, #470), listed
 *     from the computer's cloud account; shown when the host offers it
 *
 * There is no "Connect to remote server" option and no server address or token
 * field: Nexgile Code is desktop-only (issue #7), and a cloud workspace comes
 * from the Nexgile Cloud setting and its account.
 */
export function WorkspaceCreationScreen({
  onWorkspaceCreated,
  onClose,
  className,
}: WorkspaceCreationScreenProps) {
  const { t } = useTranslation()
  const [step, setStep] = useState<CreationStep>('choice')
  const [isCreating, setIsCreating] = useState(false)
  const offersCloud = useHostCapabilities().isMethodAvailable('addCloudWorkspace')

  // Wrap onClose to prevent closing during creation
  // FullscreenOverlayBase handles ESC key, this wrapper prevents closing when busy
  const handleClose = useCallback(() => {
    if (!isCreating) {
      onClose()
    }
  }, [isCreating, onClose])

  const handleCreateWorkspace = useCallback(async (folderPath: string, name: string) => {
    setIsCreating(true)
    try {
      const workspace = await window.electronAPI.createWorkspace(folderPath, name)
      onWorkspaceCreated(workspace)
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common.unknownError')
      toast.error(t('toast.failedToCreateWorkspace'), {
        description: message,
      })
    } finally {
      setIsCreating(false)
    }
  }, [onWorkspaceCreated])

  const handleAddCloudWorkspace = useCallback(async (choice: CloudWorkspaceChoice) => {
    setIsCreating(true)
    try {
      const workspace = await window.electronAPI.addCloudWorkspace(choice)
      onWorkspaceCreated(workspace)
    } catch (error) {
      const message = error instanceof Error ? error.message : t('common.unknownError')
      toast.error(t('toast.failedToCreateWorkspace'), {
        description: message,
      })
    } finally {
      setIsCreating(false)
    }
  }, [onWorkspaceCreated, t])

  const renderStep = () => {
    switch (step) {
      case 'choice':
        return (
          <AddWorkspaceStep_Choice
            onCreateNew={() => setStep('create')}
            onOpenFolder={() => setStep('open')}
            onOpenCloud={offersCloud ? () => setStep('cloud') : undefined}
          />
        )

      case 'create':
        return (
          <AddWorkspaceStep_CreateNew
            onBack={() => setStep('choice')}
            onCreate={handleCreateWorkspace}
            isCreating={isCreating}
          />
        )

      case 'open':
        return (
          <AddWorkspaceStep_OpenFolder
            onBack={() => setStep('choice')}
            onCreate={handleCreateWorkspace}
            isCreating={isCreating}
          />
        )

      case 'cloud':
        return (
          <AddWorkspaceStep_OpenCloud
            onBack={() => setStep('choice')}
            onAdd={handleAddCloudWorkspace}
            isCreating={isCreating}
          />
        )

      default:
        return null
    }
  }

  // FullscreenOverlayBase handles portal, traffic lights, and ESC key
  return (
    <FullscreenOverlayBase
      isOpen={true}
      onClose={handleClose}
      align="center"
      className={cn("z-splash flex flex-col bg-background", className)}
    >
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={overlayTransitionIn}
        className="flex flex-col flex-1"
      >
        {/* Header with drag region and close button (left of the window's caption buttons on Windows) */}
        <header
          className="titlebar-drag-region relative h-[50px] shrink-0 flex items-center justify-end px-6"
          style={{ paddingRight: `calc(${TITLE_BAR_CAPTION_INSET}px + 1.5rem)` }}
        >
          {/* Close button - explicitly no-drag */}
          <motion.button
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={overlayTransitionIn}
            onClick={(e) => {
              e.stopPropagation()
              handleClose()
            }}
            disabled={isCreating}
            className={cn(
              "titlebar-no-drag flex items-center justify-center p-2 rounded-[6px]",
              "bg-background shadow-minimal hover:bg-foreground-5",
              "text-muted-foreground hover:text-foreground",
              "transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              "mr-[-8px] mt-2",
              isCreating && "opacity-50 cursor-not-allowed"
            )}
            aria-label={t('common.close')}
          >
            <X className="h-4 w-4" />
          </motion.button>
        </header>

        {/* Main content */}
        <motion.main
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={overlayTransitionIn}
          className="relative flex flex-1 items-center justify-center p-8"
        >
          {renderStep()}
        </motion.main>
      </motion.div>
    </FullscreenOverlayBase>
  )
}
