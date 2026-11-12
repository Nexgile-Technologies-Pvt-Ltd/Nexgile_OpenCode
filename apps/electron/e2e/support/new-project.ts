/**
 * The New project dialog's way to start a project. It has no Start from scratch: a project starts
 * from an existing folder (or another project).
 */
import { mkdirSync } from 'node:fs'
import { expect, type ElectronApplication, type Page } from '@playwright/test'

/**
 * In the open New project dialog: Use an existing folder, with `folder` (made if missing) picked in
 * the folder picker. The form stays open with the folder set and named after it, for the test to
 * rename the project and Create (which waits until the folder was checked).
 */
export async function useExistingFolder(app: ElectronApplication, window: Page, folder: string): Promise<void> {
  mkdirSync(folder, { recursive: true })
  await app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, [folder])
  const dialog = window.getByRole('dialog')
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await expect(dialog.getByRole('textbox', { name: 'Folder', exact: true })).toHaveValue(folder)
}
