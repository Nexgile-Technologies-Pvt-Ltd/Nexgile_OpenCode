/**
 * The web app's creation tab (WEB-09 step 9): mounts a creation's browser view
 * (`artifact-web-view.tsx`) on a host, the way `mountApp` mounts the whole app: the host first
 * (`window.electronAPI`), then the crash reporter, i18n, and only then the view's modules, which
 * read the host and the page's query while they load.
 */
import ReactDOM from 'react-dom/client'
import { setupI18n } from '@nexgile/shared/i18n'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { installAppHost } from './host'
import { crashBeforeSend } from './host/crash-filter'
import type { AppHost } from './host/types'
import type { MountOptions } from './mount'

export async function mountArtifactWebView(host: AppHost, root: HTMLElement, options: MountOptions = {}): Promise<void> {
  installAppHost(host)
  try {
    host.crash.init({ beforeSend: crashBeforeSend })
  } catch (error) {
    host.logger.error('[app-host] The crash reporter did not start; the creation shows without crash reports.', error)
  }
  setupI18n([LanguageDetector, initReactI18next])
  const { ArtifactWebRoot } = await import('./artifact-web-view')
  ReactDOM.createRoot(root).render(options.wrap ? options.wrap(<ArtifactWebRoot />) : <ArtifactWebRoot />)
}
