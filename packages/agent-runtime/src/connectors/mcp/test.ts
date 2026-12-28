/** The test of a connection to an MCP server (CNX-1, #2009): what it offers to the account of the connection, and whether it offers the same to a stranger. */
import { type ConnectionTest, notAsked, notTested, saidNo, saidYes, type TestAsked } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'
import { readable } from '../access.ts'
import { CallFailure } from '../failure.ts'
import { aboutSignIn, oldOf, orFailure, signInAt, TEST_MS, testOverHttp } from '../test-over-http.ts'
import type { McpConnection, McpConnector, McpConnectorOptions } from './connector.ts'
import { mcpSettingsProblem, McpSettingsSchema } from './settings.ts'

export interface McpTestParts {
  connectionOf: McpConnectorOptions['connectionOf']
  survey: McpConnector['survey']
  fetch: Fetch
}

export async function testMcp({ connectionOf, survey, fetch }: McpTestParts, { areaId, connection: name, forPerson, signal }: TestAsked): Promise<ConnectionTest> {
  const connectionFor = async (person: string | null): Promise<McpConnection> => {
    const found = await readable(name, connectionOf(areaId, name, person))
    if (!found) throw new CallFailure('not_sent', 'no_connection', `The area has no connection "${name}".`)
    const problem = mcpSettingsProblem(found.settings)
    if (problem !== null) throw new CallFailure('not_sent', 'bad_connection', `The settings of the connection "${name}" are not right. ${problem}`)
    return found
  }
  const surveyed = async (connection: Pick<McpConnection, 'settings' | 'secret'>) => {
    const time = AbortSignal.timeout(TEST_MS)
    const answer = await survey(connection, signal ? AbortSignal.any([signal, time]) : time)
    signal?.throwIfAborted()
    return !answer.ok && time.aborted ? { ...answer, code: 'timeout', message: `The server did not say within ${TEST_MS / 1000} seconds what it offers.` } : answer
  }
  const known = await orFailure(connectionFor(null))
  if (known instanceof CallFailure) return notAsked(known)
  const { url, sign_in: signIn, allow } = McpSettingsSchema.parse(known.settings)
  const isOfPeople = typeof signIn === 'object' && 'person' in signIn

  return testOverHttp({
    system: `the server "${name}"`, address: url, fetch, lacksPerson: isOfPeople && forPerson === null,
    async look(uses, door) {
      const connection = await orFailure(connectionFor(isOfPeople ? forPerson : null))
      if (connection instanceof CallFailure) return aboutSignIn(connection) ?? { signIn: notTested('Does the server take the account? Not tested yet.'), canRead: saidNo(connection) }
      const offer = await surveyed({ settings: connection.settings, secret: uses === 'old' ? (connection.old?.value ?? null) : connection.secret })
      const isIn = offer.ok
      const about = offer.ok ? null : aboutSignIn(offer)
      if (about) return signIn === 'none' ? { ...about, signIn: saidNo({ code: 'sign_in_needed', message: 'The server wants a sign-in, and the settings say that it needs none.' }) } : about
      const said = async () => {
        if (signIn === 'none') return saidYes('The server needs no sign-in.')
        // a server answers a GET as it likes. Only the same question without the secret shows whether it looks at it
        const isOpen = isIn && door.status !== 401 && door.status !== 403 && (await surveyed({ settings: { url, sign_in: 'none', ...(known.settings.protocol !== undefined && { protocol: known.settings.protocol }), ...(known.settings.tls !== undefined && { tls: known.settings.tls }) }, secret: null })).ok
        return isIn && !isOpen ? saidYes('The server takes the account.') : signInAt(door, { isIn })
      }
      if (!offer.ok) return { signIn: await said(), canRead: saidNo(offer) }
      const { tools, texts, prompts, about: { version, name: title } } = offer
      const count = tools.length + texts.length + prompts.length
      const missing = [
        ...(allow?.tools ?? []).filter((one) => !tools.some(({ definition }) => definition.name === one)).map((one) => `The settings allow the tool "${one}", and the server does not offer it.`),
        ...(allow?.prompts ?? []).filter((one) => !prompts.some((prompt) => prompt.name === one)).map((one) => `The settings allow the prompt "${one}", and the server does not offer it.`),
      ]
      return {
        signIn: await said(),
        canRead: count === 0 ? saidNo({ code: 'nothing_offered', message: 'The server offers this account no tool, no text and no prompt.' }) : saidYes(`It offers ${numberOf(tools.length, 'tool')}, ${numberOf(texts.length, 'text')} and ${numberOf(prompts.length, 'prompt')}.`, { count }),
        version: title === null ? null : `${title}${version === null ? '' : ` ${version}`}`,
        warnings: missing,
      }
    },
    old: () => oldOf(connectionFor(isOfPeople ? forPerson : null)),
  }, signal)
}

const numberOf = (count: number, one: string): string => `${count === 0 ? 'no' : count} ${one}${count === 1 ? '' : 's'}`
