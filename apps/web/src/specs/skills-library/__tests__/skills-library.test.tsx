/**
 * SAG-03 step 7: the Skills Library pages. Their addresses (`skills-library`, `skills-library/<skillId>`), the rules
 * (who reviews, who loosens the settings, where a person may install), the sentence of each library refusal, and the
 * rendered views with the real English strings: the list with its badges and empty states, the settings form for an
 * Owner and an Admin, and the skill page (versions, review, scan report, installs, a deprecated skill). Text other
 * people wrote (names, descriptions, scan findings) is shown as text, never as markup.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type LibrarySettings, type LibrarySkill, type LibrarySkillDetail, type LibrarySkillVersion, type OrgRole, type PlatformErrorCode, type Workspace } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { librarySkillPath, matchSpecsRoute, projectOfPath, skillsLibraryPath } from '../../paths'
import { LibrarySkillView, type LibrarySkillViewProps } from '../LibrarySkillPage'
import {
  bundleHref,
  FILTER_KEYS,
  findingPlace,
  libraryProblem,
  listQuery,
  loosens,
  mayInstallIn,
  mayLoosen,
  mayPublish,
  mayReview,
  publishedFromWords,
  REVIEW_KEYS,
  RULE_KEYS,
  SCAN_LEVEL_KEYS,
  SEVERITY_KEYS,
  sortedFindings,
  SOURCE_KEYS,
} from '../model'
import { LibrarySettingsForm, SkillsLibraryView, type LibrarySettingsFormProps, type SkillsLibraryViewProps } from '../SkillsLibraryPage'

const ORG = '00000000-0000-4000-8000-0000000000a1'
const SKILL = '00000000-0000-4000-8000-00000000c001'
const ANN = '00000000-0000-4000-8000-0000000000b1'
const BOB = '00000000-0000-4000-8000-0000000000b2'
const WS_MINE = '00000000-0000-4000-8000-00000000d001'
const WS_VIEW = '00000000-0000-4000-8000-00000000d002'
const WS_HIDDEN = '00000000-0000-4000-8000-00000000d003'
const SHA = 'a'.repeat(64)
const SCRIPT = '<script>alert(1)</script>'
const T0 = '2026-12-10T09:00:00.000Z'
const noop = () => {}

function skill(overrides: Partial<LibrarySkill> = {}): LibrarySkill {
  return {
    id: SKILL,
    orgId: ORG,
    name: 'release-notes',
    description: 'Writes release notes from merged pull requests.',
    state: 'active',
    forEveryone: false,
    createdBy: ANN,
    createdAt: T0,
    latestVersion: 2,
    approvedVersion: 1,
    pendingVersions: 1,
    installedForMe: false,
    workspaceInstalls: 0,
    ...overrides,
  }
}

function version(n: number, overrides: Partial<LibrarySkillVersion> = {}): LibrarySkillVersion {
  return {
    skillId: SKILL,
    version: n,
    sha256: SHA,
    sizeBytes: 2048,
    fileCount: 3,
    scan: { files: 3, bytes: 2048, counts: { high: 0, medium: 0, low: 0 }, findings: [], truncated: false, level: 'block-high' },
    review: 'approved',
    reviewedBy: BOB,
    reviewedAt: T0,
    publishedBy: ANN,
    publishedFrom: { kind: 'desktop', source: 'workspace' },
    publishedAt: T0,
    ...overrides,
  }
}

function workspace(id: string, name: string, myAccess: Workspace['myAccess']): Workspace {
  return {
    id,
    name,
    kind: 'interactive',
    state: 'running',
    stateReason: null,
    desiredState: 'running',
    stateChangedAt: T0,
    resourceClass: 'small',
    idleStopMinutes: 30,
    timeZone: 'UTC',
    owner: { userId: ANN, displayName: 'Ann', left: false },
    repositories: [],
    lastActiveAt: null,
    createdAt: T0,
    myAccess,
  }
}

function detail(overrides: { skill?: Partial<LibrarySkill>; target?: LibrarySkillDetail['target']; versions?: LibrarySkillVersion[]; installs?: LibrarySkillDetail['installs'] } = {}): LibrarySkillDetail {
  return {
    skill: skill(overrides.skill),
    target: overrides.target ?? 'coding_agent',
    versions: overrides.versions ?? [
      version(2, { review: 'pending', reviewedBy: null, reviewedAt: null, publishedFrom: { kind: 'cloud_workspace', workspaceId: WS_MINE, project: 'acme-app', source: 'project' } }),
      version(1),
    ],
    installs: overrides.installs ?? { workspaces: [], people: 0 },
  }
}

function skillView(overrides: Partial<LibrarySkillViewProps> = {}): string {
  const props: LibrarySkillViewProps = {
    orgId: ORG,
    orgSlug: 'acme-dev',
    who: { role: 'admin' },
    userId: BOB,
    detail: detail(),
    people: new Map([[ANN, 'Ann Editor'], [BOB, 'Bob Admin']]),
    workspaces: [workspace(WS_MINE, 'Acme app', 'editor'), workspace(WS_VIEW, 'Docs site', 'viewer')],
    busy: null,
    problem: null,
    confirmingDeprecate: false,
    locale: 'en',
    onApprove: noop,
    onReject: noop,
    onDeprecate: noop,
    onConfirmDeprecate: noop,
    onForEveryone: noop,
    onInstallForMe: noop,
    onWorkspaceInstall: noop,
    ...overrides,
  }
  return render(<LibrarySkillView {...props} />)
}

function listView(overrides: Partial<SkillsLibraryViewProps> = {}): string {
  const props: SkillsLibraryViewProps = {
    orgSlug: 'acme-dev',
    orgName: 'Acme Dev',
    filter: 'active',
    words: '',
    skills: [skill()],
    problem: null,
    onFilter: noop,
    onWords: noop,
    onRetry: noop,
    ...overrides,
  }
  return render(<SkillsLibraryView {...props} />)
}

const SETTINGS: LibrarySettings = { reviewRequired: true, scanLevel: 'block-high', updatedBy: null, updatedAt: null }

function settingsForm(overrides: Partial<LibrarySettingsFormProps> = {}): string {
  return render(<LibrarySettingsForm settings={SETTINGS} who={{ role: 'owner' }} saving={false} problem={null} saved={false} locale="en" onSave={noop} {...overrides} />)
}

const apiError = (status: number, code: PlatformErrorCode, details?: Record<string, unknown>) =>
  new PlatformApiError({ status, code, message: `${code} (test)`, requestId: 'req_test', ...(details ? { details } : {}) })

describe('addresses (SAG-03)', () => {
  test('the library and a skill are pages of the Specs area', () => {
    expect(matchSpecsRoute('skills-library')).toEqual({ page: 'skillsLibrary' })
    expect(matchSpecsRoute(`skills-library/${SKILL}`)).toEqual({ page: 'librarySkill', skillId: SKILL })
    expect(matchSpecsRoute(`skills-library/${SKILL.toUpperCase()}`)).toEqual({ page: 'librarySkill', skillId: SKILL })
  })

  test('anything else under the library is the not-found page without a request', () => {
    for (const rest of ['skills-library/release-notes', `skills-library/${SKILL}/versions`, 'skills-library/', 'SKILLS-LIBRARY']) {
      expect(matchSpecsRoute(rest)).toEqual({ page: 'notFound' })
    }
  })

  test('built paths, which the desktop links to as well', () => {
    expect(skillsLibraryPath('acme-dev')).toBe('/o/acme-dev/specs/skills-library')
    // from a project's Skills the library opens at the skills of projects, where what was published there stands (WLK-6)
    expect(skillsLibraryPath('acme-dev', 'specs_agent')).toBe('/o/acme-dev/specs/skills-library?for=specs')
    expect(librarySkillPath('acme dev', SKILL)).toBe(`/o/acme%20dev/specs/skills-library/${SKILL}`)
    expect(projectOfPath('/o/acme-dev/specs/skills-library')).toBeNull()
    expect(bundleHref(ORG, SKILL, 3)).toBe(`/api/v1/orgs/${ORG}/skills/${SKILL}/versions/3/bundle`)
  })
})

describe('rules', () => {
  const ROLES: OrgRole[] = ['owner', 'admin', 'editor', 'viewer']

  test('Admins and Owners review; only an Owner loosens; every role but Viewer publishes', () => {
    expect(ROLES.filter((role) => mayReview({ role }))).toEqual(['owner', 'admin'])
    expect(ROLES.filter((role) => mayLoosen({ role }))).toEqual(['owner'])
    expect(ROLES.filter((role) => mayPublish({ role }))).toEqual(['owner', 'admin', 'editor'])
  })

  test('installing in a cloud workspace needs more than a Viewer\'s access, or an organisation Owner or Admin', () => {
    const access = ['owner', 'editor', 'viewer', 'manage'] as const
    const allowed = (role: OrgRole) => access.filter((myAccess) => mayInstallIn({ myAccess }, { role }))
    expect(allowed('editor')).toEqual(['owner', 'editor', 'manage'])
    expect(allowed('viewer')).toEqual(['owner', 'editor', 'manage'])
    expect(allowed('admin')).toEqual([...access])
    expect(allowed('owner')).toEqual([...access])
  })

  test('loosening: review off, or high findings let in', () => {
    const strict = { reviewRequired: true, scanLevel: 'block-high' } as const
    expect(loosens(strict, { reviewRequired: false, scanLevel: 'block-high' })).toBe(true)
    expect(loosens(strict, { reviewRequired: true, scanLevel: 'warn' })).toBe(true)
    expect(loosens({ reviewRequired: false, scanLevel: 'warn' }, strict)).toBe(false)
    expect(loosens(strict, strict)).toBe(false)
  })

  test('the list asks for the state and the words searched (trimmed, at most 100 characters)', () => {
    expect(listQuery('active', '')).toEqual({ state: 'active' })
    expect(listQuery('deprecated', '  notes ')).toEqual({ state: 'deprecated', query: 'notes' })
    expect(listQuery('all', 'x'.repeat(150))).toEqual({ query: 'x'.repeat(100) })
    // SSK-4: the Specs agent's skills are asked for by name; coding agents' are the route's default
    expect(listQuery('active', '', 'specs_agent')).toEqual({ state: 'active', target: 'specs_agent' })
    expect(listQuery('active', '', 'coding_agent')).toEqual({ state: 'active' })
  })

  test('findings: high first, then by file and line; a whole-file finding has no line', () => {
    const f = (severity: 'high' | 'medium' | 'low', file: string, line: number) => ({ severity, ruleId: 'r', file, line, reason: 'why', match: '' })
    expect(sortedFindings([f('low', 'a.md', 1), f('high', 'b.sh', 9), f('high', 'b.sh', 2), f('medium', 'a.md', 3)]).map(findingPlace)).toEqual(['b.sh:2', 'b.sh:9', 'a.md:3', 'a.md:1'])
    expect(findingPlace(f('high', 'run.sh', 0))).toBe('run.sh')
  })

  test('where a version came from', () => {
    const names = (id: string) => (id === WS_MINE ? 'Acme app' : null)
    expect(publishedFromWords({ kind: 'desktop', source: 'global' }, names)).toEqual({ key: 'specs.skillsLibrary.from.desktop', values: {} })
    expect(publishedFromWords({ kind: 'cloud_workspace', workspaceId: WS_MINE, source: 'workspace' }, names)).toEqual({ key: 'specs.skillsLibrary.from.cloudWorkspace', values: { workspace: 'Acme app' } })
    expect(publishedFromWords({ kind: 'cloud_workspace', workspaceId: WS_HIDDEN, source: 'workspace' }, names)).toEqual({ key: 'specs.skillsLibrary.from.cloudWorkspaceUnknown', values: {} })
    expect(publishedFromWords({ kind: 'cloud_workspace', workspaceId: WS_MINE, project: 'acme-app', source: 'project' }, names)).toEqual({ key: 'specs.skillsLibrary.from.cloudFolder', values: { workspace: 'Acme app', folder: 'acme-app' } })
    expect(publishedFromWords({ kind: 'cloud_workspace', workspaceId: WS_HIDDEN, project: 'acme-app', source: 'project' }, names)).toEqual({ key: 'specs.skillsLibrary.from.cloudFolderUnknown', values: { folder: 'acme-app' } })
    expect(publishedFromWords({ kind: 'nexgile', source: 'global' }, names)).toEqual({ key: 'specs.skillsLibrary.from.nexgile', values: {} })
    expect(publishedFromWords({ kind: 'specs_project', specsProjectId: WS_MINE, source: 'project' }, names)).toEqual({ key: 'specs.skillsLibrary.from.specsProject', values: {} })
  })

  test('every key of the word tables is in en.json', () => {
    for (const table of [FILTER_KEYS, REVIEW_KEYS, SEVERITY_KEYS, SCAN_LEVEL_KEYS, SOURCE_KEYS, RULE_KEYS]) {
      for (const key of Object.values(table)) expect(en(key)).not.toBe(key)
    }
  })

  test('the NAM-05 rule: a folder\'s skill is a folder skill, never a "project" skill', () => {
    expect(en(SOURCE_KEYS.project)).toBe('folder skill')
  })
})

describe('the sentence of a refusal', () => {
  test('the library\'s own codes', () => {
    expect(libraryProblem(apiError(403, 'self_review_not_allowed')).key).toBe('specs.skillsLibrary.errors.selfReviewNotAllowed')
    expect(libraryProblem(apiError(409, 'conflict', { reason: 'not_pending', review: 'approved' })).key).toBe('specs.skillsLibrary.errors.notPending')
    expect(libraryProblem(apiError(409, 'conflict', { reason: 'skill_deprecated' })).key).toBe('specs.skillsLibrary.errors.deprecated')
    expect(libraryProblem(apiError(403, 'forbidden', { reason: 'owner_required' })).key).toBe('specs.skillsLibrary.errors.ownerRequired')
    expect(libraryProblem(apiError(403, 'feature_disabled')).key).toBe('specs.skillsLibrary.errors.disabled')
  })

  test('anything else is the Specs area\'s sentence; a sign-in the session handles shows nothing', () => {
    expect(libraryProblem(apiError(404, 'not_found')).key).toBe('specs.project.errors.notFound')
    expect(libraryProblem(apiError(403, 'forbidden')).key).toBe('specs.project.errors.forbidden')
    expect(libraryProblem(apiError(401, 'reauth_required')).silent).toBe(true)
  })

  test('each sentence is in en.json and never the API\'s English message', () => {
    for (const code of ['self_review_not_allowed', 'feature_disabled'] as const) {
      const problem = libraryProblem(apiError(403, code))
      expect(en(problem.key)).not.toBe(problem.key)
      expect(en(problem.key)).not.toContain('(test)')
    }
  })
})

describe('the library list', () => {
  test('a row: name linking to its page, description, approved version, waiting versions, installs', () => {
    const html = listView({ skills: [skill({ installedForMe: true, workspaceInstalls: 2, pendingVersions: 2 })] })
    expect(html).toContain(`href="/o/acme-dev/specs/skills-library/${SKILL}"`)
    const text = textOf(html)
    expect(text).toContain('release-notes')
    expect(text).toContain('Writes release notes from merged pull requests.')
    expect(text).toContain(en('specs.skillsLibrary.list.approvedVersion', { version: 1 }))
    expect(text).toContain('2 versions waiting for review')
    expect(text).toContain('Installed for me')
    expect(text).toContain('Installed in 2 cloud workspaces')
    expect(text).toContain('1 skill')
  })

  test('badges: For everyone (active only), Deprecated, no approved version', () => {
    expect(textOf(listView({ skills: [skill({ forEveryone: true, pendingVersions: 0 })] }))).toContain('For everyone')
    const deprecated = textOf(listView({ skills: [skill({ state: 'deprecated', forEveryone: true, pendingVersions: 0, approvedVersion: null })] }))
    expect(deprecated).toContain('Deprecated')
    expect(deprecated).not.toContain('For everyone')
    expect(deprecated).toContain(en('specs.skillsLibrary.list.notApproved'))
    // Nothing loads a deprecated skill: its approved version is the last one that was in use
    const approvedOnce = textOf(listView({ skills: [skill({ state: 'deprecated', approvedVersion: 2 })] }))
    expect(approvedOnce).toContain('Version 2 was the last one in use')
    expect(approvedOnce).not.toContain('Version 2 in use')
    expect(textOf(listView({ skills: [skill({ approvedVersion: 2 })] }))).toContain('Version 2 in use')
  })

  test('empty: nothing published, nothing deprecated, nothing matches the search', () => {
    expect(textOf(listView({ skills: [] }))).toContain(en('specs.skillsLibrary.empty', { org: 'Acme Dev' }))
    expect(textOf(listView({ skills: [], filter: 'deprecated' }))).toContain(en('specs.skillsLibrary.emptyDeprecated'))
    expect(textOf(listView({ skills: [], words: ' notes ' }))).toContain(en('specs.skillsLibrary.emptySearch', { query: 'notes' }))
  })

  test('loading holds the list\'s place; a failure says why with Retry', () => {
    expect(listView({ skills: null })).toContain('data-specs-skeleton')
    const failed = listView({ problem: libraryProblem(apiError(503, 'unavailable')) })
    expect(textOf(failed)).toContain(en('specs.project.errors.unavailable'))
    expect(textOf(failed)).toContain(en('specs.project.retry'))
  })

  test('SSK-4: whose skills are listed is a labelled choice; the Specs agent\'s list says where its skills are added, and its own empty sentence', () => {
    let chosen = ''
    const html = listView({ target: 'coding_agent', onTarget: (target) => (chosen = target) })
    expect(html).toMatch(/<label for="[^"]+-target"[^>]*>Skills for<\/label>/)
    expect(textOf(html)).toContain(en('specs.skillsLibrary.target.codingAgent'))
    expect(textOf(html)).toContain(en('specs.skillsLibrary.target.specsAgent'))
    expect(html).not.toContain('data-library-target-note')
    void chosen
    const specs = listView({ target: 'specs_agent', onTarget: noop, skills: [] })
    expect(textOf(specs)).toContain(en('specs.skillsLibrary.target.specsAgentNote'))
    expect(textOf(specs)).toContain(en('specs.skillsLibrary.emptySpecsAgent'))
    expect(textOf(specs)).not.toContain(en('specs.skillsLibrary.empty', { org: 'Acme Dev' }))
    // without the choice (the desktop's own pages): no select
    expect(listView()).not.toContain('data-library-target')
  })

  test('the search and the filter are labelled controls', () => {
    const html = listView()
    expect(html).toMatch(/<label for="[^"]+-search"[^>]*>Search skills<\/label>/)
    expect(html).toMatch(/<label for="[^"]+-filter"[^>]*>Show<\/label>/)
    expect(html).toContain('role="search"')
  })

  test('a description or name someone wrote is text, never markup', () => {
    const html = listView({ skills: [skill({ description: SCRIPT })] })
    expect(html).not.toContain('<script>')
    expect(textOf(html)).toContain(SCRIPT)
  })
})

describe('the library settings', () => {
  test('an Owner may turn review off and let high findings in, and is told about the sign-in', () => {
    const html = settingsForm()
    expect(html).not.toMatch(/<input[^>]*data-library-review-required[^>]*disabled/)
    expect(html).not.toMatch(/<input[^>]*disabled[^>]*data-library-scan-level="warn"/)
    expect(html).not.toContain('data-library-owner-only')
  })

  test('an Admin may only tighten: the loosening choices are disabled and the page says why', () => {
    const html = settingsForm({ who: { role: 'admin' } })
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*data-library-review-required/)
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*data-library-scan-level="warn"/)
    expect(textOf(html)).toContain(en('specs.skillsLibrary.settings.ownerOnly'))
    // Already loose: an Admin may tighten both
    const loose = settingsForm({ who: { role: 'admin' }, settings: { ...SETTINGS, reviewRequired: false, scanLevel: 'warn' } })
    expect(loose).not.toMatch(/<input[^>]*disabled=""[^>]*data-library-review-required/)
    expect(loose).not.toContain('data-library-owner-only')
  })

  test('the words of the settings, saved, and a refusal', () => {
    const text = textOf(settingsForm({ saved: true }))
    expect(text).toContain('Admins approve new skills and versions')
    expect(text).toContain(en('specs.skillsLibrary.settings.scanLevel.blockHigh'))
    expect(text).toContain(en('specs.skillsLibrary.settings.scanLevel.warn'))
    expect(text).toContain('Saved.')
    expect(textOf(settingsForm({ who: { role: 'admin' }, problem: libraryProblem(apiError(403, 'forbidden', { reason: 'owner_required' })) }))).toContain(en('specs.skillsLibrary.errors.ownerRequired'))
  })

  test('Save is off until something changed', () => {
    expect(settingsForm()).toMatch(/<button[^>]*disabled=""[^>]*data-library-settings-save/)
  })
})

describe('the skill page', () => {
  test('versions newest first: review state, the one in use, who published it from where, size, SHA-256, download', () => {
    const html = skillView()
    const text = textOf(html)
    expect(text.indexOf('Version 2')).toBeLessThan(text.indexOf('Version 1'))
    expect(html).toContain('data-library-review-badge="pending"')
    expect(html).toContain('data-library-review-badge="approved"')
    expect(html.match(/data-library-in-use=""/g)).toHaveLength(1)
    expect(text).toContain('By Ann Editor')
    expect(text).toContain('The folder acme-app of the cloud workspace Acme app · folder skill')
    expect(text).toContain('A desktop app · workspace skill')
    expect(text).toContain('2.0 KB, 3 files')
    expect(html).toContain(`title="${SHA}"`)
    expect(text).toContain(SHA.slice(0, 12))
    expect(html).toContain(`href="/api/v1/orgs/${ORG}/skills/${SKILL}/versions/2/bundle"`)
    expect(html).toContain('aria-label="Download (.tar) version 2 of release-notes"')
  })

  test('the scan report: counts, the level then, findings in a table with the most severe first, the cut-off', () => {
    const scan = {
      files: 4,
      bytes: 4096,
      counts: { high: 1, medium: 0, low: 1 },
      findings: [
        { severity: 'low' as const, ruleId: 'long-line', file: 'SKILL.md', line: 3, reason: 'A very long line.', match: '' },
        { severity: 'high' as const, ruleId: 'curl-pipe-shell', file: 'scripts/install.sh', line: 7, reason: 'Downloads and runs a script.', match: `curl x | sh ${SCRIPT}` },
      ],
      truncated: true,
      level: 'warn' as const,
    }
    const html = skillView({ detail: detail({ versions: [version(1, { scan })] }) })
    const text = textOf(html)
    expect(text).toContain('1 high, 0 medium and 1 low findings in 4 files.')
    expect(text).toContain(en('specs.skillsLibrary.scan.levelWarn'))
    expect(html).toContain('<th scope="col"')
    expect(text.indexOf('scripts/install.sh:7')).toBeLessThan(text.indexOf('SKILL.md:3'))
    expect(text).toContain('Only the first 2 findings are listed')
    expect(html).not.toContain('<script>')
    expect(text).toContain(SCRIPT)
  })

  test('a clean scan says so', () => {
    expect(textOf(skillView({ detail: detail({ versions: [version(1)] }) }))).toContain('No findings in 3 files.')
    const one = version(1)
    expect(textOf(skillView({ detail: detail({ versions: [{ ...one, scan: { ...one.scan, files: 1 } }] }) }))).toContain('No findings in 1 file.')
  })

  test('Approve and Reject: an Admin on a pending version only; the publisher is told another reviewer approves', () => {
    const admin = skillView()
    expect(admin).toContain('data-library-approve="2"')
    expect(admin).toContain('data-library-reject="2"')
    expect(admin).not.toContain('data-library-approve="1"')
    expect(admin).not.toContain('data-library-own')
    const publisher = skillView({ userId: ANN })
    expect(publisher).toContain('data-library-own')
    expect(textOf(publisher)).toContain(en('specs.skillsLibrary.review.own'))
    for (const role of ['editor', 'viewer'] as const) {
      const html = skillView({ who: { role } })
      expect(html).not.toContain('data-library-approve')
      expect(html).not.toContain('data-library-review-controls')
    }
  })

  test('Manage: For everyone and Deprecate for Admins and Owners, with a question before deprecating', () => {
    const html = skillView({ who: { role: 'owner' } })
    expect(html).toContain('data-library-for-everyone')
    expect(html).toContain('role="switch"')
    expect(html).toContain('data-library-deprecate=""')
    const asking = skillView({ who: { role: 'owner' }, confirmingDeprecate: true })
    expect(textOf(asking)).toContain(en('specs.skillsLibrary.manage.deprecateQuestion', { name: 'release-notes' }))
    expect(asking).toContain('data-library-deprecate-yes')
  })

  test('SSK-4: a Specs agent skill has no installs and no For everyone; it says spec projects add it; Deprecate stays', () => {
    const html = skillView({ who: { role: 'owner' }, detail: detail({ target: 'specs_agent' }) })
    // nothing loads it in a workspace or a desktop app, so the question speaks of projects and their copies
    const asking = textOf(skillView({ who: { role: 'owner' }, confirmingDeprecate: true, detail: detail({ target: 'specs_agent' }) }))
    expect(asking).toContain('No project can add it any more')
    expect(asking).not.toContain('desktop apps at their next sync')
    expect(html).not.toContain('data-library-installs')
    expect(html).not.toContain('data-library-for-everyone')
    expect(html).toContain('data-library-deprecate=""')
    expect(textOf(html)).toContain(en('specs.skillsLibrary.target.specsAgentSkillNote'))
    expect(skillView({ who: { role: 'owner' } })).not.toContain('data-library-specs-agent-note')
  })

  test('installs: for me, in each workspace the person may change, view-only ones say so, and those out of sight are counted', () => {
    const html = skillView({ who: { role: 'editor' }, detail: detail({ installs: { workspaces: [{ workspaceId: WS_MINE, installedBy: ANN, installedAt: T0 }, { workspaceId: WS_HIDDEN, installedBy: BOB, installedAt: T0 }], people: 3 } }) })
    const text = textOf(html)
    expect(html).toContain('data-library-install-me="no"')
    expect(text).toContain('Install for me')
    expect(html).toContain(`data-library-workspace="${WS_MINE}" data-library-installed="yes"`)
    expect(html).toContain('aria-label="Uninstall from Acme app"')
    expect(html).toContain(`data-library-workspace="${WS_VIEW}" data-library-installed="no"`)
    expect(text).toContain(en('specs.skillsLibrary.installs.workspaces.viewOnly'))
    expect(text).toContain('Also installed in 1 cloud workspace you cannot see.')
    expect(text).toContain('3 people installed it for their desktop apps.')
  })

  test('an organisation Admin installs in any workspace they can see', () => {
    const html = skillView({ who: { role: 'admin' } })
    expect(html).toContain('aria-label="Install in Docs site"')
    expect(html).not.toContain(en('specs.skillsLibrary.installs.workspaces.viewOnly'))
    // the server could not say which there are: that is not "none"
    const failed = skillView({ workspaces: 'failed' })
    expect(textOf(failed)).toContain(en('specs.skillsLibrary.installs.workspaces.failed'))
    expect(failed).not.toContain('data-library-no-workspaces')
  })

  test('For everyone and no approved version are said under Installs', () => {
    expect(textOf(skillView({ detail: detail({ skill: { forEveryone: true } }) }))).toContain(en('specs.skillsLibrary.installs.forEveryoneNote'))
    expect(textOf(skillView({ detail: detail({ skill: { approvedVersion: null } }) }))).toContain(en('specs.skillsLibrary.installs.notApprovedNote'))
  })

  test('a deprecated skill: the note, no controls to manage or install it, only taking out what is installed', () => {
    const html = skillView({
      who: { role: 'owner' },
      detail: detail({ skill: { state: 'deprecated', installedForMe: true }, versions: [version(1)], installs: { workspaces: [{ workspaceId: WS_MINE, installedBy: ANN, installedAt: T0 }], people: 1 } }),
    })
    expect(textOf(html)).toContain(en('specs.skillsLibrary.deprecatedNote'))
    expect(html).not.toContain('data-library-review-controls')
    expect(html).not.toContain('data-library-approve')
    expect(html).not.toContain('data-library-in-use')
    expect(html).toContain('Uninstall for me')
    expect(html).toContain('data-library-workspace-button="uninstall"')
    expect(html).not.toContain('data-library-workspace-button="install"')
  })

  test('a deprecated skill with a version that waits: an Admin approves it, which brings the skill back, or rejects it', () => {
    const waiting = detail({ skill: { state: 'deprecated', pendingVersions: 1 } })
    const html = skillView({ who: { role: 'admin' }, detail: waiting })
    expect(html).toMatch(/data-library-approve="2"/)
    expect(html).toMatch(/data-library-reject="2"/)
    expect(textOf(html)).toContain('This skill is deprecated. Approving this version brings it back.')
    expect(skillView({ who: { role: 'editor' }, detail: waiting })).not.toContain('data-library-approve')
    // An active skill does not need the sentence.
    expect(skillView({ who: { role: 'admin' } })).not.toContain('data-library-brings-back')
  })

  test('a refusal is shown above the controls; a busy action says so on its button', () => {
    const html = skillView({ problem: libraryProblem(apiError(403, 'self_review_not_allowed')), busy: { kind: 'approve', version: 2 } })
    expect(textOf(html)).toContain(en('specs.skillsLibrary.errors.selfReviewNotAllowed'))
    expect(textOf(html)).toContain('Approving…')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-library-reject="2"/)
  })

  test('names: an unknown member and a deleted one', () => {
    const text = textOf(skillView({ people: new Map(), detail: detail({ versions: [version(1, { publishedBy: null })] }) }))
    expect(text).toContain('By A former member')
    expect(text).toContain('By A member')
  })

  test('the heading is the skill\'s name; the breadcrumb leads back to the library', () => {
    const html = skillView()
    expect(html).toMatch(/<h1[^>]*>release-notes<\/h1>/)
    expect(html).toContain('href="/o/acme-dev/specs/skills-library"')
  })
})

describe('CAG-2: a skill Nexgile ships', () => {
  test('its version says Shipped with Nexgile, published and approved by Nexgile, never "A former member"', () => {
    const shipped = version(1, { publishedBy: null, reviewedBy: null, reviewedAt: '2026-12-19T10:00:00.000Z', publishedFrom: { kind: 'nexgile', source: 'global' } })
    const html = skillView({ detail: detail({ skill: { name: 'nexgile-work-item', createdBy: null, forEveryone: true }, versions: [shipped] }) })
    const text = textOf(html)
    expect(html).toContain('data-library-from="nexgile"')
    expect(text).toContain('Shipped with Nexgile')
    expect(text).not.toContain('Shipped with Nexgile ·')
    expect(text).toMatch(/Nexgile, /)
    expect(text).toContain('Approved by Nexgile on')
    expect(text).not.toContain('A former member')
  })

  test('a person\'s version of a deleted account still reads "A former member"', () => {
    const html = skillView({ detail: detail({ versions: [version(1, { publishedBy: null, reviewedBy: null })] }) })
    expect(textOf(html)).toContain('A former member')
    expect(textOf(html)).not.toContain('Shipped with Nexgile')
  })
})
