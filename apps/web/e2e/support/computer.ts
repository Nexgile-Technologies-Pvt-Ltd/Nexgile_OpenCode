/**
 * A computer of a person for the tests of chats that move (CLI-5, CLI-6): its folders, its Git, and the desktop app's engines with their real
 * SessionManager, as a program of its own (`packages/server-core/src/chat-moves/__tests__/move-program.ts`).
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fakeGitlabFiles, fakeGitlabToken } from './gitlab.ts'

const PROGRAM = fileURLToPath(new URL('../../../../packages/server-core/src/chat-moves/__tests__/move-program.ts', import.meta.url))

/** A computer: its home, its Git with the fake GitLab's certificate and token where the stack has one, and the desktop app's engine. */
export function computer() {
  const home = mkdtempSync(join(tmpdir(), 'nexgile-e2e-computer-'))
  const gitlab = fakeGitlabFiles()
  const settings: Record<string, string> = {
    ...(existsSync(gitlab.tokenFile) ? {
      'http.sslCAInfo': gitlab.certFile,
      'http.extraHeader': `Authorization: Basic ${Buffer.from(`oauth2:${fakeGitlabToken(gitlab)}`).toString('base64')}`,
    } : {}),
    'user.name': 'Olivia Owner', 'user.email': 'owner@acme.test', 'init.defaultBranch': 'main',
  }
  const env: Record<string, string> = {
    PATH: process.env.PATH!, HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', NO_PROXY: 'localhost,127.0.0.1',
    GIT_CONFIG_COUNT: String(Object.keys(settings).length),
    ...Object.fromEntries(Object.entries(settings).flatMap(([key, value], i) => [[`GIT_CONFIG_KEY_${i}`, key], [`GIT_CONFIG_VALUE_${i}`, value]])),
  }
  const git = (folder: string, ...args: string[]) => execFileSync('git', ['-C', folder, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const put = (folder: string, path: string, content: string | Buffer) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), content)
  }
  const app = (mode: 'make' | 'say' | 'send' | 'bring' | 'show', more: Record<string, unknown>, token = '') => new Promise<unknown>((resolve, reject) => {
    const base = join(home, 'desktop')
    const child = spawn('bun', [PROGRAM, mode, JSON.stringify({ base, ...more })], { env: { ...env, NEXGILE_CONFIG_DIR: join(base, 'settings'), CHAT_MOVE_TOKEN: token }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let errors = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { errors += chunk })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(JSON.parse(out.trimEnd().split('\n').at(-1)!))
      else reject(new Error(`the desktop app's program ended with ${code}: ${errors.slice(-1_500)}`))
    })
  })
  return { home, git, put, app }
}

/** 400 steps, some of them with paths of the computer. */
export function conversation(cue: string) {
  const attachments = Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, type: 'text', name: `file ${i}.txt`, mimeType: 'text/plain', size: 13, storedPath: `<chat>/attachments/file ${i}.txt` }))
  return [
    { id: 'm-0', type: 'user', content: `${cue} Look at <folder>/README.md.`, timestamp: 1_000, attachments },
    ...Array.from({ length: 400 }, (_, i) => ({ id: `t-${i}`, type: 'tool', content: '', toolName: 'Read', toolUseId: `u${i}`, toolInput: { file_path: '<folder>/README.md' }, toolResult: `line ${i} of <folder>/README.md`, toolStatus: 'completed', timestamp: 1_001 + i, turnId: 'x' })),
    { id: 'm-end', type: 'assistant', content: 'The voucher is counted in <folder>/src/voucher.ts now.', timestamp: 2_000 },
  ]
}
