/**
 * SPC-16 test data: SPC-01's answers (projects, specs, members) as the platform client returns them, and a way to
 * render a component with the real English strings (`react-dom/server`; the repository has no DOM test library).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import i18next from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { SPECS_ACTIONS, SPECS_ROLES, type Member, type Spec, type SpecProjectDetail, type SpecProjectListItem, type SpecsAction, type SpecsRole } from '@nexgile/platform-client'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import type { OwnInBar } from '../components/FrameBar'
import type { ListSnapshot } from '../list-store'

/**
 * An instance of its own with the app's English strings, handed to the pages through `I18nextProvider`. The shared
 * instance (`setupI18n`, react-i18next's global) is never set up here: `bun test` runs every package's files in one
 * process, and other tests (app-ui's host-consumers) expect no instance to be loaded.
 */
export const i18n = i18next.createInstance()
void i18n.init({
  resources: { en: { translation: LOCALE_REGISTRY.en.messages } },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  initAsync: false,
})

/** The English text of `key` (what the page shows in English). */
export function en(key: string, values?: Record<string, unknown>): string {
  return i18n.t(key, { lng: 'en', ...values }) as string
}

/** The markup of `element` with the real strings, in English. */
export function render(element: ReactElement): string {
  if (i18n.language !== 'en') void i18n.changeLanguage('en')
  return renderToStaticMarkup(createElement(I18nextProvider, { i18n }, element))
}

/** The text of rendered markup without tags, with entities read back. */
/** What a row that takes its name from its content is called: its text without what is hidden from a screen reader. */
export function rowNames(markup: string, role: string): string[] {
  return [...markup.matchAll(new RegExp(`<li role="${role}".*?</li>`, 'gs'))].map(([row]) => {
    let kept = ''
    let hidden = 0
    for (const [part] of row.matchAll(/<[^>]*>|[^<]+/g)) {
      const opens = /^<[a-z]/.test(part) && !part.endsWith('/>') && !/^<(?:br|img|input|hr)\b/.test(part)
      if (hidden > 0) hidden += opens ? 1 : part.startsWith('</') ? -1 : 0
      else if (opens && part.includes('aria-hidden="true"')) hidden = 1
      else kept += part
    }
    return textOf(kept)
  })
}

export function textOf(markup: string): string {
  return markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

export const ORG_ID = '00000000-0000-4000-8000-0000000000a1'
export const PROJECT_ID = '00000000-0000-4000-8000-000000000501'
const T0 = '2026-12-01T10:00:00.000Z'

/**
 * What each project role is allowed (`allowed` in SPC-01's answer), read from the matrix of docs/specs/roles.md, which
 * SPC-01's `authz.test.ts` keeps equal to the server's `SPECS_MATRIX`.
 */
export const ALLOWED: Record<SpecsRole, SpecsAction[]> = (() => {
  const doc = readFileSync(join(import.meta.dir, '../../../../../docs/specs/roles.md'), 'utf8')
  const allowed: Record<SpecsRole, SpecsAction[]> = { owner: [], admin: [], editor: [], commenter: [], viewer: [] }
  for (const line of doc.split('\n')) {
    const cells = line.split('|').map(cell => cell.trim())
    const action = /^`([a-zA-Z.]+)`$/.exec(cells[1] ?? '')?.[1]
    if (!action || !(SPECS_ACTIONS as readonly string[]).includes(action)) continue
    SPECS_ROLES.forEach((role, index) => {
      if (cells[index + 2] === 'yes') allowed[role].push(action as SpecsAction)
    })
  }
  return allowed
})()

export function project(overrides: Partial<SpecProjectDetail> = {}): SpecProjectDetail {
  const role = overrides.myRole ?? 'owner'
  return {
    id: PROJECT_ID,
    key: 'NEX',
    name: 'Specs demo',
    description: null,
    visibility: 'private',
    createdBy: null,
    createdAt: T0,
    updatedAt: T0,
    myRole: role,
    allowed: ALLOWED[role],
    ...overrides,
  }
}

let next = 0x600

export function listItem(overrides: Partial<SpecProjectListItem> = {}): SpecProjectListItem {
  next += 1
  return {
    id: `00000000-0000-4000-8000-${next.toString(16).padStart(12, '0')}`,
    key: 'NEX',
    name: 'Specs demo',
    description: null,
    visibility: 'private',
    createdBy: null,
    createdAt: T0,
    updatedAt: T0,
    myRole: 'owner',
    specsCount: 0,
    featuresCount: 0,
    lastActivityAt: T0,
    ...overrides,
  }
}

export function spec(overrides: Partial<Omit<Spec, 'workflow'>> & { workflow?: Partial<Spec['workflow']> } = {}): Spec {
  next += 1
  const { workflow, ...rest } = overrides
  const flow = workflow?.flow ?? (rest.type === 'bugfix' ? 'bugfix' : 'requirements-first')
  const kinds = flow === 'bugfix' ? ['bugfix', 'design', 'tasks'] as const : ['requirements', 'design', 'tasks'] as const
  return {
    id: `00000000-0000-4000-8000-${next.toString(16).padStart(12, '0')}`,
    projectId: PROJECT_ID,
    slug: 'dark-mode-toggle',
    title: 'Dark mode toggle',
    type: 'feature',
    repositoryId: null,
    documents: kinds.map((kind, index) => ({ id: `00000000-0000-4000-8000-${(next * 16 + index).toString(16).padStart(12, '0')}`, kind, title: `${kind}.md`, revision: 1, sizeBytes: 10, updatedAt: T0 })),
    createdBy: null,
    createdAt: T0,
    updatedAt: T0,
    ...rest,
    workflow: { version: 1, flow, approvals: {}, createdAt: T0, updatedAt: T0, ...workflow },
  }
}

export function member(overrides: Partial<Member> = {}): Member {
  next += 1
  return {
    userId: `00000000-0000-4000-8000-${next.toString(16).padStart(12, '0')}`,
    displayName: 'Person',
    email: null,
    role: 'editor',
    joinedAt: T0,
    ...overrides,
  }
}

export function ready<T>(items: T[], overrides: Partial<ListSnapshot<T>> = {}): ListSnapshot<T> {
  return { status: 'ready', items, complete: true, error: null, truncated: false, ...overrides }
}

/** What a page puts in its bar for a person, by name: the main button first, then what stands in the bar's menu. */
export function namesInBar(own: OwnInBar): string[] {
  return [own.action, ...(own.entries ?? [])].flatMap((entry) => (entry ? [entry.id] : []))
}
