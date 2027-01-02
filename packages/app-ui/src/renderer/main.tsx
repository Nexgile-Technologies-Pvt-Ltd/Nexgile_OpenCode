// The desktop app's entry (FND-03): the preload has already exposed window.electronAPI, so the
// desktop host is ready before any of the app's modules load. AppRoot is imported here as well as
// by mountApp, so it stays in the startup bundle (bun run perf:bundle measures it) and mountApp's
// import('./AppRoot') resolves to the module already loaded.
import './AppRoot'
import { installCopiedPart } from '@nexgile/ui/copied-part'
import { installFocusAfterLock, installFocusWhileTyping } from '@nexgile/ui/focus-soon'
import { installInputMethodKeys } from '@nexgile/ui/input-method'
import { setMediumWeight } from '@nexgile/ui/medium-weight'
import { watchMovedUnder } from '@nexgile/ui/moved-under'
import { installPressThatMoved } from '@nexgile/ui/press-that-moved'
import { watchSecondClick } from '@nexgile/ui/second-click'
import { silenceBehind } from '@nexgile/ui/silence-behind'
import { installTakeBack } from '@nexgile/ui/take-back'
import { mountApp } from './mount'
import { createDesktopHost } from './host/desktop'

// A button is locked while its press is answered; who works with the keyboard goes on from it afterwards
installFocusAfterLock()
// Who types on while it is on its way stays in the field when it comes
installFocusWhileTyping()
// The Enter that picks a Japanese, Chinese or Korean word is not the one that saves a field
installInputMethodKeys()
// The letters of Windows have no weight 500
setMediumWeight()
installTakeBack()
// A button that the words about a wrong field push away while it is held is pressed all the same
installPressThatMoved()
// The second press of a double click, and a press on what has just come to that place by itself, hit nothing else
watchSecondClick()
watchMovedUnder()
// What somebody marks and copies arrives in a mail without the colours of the app
installCopiedPart()
// What the window had said, such as an error, is not read out again each time a dialog or a menu closes
silenceBehind()
void mountApp(createDesktopHost(), document.getElementById('root')!)
