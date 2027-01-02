/** What the Console shows of the gRPC interface (docs/agents/grpc.md): how it stands in the settings, which programs of an area are joined, and the file for programs. */
import { readFileSync } from 'node:fs'
import { status } from '@grpc/grpc-js'
import { keysNamed } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { fieldsBeside, servicesText } from '../grpc/beside.ts'
import { CALLS, PROTO_FILE } from '../grpc/calls.ts'
import { STATUS } from '../grpc/errors.ts'
import { HTTP_ERRORS, type HttpErrorCode } from '../http/errors.ts'
import { Time } from '../http/fields.ts'
import { type Route, route } from '../http/routes.ts'

/** They see how the area is set up. The certificates of programs are a matter of those who look after it. */
const SEES = { kind: 'roles', roles: ['administrator', 'operator', 'auditor'] } as const
/** The errors that a program meets every day. */
const SHOWN: readonly HttpErrorCode[] = ['too_many', 'forbidden']

const Look = z.object({
  /** Null: the settings do not name it, and no port of it is open. */
  on: z.object({
    /** The port on which this program listens. What stands in front of it can have another one. */
    port: z.int(),
    /** Null: something in front of this port does the encryption, such as a mesh. */
    certificate: z.object({ until: Time }).nullable(),
    /** Whether every program shows a certificate of its own, before a call is read. */
    asksCertificates: z.boolean(),
    /** The programs that the settings join to an access key of this area. */
    programs: z.array(z.object({
      /** What it shows: a certificate, or a token of the sign-in service. */
      shows: z.enum(['certificate', 'token']),
      /** The name in its certificate, or the program as the sign-in service calls it. */
      name: z.string(),
      /** The name of the access key. */
      key: z.string(),
      /** Whether one access key of this name holds in this area now. Without it, the program has no access. */
      holds: z.boolean(),
    })),
    /** Whether tools can ask what there is. */
    reflection: z.boolean(),
    /** The port for the probes of Kubernetes. Null: there is none. */
    health: z.int().nullable(),
  }).nullable(),
  /** The name of the file for programs with its folders, as compilers want it. */
  file: z.string(),
  /** Its services without their comments. */
  services: z.string(),
  /** Each call beside the route behind it. `rest` and `grpc`: how many fields a program can fill in there. `more`: those that only the call has. `missing`: those that only the route has. */
  calls: z.array(z.object({ service: z.string(), name: z.string(), route: z.string(), rest: z.int(), grpc: z.int(), more: z.array(z.string()), missing: z.array(z.string()) })),
  /** The code is the same in both. `status` is what HTTP calls it, `grpc` what gRPC calls it. */
  errors: z.array(z.object({ code: z.string(), status: z.int(), grpc: z.string() })),
})

let text: string | undefined
/** The file for programs, as it stands in sdks/proto. `scripts/proto.ts` writes both. */
export const protoFile = (): string => (text ??= readFileSync(new URL('../grpc/runtime.proto', import.meta.url), 'utf8'))

/** `routes`: the table that this one is a part of. */
export function grpcRoutes(routes: () => readonly Route[]): Route[] {
  return [
    route({
      id: 'grpc.look',
      method: 'GET',
      path: '/api/v1/areas/:area/grpc',
      who: SEES,
      summary: 'The gRPC interface: whether it is on, how it stands in the settings, which programs of this area are joined to an access key, and how it stands beside REST.',
      answer: Look,
      example: {
        answer: {
          on: {
            port: 4443, certificate: { until: '2027-04-02T09:00:00Z' }, asksCertificates: true, programs: [{ shows: 'certificate', name: 'erp.acme.test', key: 'erp', holds: true }], reflection: false, health: 4444,
          },
          file: PROTO_FILE, services: 'service Runs {\n  rpc Start(StartRequest) returns (Started);\n}\n',
          calls: [{ service: 'Runs', name: 'Start', route: 'POST /api/v1/areas/{area}/workflows/{workflow}/runs', rest: 10, grpc: 10, more: [], missing: [] }],
          errors: [{ code: 'too_many', status: 429, grpc: 'RESOURCE_EXHAUSTED' }],
        },
      },
      async handle({ area, runtime: { clock, grpc, settings, store } }) {
        const set = settings.grpc
        const joined = set?.programs.filter((one) => one.area === area) ?? []
        const names = [...new Set(joined.map(({ key }) => key))]
        const holds = names.length === 0 ? new Set<string>() : await store.asAdministrator(async (tx) => {
          const found = new Set<string>()
          for (const name of names) if ((await keysNamed(tx, area, name, clock.now())).length === 1) found.add(name)
          return found
        }, 'grpc.look')
        const until = grpc?.certificates()?.until
        return {
          on: set && {
            port: grpc?.port ?? set.listen.port, certificate: until ? { until } : null, asksCertificates: set.authorities !== null, reflection: set.reflection, health: set.health && (grpc?.healthPort ?? set.health.port),
            programs: joined.map(({ key, certificate, client }) => ({ shows: certificate === null ? 'token' as const : 'certificate' as const, name: certificate ?? client!, key, holds: holds.has(key) })),
          },
          file: PROTO_FILE,
          services: servicesText(),
          calls: CALLS.map((call) => {
            const behind = routes().find(({ id }) => id === call.route)!
            const { rest, grpc: here } = fieldsBeside(call, behind)
            return {
              service: call.service, name: call.name, route: `${behind.method} ${behind.path.replace(/:(\w+)/g, '{$1}')}`, rest: rest.length, grpc: here.length,
              more: here.filter((name) => !rest.includes(name)), missing: rest.filter((name) => !here.includes(name)),
            }
          }),
          errors: SHOWN.map((code) => ({ code, status: HTTP_ERRORS[code], grpc: status[STATUS[code]]! })),
        }
      },
    }),
    route({
      id: 'grpc.file',
      method: 'GET',
      path: '/api/v1/runtime.proto',
      who: { kind: 'anyone', why: 'the description of the gRPC interface is public like that of REST, and has nothing of this installation in it' },
      summary: 'The file from which programs make their client for the gRPC interface.',
      answer: { own: 'The .proto file', type: 'text/plain' },
      handle: async () => new Response(protoFile(), { headers: { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': 'attachment; filename="runtime.proto"' } }),
    }),
  ]
}
