/**
 * The project page while Threads is on (`ProjectWorkspace`, Claude's project view): the project chat
 * fills the page; the header's Threads, Artifacts, Library and ··· (Scheduled tasks, Settings) open a panel at
 * its right, and Settings open as a pop-up with a menu of sections.
 */
import { expect, type Page } from '@playwright/test'

export type ProjectPanel = 'threads' | 'library' | 'schedules' | 'artifacts'
export type ProjectSettingsSection = 'general' | 'memory' | 'environment' | 'tools' | 'approvals' | 'usage' | 'notifications' | 'advanced'

const PANEL_TEST_ID: Record<ProjectPanel, string> = {
  threads: 'threads-panel',
  library: 'library-panel',
  schedules: 'schedules-panel',
  artifacts: 'artifacts-panel',
}

/** The open project's page (its chat, header and panel). */
export const projectWorkspace = (window: Page) => window.getByTestId('project-workspace')

const PANEL_BUTTON_TEST_ID: Record<Exclude<ProjectPanel, 'schedules'>, string> = {
  threads: 'project-threads-button',
  library: 'project-library-button',
  artifacts: 'project-artifacts-button',
}

/** Opens a panel at the right of the project chat; a header button that is pressed again closes it, so an open panel is left as it is. */
export async function openProjectPanel(window: Page, panel: ProjectPanel): Promise<void> {
  const shown = window.getByTestId(PANEL_TEST_ID[panel])
  if (await shown.isVisible()) return
  if (panel === 'schedules') {
    await window.getByTestId('project-more-menu').click()
    await window.getByTestId('project-menu-schedules').click()
  } else {
    // Decided by the header button, not by the panel: the panel this project kept open can still be drawing when the
    // page shows, and a click then closes it (project-library and project-memory now and then on the Linux and
    // macOS runners, Tests run 48772606866)
    const button = window.getByTestId(PANEL_BUTTON_TEST_ID[panel])
    await expect(button).toBeVisible()
    if (await button.getAttribute('aria-pressed') !== 'true') await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
  }
  await expect(shown).toBeVisible()
}

/** Closes the panel at the right of the project chat (a thread, the threads list, the Library…). */
export async function closeProjectPanel(window: Page): Promise<void> {
  const panel = window.getByTestId('project-panel')
  if (!(await panel.isVisible())) return
  const close = panel.getByTestId('project-panel-close').or(panel.getByTestId('threads-panel-close')).or(panel.getByTestId('thread-pane-close'))
    .or(panel.getByTestId('artifact-side-panel').getByRole('button', { name: 'Close creation' }))
  await close.first().click()
  await expect(panel).toBeHidden()
}

/** Opens the project's Settings pop-up on a section. */
export async function openProjectSettings(window: Page, section: ProjectSettingsSection = 'general'): Promise<void> {
  const dialog = window.getByTestId('project-settings-dialog')
  if (!(await dialog.isVisible())) {
    await window.getByTestId('project-more-menu').click()
    await window.getByTestId('project-more-settings').click()
    await expect(dialog).toBeVisible()
  }
  await dialog.locator(`[data-settings-section="${section}"]`).click()
  await expect(dialog.getByTestId(`project-settings-page-${section}`)).toBeVisible()
}

/** Closes the project's Settings pop-up. */
export async function closeProjectSettings(window: Page): Promise<void> {
  const dialog = window.getByTestId('project-settings-dialog')
  // A menu just chosen from stays mounted for its exit animation (40 to 70 ms measured), and an
  // Escape in that time closes the menu, not the dialog, as it would for a person that quick
  await expect(window.locator('[data-slot="popover-content"], [data-slot="dropdown-menu-content"], [data-slot="select-content"]')).toHaveCount(0)
  await window.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
}

/**
 * Settings → General: the project's folder emptied and saved, so it has none. Its sessions then
 * start in the workspace's default folder, and a scheduled run is a session, not a thread.
 */
export async function removeProjectFolder(window: Page): Promise<void> {
  await openProjectSettings(window, 'general')
  const general = window.getByTestId('project-settings-page-general')
  await general.getByPlaceholder('/absolute/path/to/folder').fill('')
  await general.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect(window.getByText('Workstream saved')).toBeVisible()
  await closeProjectSettings(window)
}

/** A new chat in the project (what "New session in {project}" was): New chat in its Threads panel. */
export async function newProjectChat(window: Page): Promise<void> {
  await openProjectPanel(window, 'threads')
  await window.getByTestId('threads-panel-new-chat').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
}

/**
 * Lets the coordinator start threads itself: sets **Start threads** to "Start without asking" on every project
 * of the first workspace, or on `slug` alone. A project proposes threads first by default (`startPolicy ?? 'propose'`,
 * since 71d4b560, #549), and then the coordinator's `start_thread` is refused, so a test whose fake coordinator
 * starts threads calls this once its project is made.
 */
export async function startThreadsWithoutAsking(window: Page, slug?: string): Promise<void> {
  await window.evaluate(async (only) => {
    const api = (globalThis as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const projects = await api.getProjects(workspace.id) as Array<{ config: { slug: string } }>
    const slugs = only ? [only] : projects.map(project => project.config.slug)
    if (slugs.length === 0) throw new Error('No project to let start threads')
    for (const each of slugs) await api.threads.updateProjectSettings(workspace.id, each, { startPolicy: 'start' })
  }, slug)
}
