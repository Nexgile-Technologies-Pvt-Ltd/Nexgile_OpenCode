/** What a shared module must not do (check-app-ui-browser.test.ts): name a module of the desktop app, even in a `try`. */
export function desktopLog(): unknown {
  try {
    return require('electron-log/main')
  } catch {
    return null
  }
}
