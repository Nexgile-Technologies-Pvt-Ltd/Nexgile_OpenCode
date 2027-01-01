/** What a program that connects to the made-up memory services has to know of them (`../fake-memories.ts`). */

/** The names that lead there through the proxy. A region or a resource that is not here is one where nobody has the service. */
export const MEMORY_HOSTS = ['bedrock-agentcore.eu-central-1.amazonaws.com', 'acme.services.ai.azure.com', 'europe-west4-aiplatform.googleapis.com', 'api.mem0.ai', 'api.supermemory.ai', 'memory.acme.example', 'tools.acme.example'] as const
/**
 * What the Runtime asks there, as `otherProxies` names it: every host of these clouds, so that another region is refused too and no question ever goes to a real one.
 */
export const MEMORY_CLOUDS = ['.amazonaws.com', '.services.ai.azure.com', '.googleapis.com', 'api.mem0.ai', 'api.supermemory.ai', 'memory.acme.example', 'tools.acme.example'] as const
/** Where Microsoft and Google give a token for them. The made-up document systems (`../fake-document-company.ts`) have these names too, and pass on what is for the memory services. */
export const MEMORY_SIGN_IN_HOSTS = ['login.microsoftonline.com', 'oauth2.googleapis.com'] as const
/** Whose sign-in is meant: the tenant at Microsoft, and the project at Google. */
export const MEMORY_TENANT = 'made-up.example'
export const MEMORY_PROJECT = 'made-up-agents'
