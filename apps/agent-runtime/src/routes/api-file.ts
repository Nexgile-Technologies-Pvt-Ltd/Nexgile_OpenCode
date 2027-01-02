import { API_FILE_VERSIONS, ApiTexts, groupsOf } from '@nexgile/agent-spec/api-file'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { openApiForOthers } from '../http/openapi.ts'
import { type Route, route } from '../http/routes.ts'

/** The description of the API. It is the same for everybody, except for the address of the Runtime in it, and stands in the documentation too. */
export function apiFileRoute(routes: () => readonly Route[]): Route {
  /** One for each address: a process has one Runtime, and a test can have more. */
  const texts = new Map<string, ApiTexts>()
  const textsFor = (address: string): ApiTexts => {
    const made = texts.get(address) ?? new ApiTexts((hasOpenWords) => openApiForOthers(routes(), { address, hasOpenWords }))
    texts.set(address, made)
    return made
  }
  return route({
    id: 'api.describe',
    method: 'GET',
    path: '/api/v1/openapi.json',
    who: { kind: 'anyone', why: 'the description is public, and has nothing of this installation in it but its address' },
    summary: 'The description of this API in OpenAPI, for a program that makes a client from it, a gateway or an automation tool.',
    query: z.object({
      /** The version of OpenAPI. 3.0 and 2.0 are for programs that know no newer one. */
      version: z.enum(API_FILE_VERSIONS).default('3.1'),
      /** `programs`: only the routes that an access key can call, without the others, for which a person signs in in a browser. Version 2.0 has only these. */
      for: z.enum(['everybody', 'programs']).default('everybody'),
      /** Where an answer has one of some texts, such as the state of a run: `fixed` lists them, and `open` says that a later Runtime can have another one. A program in a language that is strict about a list goes on then. */
      words: z.enum(['fixed', 'open']).default('fixed'),
      /** Only these groups of routes, with commas between them: `runs,files`. A group is the first part of the name of a route, and a tag in the file. */
      groups: z.string().min(1).max(2_000).transform(groupsOf).optional(),
    }),
    answer: { own: 'The description', type: 'application/json' },
    handle: async ({ runtime: { settings: { address } }, query: { version, for: who, words, groups = [] } }) => {
      const files = textsFor(`${address.origin}${address.path}`)
      const asked = { version, isForPrograms: who === 'programs', hasOpenWords: words === 'open', groups }
      const problem = files.problem(asked)
      if (problem !== null) throw new HttpError('bad_request', problem, { reason: 'no_such_group' })
      return new Response(files.text(asked), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' } })
    },
  })
}
