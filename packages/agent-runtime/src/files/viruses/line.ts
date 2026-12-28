/** A connection to a program for viruses: one question, one answer. The answer can come before the question is over, so both go on at the same time. */
import { connect as connectPlain, type Socket } from 'node:net'
import { connect as connectTls } from 'node:tls'
import { ScannerAway } from './types.ts'

export type Address = { path: string } | { host: string; port: number; tls?: boolean }

export interface Patience {
  /** Until the connection stands. */
  connectMs: number
  /** Without a sign of life, also while the program looks at what it got. */
  quietMs: number
}
export const PATIENCE: Patience = { connectMs: 5_000, quietMs: 120_000 }

const codeOf = (error: unknown): string => String((error as { code?: unknown } | null)?.code ?? 'no answer')

/**
 * Sends `question`, and gives every piece of the answer to `heard` until that has an answer. `isEarly`: the answer came before the whole question was
 * sent. Throws `ScannerAway` when there is none, and the reason of `signal`.
 */
export async function askOver<T>(address: Address, question: AsyncIterable<Uint8Array>, heard: (piece: Uint8Array) => T | null, patience: Patience, signal?: AbortSignal): Promise<{ answer: T; isEarly: boolean }> {
  signal?.throwIfAborted()
  const socket = await opened(address, patience, signal)
  let cancel = () => {}
  try {
    return await new Promise((resolve, reject) => {
      let isSent = false
      let isOver = false
      const end = (how: () => void) => {
        if (isOver) return
        isOver = true
        how()
      }
      const away = (why: string) => end(() => reject(new ScannerAway(why)))
      cancel = () => end(() => reject(signal!.reason as Error))
      signal?.addEventListener('abort', cancel, { once: true })
      socket.setTimeout(patience.quietMs, () => away(`It said nothing for ${Math.round(patience.quietMs / 1000)} seconds.`))
      socket.on('data', (piece: Uint8Array) => {
        if (isOver) return
        try {
          const answer = heard(piece)
          if (answer !== null) end(() => resolve({ answer, isEarly: !isSent }))
        } catch (error) {
          end(() => reject(error as Error))
        }
      })
      socket.on('error', (error) => away(`The connection broke (${codeOf(error)}).`))
      socket.on('close', () => away('It closed the connection without an answer.'))
      const send = async () => {
        for await (const piece of question) {
          if (isOver || socket.destroyed) return
          // whoever answers early reads no further, so this must not wait for that alone
          if (!socket.write(piece)) await new Promise<void>((go) => {
            const on = () => {
              for (const event of ['drain', 'close', 'data', 'error']) socket.off(event, on)
              go()
            }
            for (const event of ['drain', 'close', 'data', 'error']) socket.once(event, on)
          })
        }
        isSent = true
      }
      // what goes wrong while the file is read is no matter of the scanner
      send().catch((error: unknown) => end(() => reject(error as Error)))
    })
  } finally {
    signal?.removeEventListener('abort', cancel)
    socket.destroy()
  }
}

function opened(address: Address, { connectMs }: Patience, signal?: AbortSignal): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket: Socket = 'path' in address ? connectPlain(address.path) : address.tls ? connectTls({ host: address.host, port: address.port, servername: address.host }) : connectPlain(address.port, address.host)
    const ready = 'tls' in address && address.tls ? 'secureConnect' : 'connect'
    const fail = (error: Error) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      socket.destroy()
      reject(error)
    }
    const cancel = () => fail(signal!.reason as Error)
    const timer = setTimeout(() => fail(new ScannerAway(`It does not take a connection within ${Math.round(connectMs / 1000)} seconds.`)), connectMs)
    signal?.addEventListener('abort', cancel, { once: true })
    const refused = (error: Error) => fail(new ScannerAway(`It cannot be reached (${codeOf(error)}).`))
    socket.once('error', refused)
    socket.once(ready, () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      socket.off('error', refused)
      resolve(socket)
    })
  })
}

/** What another program says goes into the record and onto a page: one line, without signs that nobody sees. */
export const saidPlainly = (text: string): string => text.replace(/[^\x20-\x7e]/g, ' ').trim().slice(0, 200)
