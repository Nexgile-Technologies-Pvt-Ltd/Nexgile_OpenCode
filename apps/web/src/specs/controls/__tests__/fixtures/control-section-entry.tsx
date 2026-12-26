/** Browser fixture of ../control-section.browser.test.ts: a control with one proof, which an owner may renew. */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { DemandsClient } from '../../../demands/parts'
import { ControlSection } from '../../ControlSection'
import { control, proof } from '../fixtures'

setupI18n([initReactI18next])
const client = {
  async call(name: string, request: { body?: { goodUntil?: string } }) {
    if (name === 'specs.controls.list') return { items: [control({ proofs: [proof()] })], nextCursor: null }
    return control({ proofs: [proof(name === 'specs.controlProofs.update' ? { goodUntil: request.body!.goodUntil!, revision: 2 } : {})] })
  },
} as unknown as DemandsClient
const params = { orgId: 'o', projectId: 'p', listId: 'l', demandId: 'd' }
createRoot(document.getElementById('root')!).render(<ControlSection client={client} params={params} at={{ orgSlug: 'acme', projectKey: 'SHOP' } as never} mayEdit changeKey="" onChanged={() => undefined} />)
