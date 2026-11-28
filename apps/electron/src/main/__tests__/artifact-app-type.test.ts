/**
 * ART-65 (#307): every place that lists artifact types knows `app`, or says why it leaves it out,
 * and no html-only check is left without a word on the `app` type.
 *
 * A new list of types belongs here too: add it to CONSUMERS (or EXCLUDED with the reason).
 */
import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { ARTIFACT_TYPES, type ArtifactType } from '@nexgile/core/types'
import { ARTIFACT_TOOL_TYPES, getSessionToolRegistry } from '@nexgile/session-tools-core'
import { ARTIFACT_BETA_TYPES, DEFAULT_ARTIFACTS_POLICY, resolveArtifactsPolicy } from '@nexgile/shared/artifacts/policy'
import { ARTIFACT_EXPORTS, artifactCopyKind, artifactExportExtension, artifactFileLanguage } from '@nexgile/shared/artifacts/export-formats'
import { THUMBNAILED_ARTIFACT_TYPES } from '@nexgile/shared/artifacts/thumbnails'
import { ARTIFACT_CLAUDE_PUBLISH_TYPES } from '@nexgile/shared/artifacts/bundle'
import { artifactVersionDiff } from '@nexgile/shared/artifacts/version-diff'
import { declaredCapabilities } from '@nexgile/shared/artifacts/capabilities'
import { isPageType } from '@nexgile/shared/artifacts/page-types'
import { ARTIFACT_DOWNLOAD_EXTENSIONS, ARTIFACT_RENDERER_TYPES } from '@nexgile/ui/artifacts/registry'
import { ARTIFACT_TYPE_ICONS as CHROME_ICONS, ARTIFACT_TYPE_TINT_TOKENS, THUMBNAIL_TYPES, galleryBadges } from '@nexgile/ui/artifacts'
// server-core exports no artifacts subpath: read the module where it lives
import { RENDER_CHECKED_TYPES } from '../../../../../packages/server-core/src/artifacts/render-check'
import { ARTIFACT_TYPE_ICONS, artifactTypeIcon } from '@nexgile/app-ui/renderer/components/artifacts/artifact-icons.ts'
import { TYPE_SEARCH_WORDS } from '@nexgile/app-ui/renderer/components/artifacts/artifact-gallery-model.ts'
import { commentInFrame } from '@nexgile/app-ui/renderer/components/artifacts/artifact-comments-model.ts'
import { artifactEditorKind, sourceEditorHasPreview, sourceEditorLanguage } from '@nexgile/app-ui/renderer/components/artifacts/artifact-edit-model.ts'

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..')
const has = (list: Iterable<string>) => new Set(list).has('app')

/** Each list of types, and whether it knows `app`. */
const CONSUMERS: Record<string, () => boolean> = {
  'core ARTIFACT_TYPES': () => has(ARTIFACT_TYPES),
  'session-tools-core ARTIFACT_TOOL_TYPES': () => has(ARTIFACT_TOOL_TYPES),
  'create_artifact type enum': () => getSessionToolRegistry().get('create_artifact')!.inputSchema.shape.type.safeParse('app').success,
  'list_artifacts type enum': () => getSessionToolRegistry().get('list_artifacts')!.inputSchema.shape.type.safeParse('app').success,
  'ui ARTIFACT_RENDERER_TYPES': () => has(ARTIFACT_RENDERER_TYPES),
  'ui ARTIFACT_DOWNLOAD_EXTENSIONS (tsx)': () => ARTIFACT_DOWNLOAD_EXTENSIONS.app === 'tsx',
  'shared ARTIFACT_EXPORTS (html, pdf, file)': () => JSON.stringify(ARTIFACT_EXPORTS.app) === JSON.stringify(['html', 'pdf', 'file']),
  'shared THUMBNAILED_ARTIFACT_TYPES': () => has(THUMBNAILED_ARTIFACT_TYPES),
  'ui THUMBNAIL_TYPES': () => has(THUMBNAIL_TYPES),
  'ui ARTIFACT_TYPE_TINT_TOKENS': () => typeof ARTIFACT_TYPE_TINT_TOKENS.app === 'number',
  'ui gallery card Beta badge': () => galleryBadges({ type: 'app', origin: 'local', pinned: false }).includes('beta'),
  'ui ArtifactChrome icons': () => !!CHROME_ICONS.app,
  'server-core RENDER_CHECKED_TYPES': () => RENDER_CHECKED_TYPES.has('app'),
  'shared ARTIFACT_BETA_TYPES': () => has(ARTIFACT_BETA_TYPES),
  'shared DEFAULT_ARTIFACTS_POLICY.allowedTypes': () => has(DEFAULT_ARTIFACTS_POLICY.allowedTypes),
  'electron ARTIFACT_TYPE_ICONS': () => !!ARTIFACT_TYPE_ICONS.app && artifactTypeIcon('app') === ARTIFACT_TYPE_ICONS.app,
  'electron TYPE_SEARCH_WORDS': () => !!TYPE_SEARCH_WORDS.app,
  'electron comments in the page frame (FRAME_TYPES)': () => commentInFrame('app'),
  'electron direct source edit (TSX)': () => artifactEditorKind('app') === 'source',
  'shared version compare (text diff of the TSX)': () => artifactVersionDiff('app', 'a\n', 'b\n').kind === 'text',
  'shared ARTIFACT_CLAUDE_PUBLISH_TYPES (ART-74: the built page)': () => has(ARTIFACT_CLAUDE_PUBLISH_TYPES),
  'shared declaredCapabilities': () => declaredCapabilities({ type: 'app', capabilities: ['db'] }, '').includes('db'),
  'en.json type label': () => !!readLocale()['artifacts.type.app'],
  'en.json Settings → Artifacts description': () => !!readLocale()['settings.artifacts.types.app'],
}

