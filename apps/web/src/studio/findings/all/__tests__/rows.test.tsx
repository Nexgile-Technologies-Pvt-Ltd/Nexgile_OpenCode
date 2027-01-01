/** The rows of the page over the findings of all agents, as they are drawn (EVA-8). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { StudioAgentOfFindings } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { EVERYTHING } from '../address'
import { Rows } from '../Rows'

setupI18n()
const NOW = Date.parse('2027-01-12T12:00:00.000Z')
const row = (over: Partial<StudioAgentOfFindings>): StudioAgentOfFindings => ({
  project: { id: '01934f5e-7a1b-4c3d-8e9f-000000000004', title: 'Refunds' }, unit: null, agent: 'refunds', title: 'Refunds', owner: null, isThere: true, open: { critical: 0, high: 0, medium: 1, low: 0 }, back: 0, proposals: 0,
  needs: 0, late: 0, marks: null, runs: null, morePlaces: 0,
  places: [{ runtime: { id: '01934f5e-7a1b-4c3d-8e9f-000000000008', name: 'Head office' }, area: 'live', version: null, silentSince: null, canLook: false, lookedAt: null, look: null }], ...over,
} as StudioAgentOfFindings)
const drawn = (one: StudioAgentOfFindings) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><Rows agents={[one]} orgSlug="acme" asked={EVERYTHING} now={NOW} /></I18nextProvider>)

test('an agent whose area does not let its work be used says so, and what no agent can be named for has no look of its own', () => {
  expect(drawn(row({}))).toContain('The area does not let its work be used')
  const nobody = drawn(row({ agent: null, title: null }))
  expect(nobody).not.toContain('The area does not let its work be used')
  expect(nobody).toMatch(/data-cell="last".*?<span aria-hidden="true">–<\/span><span class="sr-only">Nobody knows which agent<\/span>/)
})
