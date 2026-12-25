/** A small receiver on this machine: it keeps what it got, and can be away, slow or against it. */
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, readFileSync } from 'node:fs'
import { $ } from 'bun'

export interface Got {
  path: string
  headers: Record<string, string>
  body: string
}

export interface TestReceiver {
  url: string
  got: Got[]
  /** What it does with the next requests. A number is the status of its answer; `lost` takes it and does not answer. */
  does: { answer: number | 'lost' | 'never'; text: string }
  /** The lines of all bodies that it took. */
  lines(): Array<Record<string, any>>
  stop(): Promise<void>
}

export function startReceiver(tls?: Bun.TLSOptions, port = 0): TestReceiver {
  const got: Got[] = []
  const does: TestReceiver['does'] = { answer: 200, text: '' }
  const server = Bun.serve({
    port,
    hostname: '127.0.0.1',
    ...(tls ? { tls } : {}),
    async fetch(request) {
      if (does.answer === 'never') await new Promise(() => {})
      const body = new TextDecoder().decode(Bun.gunzipSync(await request.arrayBuffer()))
      if (does.answer === 'lost' || (typeof does.answer === 'number' && does.answer < 300)) got.push({ path: new URL(request.url).pathname, headers: Object.fromEntries(request.headers), body })
      if (does.answer === 'lost') {
        void server.stop(true)
        await new Promise(() => {})
      }
      return new Response(does.text, { status: does.answer as number })
    },
  })
  return {
    url: `${tls ? 'https://localhost' : 'http://127.0.0.1'}:${server.port}/in`,
    got,
    does,
    lines: () => got.flatMap(({ body }) => body.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, any>)),
    stop: () => server.stop(true),
  }
}

/** Somebody who signs certificates, one for a receiver on `localhost`, and one for a sender. */
export async function testCertificates(): Promise<{ ca: string; server: { cert: string; key: string }; client: { cert: string; key: string } }> {
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-certificates-'))
  const at = (name: string) => join(folder, name)
  await $`openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=test-ca -keyout ${at('ca.key')} -out ${at('ca.pem')}`.quiet()
  await Bun.write(at('ext'), 'subjectAltName=DNS:localhost\n')
  for (const name of ['server', 'client']) {
    await $`openssl req -newkey rsa:2048 -nodes -subj /CN=${name === 'server' ? 'localhost' : name} -keyout ${at(`${name}.key`)} -out ${at(`${name}.csr`)}`.quiet()
    await $`openssl x509 -req -days 30 -in ${at(`${name}.csr`)} -CA ${at('ca.pem')} -CAkey ${at('ca.key')} -CAcreateserial -extfile ${at('ext')} -out ${at(`${name}.pem`)}`.quiet()
  }
  const text = (name: string) => readFileSync(at(name), 'utf8')
  return { ca: text('ca.pem'), server: { cert: text('server.pem'), key: text('server.key') }, client: { cert: text('client.pem'), key: text('client.key') } }
}
