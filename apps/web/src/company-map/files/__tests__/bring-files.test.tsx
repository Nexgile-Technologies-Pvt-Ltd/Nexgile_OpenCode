/** What the page "Bring in files of the map" and the card on the tab Drafts show, without a browser (USE-9). In the browser: apps/web/e2e/company-map-files.e2e.ts. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { COMPANY_MAP_FILE_RESULTS } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { MapWords } from '../../../studio/ontology/map-text'
import { COMPANY_WORDS } from '../../words'
import { BringFiles } from '../BringFiles'
import { FilesCard } from '../FilesCard'
import { FilesStore } from '../files-store'
import { compared, entry, FilesService, pickOf, Refused } from './files-service'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapWords.Provider value={COMPANY_WORDS}>{node}</MapWords.Provider></I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
/** A key instead of its words, or a value that is none. */
const RAW = /(?:companyMap|studio)\.[a-z]+\.?[a-zA-Z]*|\{\{|\}\}|undefined|\[object|NaN/
const org = (role: 'editor' | 'viewer') => ({ orgId: '00000000-0000-4000-8000-0000000000a1', slug: 'acme', name: 'Acme', role, actions: [] }) as unknown as CurrentOrg

let service: FilesService
let store: FilesStore
beforeEach(() => { service = new FilesService(); store = new FilesStore(service.client, 'org') })
const page = (role: 'editor' | 'viewer' = 'editor') => html(<BringFiles store={store} org={org(role)} backHref="/o/acme/map/drafts" />)
const shown = () => { const text = textOf(page()); expect(text).not.toMatch(RAW); return text }

describe('the card', () => {
  const card = (inHref: string | null) => html(<FilesCard client={service.client} orgId="org" inHref={inHref} />)
  test('everybody who reads takes the files, and only who may write brings some in', () => {
    expect([card('/in').includes('data-map-files-in'), card(null).includes('data-map-files-in'), card(null).includes('data-map-files-get')]).toEqual([true, false, true])
    expect(textOf(card('/in'))).not.toMatch(RAW)
  })
})

describe('the page', () => {
  test('asks for a zip or a folder, and says that nothing comes in by itself', () => {
    const text = shown()
    for (const said of ['Choose a zip', 'Choose a folder', 'Nothing comes in before you say so.']) expect(text).toContain(said)
    expect(page()).not.toContain('data-files-take')
  })
  test('has nothing to press for somebody who may not write', () => {
    expect(textOf(page('viewer'))).toContain('Files come in from people who may write in the map.')
    expect(page('viewer')).not.toContain('<button')
  })
  test('says of each result what it means', async () => {
    const all = COMPANY_MAP_FILE_RESULTS.filter((one) => one !== 'same')
    service.answers = [compared({ new: 1, changed: 1, waits: 1, older: 1, refused: 1, out: 1, same: 4, areas: 2, missing: 1, }, all.map((becomes) => entry(`e_${becomes}`, becomes, becomes === 'older' ? { changes: [{ path: ['source'], before: null, after: { kind: 'database', ref: 'erp' } }] as never } : {})), { othersTotal: 3, others: ['a'], saysState: 1 })]
    await store.choose(pickOf())
    const text = shown()
    for (const said of [
      '2 entries would change', 'From “shop”.', 'One other file of the folder is left alone, and was not sent.', '4 files say what the map says.', '2 entries move to another area.', 'One entry of the map has no file here. It stays as it is.', '3 other files are left alone.',
      'One file says that it was approved.', 'Older than the map', 'Said no to before', 'Waits already', 'Taken out', 'Bring in 2 drafts', 'Bring in the 2 that are older or that somebody said no to, too', 'It names another source.', 'The map answers as before until somebody approves them.',
    ]) expect(text).toContain(said)
    store.setAgain(true)
    expect(shown()).toContain('Bring in 4 drafts')
  })
  test('shows what a file changes, before and after, and that it waits beside somebody', async () => {
    service.answers = [compared({ changed: 1 }, [entry('turnover', 'changed', { beside: true, changes: [{ path: ['description'], before: 'What we bill.', after: 'What we bill, without tax.' }] as never })])]
    await store.choose(pickOf())
    const text = shown()
    for (const said of ['What we bill.', 'What we bill, without tax.', 'Your change waits beside theirs.', 'shop/ontology/metrics/turnover.yaml', 'Bring in one draft', 'One entry would change']) expect(text).toContain(said)
    expect(text).not.toContain('It names another source.')
    expect(page()).toContain('href="/o/acme/map/')
  })
  test('a new entry has no page yet, so it is no link', async () => {
    await store.choose(pickOf())
    expect(page().match(/href="[^"]*"/g)).toEqual(['href="/o/acme/map/drafts"'])
  })
  test('with a mistake: the file, the line and the field, in the order of the files, and no button that brings in', async () => {
    service.answers = [{ ...compared({ new: 1 }, [entry('margin', 'new')]), seen: null, mistakesTotal: 203, mistakes: Array.from({ length: 200 }, (_, at) => ({ file: `ontology/${at}.yaml`, line: at === 0 ? null : at, column: null, field: at === 1 ? 'in.erp.key' : '', message: 'This is not right.' })) }]
    await store.choose(pickOf())
    const text = shown()
    for (const said of ['203 mistakes. Nothing comes in before they are right.', 'ontology/1.yaml · line 1 · in.erp.key', 'This is not right.', 'Show 170 more']) expect(text).toContain(said)
    expect([page().includes('data-files-take'), text.includes('They come in as drafts')]).toEqual([false, false])
  })
  test('files that change nothing', async () => {
    service.answers = [{ ...compared({ same: 12 }, []), seen: null }]
    await store.choose(pickOf())
    expect(shown()).toContain('These files change nothing in the map.')
    expect(page()).not.toContain('data-files-take')
  })
  test('files that only move entries to another area', async () => {
    service.answers = [compared({ same: 12, areas: 3 }, [])]
    await store.choose(pickOf())
    expect(shown()).toContain('Move 3 entries')
    expect(shown()).toContain('No entry would change')
  })
  test('only older ones: nothing to press before the tick', async () => {
    service.answers = [compared({ older: 1 }, [entry('turnover', 'older')])]
    await store.choose(pickOf())
    expect([shown().includes('No entry would change'), page().includes('data-files-take')]).toEqual([true, false])
    store.setAgain(true)
    expect(page()).toContain('data-files-take="1"')
  })
  test('a name out of a file is never markup, and shows its hidden signs', async () => {
    service.answers = [compared({ new: 1 }, [entry('x', 'new', { title: '<img src=x>\u202Eabc', file: 'shop/ontology/metrics/a\u202Eb.yaml' })])]
    await store.choose(pickOf())
    expect(page()).not.toContain('<img')
    expect(page()).not.toContain('\u202E')
  })
  test('what the service could not read, in its own words; and any other refusal with a way on', async () => {
    service.refuse = new Refused(400, 'validation_failed', [{ path: 'body', message: 'This is no zip.' }])
    await store.choose(pickOf())
    expect(shown()).toContain('These files could not be read. This is no zip.')
    service.refuse = new Refused(503, 'unavailable')
    await store.choose(pickOf())
    expect(shown()).not.toContain('This is no zip.')
    expect(page()).toContain('<button')
  })
  test('somebody wrote in the map in between', async () => {
    await store.choose(pickOf())
    service.refuse = new Refused(409, 'conflict', { reason: 'changed' })
    await store.take()
    expect(shown()).toContain('Somebody wrote in the map in the meantime, so nothing came in.')
  })
  test('afterwards it leads to what waits', async () => {
    await store.choose(pickOf())
    await store.take()
    expect(shown()).toContain('The files came in')
    expect(page()).toContain('href="/o/acme/map/entries?state=open"')
  })
})
