/**
 * OPS-14 (#475): the legal texts (../documents.ts). The repository's seven texts pass the build's checks: each page is
 * there, the three accepted documents have the versions LEGAL_VERSIONS publishes, the Markdown can be shown, and the
 * subprocessor table is the register's. Then each check on its own: a missing or unknown text, front matter, a version
 * that differs (as when a new version is published in one place only), `requiresReacceptance` on a page nobody accepts,
 * a `[TBD: …]` left in a published text, and a subprocessor table that differs from the register.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { LEGAL_DOCUMENTS, LEGAL_VERSIONS, type AcceptedDocument, type LegalVersion } from '@nexgile/platform-client'
import { legalDocumentProblems, legalPages, publishedSubprocessorTable, readLegalText, subprocessorTable, withSubprocessorTable, LEGAL_TEXTS_DIR, SUBPROCESSOR_REGISTER } from '../documents'
import { LEGAL_LINKS, LEGAL_MENU_HREF } from '../links'

const ROOT = resolve(import.meta.dir, '../../../../..')
const texts = (): Record<string, string> =>
  Object.fromEntries(
    readdirSync(join(ROOT, LEGAL_TEXTS_DIR))
      .filter((file) => file.endsWith('.md'))
      .map((file) => [file.slice(0, -3), readFileSync(join(ROOT, LEGAL_TEXTS_DIR, file), 'utf8')]),
  )
const register = () => readFileSync(join(ROOT, SUBPROCESSOR_REGISTER), 'utf8')

const page = (meta: Record<string, string>, body = '## Section\n\nText.\n') => `---\n${Object.entries(meta).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n${body}`
const accepted = (version = '2026-12-02', draft = 'true') => page({ title: 'T', version, requiresReacceptance: 'true', draft })
const other = (extra: Record<string, string> = {}, body?: string) => page({ title: 'T', version: '2026-12-02', requiresReacceptance: 'false', draft: 'false', ...extra }, body)
/** A valid set: the three accepted documents and the four others. */
const valid = (): Record<string, string> => ({ terms: accepted(), 'acceptable-use': accepted(), privacy: accepted(), subprocessors: other(), cookies: other(), dpa: other(), notices: other() })

