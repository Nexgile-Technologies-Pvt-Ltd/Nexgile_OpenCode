/** Browser fixture of ../sign-in-steps.browser.test.ts: the real sign-in page in the shell's frame; the test answers its requests. */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import SignInPage from '../../SignInPage'

setupI18n([initReactI18next])
createRoot(document.getElementById('root')!).render(<div data-shell-frame=""><SignInPage /></div>)
