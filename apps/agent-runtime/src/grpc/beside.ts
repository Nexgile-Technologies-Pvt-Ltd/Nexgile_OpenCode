/** The gRPC interface beside REST, for the page that shows both: the services in short, and what a program can say in a call and in the request behind it. */
import { z } from 'zod'
import type { Route } from '../http/routes.ts'
import { type Call, CALLS, SERVICES } from './calls.ts'
import { MESSAGES, namesOf } from './codec.ts'
import { snake } from './names.ts'
import { isStream } from './reflection.ts'

/** The services as they stand in the .proto file, without what they say about themselves. */
export function servicesText(): string {
  return Object.keys(SERVICES).map((service) => [
    `service ${service} {`,
    ...CALLS.filter((call) => call.service === service).map((call) => {
      const [request, answer] = namesOf(`${service}.${call.name}`)
      const { asks, answers } = isStream(call)
      return `  rpc ${call.name}(${asks ? 'stream ' : ''}${request}) returns (${answers ? 'stream ' : ''}${answer});`
    }),
    '}',
  ].join('\n')).join('\n\n') + '\n'
}

const keysOf = (schema: z.ZodType | undefined): string[] => (schema instanceof z.ZodObject ? Object.keys(schema.shape) : [])

/** The names of the fields, as they stand in the .proto file: in the path, the query, the body and the key against doing twice of REST, and in the message of the call. */
export function fieldsBeside(call: Call, { path, query, body }: Pick<Route, 'path' | 'query' | 'body'>): { rest: string[]; grpc: string[] } {
  const [request] = namesOf(`${call.service}.${call.name}`)
  const left = new Set([...(call.without ?? []), ...Object.keys(call.fixed ?? {})])
  const said = [...path.matchAll(/:(\w+)/g)].map(([, name]) => name!).concat(keysOf(query), keysOf(body)).filter((name) => !left.has(name)).map((name) => call.named?.[name] ?? name)
  return { rest: [...said, ...(call.hasKey ? ['key'] : [])].map(snake), grpc: MESSAGES[request]!.map(([, name]) => snake(name)) }
}
