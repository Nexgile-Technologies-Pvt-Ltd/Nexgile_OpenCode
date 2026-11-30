/**
 * Open in browser: what the desktop's browser page draws (`artifact-web.tsx` built its
 * `window.electronAPI` first): the creation's view (`artifact-web-view.tsx`) in the page's root.
 */

import ReactDOM from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { setupI18n } from '@nexgile/shared/i18n'
import { ArtifactWebRoot } from './artifact-web-view'

setupI18n([LanguageDetector, initReactI18next])

ReactDOM.createRoot(document.getElementById('root')!).render(<ArtifactWebRoot />)
