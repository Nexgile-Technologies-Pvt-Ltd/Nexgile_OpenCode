import { createRoot } from 'react-dom/client'
import { ConsoleApp } from './ConsoleApp.tsx'
import { ConsoleProvider, createConsole } from './state/console.tsx'
import './style.css'

const dark = matchMedia('(prefers-color-scheme: dark)')
const follow = () => document.documentElement.classList.toggle('dark', dark.matches)
follow()
dark.addEventListener('change', follow)

const build = document.querySelector<HTMLMetaElement>('meta[name="runtime-build"]')?.content ?? ''
createRoot(document.getElementById('root')!).render(
  <ConsoleProvider console={createConsole({ base: document.baseURI, build })}>
    <ConsoleApp />
  </ConsoleProvider>,
)
