/**
 * "Install on this computer" (EVR-1). A browser that can install the app says so once, early (`beforeinstallprompt`: Chrome and Edge),
 * and shows its own question when the page asks for it from a press. The event is held for the page of the notifications, which is
 * opened later or never; the browser's own sign in the address bar stays as it is.
 *
 * https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/How_to/Trigger_install_prompt
 */
interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let held: InstallPromptEvent | null = null
let hasInstalled = false
const listeners = new Set<() => void>()
const changed = () => {
  for (const listener of [...listeners]) listener()
}

/** At the start of the page, before anything loads later: the browser does not say it twice. */
export function holdInstallPrompt(page: Pick<Window, 'addEventListener'> = window): void {
  page.addEventListener('beforeinstallprompt', (event) => {
    held = event as InstallPromptEvent
    changed()
  })
  page.addEventListener('appinstalled', () => {
    held = null
    hasInstalled = true
    changed()
  })
}

/** Whether this window is the installed app, or it was installed from this page. */
export function isInstalledHere(): boolean {
  return hasInstalled || isApp()
}

/** Whether this window is the app: opened from the Home Screen, the dock or the start menu. */
export function isApp(): boolean {
  if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return true
  return ['standalone', 'fullscreen', 'minimal-ui', 'window-controls-overlay'].some((mode) => window.matchMedia(`(display-mode: ${mode})`).matches)
}

export type InstallState = 'app' | 'installed' | 'can' | 'by_hand'
export const installState = (): InstallState => (isApp() ? 'app' : hasInstalled ? 'installed' : held ? 'can' : 'by_hand')

export function onInstallChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The browser's question. It can be asked once; when the person closes it, the browser says it again on another visit. */
export async function install(): Promise<void> {
  const event = held
  if (!event) return
  held = null
  try {
    await event.prompt()
    if ((await event.userChoice).outcome === 'accepted') hasInstalled = true
  } catch {
    // the browser does not want to any more: the steps by hand stand there
  }
  changed()
}
