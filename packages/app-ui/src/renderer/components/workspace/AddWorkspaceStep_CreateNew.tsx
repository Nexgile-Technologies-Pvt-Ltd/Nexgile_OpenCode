import { useState, useEffect, useCallback } from "react"
import { useTranslation } from "react-i18next"
import { ArrowLeft } from "lucide-react"
import { cn } from "@/lib/utils"
import { slugify } from "@/lib/slugify"
import { Input } from "../ui/input"
import { Button } from "../ui/button"
import { AddWorkspaceContainer, AddWorkspaceStepHeader, AddWorkspaceSecondaryButton, AddWorkspacePrimaryButton } from "./primitives"
import { AddWorkspace_RadioOption } from "./AddWorkspace_RadioOption"
import { useDirectoryPicker } from "@/hooks/useDirectoryPicker"
import { ServerDirectoryBrowser } from "@/components/ServerDirectoryBrowser"

type LocationOption = 'default' | 'custom'

interface AddWorkspaceStep_CreateNewProps {
  onBack: () => void
  onCreate: (folderPath: string, name: string) => Promise<void>
  isCreating: boolean
}

/**
 * AddWorkspaceStep_CreateNew - Create a new workspace
 *
 * Fields:
 * - Workspace name (required)
 * - Location: Default (the app's workspaces folder, under NEXGILE_CONFIG_DIR when set) or Custom
 */
export function AddWorkspaceStep_CreateNew({
  onBack,
  onCreate,
  isCreating
}: AddWorkspaceStep_CreateNewProps) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [locationOption, setLocationOption] = useState<LocationOption>('default')
  const [customPath, setCustomPath] = useState<string | null>(null)
  // The folder of the name, and where the default location puts it: the app's own workspaces folder,
  // which follows NEXGILE_CONFIG_DIR (the main process answers with the path it would check).
  const [folder, setFolder] = useState<{ name: string; slug: string; path: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isValidating, setIsValidating] = useState(false)

  const wanted = name.trim()
  const found = folder?.name === wanted ? folder : null
  const finalPath = !found
    ? null
    : locationOption === 'default'
      ? found.path
      : customPath ? joinFolder(customPath, found.slug) : null

  // Find the folder and check that it is free when the name changes
  useEffect(() => {
    if (!wanted) {
      setError(null)
      return
    }

    let current = true
    const findFolder = async () => {
      setIsValidating(true)
      try {
        const next = await folderFor(wanted, slug => window.electronAPI.checkWorkspaceSlug(slug))
        if (!current) return
        setFolder({ name: wanted, slug: next.slug, path: next.path })
        setError(next.exists ? t('workspaceCreation.aWorkspaceNamedAlreadyExists', { slug: next.slug }) : null)
      } catch (err) {
        console.error('Failed to validate workspace slug:', err)
      } finally {
        if (current) setIsValidating(false)
      }
    }

    // Debounce validation
    const timeout = setTimeout(findFolder, 300)
    return () => {
      current = false
      clearTimeout(timeout)
    }
  }, [wanted])

  const handleFolderSelected = useCallback((path: string) => {
    setCustomPath(path)
  }, [])

  const {
    pickDirectory,
    showServerBrowser,
    serverBrowserMode,
    cancelServerBrowser,
    confirmServerBrowser,
  } = useDirectoryPicker(handleFolderSelected)

  const handleCreate = useCallback(async () => {
    if (!name.trim() || !finalPath || error) return
    await onCreate(finalPath, name.trim())
  }, [name, finalPath, error, onCreate])

  const canCreate = name.trim() && finalPath && !error && !isValidating && !isCreating

  return (
    <AddWorkspaceContainer>
      {/* Back button */}
      <button
        onClick={onBack}
        disabled={isCreating}
        className={cn(
          "self-start flex items-center gap-1 text-sm text-muted-foreground",
          "hover:text-foreground transition-colors mb-4",
          isCreating && "opacity-50 cursor-not-allowed"
        )}
      >
        <ArrowLeft className="h-4 w-4" />
        {t("common.back")}
      </button>

      <AddWorkspaceStepHeader
        title={t("workspace.createWorkspace")}
        description={t("workspace.createWorkspaceDesc")}
      />

      <div className="mt-6 w-full space-y-6">
        {/* Workspace name */}
        <div className="space-y-2">
          <label className="block text-sm font-medium text-foreground mb-2.5">
            {t("workspace.nameLabel")}
          </label>
          <div className="bg-background shadow-minimal rounded-lg">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("workspace.myWorkspace")}
              disabled={isCreating}
              autoFocus
              className="border-0 bg-transparent shadow-none"
            />
          </div>
          {error && (
            <p className="text-xs text-destructive">{error}</p>
          )}
        </div>

        {/* Location selection */}
        <div className="space-y-3">
          <label className="block text-sm font-medium text-foreground mb-2.5">
            {t("workspace.locationLabel")}
          </label>

          {/* Default location option */}
          <AddWorkspace_RadioOption
            name="location"
            checked={locationOption === 'default'}
            onChange={() => setLocationOption('default')}
            disabled={isCreating}
            title={t("workspace.defaultLocation")}
            subtitle={locationOption === 'default' && finalPath ? finalPath : t("workspace.underDefaultFolder")}
          />

          {/* Custom location option */}
          <AddWorkspace_RadioOption
            name="location"
            checked={locationOption === 'custom'}
            onChange={() => setLocationOption('custom')}
            disabled={isCreating}
            title={t("workspace.chooseLocation")}
            subtitle={customPath || t("workspace.pickLocation")}
            action={locationOption === 'custom' ? (
              <AddWorkspaceSecondaryButton
                onClick={(e) => {
                  e.preventDefault()
                  pickDirectory()
                }}
                disabled={isCreating}
              >
                {t("common.browse")}
              </AddWorkspaceSecondaryButton>
            ) : undefined}
          />
        </div>

        {/* Create button */}
        <AddWorkspacePrimaryButton
          onClick={handleCreate}
          disabled={!canCreate}
          loading={isCreating}
          loadingText={t("workspace.creating")}
        >
          {t("common.create")}
        </AddWorkspacePrimaryButton>
      </div>
      <ServerDirectoryBrowser
        open={showServerBrowser}
        mode={serverBrowserMode}
        onSelect={confirmServerBrowser}
        onCancel={cancelServerBrowser}
      />
    </AddWorkspaceContainer>
  )
}

/**
 * The folder a workspace of this name gets, and whether there is one already. A name without Latin letters
 * ("望店") says nothing a folder name could be made of: it gets the first free one of `workspace`, `workspace-2`, …
 */
export async function folderFor(
  name: string,
  check: (slug: string) => Promise<{ exists: boolean; path: string }>,
): Promise<{ slug: string; path: string; exists: boolean }> {
  const own = slugify(name)
  if (own) return { slug: own, ...(await check(own)) }
  for (let n = 1; ; n++) {
    const slug = n === 1 ? 'workspace' : `workspace-${n}`
    const result = await check(slug)
    if (!result.exists) return { slug, ...result }
  }
}

/** A folder inside `parent`, with the separator `parent` already uses (backslashes on Windows). */
export function joinFolder(parent: string, child: string): string {
  const sep = parent.includes('\\') && !parent.includes('/') ? '\\' : '/'
  return parent.endsWith(sep) ? `${parent}${child}` : `${parent}${sep}${child}`
}
