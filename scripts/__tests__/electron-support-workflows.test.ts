/**
 * DSK-17: the two workflows that run scripts/check-electron-support.ts (release.yml `prepare`, electron-support.yml).
 */
import { describe, expect, it } from 'bun:test'
import * as yaml from 'js-yaml'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..', '..')

type Step = { name?: string; run?: string; if?: string; env?: Record<string, string>; uses?: string }
type Job = { 'timeout-minutes'?: number; steps: Step[]; permissions?: unknown }
const workflow = (name: string) => yaml.load(readFileSync(join(ROOT, '.github', 'workflows', name), 'utf-8')) as Record<string, any>

describe('the workflows that run the check', () => {
  it('release.yml prepare runs it with --release on a tag push and without it on a by-hand run', () => {
    const prepare = workflow('release.yml').jobs.prepare as Job
    const step = prepare.steps.find(s => s.run?.includes('scripts/check-electron-support.ts'))
    expect(step).toBeDefined()
    expect(step!.run).toMatch(/github\.event_name.*push[\s\S]*check-electron-support\.ts[^\n]*--release/)
    // The by-hand branch runs it without --release
    const lines = step!.run!.split('\n').filter(l => l.includes('check-electron-support.ts'))
    expect(lines.some(l => !l.includes('--release'))).toBe(true)
    // Since the move to a supported major (DSK-17 M2) a failure stops the release instead of warning
    expect(step!.run).not.toContain('--warn')
  })

  it('electron-support.yml runs weekly and by hand with a releases_file, and keeps one "Electron support" issue', () => {
    const wf = workflow('electron-support.yml')
    const on = wf.on ?? wf[true as unknown as string]
    expect(on.schedule).toHaveLength(1)
    expect(on.workflow_dispatch.inputs.releases_file).toBeDefined()
    expect(wf.permissions).toEqual({ contents: 'read', issues: 'write' })
    const jobs = Object.values(wf.jobs) as Job[]
    expect(jobs).toHaveLength(1)
    expect(jobs[0]!['timeout-minutes']).toBe(5)
    const text = jobs[0]!.steps.map(s => s.run ?? '').join('\n')
    expect(text).toContain('scripts/check-electron-support.ts')
    expect(text).toContain('--eol-within 60')
    expect(text).toContain('"Electron support"')
    // Comments on the open issue when there is one, else opens one
    expect(text).toContain('gh issue comment')
    expect(text).toContain('gh issue create')
    // The by-hand file reaches the script through the environment, never pasted into the shell
    expect(text).not.toContain('${{ inputs.releases_file }}')
  })
})
