/** Where secrets lie: the settings name the place, and never the value. */
import { resolve } from 'node:path'
import { z } from 'zod'

/** A part of what an administrator of an area has given to the Runtime for a connection to models, such as its `key`. It is kept encrypted (`model-keys.ts`). */
export interface KeptPlace {
  area: string
  /** The name of the connection. */
  kept: string
  part: string
}
/** Where a secret of the installation itself lies: the settings name the place, never the value. */
export type KeyPlace = { env: string } | { file: string } | KeptPlace
/** How a place is written: by the installation (`keyPlace`), or for one area, whose administrators can give the value themselves. `part`: which of the secrets of a connection it is. */
export type PlaceOf = (part: string) => z.ZodType<KeyPlace>
export const keyPlace = z.union(
  [
    z.strictObject({ env: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,199}$/, 'use the name of an environment variable') }),
    z.strictObject({ file: z.string().min(1).max(4096) }),
  ],
  { error: 'say where the key lies: { env: NAME } or { file: /path }. Never write a key into the settings' },
)

const isLoopback = (host: string): boolean => host === 'localhost' || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host)
/** Where a token or a secret of the installation goes. */
export const secretAddress = (example: string) =>
  z
    .string()
    .max(2000)
    .refine((text) => {
      const url = URL.parse(text)
      if (!url || url.username !== '' || url.password !== '' || /[?#]/.test(text)) return false
      return url.protocol === 'https:' || (url.protocol === 'http:' && isLoopback(url.hostname))
    }, `use an address such as ${example}, without a name, a password, "?" or "#" (http:// only for this machine)`)
    .transform((text) => text.replace(/\/+$/, ''))
const line = z.string().min(1).max(500).regex(/^\S+$/, 'use one word without spaces')
/** Where a sign-in method of Vault is mounted, such as `approle` or `clusters/west`. */
const mount = z.string().max(200).regex(/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/, 'use a path without "auth/" and without a slash at its ends')

/** Who the program is in Azure. `machine`: the managed identity of the machine, the app or the container. */
export const azureAccessWith = (place: PlaceOf) =>
  z.union(
    [
      z.literal('machine'),
      /** One of several identities that the machine has, by its client id. */
      z.strictObject({ identity: line }),
      z.strictObject({ tenant: line, clientId: line, secret: place('secret') }),
      /** The certificate of the client with its key, as PEM. `password`: for a key that is locked with one. */
      z.strictObject({ tenant: line, clientId: line, certificate: place('certificate'), password: place('password').optional() }),
      /** The identity that Kubernetes gives to the pod. */
      z.strictObject({ tenant: line, clientId: line, tokenFile: z.string().min(1).max(4096) }),
    ],
    { error: 'use machine, { identity: … } for one of several identities of the machine, or { tenant: …, clientId: … } with a secret, a certificate or a tokenFile' },
  )
export const azureAccess = azureAccessWith(() => keyPlace)
export type AzureAccess = z.output<typeof azureAccess>
export const azureSignIn = secretAddress('https://login.microsoftonline.com').default('https://login.microsoftonline.com')

export const secretServicesSettings = z.strictObject({
  vault: z
    .strictObject({
      address: secretAddress('https://vault.example.com:8200'),
      namespace: line.optional(),
      access: z.union(
        [
          z.strictObject({ token: keyPlace }),
          z.strictObject({ roleId: line, secretId: keyPlace, mount: mount.default('approle') }),
          /** With the account that Kubernetes gives to the pod. */
          z.strictObject({ kubernetesRole: line, tokenFile: z.string().min(1).max(4096).default('/var/run/secrets/kubernetes.io/serviceaccount/token'), mount: mount.default('kubernetes') }),
        ],
        { error: 'use { token: … }, { roleId: …, secretId: … } or { kubernetesRole: … }' },
      ),
    })
    .optional(),
  aws: z
    .strictObject({
      region: z.string().regex(/^[a-z]{2}(-[a-z]+)+-\d$/, 'use the name of an AWS region, such as eu-central-1'),
      /** Only for a private endpoint; else the region says it. */
      address: secretAddress('https://secretsmanager.eu-central-1.amazonaws.com').optional(),
      /** `machine`: what the machine has already, such as the role of its container. Nothing is stored. */
      access: z.union([z.literal('machine'), z.strictObject({ accessKeyId: keyPlace, secretAccessKey: keyPlace, sessionToken: keyPlace.optional() })], { error: 'use machine, or { accessKeyId: …, secretAccessKey: … }' }),
    })
    .optional(),
  azure: z
    .strictObject({
      address: secretAddress('https://acme-agents.vault.azure.net'),
      /** `machine`: the managed identity of the machine. */
      access: azureAccess,
      /** Other clouds of Azure have others. */
      signInAddress: azureSignIn,
      audience: secretAddress('https://vault.azure.net').default('https://vault.azure.net'),
    })
    .optional(),
})
export type SecretServicesSettings = z.output<typeof secretServicesSettings>
export type VaultSettings = NonNullable<SecretServicesSettings['vault']>
export type AwsSettings = NonNullable<SecretServicesSettings['aws']>
export type AzureSettings = NonNullable<SecretServicesSettings['azure']>

export type OuterSource = 'file' | 'environment' | 'vault' | 'aws' | 'azure'

/** `path#field`: the field of a secret that holds several values. `path#*`: all of them, as JSON. */
export function splitReference(reference: string): { path: string; field: string | null } {
  const hash = reference.indexOf('#')
  return hash === -1 ? { path: reference, field: null } : { path: reference.slice(0, hash), field: reference.slice(hash + 1) }
}

const FORMS = {
  vault: { form: /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*#[^\s#]{1,200}$/, example: 'a path and a field, such as secret/data/finance/ledger#key, or secret/data/finance/ledger#* for all its fields together' },
  aws: { form: /^[A-Za-z0-9/_+=.@-]{1,512}(#[^\s#]{1,200})?$/, example: 'the name of a secret, such as finance/ledger, or finance/ledger#key for a field of its JSON' },
  azure: { form: /^[A-Za-z0-9-]{1,127}$/, example: 'the name of a secret, such as finance-ledger' },
}
/** Whether a key service can be asked for this. The path is a part of an address, so nothing in it may lead elsewhere. */
export const isReference = (source: keyof typeof FORMS, reference: string): boolean => reference.length <= 1000 && FORMS[source].form.test(reference)
const inService = (source: keyof typeof FORMS) => z.string().refine((text) => isReference(source, text), `use ${FORMS[source].example}`)

export const OUTER_PLACES = 'write { env: NAME } for a variable of the environment, { file: /path } for a file, or { vault: path#field }, { aws: name } or { azure: name } for a key service'
export const SECRET_PLACES = `${OUTER_PLACES}, or stored when an administrator of the area gives it to the Runtime`
/** Where the secret of a connection lies. `stored`: an administrator of the area gives it to the Runtime, which keeps it encrypted. */
export const secretPlace = z.union(
  [z.literal('stored'), ...keyPlace.options, z.strictObject({ vault: inService('vault') }), z.strictObject({ aws: inService('aws') }), z.strictObject({ azure: inService('azure') })],
  { error: `is a secret, so it does not stand in this file: ${SECRET_PLACES}` },
)
export type SecretPlace = z.output<typeof secretPlace>
/** For a secret that no administrator can give to the Runtime itself: it always lies elsewhere. */
export const outerPlace = secretPlace.transform((place, ctx) => {
  if (place !== 'stored') return place
  ctx.addIssue({ code: 'custom', message: `cannot be stored in the Runtime: ${OUTER_PLACES}`, input: undefined })
  return z.NEVER
})

/** As the table of the secrets has it. */
export function referenceOf(place: Exclude<SecretPlace, 'stored'>, folder: string): { source: OuterSource; reference: string } {
  if ('env' in place) return { source: 'environment', reference: place.env }
  if ('file' in place) return { source: 'file', reference: resolve(folder, place.file) }
  const [[source, reference]] = Object.entries(place) as [['vault' | 'aws' | 'azure', string]]
  return { source, reference }
}
