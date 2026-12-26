/** Browser fixture of ../proof-fields.browser.test.ts: the form for a proof, with an API that has no document. */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { DemandsClient } from '../../../demands/parts'
import { ProofFields } from '../../ProofFields'

setupI18n([initReactI18next])
const client = { call: async () => ({ items: [], nextCursor: null }) } as unknown as DemandsClient
createRoot(document.getElementById('root')!).render(<ProofFields client={client} params={{ orgId: 'o', projectId: 'p', listId: 'l', demandId: 'd' }} onAdded={() => undefined} onClose={() => undefined} />)
