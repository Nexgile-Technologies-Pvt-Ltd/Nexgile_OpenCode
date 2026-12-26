/** Browser fixture of ../done-waits.browser.test.ts: a status that asks before Done, as on the page of a work item. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { OrgRoute } from '../../../shell/OrgRoute'
import type { SessionStore } from '../../../shell/session'
import { useConfirmDone } from '../../items/DoneWaitsDialog'

setupI18n([initReactI18next])

function Page() {
  const { confirm, dialog } = useConfirmDone()
  const [status, setStatus] = useState('ready')
  const change = async (next: string) => {
    await new Promise((done) => setTimeout(done, 20))
    if (next === 'done' && !(await confirm([{ id: 'a', key: 'NEX-1', items: [{ key: 'NEX-2', status: 'ready' }], requests: 0 } as never]))) return
    setStatus(next)
  }
  return (
    <div>
      <select aria-label="Status" value={status} onChange={(e) => void change(e.target.value)}>
        <option value="ready">Ready</option>
        <option value="done">Done</option>
      </select>
      {dialog}
      {/* as the item's fields, which are drawn again with the next number */}
      <p key={0}>{status}</p>
    </div>
  )
}

const session = { state: 'ready', session: { user: { id: 'user' }, currentOrgId: 'org', memberships: [{ orgId: 'org', slug: 'acme', name: 'Acme', role: 'owner' }] } }
const store = { subscribe: () => () => {}, snapshot: () => session, ensureLoaded: async () => {} } as unknown as SessionStore

createRoot(document.getElementById('root')!).render(<OrgRoute slug="acme" store={store}><Page /></OrgRoute>)
