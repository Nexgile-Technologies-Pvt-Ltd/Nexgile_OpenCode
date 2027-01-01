/**
 * The systems that are no database (ACR-8) for the browser tests: a made-up Salesforce, SAP, ServiceNow and Dynamics of one small company on this machine (`apps/platform-api/scripts/dev-data-apps.ts`),
 * which the platform asks as it asks any other. They live as long as the test that opened them.
 */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { DataConnectionBody } from '@nexgile/platform-client'
import { PLATFORM_DIR } from './admin.ts'

export interface MadeUpApp extends Pick<DataConnectionBody, 'system' | 'way' | 'settings' | 'secret'> {
  /** What its objects and fields are called, where that is another name than in the small company. */
  names: Readonly<Record<string, string>>
  /** Who can sign in there on its page: somebody who sees everything, and somebody who sees less. */
  people: { all: string; fewer: string }
}
export interface MadeUpApps {
  of(system: string): MadeUpApp
  /** What an administrator does over there. */
  order(system: string, command: string, body: Record<string, unknown>): Promise<void>
  line(system: string, state: { isOpen?: boolean; waitMs?: number }): Promise<void>
  asked(system: string): Promise<string[]>
  close(): void
}

export async function openApps(...systems: string[]): Promise<MadeUpApps> {
  const child = spawn('bun', ['scripts/dev-data-apps.ts', ...systems], { cwd: PLATFORM_DIR, stdio: ['pipe', 'pipe', 'pipe'] })
  let said = ''
  child.stderr.on('data', (chunk: Buffer) => { said = `${said}${chunk}`.slice(-2_000) })
  const first = await new Promise<string>((resolve, reject) => {
    createInterface({ input: child.stdout }).once('line', resolve)
    child.once('error', reject)
    child.once('close', () => reject(new Error(`the made-up systems did not start\n${said}`)))
  })
  const { url, systems: all } = JSON.parse(first) as { url: string; systems: Record<string, MadeUpApp> }
  const post = async (path: string, body: object): Promise<void> => {
    const answer = await fetch(`${url}/${path}`, { method: 'POST', body: JSON.stringify(body) })
    if (!answer.ok) throw new Error(`${path}: ${answer.status} ${await answer.text()}`)
  }
  return {
    of: (system) => all[system]!,
    order: (system, command, body) => post(`${system}/do/${command}`, body),
    line: (system, state) => post(`${system}/line`, state),
    asked: async (system) => (await (await fetch(`${url}/${system}/asked`)).json()) as string[],
    close: () => void child.kill('SIGTERM'),
  }
}
export const appBody = ({ system, way, settings, secret }: MadeUpApp, name: string): DataConnectionBody => ({ name, system, way, settings, secret })
