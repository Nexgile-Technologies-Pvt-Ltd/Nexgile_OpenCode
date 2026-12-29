import { installInputMethodKeys } from '@nexgile/ui/input-method'
import { installUsualDigits } from '@nexgile/ui/usual-digits'
import { createRoot } from 'react-dom/client'
import { ConsoleApp } from './ConsoleApp.tsx'
import { loadTexts } from './i18n/index.ts'
import { ConsoleProvider, createConsole, languageNow } from './state/console.tsx'
import './style.css'

const dark = matchMedia('(prefers-color-scheme: dark)')
const follow = () => document.documentElement.classList.toggle('dark', dark.matches)
follow()
dark.addEventListener('change', follow)
// Paper is white
addEventListener('beforeprint', () => document.documentElement.classList.remove('dark'))
addEventListener('afterprint', follow)

// Who writes Japanese or Chinese picks a word with Enter and gives it up with Escape: neither sends a message nor closes a window
installInputMethodKeys()
// and writes 12 as １２, or in Arabic as ١٢
installUsualDigits()

const build = document.querySelector<HTMLMetaElement>('meta[name="runtime-build"]')?.content ?? ''
const console = createConsole({ base: document.baseURI, build })
loadTexts(languageNow(console)).then(
  () =>
    createRoot(document.getElementById('root')!).render(
      <ConsoleProvider console={console}>
        <ConsoleApp />
      </ConsoleProvider>,
    ),
  // The Runtime went away, or got another version, since the first file. There is no text yet that could say it: the browser does
  () => setTimeout(() => location.reload(), 2000),
)
