/** The button "Connect GitHub" on a page of the app, with an answer that the test holds back. "Other page" goes on, "Close" takes the button away. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { InstallButton } from '../../../cloud/agents/InstallButton'
import type { AgentsClient } from '../../../cloud/agents/workspaces-store'
import { navigateShell, useShellPath } from '../../router'

const held: Array<() => void> = []
Object.assign(window, { answer: () => held.shift()?.(), asked: () => held.length })
const client = { call: () => new Promise((done) => held.push(() => done({ url: 'https://code.example/install' }))) } as unknown as AgentsClient

function Page() {
  const path = useShellPath()
  const [isOpen, setOpen] = useState(true)
  return (
    <main data-path={path}>
      {isOpen && path === '/' && <InstallButton orgId="o" client={client} label="Connect" />}
      <textarea aria-label="Words" />
      <button type="button" onClick={() => navigateShell('/other')}>Other page</button>
      <button type="button" onClick={() => navigateShell('/')}>Back again</button>
      <button type="button" onClick={() => setOpen(false)}>Close</button>
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Page />)
