import { openFileFromSettings } from '@/atoms/workbench'
import { hostShowsSavedFiles } from '@/host'

/**
 * Open a settings file (a mode's config or rules, the design tokens, `browser.json`) to be edited.
 *
 * On the desktop that is the person's own editor (`openExternally`). In the browser the file is on the workspace's
 * machine: the platform's opener would download a copy, whose changes go nowhere, so the app's editor opens it.
 */
export function openSettingsFile(path: string, openExternally?: (path: string) => void): void {
  if (openExternally && hostShowsSavedFiles()) openExternally(path)
  else openFileFromSettings(path)
}