/** Lists that leave `app` out on purpose, with the issue that decides. */
const EXCLUDED: Record<string, { left: () => boolean; why: string }> = {
}

function readLocale(): Record<string, string> {
  return JSON.parse(readFileSync(join(REPO, 'packages/shared/src/i18n/locales/en.json'), 'utf8'))
}

describe('the app type in every list of types (ART-65)', () => {
  for (const [name, knows] of Object.entries(CONSUMERS)) {
    it(`${name} knows app`, () => {
      expect(knows()).toBe(true)
    })
  }

  for (const [name, { left, why }] of Object.entries(EXCLUDED)) {
    it(`${name} leaves app out: ${why}`, () => {
      expect(left()).toBe(true)
    })
  }

  it('maps keyed by type have every type, app included', () => {
    const maps: Record<string, Record<string, unknown>> = {
      ARTIFACT_EXPORTS,
      ARTIFACT_DOWNLOAD_EXTENSIONS,
      ARTIFACT_TYPE_TINT_TOKENS,
      CHROME_ICONS,
      ARTIFACT_TYPE_ICONS,
      TYPE_SEARCH_WORDS,
    }
    for (const [name, map] of Object.entries(maps)) {
      for (const type of ARTIFACT_TYPES) expect(`${name}.${type}: ${map[type] !== undefined}`).toBe(`${name}.${type}: true`)
    }
  })

  it('App is Beta, and an organisation that lists allowed types without it turns it off', () => {
    expect(ARTIFACT_BETA_TYPES).toContain('app')
    const managed = resolveArtifactsPolicy({ enabled: true, autoCreate: true, capabilities: true }, { allowedTypes: ['doc', 'html'] })
    expect(managed.allowedTypes).not.toContain('app')
    const mine = resolveArtifactsPolicy({ enabled: true, autoCreate: true, capabilities: true, typesOff: ['app'] })
    expect(mine.allowedTypes).not.toContain('app')
    expect(mine.typesOff).toEqual(['app'])
  })

  it('an app exports its own file as .tsx, copies its source, and edits it as TypeScript with no live preview', () => {
    expect(artifactFileLanguage('app', undefined)).toBe('tsx')
    expect(artifactFileLanguage('code', 'python')).toBe('python')
    expect(artifactExportExtension('file', artifactFileLanguage('app'))).toBe('tsx')
    expect(artifactCopyKind('app')).toBe('source')
    expect(sourceEditorHasPreview('app')).toBe(false)
    expect(sourceEditorLanguage('app', undefined, ['typescript', 'html'])).toBe('typescript')
  })

  it('isPageType is the one page check: html and app', () => {
    expect((ARTIFACT_TYPES as readonly ArtifactType[]).filter(isPageType)).toEqual(['html', 'app'])
  })
})

/** The folders the issue names: their html-only checks use isPageType or say why app is left out. */
const SCANNED = ['packages/server-core/src/artifacts', 'packages/shared/src/artifacts', 'apps/electron/src/main']
const HTML_CHECK = /(?:===|!==)\s*['"]html['"]|['"]html['"]\s*(?:===|!==)/

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') out.push(...sourceFiles(full))
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(full)
    }
  }
  return out
}

describe('no html-only check without a word on app (ART-65)', () => {
  it('each `type === "html"` in the scanned folders says why app is left out', () => {
    const bare: string[] = []
    for (const folder of SCANNED) {
      const files = sourceFiles(join(REPO, folder)).filter((file) => folder !== 'apps/electron/src/main' || /artifact-[^/\\]*\.ts$/.test(file))
      for (const file of files) {
        const lines = readFileSync(file, 'utf8').split('\n')
        lines.forEach((line, i) => {
          if (!HTML_CHECK.test(line)) return
          // The check itself names app, or a comment just above it does
          const near = lines.slice(Math.max(0, i - 3), i + 1).join('\n')
          if (/\bapp\b|'app'/i.test(near) && /\/\/|\/\*|\*|'app'/.test(near)) return
          bare.push(`${relative(REPO, file)}:${i + 1}: ${line.trim()}`)
        })
      }
    }
    expect(bare).toEqual([])
  })
})
