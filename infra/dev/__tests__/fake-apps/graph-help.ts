/** Calls of the made-up Microsoft Graph for the tests (BAS-3, #1982): in the name of a person or of the app, with exactly the rights that a test names. */
import { DEV_ENTRA, type FakeApps } from '../../fake-apps.ts'
import { ask, bearer, form, pkce, sentTo, type Got } from './help.ts'

const { connections, tenantId } = DEV_ENTRA
const BACK = 'http://127.0.0.1:9999/back'

export function graphOf(apps: () => FakeApps) {
  const login = () => `${apps().at('login.microsoftonline.com')}/${tenantId}/oauth2/v2.0`
  const token = async (fields: Record<string, string>) => {
    const got = await ask(`${login()}/token`, 'POST', form({ client_id: connections.clientId, client_secret: connections.clientSecret, ...fields }))
    if (got.status !== 200) throw new Error(`no token: ${got.text}`)
    return got.body.access_token as string
  }
  return {
    /** The token of a person who agreed to these permissions and to nothing else. */
    async asPerson(key: string, ...permissions: string[]): Promise<string> {
      const proof = pkce()
      const back = sentTo(await ask(`${login()}/authorize?${form({ client_id: connections.clientId, response_type: 'code', redirect_uri: BACK, scope: permissions.map(p => `https://graph.microsoft.com/${p}`).join(' '), state: 's', as: key, code_challenge: proof.challenge, code_challenge_method: 'S256' })}`))
      if (!back.get('code')) throw new Error(`no code: ${back}`)
      return token({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK, code_verifier: proof.verifier })
    },
    /** The token of the app in its own name, with the permissions that an administrator gave. */
    async asApp(...permissions: string[]): Promise<string> {
      await apps().do('microsoft', 'app', { application_permissions: permissions })
      return token({ grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' })
    },
    call: (access: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => ask(path.startsWith('http') ? path : `${apps().at('graph.microsoft.com')}/v1.0${path}`, method, body, { ...bearer(access), ...headers }),
  }
}
/** The status and the code of a refusal. */
export const refusal = async (got: Promise<Got>) => {
  const answer = await got
  return [answer.status, answer.body?.error?.code]
}
