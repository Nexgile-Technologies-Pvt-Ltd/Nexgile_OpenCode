/** Folders and files of the local cloud stack (OPS-01). Everything it writes lives under infra/.data/. */
import { join, resolve } from 'node:path'

export const REPO_ROOT = resolve(import.meta.dir, '..', '..')

export interface StackPaths {
  repoRoot: string
  infraDir: string
  composeFile: string
  envExample: string
  envLocal: string
  dataDir: string
  logsDir: string
  pidsDir: string
  seededFile: string
  runnerDir: string
  runnerTokenFile: string
}

export function stackPaths(repoRoot: string = REPO_ROOT): StackPaths {
  const infraDir = join(repoRoot, 'infra')
  const dataDir = join(infraDir, '.data')
  const runnerDir = join(dataDir, 'runner-1')
  return {
    repoRoot,
    infraDir,
    composeFile: join(infraDir, 'compose.yaml'),
    envExample: join(infraDir, '.env.example'),
    envLocal: join(infraDir, '.env.local'),
    dataDir,
    logsDir: join(dataDir, 'logs'),
    pidsDir: join(dataDir, 'pids'),
    seededFile: join(dataDir, 'seeded.json'),
    runnerDir,
    runnerTokenFile: join(runnerDir, 'token'),
  }
}
