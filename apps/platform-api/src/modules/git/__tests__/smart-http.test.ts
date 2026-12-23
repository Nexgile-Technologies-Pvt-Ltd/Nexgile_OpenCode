/**
 * Git smart HTTP (PLT-06 step 5): the ref advertisement parser (branches, the default branch from `symref`, an empty
 * repository, peeled tags, broken streams) and the read and push probes against stand-in answers.
 */
import { describe, expect, test } from 'bun:test'
import { fetchAdvertisement, infoRefsUrl, parseAdvertisement, probeRepository, SmartHttpError } from '../smart-http.ts'

const pkt = (s: string) => `${(Buffer.byteLength(s) + 4).toString(16).padStart(4, '0')}${s}`
const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const C = 'c'.repeat(40)

export function advertisement(service: string, refs: Array<[string, string]>, caps = 'multi_ack thin-pack side-band-64k symref=HEAD:refs/heads/main agent=git/2.45.0'): string {
  let out = pkt(`# service=${service}\n`) + '0000'
  refs.forEach(([sha, ref], i) => {
    out += pkt(i === 0 ? `${sha} ${ref}\0${caps}\n` : `${sha} ${ref}\n`)
  })
  return out + '0000'
}

const bytes = (s: string) => new TextEncoder().encode(s)

describe('parseAdvertisement', () => {
  test('branches, the default branch, tags and peeled tags left out', () => {
    const body = advertisement('git-upload-pack', [[A, 'HEAD'], [A, 'refs/heads/main'], [B, 'refs/heads/feature/x'], [C, 'refs/tags/v1'], [A, 'refs/tags/v1^{}'], [B, 'refs/merge-requests/1/head']])
    expect(parseAdvertisement(bytes(body), 'git-upload-pack')).toEqual({
      branches: [{ name: 'main', sha: A }, { name: 'feature/x', sha: B }],
      capabilities: ['multi_ack', 'thin-pack', 'side-band-64k', 'symref=HEAD:refs/heads/main', 'agent=git/2.45.0'],
      defaultBranch: 'main',
      empty: false,
    })
  })

  test('names in any script: the lengths of the lines count bytes', () => {
    const body = advertisement('git-upload-pack', [[A, 'refs/heads/Größe'], [B, 'refs/heads/支付/🚚'], [C, 'refs/heads/z']], 'symref=HEAD:refs/heads/Größe')
    const read = parseAdvertisement(bytes(body), 'git-upload-pack')
    expect([read.branches.map((b) => b.name), read.defaultBranch]).toEqual([['Größe', '支付/🚚', 'z'], 'Größe'])
  })

  test('another default branch, none advertised, an empty repository, SHA-256 ids', () => {
    expect(parseAdvertisement(bytes(advertisement('git-upload-pack', [[A, 'refs/heads/trunk']], 'symref=HEAD:refs/heads/trunk')), 'git-upload-pack').defaultBranch).toBe('trunk')
    expect(parseAdvertisement(bytes(advertisement('git-upload-pack', [[A, 'refs/heads/x']], 'thin-pack')), 'git-upload-pack').defaultBranch).toBeNull()
    const empty = parseAdvertisement(bytes(advertisement('git-receive-pack', [['0'.repeat(40), 'capabilities^{}']], 'report-status delete-refs')), 'git-receive-pack')
    expect(empty).toEqual({ branches: [], capabilities: ['report-status', 'delete-refs'], defaultBranch: null, empty: true })
    const sha256 = 'd'.repeat(64)
    expect(parseAdvertisement(bytes(advertisement('git-upload-pack', [[sha256, 'refs/heads/main']])), 'git-upload-pack').branches).toEqual([{ name: 'main', sha: sha256 }])
  })

  test('not an advertisement of that service, or a broken stream: invalid_advertisement', () => {
    const bad = [
      '<html>login</html>',
      advertisement('git-receive-pack', [[A, 'refs/heads/main']]),
      pkt('# service=git-upload-pack\n') + '0000' + pkt('nothex refs/heads/main\n') + '0000',
      pkt('# service=git-upload-pack\n') + '0000' + 'ffff' + 'short',
      pkt('# service=git-upload-pack\n') + '0000' + pkt(`${A}\n`) + '0000',
      '',
    ]
    for (const b of bad) {
      let reason = 'parsed'
      try {
        parseAdvertisement(bytes(b), 'git-upload-pack')
      } catch (e) {
        reason = e instanceof SmartHttpError ? e.reason : 'other'
      }
      expect([b.slice(0, 20), reason]).toEqual([b.slice(0, 20), 'invalid_advertisement'])
    }
  })
})

describe('probes', () => {
  const resolve = async () => ['8.8.8.8']
  const ok = (service: string, body = advertisement(service, [[A, 'refs/heads/main']])) => new Response(body, { status: 200, headers: { 'content-type': `application/x-${service}-advertisement` } })

  test('the request: info/refs of the service with Basic authentication', async () => {
    let seen = null as { url: string; auth: string | null } | null
    await fetchAdvertisement('https://git.example.com/team/app.git/', 'git-upload-pack', { username: 'ci', token: 's3cret-token' }, {
      resolve,
      fetch: async (u, init) => ((seen = { url: u, auth: new Headers(init.headers).get('authorization') }), ok('git-upload-pack')),
    })
    expect(seen).toEqual({ url: 'https://git.example.com/team/app.git/info/refs?service=git-upload-pack', auth: `Basic ${Buffer.from('ci:s3cret-token').toString('base64')}` })
    expect(infoRefsUrl('https://h/x.git', 'git-receive-pack')).toBe('https://h/x.git/info/refs?service=git-receive-pack')
  })

  test('read and push: push only when receive-pack also answers an advertisement', async () => {
    const both = await probeRepository('https://git.example.com/a.git', { username: 'u', token: 'tokentoken' }, { resolve, fetch: async (u) => ok(u.endsWith('git-upload-pack') ? 'git-upload-pack' : 'git-receive-pack') })
    expect(both).toEqual({ defaultBranch: 'main', branches: [{ name: 'main', sha: A }], canPush: true })
    const readOnly = await probeRepository('https://git.example.com/a.git', { username: 'u', token: 'tokentoken' }, { resolve, fetch: async (u) => (u.endsWith('git-upload-pack') ? ok('git-upload-pack') : new Response('no', { status: 403 })) })
    expect(readOnly.canPush).toBe(false)
  })

  test('refusals: 401 and 403 unauthorized, 404 not_found, a login page unexpected_answer', async () => {
    const reasonOf = async (res: Response) => {
      try {
        await fetchAdvertisement('https://git.example.com/a.git', 'git-upload-pack', { username: 'u', token: 'tokentoken' }, { resolve, fetch: async () => res })
        return 'ok'
      } catch (e) {
        return e instanceof SmartHttpError ? `${e.reason}:${e.status}` : 'other'
      }
    }
    expect(await reasonOf(new Response('', { status: 401 }))).toBe('unauthorized:401')
    expect(await reasonOf(new Response('', { status: 403 }))).toBe('unauthorized:403')
    expect(await reasonOf(new Response('', { status: 404 }))).toBe('not_found:404')
    expect(await reasonOf(new Response('<html/>', { status: 200, headers: { 'content-type': 'text/html' } }))).toBe('unexpected_answer:200')
    expect(await reasonOf(new Response('', { status: 500 }))).toBe('unexpected_answer:500')
  })
})
