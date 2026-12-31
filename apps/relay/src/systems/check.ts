/** MCH-12 (#2337): whether a system of the file can be used now. The relay goes the way that the first program would, and signs in where its file says so. */
import { secretOf } from '../config.ts'
import { isWebKind, type System } from './config.ts'
import { connectTo, failureOf, securedOver, SystemFailed, titleOf, type ConnectDeps, type SystemProblem } from './connect.ts'
import { within } from './http.ts'
import { checkSignIn } from './postgres.ts'
import { Reader, write } from './reader.ts'
import { signInOf } from './sign-in.ts'

const CHECK_MS = 15_000

export async function checkSystem(system: System, connect: ConnectDeps, ms = CHECK_MS): Promise<SystemProblem | null> {
  try {
    await within(isWebKind(system.kind) ? checkWeb(system, connect) : checkDatabase(system, connect), ms)
    return null
  } catch (err) {
    return failureOf(err, titleOf(system)).problem
  }
}

const refused = (system: System) => new SystemFailed('credential_refused', `${titleOf(system)} refused what the relay signs in with.`)

async function checkWeb(system: System, connect: ConnectDeps): Promise<void> {
  const stream = await connectTo(system, connect)
  try {
    if (!system.signIn) return
    let signIn: [string, string]
    try {
      signIn = signInOf(system)!
    } catch {
      throw refused(system)
    }
    const { host, pathname } = new URL(system.address)
    await write(stream, `GET ${pathname} HTTP/1.1\r\nHost: ${host}\r\n${signIn[0]}: ${signIn[1]}\r\nUser-Agent: Nexgile-Relay\r\nAccept: */*\r\nConnection: close\r\n\r\n`)
    const line = (await new Reader(stream).until('\r\n', 8192).catch(() => null))?.toString('latin1') ?? ''
    const status = /^HTTP\/1\.[01] (\d{3})/.exec(line)?.[1]
    if (!status) throw new SystemFailed('wrong_answer', `${titleOf(system)} does not answer as a web server.`)
    if (status === '401') throw refused(system)
  } finally {
    stream.destroy()
  }
}

async function checkDatabase(system: System, connect: ConnectDeps): Promise<void> {
  if (!system.signIn || !('user' in system.signIn)) return void (await connectTo(system, connect)).destroy()
  const { user, password } = system.signIn
  const title = titleOf(system)
  await checkSignIn({
    title,
    leaf: () => null,
    connect: () => connectTo(system, connect),
    secure: (socket) => securedOver(socket, system.host, title, { ...connect, isVerified: system.encryption === 'verified' }),
    encryption: system.encryption,
    user,
    password: () => secretOf(password),
  })
}
