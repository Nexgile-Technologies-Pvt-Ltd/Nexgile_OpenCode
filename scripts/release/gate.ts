#!/usr/bin/env bun
/**
 * The release gate (DSK-04 step 2b): a real release starts only from a commit that is on `main` or a `release/*`
 * branch and whose newest Validate and Tests runs passed. The `prepare` job of release.yml runs it before any build;
 * a by-hand dry run skips it.
 *
 *   bun scripts/release/gate.ts --sha <commit> --repo <owner/name> [--summary "$GITHUB_STEP_SUMMARY"]
 *
 * - Runs are read with `gh api` (GH_TOKEN, `actions: read`); only push and by-hand runs of the commit count, since a
 *   pull request run tests a merge of the branch, not the commit itself.
 * - Validate: its newest run must have ended in `success`.
 * - Tests: only the Linux jobs of its newest run are read, all of which must have passed (or been skipped): the
 *   Windows and macOS jobs are not required yet (docs/ci.md "Required checks"; DSK-06 and DSK-12 make them so).
 * - Branches: `git branch -r --contains <commit>` after a checkout with full history must list `origin/main` or an
 *   `origin/release/*` branch, so a tag on an unreviewed branch cannot publish.
 */
import { appendFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

export interface GateWorkflow {
  name: string
  path: string
  /** Read only the Linux jobs' conclusions (the run's own conclusion also counts Windows and macOS). */
  linuxJobsOnly: boolean
}

export const GATE_WORKFLOWS: readonly GateWorkflow[] = [
  { name: 'Validate', path: '.github/workflows/validate.yml', linuxJobsOnly: false },
  { name: 'Tests', path: '.github/workflows/test.yml', linuxJobsOnly: true },
]

/** The events whose runs test the commit itself. */
export const GATE_EVENTS = ['push', 'workflow_dispatch'] as const

/** Job conclusions that let a release through. */
const PASSED = new Set(['success', 'skipped'])

export interface WorkflowRun {
  id: number
  name?: string
  path: string
  event: string
  status: string
  conclusion: string | null
  created_at: string
  html_url: string
  run_number?: number
}

export interface RunJob {
  name: string
  status: string
  conclusion: string | null
  labels?: string[]
  html_url?: string
}

/** The newest push or by-hand run of a workflow among the runs of a commit. */
export function newestRun(runs: readonly WorkflowRun[], workflow: GateWorkflow): WorkflowRun | undefined {
  return runs
    .filter(run => run.path.split('@')[0] === workflow.path && (GATE_EVENTS as readonly string[]).includes(run.event))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)[0]
}

/** A job that ran on Linux, by its runner labels (or, for a job that got no runner, its name). */
export function isLinuxJob(job: RunJob): boolean {
  const labels = job.labels ?? []
  if (labels.length > 0) return labels.some(label => /ubuntu|linux/i.test(label))
  return /ubuntu|linux/i.test(job.name)
}

function runLabel(workflow: GateWorkflow, run: WorkflowRun): string {
  return `${workflow.name} run ${run.run_number ? `#${run.run_number} ` : ''}(${run.html_url})`
}

export interface RunVerdict {
  workflow: string
  run?: WorkflowRun
  problem?: string
  /** One line for the job summary. */
  note: string
}

/** Whether one workflow's newest run of the commit lets the release through. */
export function judgeRun(workflow: GateWorkflow, sha: string, run: WorkflowRun | undefined, jobs?: readonly RunJob[]): RunVerdict {
  const file = workflow.path.split('/').pop()
  if (!run) {
    const problem = `No ${workflow.name} run of ${sha.slice(0, 12)} on a push or by hand: run it (gh workflow run ${file} --ref <branch>), wait for it to pass, then re-run this release`
    return { workflow: workflow.name, problem, note: 'no run' }
  }
  if (!workflow.linuxJobsOnly) {
    if (run.status !== 'completed') {
      return { workflow: workflow.name, run, problem: `${runLabel(workflow, run)} has not finished (${run.status}): re-run this release when it has passed`, note: run.status }
    }
    if (run.conclusion !== 'success') {
      return { workflow: workflow.name, run, problem: `${runLabel(workflow, run)} ended in ${run.conclusion ?? 'no conclusion'}`, note: run.conclusion ?? 'no conclusion' }
    }
    return { workflow: workflow.name, run, note: 'success' }
  }
  const linux = (jobs ?? []).filter(isLinuxJob)
  if (linux.length === 0) {
    return { workflow: workflow.name, run, problem: `${runLabel(workflow, run)} has no Linux job${run.status === 'completed' ? '' : ' yet'}`, note: 'no Linux job' }
  }
  const open = linux.filter(job => job.status !== 'completed')
  if (open.length > 0) {
    return {
      workflow: workflow.name,
      run,
      problem: `${runLabel(workflow, run)} has Linux jobs that have not finished: ${open.map(job => job.name).join(', ')}; re-run this release when they have passed`,
      note: `${open.length} Linux job(s) not finished`,
    }
  }
  const failed = linux.filter(job => !PASSED.has(job.conclusion ?? ''))
  if (failed.length > 0) {
    return {
      workflow: workflow.name,
      run,
      problem: `${runLabel(workflow, run)} has failed Linux jobs: ${failed.map(job => `${job.name} (${job.conclusion ?? 'no conclusion'})`).join(', ')}`,
      note: `${failed.length} of ${linux.length} Linux jobs failed`,
    }
  }
  return { workflow: workflow.name, run, note: `${linux.length} Linux jobs passed; Windows and macOS jobs not read (not required yet, docs/ci.md)` }
}

