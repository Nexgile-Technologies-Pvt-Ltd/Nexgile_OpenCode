/**
 * The web app's entry (WEB-01): i18n and the page's `lang` (WEB-12), the crash reporter and its
 * policy violation reports (WEB-10), the viewport, then the shell, or the unsupported-browser page
 * while a required browser feature is missing (WEB-12, `browser-support/`).
 * The shared app (`packages/app-ui`) loads only on a workspace page (`pages/WorkspaceAppPage`).
 */
// First: before any module makes a zod schema (WEB-10, no eval under the policy)
import './no-eval'
// Before any module reads the address
import './shell/mend-address'
import ReactDOM from 'react-dom/client'
import { setupI18n } from '@nexgile/shared/i18n'
import { installFocusAfterLock, installFocusWhileTyping } from '@nexgile/ui/focus-soon'
import { setHostClock } from '@nexgile/ui/host-clock'
import { isInEnglish } from './languages/AppLanguage'
import { startLanguage } from './languages/app-language'
import { installInputMethodKeys } from '@nexgile/ui/input-method'
import { setMediumWeight } from '@nexgile/ui/medium-weight'
import { silenceBehind } from '@nexgile/ui/silence-behind'
import { installUsualDigits } from '@nexgile/ui/usual-digits'
import { initReactI18next } from 'react-i18next'
import { appStringsOptions } from './app-strings'
import { installHtmlLang } from './html-lang'
import { missingFeatures } from './browser-support/check'
import { browserBreadcrumb, continuedAnyway, showsUnsupportedPage } from './browser-support/gate'
import { BrowserSupportGate } from './browser-support/BrowserSupportGate'
import { webCrashReporter, webLogger } from './host/shell-host'
import { installCspReporter } from './security/csp-reporter'
import { matchShellRoute } from './shell/router'
import { SHELL_ROUTES } from './shell/routes'
import { ShellApp } from './shell/ShellApp'
import { startAreaCode } from './shell/routes'
import { installFieldHistory } from '@nexgile/ui/field-history'
import { installFocusClear } from '@nexgile/ui/focus-clear'
import { installFrameFocus } from '@nexgile/ui/frame-focus'
import { installTranslatedPage } from '@nexgile/ui/translated-page'
import { installViewportRoot } from './viewport'
import { installNumberWheel } from '@nexgile/ui/number-wheel'
import { installPlainCopy } from '@nexgile/ui/plain-copy'
import { installPressThatMoved } from '@nexgile/ui/press-that-moved'
import { installRefusedField } from '@nexgile/ui/refused-field'
import { installStrayFiles } from '@nexgile/ui/stray-files'
import { installFinger } from './finger'
import { holdInstallPrompt } from './push/install'
import { NAMES_IN_PLACE, namesInPlace } from './names-in-place'
import { installOpensLater } from './opens-later'
import { installPressAfterDrag } from './press-after-drag'
import { installSecondHalf } from './second-half'
import { installFieldFocus, installPressFocus } from './press-focus'
import { installRoomWhileTyping } from './room-while-typing'
import { installSteadyPlaces } from './steady-place'
import { installStrayLetters } from './stray-letters-first'
import { installTypingPlace } from './typing-place'
import { installWholeNames } from './printing'
import { installSeldomStyles } from './seldom-styles'
import { serverNow } from './server-clock'
import { installDialogDismissal } from './dialog-dismissal'
// WEB-10: Inter and JetBrains Mono from the app's own origin (no font request to a third party)
import '@nexgile/ui/styles/fonts.css'
import './index.css'

// END-5: the letters of Windows have no weight 500
setMediumWeight()
// Before any rendering, as the desktop entry does. The build loads the shared app's strings later (app-strings.ts)
// EVR-5: it starts in English, and `languages/` changes it for whoever reads another language
// END-5: a name in Arabic or Hebrew keeps its place in the sentences of Studio
const i18n = setupI18n([initReactI18next, namesInPlace], { ...appStringsOptions(() => i18n, message => webLogger.error(message)), postProcess: [NAMES_IN_PLACE] })
// WEB-12: `<html lang>` follows the app's language from here on
installHtmlLang(i18n)
// WEB-12: right after i18n, so the unsupported page has its words
const missing = missingFeatures().required

try {
  webCrashReporter.init()
} catch (error) {
  webLogger.error('[crash] The crash reporter did not start; the page runs without crash reports.', error)
}
// EVR-1: the browser says once, and early, that it can install the app
holdInstallPrompt()
// WEB-10: a policy that blocks something the page needs shows up as one csp_violation event
installCspReporter({ crash: webCrashReporter })

// The work of a workspace is in the cloud: its times count with the server's clock
setHostClock(serverNow)

