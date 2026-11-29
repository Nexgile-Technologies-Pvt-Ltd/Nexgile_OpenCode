/**
 * RUN-06: the site rules from Settings and the project's `.nexgile/browser.json` (step 6), as the desktop
 * applies them (desktop issue #16, BRW-01). The rules on real Chromium, every frame and the "Site blocked"
 * page, are in manager.integration.test.ts.
 */

import { describe, expect, test } from 'bun:test'
import { SILENT_LOG } from '../log'
import { BrowserSitePolicyCheck, NO_SITE_RULES, type SitePolicySource } from '../site-policy'

describe('the site rules (RUN-06, as desktop issue #16 and BRW-01)', () => {
  function source(lists: { allow?: string[]; block?: string[] }, project: { allow?: string[]; block?: string[] } = {}) {
    const reads = { settings: 0, project: 0 }
    const state = { lists, project, stamp: 1, projectStamp: 1, broken: false }
    const src: SitePolicySource = {
      settings: () => {
        reads.settings++
        if (state.broken) throw new Error('config.json is not JSON')
        return { allowList: state.lists.allow ?? [], blockList: state.lists.block ?? [] }
      },
      settingsStamp: () => String(state.stamp),
      projectRules: () => {
        reads.project++
        return { allow: state.project.allow ?? [], block: state.project.block ?? [] }
      },
      projectStamp: () => String(state.projectStamp),
    }
    return { src, reads, state }
  }

  test('no lists: every site opens', () => {
    expect(new BrowserSitePolicyCheck(NO_SITE_RULES, SILENT_LOG).decide('https://example.org/', '/project')).toEqual({ allowed: true })
  })

  test('a blocked site and a site off the allow-list are refused with the desktop\'s words', () => {
    const blocked = new BrowserSitePolicyCheck(source({ block: ['example.org'] }).src, SILENT_LOG).decide('https://www.example.org/a?q=1', null)
    expect(blocked).toMatchObject({ allowed: false, reason: 'blocked', rule: 'example.org', host: 'www.example.org' })
    const allowOnly = new BrowserSitePolicyCheck(source({ allow: ['example.com'] }).src, SILENT_LOG)
    expect(allowOnly.decide('https://example.com/', null)).toEqual({ allowed: true })
    expect(allowOnly.decide('https://example.org/', null)).toMatchObject({ allowed: false, reason: 'not-allowed' })
    // Loopback is never refused by an allow-list (it is the network's to refuse)
    expect(allowOnly.decide('http://127.0.0.1:4000/', null)).toEqual({ allowed: true })
  })

  test('a project\'s blocks apply; its sites only widen an allow-list Settings already has', () => {
    const noAllowList = new BrowserSitePolicyCheck(source({}, { allow: ['shop.test'], block: ['ads.test'] }).src, SILENT_LOG)
    expect(noAllowList.decide('https://ads.test/', '/p')).toMatchObject({ allowed: false, reason: 'blocked' })
    expect(noAllowList.decide('https://anything.test/', '/p')).toEqual({ allowed: true })
    // Without a project folder its file does not apply
    expect(noAllowList.decide('https://ads.test/', null)).toEqual({ allowed: true })
    const withAllowList = new BrowserSitePolicyCheck(source({ allow: ['example.com'] }, { allow: ['shop.test'] }).src, SILENT_LOG)
    expect(withAllowList.decide('https://shop.test/', '/p')).toEqual({ allowed: true })
    expect(withAllowList.decide('https://shop.test/', null)).toMatchObject({ allowed: false, reason: 'not-allowed' })
  })

  test('the lists are read once and again only when a stamp changes', () => {
    const { src, reads, state } = source({ block: ['a.test'] }, { block: ['b.test'] })
    const check = new BrowserSitePolicyCheck(src, SILENT_LOG)
    for (let i = 0; i < 5; i++) check.decide('https://b.test/', '/p')
    expect(reads).toEqual({ settings: 1, project: 1 })
    state.project = { block: [] }
    state.projectStamp++
    expect(check.decide('https://b.test/', '/p')).toEqual({ allowed: true })
    expect(reads).toEqual({ settings: 1, project: 2 })
    state.lists = { block: ['b.test'] }
    state.stamp++
    expect(check.decide('https://b.test/', '/p')).toMatchObject({ allowed: false })
    expect(reads).toEqual({ settings: 2, project: 3 })
  })

  test('lists that cannot be read are logged and refuse nothing', () => {
    const { src, state } = source({ block: ['a.test'] })
    state.broken = true
    const warned: string[] = []
    const check = new BrowserSitePolicyCheck(src, { ...SILENT_LOG, warn: line => { warned.push(line) } })
    expect(check.decide('https://a.test/', null)).toEqual({ allowed: true })
    expect(warned).toEqual(['[browser-host] could not read the site policy: config.json is not JSON'])
  })
})
