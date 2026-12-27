/**
 * The window in which a person signs in somewhere else: at the provider of a workspace's source (`source-oauth.ts`), or at a
 * system that the agent asks for them (`../system-sign-in/use-system-sign-in.ts`).
 */
export const SIGN_IN_POPUP_NAME = 'nexgile-source-sign-in'
export const SIGN_IN_POPUP_FEATURES = 'popup,width=520,height=720'

/** The part of a popup that a sign-in uses: where it goes, and closing it. */
export interface SignInPopup {
  location: { href: string }
  close(): void
  /** It was open before this click: the window of a sign-in that was started over, or that this page began before a reload */
  reused?: boolean
}

/** Whether a window shows a page: what it shows of another site cannot be read. */
function showsPage(popup: Window): boolean {
  try {
    return popup.location.href !== 'about:blank'
  } catch {
    return true
  }
}

/**
 * The browser's popup, opened at once (in the click). It is opened without an address, so that a window of its name that
 * is still open keeps its page until the provider's address comes. `about:blank` would take the app's
 * `Cross-Origin-Opener-Policy` with it, by which the browser cuts such a window off from this tab: the provider's
 * address never reached it, and it stayed empty after **Start over**.
 */
export function browserSignInPopup(name = SIGN_IN_POPUP_NAME): SignInPopup | null {
  try {
    const popup = window.open('', name, SIGN_IN_POPUP_FEATURES)
    if (!popup) return null
    const reused = showsPage(popup)
    if (reused) popup.focus()
    return { location: popup.location, close: () => { popup.close() }, reused }
  } catch {
    return null
  }
}