describe("the repository's texts", () => {
  test('all seven pass the checks the build makes, with the subprocessor register', () => {
    expect(Object.keys(texts()).sort()).toEqual([...LEGAL_DOCUMENTS].sort())
    expect(legalDocumentProblems(texts(), { subprocessorRegister: register() })).toEqual([])
  })

  test('the accepted documents have the published versions; every page has a title and text; drafts say so', () => {
    const pages = legalPages(texts())
    for (const document of ['terms', 'acceptable-use', 'privacy'] as const) {
      const current = LEGAL_VERSIONS[document].at(-1)!
      expect({ document, version: pages[document].version, requiresReacceptance: pages[document].requiresReacceptance }).toEqual({ document, ...current })
    }
    for (const document of LEGAL_DOCUMENTS) {
      expect(pages[document].title.length).toBeGreaterThan(0)
      expect(pages[document].blocks.length).toBeGreaterThan(0)
    }
    // Counsel has not signed off yet (#475): the four texts counsel reviews are drafts
    for (const document of ['terms', 'acceptable-use', 'privacy', 'dpa'] as const) expect({ document, draft: pages[document].draft }).toEqual({ document, draft: true })
  })

  test('the required content counsel checks against is there (#475 step 1)', () => {
    const all = texts()
    const has = (document: string, ...phrases: string[]) => {
      for (const phrase of phrases) expect({ document, phrase, found: all[document]!.toLowerCase().includes(phrase.toLowerCase()) }).toEqual({ document, phrase, found: true })
    }
    has('terms', 'Nexgile Technologies Pvt Ltd', '## The beta', 'your own key', 'isolated workspace', '## Limits and suspension', 'export', '30 days', '## Availability', '## Liability', '## Governing law')
    has('acceptable-use', 'mine cryptocurrency', 'spam', 'scan networks', "another customer's workspaces", "Nexgile's own infrastructure", 'unlawful', 'evade', 'suspend')
    has('privacy', 'within 30 days', 'within 35 days', 'export', 'error reports', 'scrubbed', 'only if you turn them on', '[privacy@nexgile.com](mailto:privacy@nexgile.com)', '/legal/subprocessors')
    has('subprocessors', 'last changed', '30 days', 'To be told about changes')
    has('cookies', '__Host-nexgile_session', '__Host-nexgile_signin', 'no advertising, analytics or tracking cookies')
    has('dpa', '/legal/subprocessors', '## 6. Subprocessors')
    has('notices', 'Apache License 2.0', 'based on Craft Agents')
  })

  test("the contacts are the owner's addresses (#475): every email link is privacy@, support@, security@, abuse@ or legal@nexgile.com, and none is still to be decided", () => {
    const all = texts()
    const owners = ['privacy@nexgile.com', 'support@nexgile.com', 'security@nexgile.com', 'abuse@nexgile.com', 'legal@nexgile.com']
    const mails = Object.entries(all).flatMap(([document, text]) => [...text.matchAll(/\[([^\]]*)\]\(mailto:([^)]*)\)/g)].map((m) => ({ document, text: m[1], to: m[2] })))
    expect(mails.length).toBeGreaterThanOrEqual(8)
    for (const m of mails) {
      expect({ ...m, known: owners.includes(m.to!) }).toEqual({ ...m, known: true })
      expect(m.text).toBe(m.to)
    }
    expect(new Set(mails.map((m) => m.to))).toEqual(new Set(owners))
    for (const [document, text] of Object.entries(all)) expect({ document, left: text.match(/\[TBD:[^\]]*\b(privacy|support|security|abuse|legal) contact\]/g) }).toEqual({ document, left: null })
    // Where each of the two later addresses goes (#475, 2026-12-09): abuse reports and suspension appeals in the
    // acceptable use policy, questions about the terms in the terms' Contact section.
    const where = (document: string, to: string) => mails.filter((m) => m.document === document && m.to === to).length
    expect(where('acceptable-use', 'abuse@nexgile.com')).toBe(2)
    expect(where('terms', 'legal@nexgile.com')).toBe(1)
  })

  test('each link the texts have to another legal page or section goes to one that exists', () => {
    const pages = legalPages(texts())
    for (const [document, data] of Object.entries(pages)) {
      const ids = new Set(data.blocks.flatMap((block) => (block.type === 'heading' ? [block.id] : [])))
      const links = data.blocks.flatMap((block) => {
        const parts = block.type === 'list' ? block.items.flat() : block.type === 'table' ? [...block.head.flat(), ...block.rows.flat(2)] : block.type === 'pre' || block.type === 'image' ? [] : block.content
        return parts.flatMap((part) => (part.type === 'link' ? [part.href] : []))
      })
      for (const href of links) {
        if (href.startsWith('#')) expect({ document, href, exists: ids.has(href.slice(1)) }).toEqual({ document, href, exists: true })
        else if (href.startsWith('/legal/')) expect({ document, href, exists: (LEGAL_DOCUMENTS as readonly string[]).includes(href.slice('/legal/'.length)) }).toEqual({ document, href, exists: true })
      }
    }
  })

  test('the links: every page in order, each with its label; the Help menu opens the terms', () => {
    expect(LEGAL_LINKS.map((link) => link.href)).toEqual(LEGAL_DOCUMENTS.map((document) => `/legal/${document}`))
    for (const link of LEGAL_LINKS) expect(typeof (en as Record<string, string>)[link.labelKey]).toBe('string')
    expect(LEGAL_MENU_HREF).toBe('/legal/terms')
  })
})

