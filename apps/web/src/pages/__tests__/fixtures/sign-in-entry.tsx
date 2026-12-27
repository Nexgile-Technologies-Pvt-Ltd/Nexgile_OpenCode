/** Browser fixture of ../sign-in-steps.browser.test.ts: the real sign-in page, whose requests the test answers. */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import SignInPage from '../../SignInPage'

setupI18n([initReactI18next])
createRoot(document.getElementById('root')!).render(<SignInPage />)
