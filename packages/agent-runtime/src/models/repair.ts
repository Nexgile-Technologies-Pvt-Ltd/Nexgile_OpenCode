/**
 * What an administrator has to repair at Azure or Google, from the answers that say it (MDL-1): one sentence that names the identity, the right
 * and the resource. What a vendor says beside these is shown as it is.
 *
 * - Azure: https://learn.microsoft.com/azure/foundry/foundry-models/how-to/configure-entra-id and the errors of the API
 * - Google: https://docs.cloud.google.com/vertex-ai/docs/general/access-control and https://cloud.google.com/apis/design/errors
 */
import type { ModelFailure } from '../contracts/index.ts'
import { type AzureConnection, azureCloud, azureName, azureResource } from './azure.ts'
import type { ConnectionSettings } from './settings.ts'

export interface Repair {
  code: ModelFailure
  message: string
  /** What it says is likely and not certain, so whoever repairs it reads the answer as well. */
  isLikely?: true
}
/** From the status of an answer and what stands in it. Null: it says nothing of this kind. */
export type RepairOf = (status: number | null, said: string) => Repair | null

const begun = (sentence: string): string => `${sentence[0]!.toUpperCase()}${sentence.slice(1)}`
const placed = (name: string, model: string): string => `the model "${model}" of the connection "${name}"`

/** Where nobody follows a server to another address. Null: it does not lead to one. */
export const leadsElsewhere = (name: string, model: string, status: number | null): Repair | null =>
  status !== null && status >= 300 && status < 400
    ? { code: 'not_set_up', message: `The server of the connection "${name}" leads to another address, and the Runtime does not follow it there, so ${placed(name, model)} does not answer: write that address into the connection.` }
    : null

const NO_RIGHT = /PermissionDenied|lacks the required data action|principal does not have access|does not have (the )?permission/i
const OTHER_TENANT = /tenant provided in token does not match|token tenant .{1,200} does not match/i
const NO_KEYS = /AuthenticationTypeDisabled|key based authentication is disabled/i
const NO_OWN_ADDRESS = /custom subdomain/i
const NO_DEPLOYMENT = /DeploymentNotFound|API deployment for this resource does not exist/i
const NOT_THIS_WAY = /operation does not work with the specified model|OperationNotSupported/i
const NETWORK = /virtual network\/firewall rules|public (network )?access is disabled/i

/** `token`: null for a connection with a key. */
export function azureRepair(name: string, connection: AzureConnection, model: string, token: string | null): RepairOf {
  const resource = azureResource(connection)
  const place = placed(name, model)
  const { who, tenant } = token === null || connection.access === undefined ? { who: '', tenant: null } : azureName(connection.access, token)
  return (status, said) => {
    if (status === null || status < 400 || status >= 500) return null
    if (NO_DEPLOYMENT.test(said)) return { code: 'model_gone', message: `${begun(resource)} has no deployment with the name "${model}", so the connection "${name}" cannot use it: "model" is the name that the deployment has in Azure, and a new one answers after up to 5 minutes.` }
    if (NOT_THIS_WAY.test(said)) return { code: 'bad_request', message: `What is behind ${place} does not answer the way "${connection.api ?? 'responses'}": write "api: chat" to a connection for it, or "api: messages" for Claude.` }
    if (NETWORK.test(said)) return { code: 'not_allowed', message: `The network rules of ${resource} do not let this machine in, so ${place} does not answer: allow its address there, or give the resource a private endpoint.` }
    if (NO_KEYS.test(said)) return { code: 'not_allowed', message: `${begun(resource)} takes no key, so ${place} does not answer: write "access" to the connection in place of "key", such as "access: machine" for the identity of this machine.` }
    if (token === null) return null
    if (NO_OWN_ADDRESS.test(said)) return { code: 'not_allowed', message: `The connection "${name}" has the address of a region, where Azure takes no sign-in without a key: write the address of the resource itself, such as https://my-resource.openai.azure.com.` }
    if (OTHER_TENANT.test(said)) return { code: 'not_allowed', message: `${begun(who)} is of ${tenant === null ? 'another tenant' : `the tenant "${tenant}"`} and ${resource} is not, so ${place} does not answer: take an identity of the tenant that the resource belongs to.` }
    if (status !== 401 && status !== 403) return null
    if (status === 403 || NO_RIGHT.test(said)) return { code: 'not_allowed', ...(!NO_RIGHT.test(said) && { isLikely: true }), message: `${begun(who)} lacks the role "${roleFor(connection, said)}" on ${resource}, so ${place} does not answer: give it that role in Azure, which holds after up to 5 minutes.` }
    const { signInAddress, audience } = azureCloud(connection)
    return { code: 'not_allowed', isLikely: true, message: `${begun(resource)} does not take the sign-in of ${who} at ${new URL(signInAddress).host} for ${audience}, so ${place} does not answer: look at "address", "signInAddress" and "audience" of the connection.` }
  }
}

/** The role for OpenAI's models does not hold for those of other makers. */
function roleFor({ address, api }: AzureConnection, said: string): string {
  const [, action] = /accounts\/(\w+)\//.exec(said) ?? []
  const isOpenAi = action === undefined ? api !== 'messages' && !/\.services\.ai\.azure\./.test(address) : action === 'OpenAI'
  return isOpenAi ? 'Cognitive Services OpenAI User' : 'Cognitive Services User'
}

export function vertexRepair(name: string, { project, location }: Extract<ConnectionSettings, { kind: 'google-vertex' }>, model: string, account: string | null): RepairOf {
  const who = account === null ? 'The role of this machine' : `The service account "${account}"`
  const place = placed(name, model)
  return (status, said) => {
    if (status === 403 && /SERVICE_DISABLED|has not been used in project|it is disabled/i.test(said)) return { code: 'not_allowed', message: `The Vertex AI API is off in the project "${project}", so ${place} does not answer: switch on aiplatform.googleapis.com there.` }
    if (status === 403 && /aiplatform\.\w+\.\w+/.test(said)) return { code: 'not_allowed', message: `${who} lacks the role "Vertex AI User" (roles/aiplatform.user) in the project "${project}", so ${place} does not answer: give it that role in Google Cloud.` }
    if (status === 404 && /publisher model/i.test(said)) return { code: 'model_gone', message: `The project "${project}" cannot use ${place} in "${location}": look at its name, enable it in the Model Garden, or take a location that has it.` }
    return null
  }
}