const root = document.getElementById('root')!
const cleanupViewport = installViewportRoot(root)
const cleanupDialogs = installDialogDismissal()
const cleanupFocus = installFocusAfterLock()
const cleanupTyping = installFocusWhileTyping()
const cleanupSilence = silenceBehind()
// Behind the first page: nobody pastes before it, and no press has an answer yet
const pasting = import('./pasting').then(({ installPasting }) => installPasting(i18n), () => () => {})
if (!import.meta.env.DEV) void import('./host/broken-page').then(({ hearBrokenPages }) => hearBrokenPages(), () => {})
// Behind it too: what the browser kept of an organisation that the person does not belong to any longer goes
void import('./security/places').then(({ watchPlaces }) => watchPlaces(), () => {})
const cleanupPlainCopy = installPlainCopy()
// What somebody marks and copies arrives in a mail without the colours of the page: not needed before the first page is there
void import('@nexgile/ui/copied-part').then(({ installCopiedPart }) => installCopiedPart(), () => {})
const cleanupStrayFiles = installStrayFiles()
const cleanupNumberWheel = installNumberWheel()
const cleanupPressAfterDrag = installPressAfterDrag()
const cleanupSecondHalf = installSecondHalf()
const cleanupPressFocus = installPressFocus()
const cleanupFieldFocus = installFieldFocus()
const cleanupPressThatMoved = installPressThatMoved()
// Before what looks at a press and does something with it: one that waits comes a second time
const cleanupOpensLater = installOpensLater()
const cleanupFinger = installFinger()
const cleanupRoom = installRoomWhileTyping(root)
const cleanupSteadyPlaces = installSteadyPlaces()
const cleanupTypingPlace = installTypingPlace()
const cleanupStrayLetters = installStrayLetters()
const cleanupTranslated = installTranslatedPage()
const cleanupFrameFocus = installFrameFocus()
const cleanupFieldHistory = installFieldHistory()
const cleanupFocusClear = installFocusClear()
const cleanupRefusedField = installRefusedField()
const cleanupInputMethod = installInputMethodKeys()
const cleanupUsualDigits = installUsualDigits()
const cleanupWholeNames = installWholeNames()
const cleanupSeldomStyles = installSeldomStyles()
if (import.meta.hot) import.meta.hot.dispose(cleanupViewport)
if (import.meta.hot) import.meta.hot.dispose(cleanupDialogs)
if (import.meta.hot) import.meta.hot.dispose(cleanupFocus)
if (import.meta.hot) import.meta.hot.dispose(cleanupTyping)
if (import.meta.hot) import.meta.hot.dispose(cleanupSilence)
if (import.meta.hot) import.meta.hot.dispose(() => void pasting.then((remove) => remove()))
if (import.meta.hot) import.meta.hot.dispose(cleanupPlainCopy)
if (import.meta.hot) import.meta.hot.dispose(cleanupStrayFiles)
if (import.meta.hot) import.meta.hot.dispose(cleanupNumberWheel)
if (import.meta.hot) import.meta.hot.dispose(cleanupFinger)
if (import.meta.hot) import.meta.hot.dispose(cleanupPressAfterDrag)
if (import.meta.hot) import.meta.hot.dispose(cleanupSecondHalf)
if (import.meta.hot) import.meta.hot.dispose(cleanupPressFocus)
if (import.meta.hot) import.meta.hot.dispose(cleanupFieldFocus)
if (import.meta.hot) import.meta.hot.dispose(cleanupPressThatMoved)
if (import.meta.hot) import.meta.hot.dispose(cleanupOpensLater)
if (import.meta.hot) import.meta.hot.dispose(cleanupRoom)
if (import.meta.hot) import.meta.hot.dispose(cleanupSteadyPlaces)
if (import.meta.hot) import.meta.hot.dispose(cleanupTypingPlace)
if (import.meta.hot) import.meta.hot.dispose(cleanupStrayLetters)
if (import.meta.hot) import.meta.hot.dispose(cleanupTranslated)
if (import.meta.hot) import.meta.hot.dispose(cleanupFrameFocus)
if (import.meta.hot) import.meta.hot.dispose(cleanupFieldHistory)
if (import.meta.hot) import.meta.hot.dispose(cleanupFocusClear)
if (import.meta.hot) import.meta.hot.dispose(cleanupRefusedField)
if (import.meta.hot) import.meta.hot.dispose(cleanupInputMethod)
if (import.meta.hot) import.meta.hot.dispose(cleanupUsualDigits)
if (import.meta.hot) import.meta.hot.dispose(cleanupWholeNames)
if (import.meta.hot) import.meta.hot.dispose(cleanupSeldomStyles)

if (!showsUnsupportedPage(missing, continuedAnyway())) startAreaCode(window.location.pathname)
else webCrashReporter.addBreadcrumb(browserBreadcrumb('browser_unsupported', missing, navigator.userAgent))
const continueAnyway = () => webCrashReporter.addBreadcrumb(browserBreadcrumb('browser_continue_anyway', missing, navigator.userAgent))

const show = () => ReactDOM.createRoot(root).render(
  <BrowserSupportGate missing={missing} onContinue={continueAnyway}>
    <ShellApp />
  </BrowserSupportGate>,
)
const first = matchShellRoute(window.location.pathname)
const words = startLanguage(isInEnglish(first, SHELL_ROUTES.find(({ name }) => name === first.name)?.area))
if (words) void words.finally(show)
else show()