describe('the checks', () => {
  test('a valid set passes; a missing text and an unknown one are named', () => {
    expect(legalDocumentProblems(valid())).toEqual([])
    const { cookies: _gone, ...rest } = valid()
    expect(legalDocumentProblems({ ...rest, extra: other() })).toEqual([
      'apps/web/src/legal/extra.md: not a legal page (the pages are terms, acceptable-use, privacy, subprocessors, cookies, dpa, notices)',
      'apps/web/src/legal/cookies.md: missing',
    ])
    expect(() => legalPages({ ...rest })).toThrow('apps/web/src/legal/cookies.md: missing')
  })

  test('front matter: missing, a wrong version, a flag that is not true or false, an unknown or repeated key', () => {
    expect(readLegalText('## No front matter').problems).toEqual(['no front matter (a "---" line, title, version, requiresReacceptance and draft, then "---")'])
    expect(readLegalText('---\ntitle: T\nversion: 2026-13-01\nrequiresReacceptance: yes\nowner: me\ntitle: U\n---\nText').problems).toEqual([
      'front matter: unknown key "owner"',
      'front matter: "title" twice',
      'front matter: version must be a date, YYYY-MM-DD, not "2026-13-01"',
      'front matter: requiresReacceptance must be true or false, not "yes"',
      'front matter: draft must be true or false (missing)',
    ])
    const quoted = readLegalText('---\ntitle: "Terms: the rest"\nversion: 2026-12-02\nrequiresReacceptance: false\ndraft: false\n---\nText')
    expect([quoted.meta?.title, quoted.problems, quoted.body, quoted.bodyStart]).toEqual(['Terms: the rest', [], 'Text', 6])
  })

  test('a new version published in LEGAL_VERSIONS but not in the text (or the other way) fails, naming both', () => {
    const versions: Record<AcceptedDocument, readonly LegalVersion[]> = { ...LEGAL_VERSIONS, terms: [...LEGAL_VERSIONS.terms, { version: '2027-03-01', requiresReacceptance: true }] }
    expect(legalDocumentProblems(valid(), { versions })).toEqual([
      'apps/web/src/legal/terms.md: version 2026-12-02 with requiresReacceptance true, but LEGAL_VERSIONS (packages/platform-client/src/legal.ts) publishes 2027-03-01 with requiresReacceptance true: change both together',
    ])
    expect(legalDocumentProblems({ ...valid(), privacy: page({ title: 'T', version: '2026-12-02', requiresReacceptance: 'false', draft: 'true' }) })).toEqual([
      'apps/web/src/legal/privacy.md: version 2026-12-02 with requiresReacceptance false, but LEGAL_VERSIONS (packages/platform-client/src/legal.ts) publishes 2026-12-02 with requiresReacceptance true: change both together',
    ])
  })

  test('requiresReacceptance on a page nobody accepts; Markdown the pages cannot show, with the line of the file', () => {
    expect(legalDocumentProblems({ ...valid(), cookies: other({ requiresReacceptance: 'true' }), dpa: other({}, '## Fine\n\n<b>bold</b>\n') })).toEqual([
      'apps/web/src/legal/cookies.md: requiresReacceptance true, but nobody accepts this page (only terms, acceptable-use, privacy are accepted)',
      'apps/web/src/legal/dpa.md: line 9: HTML',
    ])
  })

  test('a [TBD: …] is fine in a draft and named in a published text, also across lines', () => {
    const body = '## Contact\n\nWrite to [TBD: privacy\ncontact].\n'
    expect(legalDocumentProblems({ ...valid(), terms: page({ title: 'T', version: '2026-12-02', requiresReacceptance: 'true', draft: 'true' }, body) })).toEqual([])
    expect(legalDocumentProblems({ ...valid(), terms: page({ title: 'T', version: '2026-12-02', requiresReacceptance: 'true', draft: 'false' }, body) })).toEqual([
      'apps/web/src/legal/terms.md: line 9: "[TBD: privacy contact]" in a text that is not a draft',
    ])
  })
})

describe('the subprocessor list (published from docs/privacy/subprocessors.md)', () => {
  const REGISTER = [
    '# Subprocessors',
    '',
    '## The register',
    '',
    '| Role | Provider | Purpose | Location | Client in the code |',
    '|---|---|---|---|---|',
    '| Email | not chosen yet: decision D9 ([ADR 0009](../adr/0009.md)) | sends emails (PLT-12) | see [backups.md](../cloud/backups.md) | `nodemailer` |',
    '| Status | [Example](https://status.example) | incidents (OPS-04 step 9) | EU | none |',
    '',
    '## Not subprocessors',
  ].join('\n')

  test('the public table leaves out the internal column, bracketed issue ids and links to the repository', () => {
    expect(subprocessorTable(REGISTER)).toBe(
      ['| Role | Provider | Purpose | Location |', '| --- | --- | --- | --- |', '| Email | not chosen yet: decision D9 | sends emails | see backups.md |', '| Status | [Example](https://status.example) | incidents | EU |'].join('\n'),
    )
    expect(() => subprocessorTable('# Nothing here')).toThrow('has no "## The register" section')
  })

  test('the page between its markers is compared with the register, and rewritten from it', () => {
    const empty = other({}, '## The list\n\n<!-- register:start -->\n<!-- register:end -->\n')
    expect(publishedSubprocessorTable(empty)).toBe('')
    const problems = legalDocumentProblems({ ...valid(), subprocessors: empty }, { subprocessorRegister: REGISTER })
    expect(problems).toEqual([
      'apps/web/src/legal/subprocessors.md: the table differs from docs/privacy/subprocessors.md: run `bun apps/web/scripts/publish-subprocessors.ts`, set the page\'s version to today and publish it as docs/legal/publishing.md says',
    ])
    const published = withSubprocessorTable(empty, REGISTER)
    expect(publishedSubprocessorTable(published)).toBe(subprocessorTable(REGISTER))
    expect(legalDocumentProblems({ ...valid(), subprocessors: published }, { subprocessorRegister: REGISTER })).toEqual([])
    expect(legalDocumentProblems({ ...valid(), subprocessors: other() }, { subprocessorRegister: REGISTER })).toEqual([
      'apps/web/src/legal/subprocessors.md: no <!-- register:start --> … <!-- register:end --> lines around the table',
    ])
    // The repository's page is the register's
    expect(publishedSubprocessorTable(texts().subprocessors!)).toBe(subprocessorTable(register()))
  })
})
