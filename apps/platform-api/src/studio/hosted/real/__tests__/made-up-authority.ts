/**
 * An authority of certificates for tests (RDY-6): as much of ACME (RFC 8555) as `acme.ts` needs, and as strict. Each signature is checked, a number (nonce) counts once, the proof is looked for where a real one
 * looks for it, and the request has to be signed with the key that the certificate is for. `pebble` was tried by hand besides (docs/agents/hosted-runtime-operators.md).
 */
import { createHash, createPublicKey, randomBytes, sign, verify } from 'node:crypto'
import { bitString, children, explicit, ia5String, integer, octetString, oid, pem, readOid, readTlv, sequence, time, type Tlv } from '../../../../modules/runners/providers/der.ts'
import { createRunnerCa, issueLeaf, loadRunnerCa, OIDS } from '../../../../modules/runners/providers/runner-ca.ts'

const DAY = 86_400_000

export interface MadeUpAuthority {
  directory: string
  /** Whom the caller has to trust: for the authority itself, and for what it gives. */
  ca: string
  /** What it was asked, by the last part of the address. */
  asked: string[]
  /** The next answers of these: a word of RFC 8555 (`rateLimited`), or a number for a status without words. */
  fail: Array<{ what: string; as: string | number }>
  /** Opens `http://<name>/.well-known/acme-challenge/<token>`. */
  look(name: string, token: string): Promise<string | null>
  days: number
  stop(): void
}

interface Order {
  name: string
  token: string
  status: 'pending' | 'ready' | 'valid' | 'invalid'
  account: string
  error?: string
  certificate?: string
}

const bytesOf = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'base64url'))

