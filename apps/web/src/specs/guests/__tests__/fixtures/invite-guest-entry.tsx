/**
 * Browser fixture of ../invite-guest.browser.test.ts: the dialog that invites a guest, opened by a button from each
 * kind of document or for the project, with a client that answers from here. What it sends is in `window.sent`.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { SpecsClient } from '../../../hooks/useSpecsProject'
import { InviteGuestDialog, type InviteFrom } from '../../InviteGuestDialog'

setupI18n([initReactI18next])

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const document_ = (n: number, kind: string, title: string) => ({ id: id(n), kind, title })
const SPEC = { id: id(3), title: 'One basket', documents: [document_(10, 'requirements', 'Requirements'), document_(11, 'design', 'Design'), document_(12, 'contract', 'shop-api.yaml')] }

const FROM: Readonly<Record<string, InviteFrom>> = {
  product: { documentId: id(1), title: 'One-page summary', specId: null, kind: 'product' },
  feature: { documentId: id(2), title: 'Basket', specId: null, kind: 'feature' },
  requirements: { documentId: id(10), title: 'Requirements', specId: SPEC.id, kind: 'requirements' },
  contract: { documentId: id(12), title: 'shop-api.yaml', specId: SPEC.id, kind: 'contract' },
  project: 'project',
}

const sent: unknown[] = []
Object.assign(window, { sent })
const answers: Record<string, (input: { body?: unknown }) => unknown> = {
  'specs.specs.get': () => SPEC,
  'specs.specs.list': () => ({ items: [SPEC], nextCursor: null }),
  'specs.guests.invite': ({ body }) => {
    sent.push(body)
    return { result: 'invited', acceptUrl: 'https://shop.test/guest#token=made-up', guest: {} }
  },
}
const client = {
  call: async (name: string, input: { body?: unknown }) => {
    const answer = answers[name]
    if (!answer) throw new Error(`no answer for ${name}`)
    return answer(input)
  },
} as unknown as SpecsClient

function Fixture() {
  const [from, setFrom] = useState<InviteFrom | null>(null)
  return (
    <>
      {Object.entries(FROM).map(([name, value]) => <button key={name} type="button" data-invite-from={name} onClick={() => setFrom(value)}>{name}</button>)}
      {from && <InviteGuestDialog orgId={id(4)} projectId={id(5)} from={from} allowedDomains={[]} client={client} onClose={() => setFrom(null)} onInvited={() => undefined} />}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
