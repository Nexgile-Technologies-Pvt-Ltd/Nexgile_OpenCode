/** The part `grpc` of the settings (docs/agents/grpc.md): the port of the gRPC interface, its certificates, and which certificate or token of a program is which access key. */
import { createPrivateKey, X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { z } from 'zod'

export const DEFAULT_GRPC_PORT = 4443

export interface JoinedProgram {
  area: string
  /** The name of the access key in its area. */
  key: string
  /** A name in the certificate that the program shows. */
  certificate: string | null
  /** The program as the sign-in service calls it: `azp` or `client_id` of its tokens. */
  client: string | null
}

export interface GrpcSettings {
  listen: { host: string; port: number }
  /** Null: something in front of this port does the encryption, such as a mesh, and nobody else reaches it. */
  tls: { certificate: string; key: string } | null
  /** A file with the authorities that sign the certificates of programs. Null: nobody shows one. Else everybody does, before a call is read. */
  authorities: string | null
  programs: JoinedProgram[]
  /** Whether tools can ask what there is. */
  reflection: boolean
  /** A port without encryption that only says whether this program is ready, for the probes of Kubernetes. */
  health: { host: string; port: number } | null
}

const Name = z.string().min(1).max(200)
/** A name of a certificate: a common name, a host, or an address such as `spiffe://bank.example/erp`. */
const CertificateName = z.string().min(1).max(500).regex(/^[A-Za-z0-9][A-Za-z0-9 ._:/@+-]*$/, 'is not a name of a certificate: its common name, or one of its other names, such as "erp.example.com" or "spiffe://example.com/erp"')

export const grpcSettings = ({ folder, listenAt }: { folder: string; listenAt: (port: number, usual?: string) => z.ZodType<{ host: string; port: number }> }) => {
  const file = z.string().trim().min(1).max(1000).transform((path) => (isAbsolute(path) ? path : resolve(folder, path)))
  return z
    .strictObject({
      listen: listenAt(DEFAULT_GRPC_PORT).refine(({ port }) => port > 0, 'needs a port'),
      tls: z.union([z.strictObject({ certificate: file, key: file }), z.literal('in_front')], 'needs "certificate" and "key", the files of an own certificate, or is "in_front" when a mesh or a proxy in front of this port does the encryption'),
      authorities: file.nullish().transform((v) => v ?? null),
      programs: z
        .array(
          z
            .strictObject({ area: Name, key: Name, certificate: CertificateName.optional(), client: Name.optional() })
            .refine(({ certificate, client }) => (certificate === undefined) !== (client === undefined), 'needs "certificate" or "client", and not both')
            .transform((v): JoinedProgram => ({ ...v, certificate: v.certificate ?? null, client: v.client ?? null })),
        )
        .max(1000)
        .default([]),
      reflection: z.boolean().default(false),
      // only when it is said: `listenAt` has a usual value, and nobody asked for a second port
      health: z.unknown().optional().transform((v, context) => {
        if (v === undefined || v === null) return null
        const read = listenAt(DEFAULT_GRPC_PORT + 1).refine(({ port }) => port > 0, 'needs a port').safeParse(v)
        if (read.success) return read.data
        for (const { message } of read.error.issues) context.addIssue({ code: 'custom', message })
        return z.NEVER
      }),
    })
    .nullish()
    .transform((v): GrpcSettings | null => (v ? { ...v, tls: v.tls === 'in_front' ? null : v.tls } : null))
}

/** What the parts say about each other and about the rest of the settings. */
export function checkGrpc({ grpc, listen, areas = [], signIn }: { grpc?: GrpcSettings | null; listen?: { host: string; port: number }; areas?: ReadonlyArray<{ id: string }>; signIn?: { programs: unknown } | null }, problem: (path: string[], message: string) => void): void {
  if (!grpc) return
  if (listen?.port === grpc.listen.port) problem(['grpc', 'listen'], 'is the port of "listen": the gRPC interface has one of its own')
  if (grpc.health && [listen?.port, grpc.listen.port].includes(grpc.health.port)) problem(['grpc', 'health'], 'is a port that something else has here')
  if (grpc.authorities !== null && grpc.tls === null) problem(['grpc', 'authorities'], 'needs a certificate of its own under "tls": what is in front of this port would see the certificates of programs, and this program would not')
  const seen = new Map<string, string>()
  for (const [index, { area, key, certificate, client }] of grpc.programs.entries()) {
    const at = (field: string) => ['grpc', 'programs', String(index), field]
    if (!areas.some(({ id }) => id === area)) problem(at('area'), 'is no area of "areas"')
    if (certificate !== null && grpc.authorities === null) problem(at('certificate'), 'needs "authorities" beside "programs": a file with the authorities that sign the certificates of programs')
    if (client !== null && !signIn?.programs) problem(at('client'), 'needs "signIn.programs": for whom the tokens of the sign-in service are made')
    const one = JSON.stringify([area, certificate, client])
    if (seen.has(one) && seen.get(one) !== key) problem(at(certificate === null ? 'client' : 'certificate'), 'is joined to two access keys in this area')
    seen.set(one, key)
  }
}

export interface Certificates {
  certificate: Buffer
  key: Buffer
  authorities: Buffer | null
  /** When the first of ours ends. */
  until: Date
}
/** What is wrong with a file, with the name of its setting. */
export class CertificateProblem extends Error {
  constructor(readonly field: string, message: string) {
    super(message)
  }
}

const PEM = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g

/** The files as they are now. Throws a `CertificateProblem` when they cannot be used, so that a wrong one never takes the place of one that works. */
export function readCertificates({ tls, authorities }: Pick<GrpcSettings, 'tls' | 'authorities'>, now: Date): Certificates | null {
  if (!tls) return null
  const read = (field: string, path: string): Buffer => {
    try {
      return readFileSync(path)
    } catch (error) {
      throw new CertificateProblem(field, `the file ${JSON.stringify(path)} cannot be read (${(error as NodeJS.ErrnoException).code ?? 'unknown error'})`)
    }
  }
  const certificatesIn = (field: string, path: string, bytes: Buffer): X509Certificate[] => {
    try {
      const found = (bytes.toString('latin1').match(PEM) ?? []).map((one) => new X509Certificate(one))
      if (found.length > 0) return found
    } catch {
      // the same words as for a file without any
    }
    throw new CertificateProblem(field, `the file ${JSON.stringify(path)} has no certificate in the form PEM`)
  }
  const [certificate, key] = [read('grpc.tls.certificate', tls.certificate), read('grpc.tls.key', tls.key)]
  const [own] = certificatesIn('grpc.tls.certificate', tls.certificate, certificate)
  let secret: ReturnType<typeof createPrivateKey>
  try {
    secret = createPrivateKey(key)
  } catch {
    throw new CertificateProblem('grpc.tls.key', `the file ${JSON.stringify(tls.key)} has no private key in the form PEM, or it has a password`)
  }
  if (!own!.checkPrivateKey(secret)) throw new CertificateProblem('grpc.tls.key', 'does not belong to the certificate')
  const until = new Date(own!.validTo)
  if (until <= now) throw new CertificateProblem('grpc.tls.certificate', `has ended on ${until.toISOString().slice(0, 10)}`)
  const trusted = authorities === null ? null : read('grpc.authorities', authorities)
  if (trusted) certificatesIn('grpc.authorities', authorities!, trusted)
  return { certificate, key, authorities: trusted, until }
}

/** The names of a certificate that somebody has shown: its common name and its other names. One in which a name could pass for two has none. */
export function namesIn(shown: { subject?: { CN?: string | string[] }; subjectaltname?: string }): string[] {
  const common = shown.subject?.CN
  const others = shown.subjectaltname ?? ''
  if (others.includes('"')) return []
  return [
    ...(typeof common === 'string' ? [common] : []),
    ...others.split(', ').flatMap((one) => /^(?:DNS|URI):(.+)$/.exec(one)?.[1] ?? []),
  ]
}
