/**
 * The door of the made-up systems with TLS (CNX-13, #2021): it lets in only who shows a certificate that Yardly's authority has signed, and hands
 * everything on to the plain port of the same machine. A server of Bun's `node:http` cannot say which certificate a line showed; one of
 * `node:tls` can.
 */
import { connect, type AddressInfo, type Socket } from 'node:net'
import { createServer, type SecureVersion, type TLSSocket } from 'node:tls'
import { yardlyKeys } from './yardly-sign-ins.ts'

export interface TlsVersions { minVersion?: SecureVersion; maxVersion?: SecureVersion }

export interface Door {
  /** The fingerprint of the certificate that whoever comes from this port of the machine has shown. */
  certificateOf(port: number | undefined): string | undefined
  /** Gives the port it stands at. */
  open(port: number, hostname: string, inside: number): Promise<number>
  close(): Promise<void>
}

export function createDoor(versions: TlsVersions = {}): Door {
  const { ca, server: own } = yardlyKeys()
  const shown = new Map<number, string>()
  const lines = new Set<Socket | TLSSocket>()
  const kept = <Line extends Socket | TLSSocket>(line: Line): Line => {
    lines.add(line)
    line.on('close', () => lines.delete(line))
    return line
  }
  let target = { host: '', port: 0 }
  const server = createServer({ ca, cert: own.certificate, key: own.key, requestCert: true, rejectUnauthorized: true, ...versions }, outer => {
    kept(outer)
    outer.on('error', () => outer.destroy())
    const { fingerprint256 } = outer.getPeerCertificate()
    if (!outer.authorized || !fingerprint256) return void outer.destroy()
    const inner = kept(connect(target, () => {
      const { localPort } = inner
      if (localPort === undefined) return void outer.destroy()
      shown.set(localPort, fingerprint256)
      inner.on('close', () => shown.delete(localPort))
      outer.pipe(inner).pipe(outer)
    }))
    inner.on('error', () => outer.destroy())
    inner.on('close', () => outer.destroy())
    outer.on('close', () => inner.destroy())
  })
  // a line whose certificate is refused ends here; nobody has to hear about it
  server.on('tlsClientError', () => {})

  return {
    certificateOf: port => (port === undefined ? undefined : shown.get(port)),
    async open(port, hostname, inside) {
      target = { host: hostname, port: inside }
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, hostname, () => {
          server.off('error', reject)
          resolve()
        })
      })
      return (server.address() as AddressInfo).port
    },
    async close() {
      for (const line of lines) line.destroy()
      if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()))
    },
  }
}