/** The remote branches a release may come from: `origin/main` and `origin/release/*`. */
export function releaseBranches(remoteBranches: readonly string[]): string[] {
  return remoteBranches.map(branch => branch.trim()).filter(branch => branch === 'origin/main' || branch.startsWith('origin/release/'))
}

export function branchProblem(sha: string, remoteBranches: readonly string[]): string | undefined {
  if (releaseBranches(remoteBranches).length > 0) return undefined
  const on = remoteBranches.map(branch => branch.trim()).filter(branch => branch && branch !== 'origin' && branch !== 'origin/HEAD')
  return `Commit ${sha} is not on main or a release/* branch${on.length ? ` (it is on ${on.join(', ')})` : ''}: tag a commit of main or of a release/* branch`
}

export interface GateIo {
  /** `gh api <path>` as JSON; throws with GitHub's message on failure. */
  api(path: string): unknown
  /** `git branch -r --contains <sha>` (short names such as origin/main). */
  remoteBranchesContaining(sha: string): string[]
}

export interface GateResult {
  problems: string[]
  /** Markdown for the job summary. */
  summary: string
}

export function runGate(sha: string, repo: string, io: GateIo): GateResult {
  const problems: string[] = []
  const rows: string[] = []

  let branches: string[] = []
  try {
    branches = io.remoteBranchesContaining(sha)
    const problem = branchProblem(sha, branches)
    if (problem) problems.push(problem)
  } catch (error) {
    problems.push(`Could not list the branches that contain ${sha}: ${error instanceof Error ? error.message : String(error)}`)
  }

  let runs: WorkflowRun[] = []
  try {
    const answer = io.api(`repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`) as { workflow_runs?: WorkflowRun[] }
    runs = answer.workflow_runs ?? []
  } catch (error) {
    problems.push(`Could not read the workflow runs of ${sha}: ${error instanceof Error ? error.message : String(error)}`)
  }

  for (const workflow of GATE_WORKFLOWS) {
    const run = newestRun(runs, workflow)
    let jobs: RunJob[] | undefined
    if (run && workflow.linuxJobsOnly) {
      try {
        jobs = ((io.api(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100&filter=latest`) as { jobs?: RunJob[] }).jobs) ?? []
      } catch (error) {
        problems.push(`Could not read the jobs of ${runLabel(workflow, run)}: ${error instanceof Error ? error.message : String(error)}`)
        rows.push(`| ${workflow.name} | [run](${run.html_url}) | jobs not readable |`)
        continue
      }
    }
    const verdict = judgeRun(workflow, sha, run, jobs)
    if (verdict.problem) problems.push(verdict.problem)
    rows.push(`| ${workflow.name} | ${run ? `[${run.run_number ? `#${run.run_number}` : run.id}](${run.html_url})` : '–'} | ${verdict.problem ? '❌' : '✅'} ${verdict.note} |`)
  }

  const allowed = releaseBranches(branches)
  const summary = [
    '### Release gate',
    '',
    `Commit \`${sha.slice(0, 12)}\` ${allowed.length ? `is on ${allowed.join(', ')}` : 'is on no main or release/* branch'}.`,
    '',
    '| Workflow | Newest run | Result |',
    '|---|---|---|',
    ...rows,
    '',
    problems.length ? `**Stopped:** ${problems.length} problem${problems.length === 1 ? '' : 's'} (in the log).` : 'The commit may be released.',
    '',
  ].join('\n')
  return { problems, summary }
}

export function ghIo(): GateIo {
  return {
    api(path) {
      const result = spawnSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      if (result.status !== 0) throw new Error((result.stderr || result.stdout || `gh api exited with ${result.status}`).trim())
      return JSON.parse(result.stdout) as unknown
    },
    remoteBranchesContaining(sha) {
      const result = spawnSync('git', ['branch', '-r', '--contains', sha, '--format=%(refname:short)'], { encoding: 'utf8' })
      if (result.status !== 0) throw new Error((result.stderr || `git branch exited with ${result.status}`).trim())
      return result.stdout.split('\n').map(line => line.trim()).filter(Boolean)
    },
  }
}

function optionValue(argv: string[], name: string): string | undefined {
  const at = argv.indexOf(name)
  return at >= 0 ? argv[at + 1] : undefined
}

export function main(argv: string[], io: GateIo = ghIo(), out: (line: string) => void = line => console.log(line)): number {
  const sha = optionValue(argv, '--sha')
  const repo = optionValue(argv, '--repo')
  if (!sha || !/^[0-9a-f]{40}$/.test(sha) || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    console.error('usage: bun scripts/release/gate.ts --sha <40-hex commit> --repo <owner/name> [--summary <file>]')
    return 2
  }
  const { problems, summary } = runGate(sha, repo, io)
  const summaryFile = optionValue(argv, '--summary')
  if (summaryFile) appendFileSync(summaryFile, summary)
  for (const problem of problems) out(`::error title=Release gate::${problem}`)
  if (problems.length === 0) out(`Release gate: ${sha.slice(0, 12)} is on a release branch and its Validate and Tests runs passed`)
  return problems.length ? 1 : 0
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
