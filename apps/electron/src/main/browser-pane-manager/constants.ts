/**
 * Constants used by BrowserPaneManager: timeouts, limits, toolbar IPC channels, partitions and the theme-color extractor script.
 *
 * Split out of browser-pane-manager.ts (issue #90); browser-pane-manager.ts re-exports the public names.
 */

export const VITE_DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL

export const TOOLBAR_LOAD_MAX_RETRIES = 4

export const TOOLBAR_LOAD_RETRY_DELAY_MS = 500

export const TOOLBAR_HEIGHT = 48

export const MAX_CONSOLE_LOG_ENTRIES = 500

export const MAX_NETWORK_LOG_ENTRIES = 500

export const MAX_DOWNLOAD_LOG_ENTRIES = 200

export const DEFAULT_WAIT_TIMEOUT_MS = 10_000

export const DEFAULT_WAIT_POLL_MS = 100

export const SCREENSHOT_HIDDEN_CAPTURE_ATTEMPTS = 3

export const SCREENSHOT_RETRY_DELAY_MS = 120

/** How long a capture waits for the page to paint (two animation frames) before calling it stale. */
export const SCREENSHOT_FRAME_TIMEOUT_MS = 400

export const SCREENSHOT_RESCUE_FRAME_TIMEOUT_MS = 1_000

export const STALE_FRAME_WARNING = 'The page did not paint a new frame, so this capture may show an older one.'

/**
 * How long a screenshot waits for Electron's capture. A page that stops drawing never answers it:
 * one call waited 8 min 49 s until the person reloaded the page.
 */
export const SCREENSHOT_CAPTURE_TIMEOUT_MS = 10_000

/**
 * How long Chromium's cache-only lookup of a page's font waits for the fetch of the same address
 * that follows it (within a few ms when measured) before it is listed as a failed request.
 */
export const CACHE_MISS_FOLLOW_UP_MS = 2_000

export const SCREENSHOT_NETWORK_IDLE_TIMEOUT_MS = 1_000

export const SCREENSHOT_NETWORK_IDLE_MS = 300

export const THEME_COLOR_SIGNAL_PREFIX = '__craft_theme_color__:'

export const THEME_COLOR_NULL_SENTINEL = '__NULL__'

export const THEME_OBSERVER_MIN_INTERVAL_MS = 120

export const EARLY_THEME_EXTRACTION_DELAY_MS = 100

/** The new-tab page; the workflow recorder (server-core, RUN-18) skips it, so it is defined there. */
export { BROWSER_EMPTY_STATE_PAGE } from '@nexgile/server-core/browser/workflow-recorder/recorder'

export const NEXGILE_DEEPLINK_SCHEME_PREFIX = `${process.env.NEXGILE_DEEPLINK_SCHEME || 'nexgilecode'}://`

export const THEME_COLOR_EXTRACTOR_FN = String.raw`
() => {
  const toHex = (r, g, b) => '#' + [r, g, b].map(c => c.toString(16).padStart(2, '0')).join('');

  const parseColor = (str) => {
    if (!str) return null;
    str = str.trim();
    const hm = /^#([0-9a-f]{3,8})$/i.exec(str);
    if (hm) {
      const h = hm[1];
      let r, g, b;
      if (h.length === 3) { r = parseInt(h[0]+h[0],16); g = parseInt(h[1]+h[1],16); b = parseInt(h[2]+h[2],16); }
      else if (h.length >= 6) { r = parseInt(h.slice(0,2),16); g = parseInt(h.slice(2,4),16); b = parseInt(h.slice(4,6),16); }
      else return null;
      return toHex(r, g, b);
    }
    const rm = str.match(/rgba?[\(]\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/);
    if (rm) return toHex(+rm[1], +rm[2], +rm[3]);
    return null;
  };

  const parseBg = (el) => {
    if (!el) return null;
    const bg = getComputedStyle(el).backgroundColor;
    if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return null;
    return parseColor(bg);
  };

  // 1. theme-color meta — respect media attribute for light/dark
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  for (const m of metas) {
    const media = m.getAttribute('media');
    if (media && !window.matchMedia(media).matches) continue;
    const c = parseColor(m.content);
    if (c) return c;
  }

  // 2. Safari-like approach: sample fixed/sticky elements at viewport top-center
  const els = document.elementsFromPoint(window.innerWidth / 2, 4);
  for (const el of els) {
    if (el === document.documentElement || el === document.body) continue;
    const style = getComputedStyle(el);
    const pos = style.position;
    if (pos !== 'fixed' && pos !== 'sticky') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < window.innerWidth * 0.8) continue;
    const c = parseBg(el);
    if (c) return c;
  }

  // 3. Fallback: body then html
  return parseBg(document.body) || parseBg(document.documentElement) || null;
}
`

/** IPC channels for the browser toolbar preload */
export const TOOLBAR_CHANNELS = {
  NAVIGATE: 'browser-toolbar:navigate',
  GO_BACK: 'browser-toolbar:go-back',
  GO_FORWARD: 'browser-toolbar:go-forward',
  RELOAD: 'browser-toolbar:reload',
  STOP: 'browser-toolbar:stop',
  MENU_GEOMETRY: 'browser-toolbar:menu-geometry',
  FORCE_CLOSE_MENU: 'browser-toolbar:force-close-menu',
  HIDE: 'browser-toolbar:hide',
  BRING_BACK: 'browser-toolbar:bring-back',
  DESTROY: 'browser-toolbar:destroy',
  STATE_UPDATE: 'browser-toolbar:state-update',
  THEME_COLOR: 'browser-toolbar:theme-color',
} as const

export const BROWSER_PANE_SESSION_PARTITION = 'persist:browser-pane'

export const SESSION_PARTITION = BROWSER_PANE_SESSION_PARTITION

export const MAX_POPUP_EVENTS = 20