export function madeUpAuthority(now: () => number): MadeUpAuthority {
  const made = createRunnerCa({ commonName: 'made-up authority', notBefore: new Date(now() - DAY), notAfter: new Date(now() + 4000 * DAY) })
  const ca = loadRunnerCa(made.certPem, made.keyPem, now())
  const tls = issueLeaf(ca, { dnsName: 'localhost', validHours: 24 * 300 }, now())
  const [nonces, accounts, orders] = [new Set<string>(), new Map<string, { jwk: { crv: string; kty: string; x: string; y: string } }>(), new Map<string, Order>()]
  let base = ''

  const answer = (body: unknown, status = 200, headers: Record<string, string> = {}): Response => {
    const nonce = randomBytes(12).toString('base64url')
    nonces.add(nonce)
    const isText = typeof body === 'string'
    return new Response(isText ? body : JSON.stringify(body), { status, headers: { 'replay-nonce': nonce, 'content-type': isText ? 'application/pem-certificate-chain' : status >= 400 ? 'application/problem+json' : 'application/json', ...headers } })
  }
  const no = (code: string, status = 403): Response => answer({ type: `urn:ietf:params:acme:error:${code}`, detail: 'made up' }, status)
  const thumb = ({ crv, kty, x, y }: { crv: string; kty: string; x: string; y: string }) => createHash('sha256').update(JSON.stringify({ crv, kty, x, y })).digest('base64url')
  const orderJson = (id: string, one: Order) => ({
    status: one.status, authorizations: [`${base}/authorization/${id}`], finalize: `${base}/finalize/${id}`, ...(one.status === 'valid' && { certificate: `${base}/certificate/${id}` }), ...(one.error && { error: { type: `urn:ietf:params:acme:error:${one.error}` } }),
  })

  /** The certificate for a request, which is read as an authority reads it. */
  const certificateFor = (csr: Uint8Array, name: string): string | null => {
    const [info, , signature] = children(readTlv(csr)) as [Tlv, Tlv, Tlv]
    const [, , spki, attributes] = children(info) as [Tlv, Tlv, Tlv, Tlv]
    const key = createPublicKey({ key: Buffer.from(spki.bytes), format: 'der', type: 'spki' })
    if (!verify('sha256', info.bytes, key, signature.content.subarray(1))) return null
    const [kind, values] = children(children(attributes)[0]!) as [Tlv, Tlv]
    const [extension] = children(children(values)[0]!)
    const [what, value] = children(extension!) as [Tlv, Tlv]
    if (readOid(kind) !== '1.2.840.113549.1.9.14' || readOid(what) !== OIDS.subjectAltName) return null
    const names = children(readTlv(value.content)).map((one) => new TextDecoder().decode(one.content))
    if (names.join() !== name) return null
    const from = Math.floor(now() / 1000) * 1000
    const body = sequence(
      explicit(0, integer(2)), integer(new Uint8Array([0x41, ...randomBytes(12)])), ca.signer.algorithmId, ca.certificate.subject, sequence(time(new Date(from - 3_600_000)), time(new Date(from + authority.days * DAY))), sequence(), spki.bytes,
      explicit(3, sequence(sequence(oid(OIDS.subjectAltName), octetString(sequence(ia5String(name, 0x82)))))),
    )
    return pem('CERTIFICATE', sequence(body, ca.signer.algorithmId, bitString(new Uint8Array(sign(ca.signer.hash, body, ca.key)))))
  }

  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0, tls: { cert: tls.certPem, key: tls.keyPem },
    async fetch(request) {
      const { pathname } = new URL(request.url)
      const [, what = '', id = ''] = pathname.split('/')
      authority.asked.push(what)
      const failing = authority.fail.findIndex((one) => one.what === what)
      if (failing !== -1) {
        const { as } = authority.fail.splice(failing, 1)[0]!
        return typeof as === 'number' ? new Response('made up', { status: as }) : no(as, as === 'badNonce' ? 400 : 403)
      }
      if (what === 'directory') return Response.json({ newNonce: `${base}/nonce`, newAccount: `${base}/account`, newOrder: `${base}/order` })
      if (what === 'nonce') return answer('')
      const { protected: head, payload, signature } = (await request.json()) as Record<'protected' | 'payload' | 'signature', string>
      const { alg, nonce, url, kid, jwk } = JSON.parse(Buffer.from(head, 'base64url').toString())
      if (!nonces.delete(nonce)) return no('badNonce', 400)
      const known = jwk ? { jwk } : accounts.get(String(kid).split('/').at(-1)!)
      if (!known) return no('accountDoesNotExist', 400)
      const key = createPublicKey({ key: known.jwk, format: 'jwk' })
      if (alg !== 'ES256' || url !== `${base}${pathname}` || !verify('sha256', Buffer.from(`${head}.${payload}`), { key, dsaEncoding: 'ieee-p1363' }, bytesOf(signature))) return no('malformed', 400)
      const body = payload === '' ? null : JSON.parse(Buffer.from(payload, 'base64url').toString())
      const account = thumb(known.jwk)
      if (what === 'account') {
        if (body?.termsOfServiceAgreed !== true) return no('userActionRequired')
        const isNew = !accounts.has(account)
        accounts.set(account, known)
        return answer({ status: 'valid' }, isNew ? 201 : 200, { location: `${base}/accounts/${account}` })
      }
      if (what === 'order' && !id) {
        const name = body.identifiers[0].value as string
        const [at, token] = [randomBytes(8).toString('hex'), randomBytes(24).toString('base64url')]
        orders.set(at, { name, token, status: 'pending', account })
        return answer(orderJson(at, orders.get(at)!), 201, { location: `${base}/orders/${at}` })
      }
      const one = orders.get(id)
      if (!one || one.account !== account) return no('unauthorized')
      if (what === 'orders') return answer(orderJson(id, one))
      if (what === 'authorization') {
        const status = one.status === 'pending' ? 'pending' : one.status === 'invalid' ? 'invalid' : 'valid'
        const error = one.error && { error: { type: `urn:ietf:params:acme:error:${one.error}` } }
        return answer({ status, challenges: [{ type: 'dns-01', url: `${base}/none/${id}`, token: one.token, status }, { type: 'http-01', url: `${base}/challenge/${id}`, token: one.token, status, ...error }] })
      }
      if (what === 'challenge') {
        const said = await authority.look(one.name, one.token)
        if (said === `${one.token}.${account}`) one.status = 'ready'
        else [one.status, one.error] = ['invalid', said === null ? 'connection' : 'unauthorized']
        return answer({ type: 'http-01', url, token: one.token, status: 'processing' })
      }
      if (what === 'finalize') {
        if (one.status !== 'ready') return no('orderNotReady')
        const certificate = certificateFor(bytesOf(body.csr), one.name)
        if (!certificate) return no('badCSR', 400)
        Object.assign(one, { status: 'valid', certificate })
        return answer(orderJson(id, one))
      }
      return what === 'certificate' && one.certificate ? answer(one.certificate + made.certPem) : no('malformed', 404)
    },
  })
  base = `https://localhost:${server.port}`
  const authority: MadeUpAuthority = { directory: `${base}/directory`, ca: made.certPem, asked: [], fail: [], look: async () => null, days: 90, stop: () => void server.stop(true) }
  return authority
}
