/**
 * Crafty window — React entry point (crafty.html).
 *
 * A transparent, click-through window over the pointer's display that shows the companion and the
 * panel. It talks to the main-process controller over `window.electronAPI.crafty` and to sessions
 * over the regular session API. See `shared/crafty.ts`.
 */

import ReactDOM from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { setupI18n } from '@nexgile/shared/i18n'
import { TooltipProvider } from '@nexgile/ui'
import { installFocusAfterLock, installFocusWhileTyping } from '@nexgile/ui/focus-soon'
import { installInputMethodKeys } from '@nexgile/ui/input-method'
import { setMediumWeight } from '@nexgile/ui/medium-weight'
import { silenceBehind } from '@nexgile/ui/silence-behind'
import { CraftyApp } from './crafty/CraftyApp'
import './index.css'
import './crafty/crafty.css'

// Standalone entry: the shared Markdown renderer uses translated labels (code block actions)
setupI18n([LanguageDetector, initReactI18next])
installFocusAfterLock()
installFocusWhileTyping()
installInputMethodKeys()
setMediumWeight()
silenceBehind()

// The model menu (shared with the composer) has tooltips
ReactDOM.createRoot(document.getElementById('root')!).render(
  <TooltipProvider>
    <CraftyApp />
  </TooltipProvider>,
)
