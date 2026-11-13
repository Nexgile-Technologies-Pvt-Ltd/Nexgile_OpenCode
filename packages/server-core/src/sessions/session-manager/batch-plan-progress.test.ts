import { afterAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { BatchPlan } from '@nexgile/shared/protocol'
import { batchPlanResult, startBatchPlan } from './editor-commands'

/**
 * Planning a /batch change asks the model, which can take longer than a request may stay open: the
 * card showed "Request timeout: sessions:command (30000ms)" while the model was still planning. The
 * request now answers at once and the card asks for the plan until it is ready.
 */
describe('/batch planning outlasts a request', () => {
  const repo = mkdtempSync(join(tmpdir(), 'batch-progress-'))
  mkdirSync(join(repo, '.git'))
  afterAll(() => rmSync(repo, { recursive: true, force: true }))
  const session = { id: 's-1', workingDirectory: repo }
  const trusted = () => true
  const plan: BatchPlan = { description: 'Change both files', tasks: [{ id: 'task-1', title: 'One', prompt: 'Do one', branch: 'batch/one' }] }
  const later = <T>() => {
    let settle: { resolve: (value: T) => void; reject: (error: Error) => void } = { resolve: () => {}, reject: () => {} }
    const promise = new Promise<T>((resolve, reject) => { settle = { resolve, reject } })
    return { promise, ...settle }
  }

  it('answers "planning" at once, then hands out the plan once it is made, and only once', async () => {
    const made = later<BatchPlan>()
    expect(startBatchPlan(session, 'Change both files', 'p-1', () => made.promise, { trusted })).toEqual({ status: 'planning' })
    expect(batchPlanResult(session, 'p-1')).toEqual({ status: 'planning' })
    made.resolve(plan)
    await made.promise
    expect(batchPlanResult(session, 'p-1')).toEqual({ status: 'ready', plan })
    expect(batchPlanResult(session, 'p-1')).toEqual({ status: 'failed', error: 'This plan is no longer available: run /batch again' })
  })

  it('reports the planner failing as the plan\'s error', async () => {
    const made = later<BatchPlan>()
    startBatchPlan(session, 'Change both files', 'p-2', () => made.promise, { trusted })
    made.reject(new Error('The model did not return a plan; try describing the change differently'))
    await made.promise.catch(() => {})
    expect(batchPlanResult(session, 'p-2')).toEqual({ status: 'failed', error: 'The model did not return a plan; try describing the change differently' })
  })

  it('refuses at once what it can tell without the model: no description, no repository, an untrusted folder', () => {
    const never = () => new Promise<BatchPlan>(() => {})
    expect(() => startBatchPlan(session, '   ', 'p-3', never, { trusted })).toThrow('Describe the change after /batch')
    expect(() => startBatchPlan({ id: 's-1', workingDirectory: undefined }, 'Change', 'p-3', never, { trusted })).toThrow('no project folder')
    expect(() => startBatchPlan(session, 'Change', 'p-3', never, { trusted: () => false })).toThrow('must be trusted first')
  })

  it('does not plan twice for the same id, and never shows one chat another chat\'s plan', () => {
    let calls = 0
    const counting = () => { calls++; return new Promise<BatchPlan>(() => {}) }
    startBatchPlan(session, 'Change', 'p-4', counting, { trusted })
    startBatchPlan(session, 'Change', 'p-4', counting, { trusted })
    expect(calls).toBe(1)
    expect(batchPlanResult({ id: 's-other' }, 'p-4').status).toBe('failed')
  })

  it('forgets a plan no card came back for', () => {
    const now = Date.now()
    startBatchPlan(session, 'Change', 'p-5', () => Promise.resolve(plan), { trusted, now: now - 16 * 60_000 })
    startBatchPlan(session, 'Change', 'p-6', () => new Promise<BatchPlan>(() => {}), { trusted, now })
    expect(batchPlanResult(session, 'p-5').status).toBe('failed')
  })
})

describe('freeBatchBranch (/batch run again plans the same branch names)', () => {
  it('keeps a free name and numbers one the repository has', async () => {
    const { freeBatchBranch } = await import('./editor-commands')
    const existing = new Set(['batch/add-gitignore', 'batch/add-gitignore-2'])
    const taken = async (name: string) => existing.has(name)
    expect(await freeBatchBranch('repo', 'batch/new-thing', taken)).toBe('batch/new-thing')
    expect(await freeBatchBranch('repo', 'batch/add-gitignore', taken)).toBe('batch/add-gitignore-3')
  })

  it('asks git which branches the repository has', async () => {
    const { freeBatchBranch } = await import('./editor-commands')
    const { execFileSync } = await import('child_process')
    const repo = mkdtempSync(join(tmpdir(), 'batch-branch-'))
    try {
      const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' })
      git('init', '-q')
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first')
      git('branch', 'batch/one')
      expect(await freeBatchBranch(repo, 'batch/one')).toBe('batch/one-2')
      expect(await freeBatchBranch(repo, 'batch/two')).toBe('batch/two')
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})

describe('batchPublishFor (what a task may do with its work in this repository)', () => {
  const gh = (result: { ok: boolean; problem?: string }) => async () => result

  it('opens a draft PR only on GitHub with gh signed in', async () => {
    const { batchPublishFor } = await import('./editor-commands')
    const github = async () => 'git@github.com:acme/app.git'
    expect(await batchPublishFor('repo', { originUrl: github, gh: gh({ ok: true }) })).toEqual({ kind: 'pull-request' })
    expect(await batchPublishFor('repo', { originUrl: github, gh: gh({ ok: false, problem: 'gh-signed-out' }) })).toEqual({ kind: 'push', reason: 'gh-signed-out' })
    expect(await batchPublishFor('repo', { originUrl: github, gh: gh({ ok: false, problem: 'gh-missing' }) })).toEqual({ kind: 'push', reason: 'gh-missing' })
  })

  it('pushes to another remote without asking gh, and only commits without a remote', async () => {
    const { batchPublishFor } = await import('./editor-commands')
    let asked = false
    const never = async () => { asked = true; return { ok: true } }
    expect(await batchPublishFor('repo', { originUrl: async () => 'C:/Users/me/origin.git', gh: never })).toEqual({ kind: 'push', reason: 'not-github' })
    expect(await batchPublishFor('repo', { originUrl: async () => 'https://gitlab.com/acme/app.git', gh: never })).toEqual({ kind: 'push', reason: 'not-github' })
    expect(await batchPublishFor('repo', { originUrl: async () => null, gh: never })).toEqual({ kind: 'commit' })
    expect(asked).toBe(false)
  })

  it('reads origin from git', async () => {
    const { batchPublishFor } = await import('./editor-commands')
    const { execFileSync } = await import('child_process')
    const repo = mkdtempSync(join(tmpdir(), 'batch-publish-'))
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo })
      expect(await batchPublishFor(repo)).toEqual({ kind: 'commit' })
      execFileSync('git', ['remote', 'add', 'origin', join(tmpdir(), 'somewhere.git')], { cwd: repo })
      expect(await batchPublishFor(repo)).toEqual({ kind: 'push', reason: 'not-github' })
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})
