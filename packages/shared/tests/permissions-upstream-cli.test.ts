/**
 * The upstream `craft-agent` CLI is not part of Nexgile Code, so its read-only rules are not in the
 * bundled Explore allow-list, and installs that got them from an earlier version lose them on the
 * next permissions migration (QA 2026-11-10 item 16: Settings listed craft-agent rules).
 */
import { describe, it, expect } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { migratePermissions } from '../src/agent/permissions-config.ts'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

type AllowedBashEntry = { pattern: string; comment?: string }

const permissionsPath = resolve(AGENT_RESOURCES_ROOT, 'resources/permissions/default.json')

describe('permissions: removed upstream CLI', () => {
  it('the bundled default.json has no craft-agent rules', () => {
    const text = readFileSync(permissionsPath, 'utf-8')
    expect(text).not.toContain('craft-agent')
  })

  it('migrating an installed default.json drops its craft-agent rules and keeps the rest', () => {
    const bundled = JSON.parse(readFileSync(permissionsPath, 'utf-8'))
    const installed = {
      version: '2026-03-07',
      allowedBashPatterns: [
        { pattern: '^ls\\b', comment: 'list' },
        { pattern: '^craft-agent\\s+label\\s+(list|get)\\b', comment: 'craft-agent label read-only operations' },
        { pattern: '^craft-agent\\s*$', comment: 'craft-agent bare invocation (prints help)' },
        { pattern: '^my-own-tool\\s+status\\b', comment: 'added by the user' },
      ] as AllowedBashEntry[],
    }
    const merged = migratePermissions(installed as never, bundled)
    const patterns = (merged.allowedBashPatterns ?? []).map(p => (typeof p === 'string' ? p : p.pattern))
    expect(patterns.some(p => p.includes('craft-agent'))).toBe(false)
    expect(patterns).toContain('^ls\\b')
    expect(patterns).toContain('^my-own-tool\\s+status\\b')
    expect(merged.version).toBe(bundled.version)
  })
})
