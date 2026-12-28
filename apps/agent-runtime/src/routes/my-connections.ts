/**
 * The accounts of a person in the business systems of an area. For a connection with `sign_in: { person: ... }`, an agent that works for
 * somebody uses that person's own account, so the rights of the system hold. The person agrees on a page of the system's service, and can
 * take it back here. (docs/agents/person-access.md)
 */
import { z } from 'zod'
import { clientDocument, programKeysOf } from '@nexgile/agent-runtime/connectors/mcp'
import { clientAddress, CLIENT_PATH, CONNECT_PATH } from '../connectors-part.ts'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { beginConnecting, ConnectionPath, To } from './connect.ts'
import { personOf } from './people.ts'

/** The fields that a service reads (OAuth Client ID Metadata Document, RFC 7591). */
const ClientDocument = z.object({
  client_id: z.string(),
  client_name: z.string(),
  client_uri: z.string(),
  redirect_uris: z.array(z.string()),
  grant_types: z.array(z.string()),
  response_types: z.array(z.string()),
  token_endpoint_auth_method: z.string(),
  token_endpoint_auth_signing_alg: z.string(),
  jwks: z.object({ keys: z.array(z.object({ kty: z.string(), crv: z.string(), x: z.string(), y: z.string(), kid: z.string(), alg: z.string(), use: z.string() })) }),
})

export const myConnectionRoutes = [
  route({
    id: 'my_connections.list',
    method: 'GET',
    path: '/api/v1/areas/:area/my-connections',
    who: { kind: 'any_role', people: true },
    summary: 'The business systems that agents use with the account of the person they work for, and whether you have connected yours.',
    answer: z.object({
      connections: z.array(
        z.object({
          connection: z.string(),
          /** `none`: never connected. `over`: it has ended, and work for you waits until you connect it again. `taken_back`: by you. */
          state: z.enum(['none', 'ready', 'over', 'taken_back']),
          /** When you agreed the last time. */
          connectedAt: Time.nullable(),
        }),
      ),
    }),
    handle: async ({ runtime, area, caller }) => ({ connections: await runtime.personAccess.list(area, personOf(caller).id) }),
  }),
  route({
    id: 'my_connections.connect',
    method: 'POST',
    path: '/api/v1/areas/:area/my-connections/:connection/connect',
    who: { kind: 'any_role', people: true },
    summary: 'Sends the browser to the sign-in service of the business system, where you agree. It is the target of a form, not of a script. `to` is the page to come back to, a path below this Runtime.',
    params: ConnectionPath,
    query: To,
    errors: ['not_found'],
    answer: { own: 'The way to the service', status: 303 },
    async handle(ctx) {
      const { area, params: { connection }, query, caller } = ctx
      const way = await beginConnecting(ctx, { whose: 'person', area, connection, person: personOf(caller).id, to: query.to })
      if (way === null) throw new HttpError('not_found', 'There is no such connection in this area on which people use accounts of their own.')
      return way
    },
  }),
  route({
    id: 'my_connections.take_back',
    method: 'DELETE',
    path: '/api/v1/areas/:area/my-connections/:connection',
    who: { kind: 'any_role', people: true },
    summary: 'Takes your access back. It is deleted here, and the next call for you is refused. What the business system keeps about it, you end there.',
    params: ConnectionPath,
    errors: ['not_found'],
    answer: null,
    async handle({ runtime, area, params: { connection }, caller }) {
      const { id } = personOf(caller)
      if (!(await runtime.personAccess.takeBack(area, connection, id))) throw new HttpError('not_found', 'You have not connected an account to this.')
      runtime.log.info('access_taken_back', { area, connection, person: id })
    },
  }),
  route({
    id: 'oauth_client.document',
    method: 'GET',
    path: CLIENT_PATH,
    who: { kind: 'anyone', why: 'the sign-in service of an MCP server reads it to know this program, and it holds only an address and a public key' },
    summary: 'What this program is to the sign-in service of an MCP server: a client with this address as its name, the page that people come back to, and the public key with which it signs.',
    errors: ['not_found'],
    answer: { own: 'The document (OAuth Client ID Metadata Document)', json: { 200: ClientDocument } },
    handle: async ({ runtime: { settings } }) => {
      if (!settings.areas.some(({ id }) => hasFeature(settings, id, 'mcp'))) throw new HttpError('not_found', 'No area of this Runtime uses it.')
      const home = `${settings.address.origin}${settings.address.path}`
      return Response.json(ClientDocument.parse(clientDocument({ address: clientAddress(settings), home, redirectUri: `${home}${CONNECT_PATH}/callback`, keys: programKeysOf(settings.encryptionKeys) })))
    },
  }),
]
