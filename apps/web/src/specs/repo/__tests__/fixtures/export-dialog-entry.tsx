/** Browser fixture of ../export-dialog.browser.test.ts: the export window over a server that writes down what it was asked for. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { PlatformApiError } from '@nexgile/platform-client'
import type { SpecsClient } from '../../../hooks/useSpecsProject'
import { ExportDialog } from '../../ExportDialog'
import type { RepoChoice } from '../../parts'

export interface ExportPage {
  /** The body of every export that was asked for. */
  asked: Array<Record<string, unknown>>
  /** What the next one is refused with. */
  refuse: { status: number; code: string; details?: object } | null
}

const page = window as unknown as ExportPage
page.asked = []
page.refuse = null

setupI18n([initReactI18next])

const client = {
  call: async (route: string, { body }: { body: Record<string, unknown> }) => {
    if (route !== 'specs.exports.create') return { id: 'e1', status: 'running', step: 'queued' }
    page.asked.push(body)
    const { refuse } = page
    page.refuse = null
    if (refuse) throw new PlatformApiError({ message: 'refused', requestId: 'r', ...refuse } as never)
    return { exportId: 'e1' }
  },
} as unknown as SpecsClient
const repositories: RepoChoice[] = [{ id: 'r1', fullName: 'acme/shop', defaultBranch: 'main', removed: false, specsRoot: '.nexgile', provider: 'github' }]

function Fixture() {
  const [open, setOpen] = useState<'all' | 'one' | null>(null)
  return (
    <>
      <button type="button" onClick={() => setOpen('all')}>Export all</button>
      <button type="button" onClick={() => setOpen('one')}>Export one</button>
      {open && <ExportDialog client={client} orgId="org" projectId="p" repositories={repositories} spec={open === 'one' ? { id: 's1', title: 'Refunds' } : null} onClose={() => setOpen(null)} />}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
