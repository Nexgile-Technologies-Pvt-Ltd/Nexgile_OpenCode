import { installFrameFocus } from '@nexgile/ui/frame-focus'
import { watchSecondClick } from '@nexgile/ui/second-click'
import { installTranslatedPage } from '@nexgile/ui/translated-page'
import { createRoot } from 'react-dom/client'
import { ConsoleApp } from './ConsoleApp.tsx'
import { loadTexts, textsOf } from './i18n/index.ts'
import { ConsoleProvider, createConsole, languageNow } from './state/console.tsx'
import './style.css'

const dark = matchMedia('(prefers-color-scheme: dark)')
const follow = () => document.documentElement.classList.toggle('dark', dark.matches)
follow()
dark.addEventListener('change', follow)
// Paper is white
addEventListener('beforeprint', () => document.documentElement.classList.remove('dark'))
addEventListener('afterprint', follow)

const build = document.querySelector<HTMLMetaElement>('meta[name="runtime-build"]')?.content ?? ''
const console = createConsole({ base: document.baseURI, build })
// The browser translates the page for whoever reads neither English nor German
installTranslatedPage()
installFrameFocus()
watchSecondClick()
// A Runtime of another version has other files: the next page of it brings them, and says so
import('./ui/writing.ts').then(({ lookAfterWriting }) => lookAfterWriting((count, max) => textsOf(languageNow(console)).t('shell.pasteCut', { count, max })), () => {})
loadTexts(languageNow(console)).then(
  () =>
    createRoot(document.getElementById('root')!).render(
      <ConsoleProvider console={console}>
        <ConsoleApp />
      </ConsoleProvider>,
    ),
  // The Runtime went away, or got another version, since the first file. There is no text yet that could say it: the browser does
  () => setTimeout(() => console.leaving.whenHere(() => location.reload()), 2000),
)
