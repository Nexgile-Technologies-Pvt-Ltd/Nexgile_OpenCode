/**
 * Where an artifact opens from a card (ART-21 #254, ART-22 #255): **Open** shows it in the side
 * panel of the chat the card is in (the chat page provides `ArtifactPanelContext`), else in the
 * full page view; **Open full page** always goes to the page (`artifacts/<id>/v/<n>`).
 */

import * as React from 'react'
import { toast } from 'sonner'
import i18n from 'i18next'
import { navigate, routes } from '@/lib/navigate'

export interface ArtifactOpenTarget {
  id: string
  /** The version to show; the latest (followed as it changes) when absent */
  version?: number
}

export interface ArtifactPanelOpener {
  /** Shows the target beside the chat. `focus: false` leaves the keyboard where it is (an automatic open). */
  open(target: ArtifactOpenTarget, options?: { focus?: boolean }): void
}

/** The side panel of the chat around a card; null outside a chat page. */
export const ArtifactPanelContext = React.createContext<ArtifactPanelOpener | null>(null)

/** Opens the artifact in the full page view, at `version` when given. */
export function openArtifactPage(target: ArtifactOpenTarget): void {
  navigate(routes.view.artifacts(target.id, target.version))
}

/** Opens the artifact beside the chat when there is a panel, else in the full page view. */
export function openArtifact(target: ArtifactOpenTarget, panel: ArtifactPanelOpener | null): void {
  if (panel) panel.open(target)
  else openArtifactPage(target)
}

/**
 * **Open in browser**: the artifact in its own browser-view window, the way the Coding Agent opens
 * one in a browser tab (the window shows it with Comment, Edit, Export and the ⋯ menu). `version`:
 * that version, else the latest, followed as it changes. A window already showing it comes forward.
 */
export async function openArtifactInBrowser(workspaceId: string | null | undefined, target: ArtifactOpenTarget & { name?: string }): Promise<void> {
  if (!workspaceId) return
  try {
    await window.electronAPI.openArtifactWindow(workspaceId, target.id, {
      ...(target.version ? { version: target.version } : {}),
      ...(target.name ? { name: target.name } : {}),
    })
  } catch (err) {
    toast.error(i18n.t('artifacts.browser.openFailed'), { description: err instanceof Error ? err.message : String(err) })
  }
}
