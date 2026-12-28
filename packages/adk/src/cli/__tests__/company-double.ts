/** Servers of a company for `check-server`: the example of the ADK as a program of its own, and one that answers one kind of question wrongly. */
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { type AddressInfo, createServer as createTcp } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/** Made up, and as short as a secret may be. */
export const CHECK_SECRET = 'a-made-up-secret-of-check'
export const OPA_TOKEN = 'a-made-up-token'
export const EXAMPLES = resolve(import.meta.dir, '../../../examples/company-checks')

export interface CompanyDouble {
  address: string
  close(): void
}

const freePort = (): Promise<number> =>
  new Promise((done) => {
    const server = createTcp().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => done(port))
    })
  })

/** Starts a server as its page says: the secret and the port are in its variables. */
export async function startProgram(command: string, args: string[]): Promise<CompanyDouble> {
  const port = await freePort()
  const child = spawn(command, args, { env: { PATH: process.env.PATH, CHECK_SECRET, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  for (const output of [child.stdout, child.stderr]) output.setEncoding('utf8').on('data', (text: string) => (said += text))
  const address = `http://127.0.0.1:${port}/`
  for (let tries = 0; tries < 200; tries++) {
    if (child.exitCode !== null) throw new Error(`${command} ended at its start:\n${said}`)
    if (await fetch(address).then(() => true, () => false)) return { address, close: () => void child.kill() }
    await Bun.sleep(50)
  }
  child.kill()
  throw new Error(`${command} does not listen:\n${said}`)
}

export const startExample = (): Promise<CompanyDouble> => startProgram('node', ['--disable-warning=ExperimentalWarning', join(EXAMPLES, 'export-control.ts')])

/** A server written in Python, as the page has it. */
export async function startPython(text: string): Promise<CompanyDouble> {
  const folder = mkdtempSync(join(tmpdir(), 'company-check-'))
  writeFileSync(join(folder, 'server.py'), text)
  const server = await startProgram('python3', [join(folder, 'server.py')])
  return { ...server, close: () => (server.close(), rmSync(folder, { recursive: true, force: true })) }
}

const isSigned = ({ headers }: IncomingMessage, body: Buffer): boolean => {
  const [id, seconds, signature] = ['id', 'timestamp', 'signature'].map((name) => String(headers[`webhook-${name}`] ?? ''))
  return signature === `v1,${createHmac('sha256', CHECK_SECRET).update(`${id}.${seconds}.`).update(body).digest('base64')}` && Math.abs(Date.now() / 1000 - Number(seconds)) < 300
}

export type Answerer = (asked: any, response: ServerResponse, isRight: boolean, request: IncomingMessage) => object | string | void

/** Answers with what `answer` returns, as JSON. When it returns nothing, it has answered by itself, or never will. */
export function startCompany(answer: Answerer): Promise<CompanyDouble> {
  const server = createServer(async (request, response) => {
    const parts: Buffer[] = []
    for await (const part of request as AsyncIterable<Buffer>) parts.push(part)
    const body = Buffer.concat(parts)
    const given = answer(JSON.parse(body.toString()), response, isSigned(request, body), request)
    if (given !== undefined) response.end(typeof given === 'string' ? given : JSON.stringify(given))
  })
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done({ address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, close: () => (server.closeAllConnections(), void server.close()) })))
}

/** Right in everything but what `fault` does; when that returns nothing, the usual answer follows. */
export const startFaulty = (fault: (asked: any, response: ServerResponse, isRight: boolean) => object | string | 'silent' | undefined): Promise<CompanyDouble> =>
  startCompany((asked, response, isRight) => {
    const given = fault(asked, response, isRight)
    if (given === 'silent') return undefined
    if (given !== undefined) return given
    if (isRight) return { decision: 'go_on' }
    response.statusCode = 401
    return {}
  })

/** An Open Policy Agent, as far as this command asks it. */
export const startOpa = ({ path = 'nexgile/agents/decision', revision = '7' as string | null, needsToken = true, decide = (input: any): unknown => ({ allow: input.principal?.type === 'Person', rule: 'people-only' }) } = {}): Promise<CompanyDouble> =>
  startCompany(({ input }, response, _, request) => {
    if (needsToken && request.headers.authorization !== `Bearer ${OPA_TOKEN}`) {
      response.statusCode = 401
      return { code: 'unauthorized', message: 'request rejected by administrative policy' }
    }
    const isThere = request.url === `/v1/data/${path}?provenance=true`
    return { decision_id: 'decision-1', ...(isThere && { result: decide(input) }), provenance: { version: '1.23.3', ...(revision !== null && { bundles: { policies: { revision } } }) } }
  })
