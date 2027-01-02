import { setMediumWeight } from '@nexgile/ui/medium-weight'
import { createRoot } from 'react-dom/client'
import { ConsoleApp } from './ConsoleApp.tsx'
import type { HalfDate } from '@nexgile/ui/half-dates'
import { type Language, loadTexts, textsOf } from './i18n/index.ts'
import { ConsoleProvider, createConsole, languageNow } from './state/console.tsx'
import './style.css'

const dark = matchMedia('(prefers-color-scheme: dark)')
const follow = () => document.documentElement.classList.toggle('dark', dark.matches)
follow()
dark.addEventListener('change', follow)
// Paper is white
addEventListener('beforeprint', () => document.documentElement.classList.remove('dark'))
addEventListener('afterprint', follow)

// The letters of Windows have no weight 500
setMediumWeight()

function start(): void {
  const build = document.querySelector<HTMLMetaElement>('meta[name="runtime-build"]')?.content ?? ''
  const console = createConsole({ base: document.baseURI, build })
  // A Runtime of another version has other files: the next page of it brings them, and says so
  import('./ui/habits.ts').then(({ lookAfterHabits }) => {
    // the language of this page. Another tab may have chosen another one since, whose texts are not here
    const t = (key: 'shell.pasteCut' | 'shell.pasteLeft' | 'shell.pasteLeft.blank' | `shell.halfDate.${HalfDate}`, values?: Record<string, string | number>): string => textsOf(document.documentElement.lang as Language).t(key, values)
    lookAfterHabits(console.address, (count, max) => t('shell.pasteCut', { count, max }), (left) => t('shell.pasteLeft', { what: left.map((one) => one ?? t('shell.pasteLeft.blank')).join(', ') }), (what) => t(`shell.halfDate.${what}`))
  }, () => {})
  // A button that does nothing because of a mistake of ours: the page stands, and nobody would hear of it
  import('./shell/broken.ts').then(({ hearMistakes }) => hearMistakes(console), () => {})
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
}

// Whoever has this function (Chrome 126, Firefox 126, Safari 18) has all that `older-browser.ts` looks at and fills in, and loads nothing for it
if ('parse' in URL) start()
else import('./older-browser.ts').then(({ beginInOlder }) => beginInOlder(start), () => setTimeout(() => location.reload(), 2000))
