/** SHW-8: the largest file for a workspace, on the page of the workspaces, as it is drawn. Saving is in `apps/web/e2e/explorer-uploads.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { OrgFileLimitView, type OrgFileLimitViewProps } from '../OrgFileLimitPanel'

const view = (over: Partial<OrgFileLimitViewProps> = {}) => render(createElement(OrgFileLimitView, { stored: { mb: null, mostMb: 1024 }, canEdit: true, busy: false, isSaved: false, problem: null, onSave: () => undefined, ...over }))
const said = (markup: string) => textOf(markup).replace(/\s+/g, ' ')
const options = (markup: string) => [...markup.matchAll(/<option[^>]*>([^<]*)/g)].map(([, text]) => text)
const chosen = (markup: string) => markup.match(/<option[^>]*selected=""[^>]*>([^<]*)/)?.[1]

describe('the largest file for a workspace', () => {
  test('an owner or admin chooses one; without a limit of their own the largest of the platform holds', () => {
    const markup = view()
    expect(chosen(markup)).toContain('1 GB')
    expect(options(markup).slice(1)).toEqual(['10 MB', '25 MB', '50 MB', '100 MB', '250 MB', '500 MB', '750 MB'])
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*data-org-file-limit-save=""/)
  })
  test('a stored one that is none of the choices is one of them, and chosen', () => {
    const markup = view({ stored: { mb: 300, mostMb: 1024 } })
    expect(chosen(markup)).toBe('300 MB')
    expect(options(markup)).toContain('250 MB')
  })
  test('a platform that allows less offers nothing larger', () => {
    expect(options(view({ stored: { mb: null, mostMb: 50 } })).slice(1)).toEqual(['10 MB', '25 MB'])
  })
  test('the others read it: the number that holds, also when the platform allows less than what was chosen', () => {
    const markup = view({ canEdit: false, stored: { mb: 200, mostMb: 1024 } })
    expect(markup).not.toMatch(/<select|<button/)
    expect(said(markup)).toContain('200 MB')
    expect(said(view({ canEdit: false }))).toContain('1 GB')
    expect(said(view({ canEdit: false, stored: { mb: 700, mostMb: 500 } }))).toContain('500 MB')
  })
  test('what was saved is said, and somebody else’s change too', () => {
    expect(said(view({ isSaved: true }))).toContain('Saved')
    expect(said(view({ problem: { key: 'web.settings.workspaces.fileLimit.changedElsewhere' } }))).not.toContain('fileLimit.')
  })
})
