/** MCH-5: Docker in the workspaces, on the pages of the workspaces and of the usage, as they are drawn. Pressing is in `apps/web/e2e/docker.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { OrgContainers, UsageContainers } from '@nexgile/platform-client'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { OrgContainersView, withStored, type OrgContainersViewProps } from '../OrgContainersPanel'
import { ContainersTable } from '../pages/UsageContainers'

const WHY = 'Docker is not available in this workspace: its machine has an ARM processor, and Docker needs one of the kind x86-64.'
const stored = (over: Partial<OrgContainers> = {}): OrgContainers => ({ isOn: true, memoryMb: 2048, diskGb: 8, version: 0, places: { works: 2, cannot: 0, reason: null }, ...over })
const view = (over: Partial<OrgContainersViewProps> = {}) =>
  render(createElement(OrgContainersView, { stored: stored(), canEdit: true, busy: false, saved: null, problem: null, onSwitch: () => undefined, onLimits: () => undefined, ...over }))
const said = (markup: string) => textOf(markup).replace(/\s+/g, ' ')
const theSwitch = (markup: string) => markup.match(/<input[^>]*role="switch"[^>]*>/)?.[0] ?? ''

describe('what an organisation sets', () => {
  test('an owner or admin has the switch and both limits, with what is stored chosen', () => {
    const markup = view()
    expect(theSwitch(markup)).toContain('checked')
    expect(theSwitch(markup)).not.toContain('disabled=""')
    expect(markup.match(/<option[^>]*selected=""[^>]*>[^<]*/g)?.map((one) => one.split('>')[1])).toEqual(['2 GB', '8 GB'])
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*data-org-containers-save=""/)
  })
  test('off has no limits to set; what was saved is said', () => {
    const markup = view({ stored: stored({ isOn: false, version: 1 }), saved: 'off' })
    expect(markup).not.toContain('<select')
    expect(said(markup)).toContain('Containers in running workspaces end within a minute.')
    expect(said(view({ saved: 'on' }))).toContain('Running workspaces have Docker within a minute.')
  })
  test('the others read it', () => {
    const markup = view({ canEdit: false })
    expect(markup).not.toMatch(/<input|<select|<button/)
    expect(said(markup)).toContain('Docker is on. In each workspace it gets at most 2 GB of memory and 8 GB of disk.')
    expect(said(view({ canEdit: false, stored: stored({ isOn: false }) }))).toContain('Docker is off.')
  })
  test('where no machine can have it, it cannot be turned on, and the page says why; it can still be turned off', () => {
    const places = { works: 0, cannot: 3, reason: WHY }
    const off = view({ stored: stored({ isOn: false, places }) })
    expect(theSwitch(off)).toContain('disabled=""')
    expect(said(off)).toContain(`Docker cannot be turned on here. ${WHY}`)
    const on = view({ stored: stored({ places }) })
    expect(theSwitch(on)).not.toContain('disabled=""')
    expect(said(on)).toContain(`Docker is on, but no workspace can have it. ${WHY}`)
  })
  test('where some can, the switch works and the page says how many cannot', () => {
    const markup = view({ stored: stored({ isOn: false, places: { works: 4, cannot: 1, reason: WHY } }) })
    expect(theSwitch(markup)).not.toContain('disabled=""')
    expect(said(markup)).toContain('1 workspace cannot have Docker.')
  })
  test('while it is saved nothing can be pressed', () => {
    const markup = view({ busy: true })
    expect(theSwitch(markup)).toContain('disabled=""')
    expect(markup).toMatch(/<fieldset[^>]*disabled=""/)
  })
  test('a stored value that is none of the choices is one of them', () => {
    expect(withStored([1, 2, 4], 3)).toEqual([1, 2, 3, 4])
    expect(withStored([1, 2, 4], 2)).toEqual([1, 2, 4])
    expect(view({ stored: stored({ memoryMb: 2500 }) })).toMatch(/selected="">2.4 GB/)
  })
})

describe('the use of a period', () => {
  const GIB = 1024 ** 3
  const one = (over: Partial<UsageContainers['items'][number]> = {}) => ({ workspaceId: '01a2273d-97a2-7000-9e62-900000000001', workspaceName: 'shop', isGone: false, seconds: 5_400, memoryBytes: 1.5 * GIB, diskBytes: 3 * GIB, packages: 2, packagesBytes: 750 * 1024 ** 2, ...over })
  const usage = (items: UsageContainers['items'], more = 0): UsageContainers => ({ period: { start: '2026-12-01', end: '2026-12-31' }, items, more, total: { workspaces: items.length + more, seconds: 9_000 } })
  const table = (value: UsageContainers) => render(createElement(ContainersTable, { usage: value }))

  test('each workspace with its time, the most it had, and its packages', () => {
    const text = said(table(usage([one(), one({ workspaceId: '01a2273d-97a2-7000-9e62-900000000002', workspaceName: 'old', isGone: true, seconds: 0, memoryBytes: 0, diskBytes: 0 })], 3)))
    expect(text).toMatch(/shop ?1 hr 30 min ?1\.5 GB ?3 GB ?2 \(750 MB\)/)
    expect(text).toMatch(/old ?Deleted/)
    expect(text).toContain('All 5 together')
    expect(text).toContain('3 more workspaces used Docker for a shorter time.')
  })
  test('nobody used it', () => expect(said(table(usage([])))).toContain('No workspace used Docker or added system packages in this period.'))
})
