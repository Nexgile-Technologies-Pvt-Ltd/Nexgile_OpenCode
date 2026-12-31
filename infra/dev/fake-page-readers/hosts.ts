/** What a program that connects to the made-up services that read pages has to know of them (`../fake-page-readers.ts`). */

/** The names that lead there through the proxy. A region or a resource that is not here is one where nobody has the service. */
export const PAGE_READER_HOSTS = ['acme.cognitiveservices.azure.com', 'eu-documentai.googleapis.com', 'textract.eu-central-1.amazonaws.com'] as const
/** What the Runtime asks there, as `otherProxies` names it: with every other resource and region, so that no page ever goes to a real service. */
export const PAGE_READER_CLOUDS = [...PAGE_READER_HOSTS, '.cognitiveservices.azure.com', 'documentai.googleapis.com', 'us-documentai.googleapis.com'] as const
/** The rest of the two clouds that share their names with the memory services: nobody else of this machine stands for them when those are off. */
export const PAGE_READER_REST = ['.amazonaws.com', '.googleapis.com'] as const
/** Where Google gives a token for them. The made-up document systems and memory services have this name too, and pass on what is for this project. */
export const PAGE_READER_SIGN_IN = 'oauth2.googleapis.com'
export const PAGE_READER_PROJECT = 'made-up-pages'
