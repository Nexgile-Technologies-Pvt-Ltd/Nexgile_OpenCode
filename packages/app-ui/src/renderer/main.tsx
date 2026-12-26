// The desktop app's entry (FND-03): the preload has already exposed window.electronAPI, so the
// desktop host is ready before any of the app's modules load. AppRoot is imported here as well as
// by mountApp, so it stays in the startup bundle (bun run perf:bundle measures it) and mountApp's
// import('./AppRoot') resolves to the module already loaded.
import './AppRoot'
import { installFocusAfterLock } from '@nexgile/ui/focus-soon'
import { installInputMethodKeys } from '@nexgile/ui/input-method'
import { mountApp } from './mount'
import { createDesktopHost } from './host/desktop'

// A button is locked while its press is answered; who works with the keyboard goes on from it afterwards
installFocusAfterLock()
// The Enter that picks a Japanese, Chinese or Korean word is not the one that saves a field
installInputMethodKeys()
void mountApp(createDesktopHost(), document.getElementById('root')!)
