/** The services of clouds under `checks` in the settings file (SAF-6): what each of them needs to be found and to let the Runtime in. */
import { z } from 'zod'
import { AZURE_CATEGORIES, bedrockAddress, type CloudServer, modelArmorAddress } from '@nexgile/agent-runtime/company-checks'
import { azureAccess, azureSignIn, OUTER_PLACES, outerPlace } from '@nexgile/agent-runtime/secrets'

const KEY = z.strictObject({ key: outerPlace })
const oneOf = (words: string) => ({ error: `use ${words}` })
const accessBy = (words: string) => oneOf(`${words}. A key itself never stands in this file: ${OUTER_PLACES}`)
/** Without a slash at its end, so that a path can follow. */
const address = <T extends z.ZodType<string>>(web: T) => web.transform((url) => url.replace(/\/+$/, ''))

/** The same way in for every service of Azure AI. `signInAddress` and `audience`: other clouds of Azure have others. */
const azure = <Web extends z.ZodType<string>>(web: Web) => ({
  url: address(web),
  access: z.union([...azureAccess.options, KEY], accessBy('machine, { tenant: …, clientId: …, secret: … }, { tenant: …, clientId: …, tokenFile: … } or { key: … }')),
  signInAddress: azureSignIn, audience: address(web).default('https://cognitiveservices.azure.com'),
})

/** `web`: an address as the rest of the settings file reads one. `common`: what every server under `checks` has. */
export function cloudChecks<Common extends z.core.$ZodLooseShape>({ web, common }: { web: z.ZodType<string>; common: Common }) {
  return [
    z.strictObject({
      kind: z.literal('azure-content-safety'), ...common, ...azure(web),
      lists: z.array(z.string().regex(/^[0-9A-Za-z._~-]{1,64}$/, 'is not the name of a list of blocked words')).max(100).default([]),
      orders: z.boolean().default(true),
    }),
    z.strictObject({
      kind: z.literal('azure-ai-language'), ...common, ...azure(web),
      language: z.string().regex(/^(?:auto|[a-z]{2,3}(?:-[A-Za-z]{2,4})?)$/, 'is not a language, such as de or pt-BR. With auto the service sees by itself which one a text has').default('auto'),
      categories: z.array(z.string().refine((name) => AZURE_CATEGORIES.has(name), 'is no kind of personal data as Azure writes it, such as Person, Organization or City')).max(200).refine((names) => new Set(names).size === names.length, 'names a kind twice').default([]),
      sure: z.number().min(0).max(1).default(0.5),
      region: z.string().trim().min(1).max(60).optional(),
    }),
    z.strictObject({
      kind: z.literal('bedrock-guardrail'), ...common, url: address(web).optional(),
      region: z.string().regex(/^[a-z]{2}(-[a-z]+)+-\d$/, 'is not the name of an AWS region, such as eu-central-1'),
      guardrail: z.string().max(2048).regex(/^([a-z0-9]+|arn:aws(-[^:]+)?:bedrock:[a-z0-9-]{1,20}:[0-9]{12}:guardrail\/[a-z0-9]+)$/, 'is not the ID or the ARN of a guardrail'),
      version: z.union([z.string(), z.int().transform(String)], oneOf('the number of a version, or DRAFT')).refine((version) => /^([1-9][0-9]{0,7}|DRAFT)$/.test(version), 'is not the number of a version, or DRAFT'),
      access: z.union([z.literal('machine'), z.strictObject({ accessKeyId: outerPlace, secretAccessKey: outerPlace, sessionToken: outerPlace.optional() })], accessBy('machine, or { accessKeyId: …, secretAccessKey: … }')),
    }),
    z.strictObject({
      kind: z.literal('model-armor'), ...common, url: address(web).optional(),
      project: z.string().regex(/^[a-z0-9][a-z0-9.:-]{0,99}$/, 'is not the ID of a project'),
      location: z.string().regex(/^[a-z]+(-[a-z0-9]+)*$/, 'is not a location of Google Cloud, such as europe-west4'),
      template: z.string().regex(/^[A-Za-z0-9_-]{1,63}$/, 'is not the ID of a template'),
      access: z.union([z.literal('machine'), z.strictObject({ serviceAccount: outerPlace })], accessBy('machine, or { serviceAccount: … }')),
    }),
  ] as const
}

export const nemoCheck = {
  config: z.string().min(1).max(200),
  model: z.string().min(1).max(200),
  access: z.union([z.literal('none'), KEY], accessBy('none, or { key: … }')).default('none'),
}

type Given = z.output<ReturnType<typeof cloudChecks<{ name: z.ZodOptional<z.ZodString>; seconds: z.ZodNumber }>>[number]>
/** Those that are reached at an address of the vendor, as the Runtime works with them. */
export function cloudServer(server: Given, all: { id: string; name: string; timeoutMs: number }): CloudServer {
  const { name: _name, seconds: _seconds, url, ...rest } = server
  const target = (otherwise: string) => ({ target: { url: url ?? otherwise, headers: {}, tls: {} } })
  switch (rest.kind) {
    case 'azure-content-safety': return { ...rest, ...all, ...target('') }
    case 'azure-ai-language': {
      const { region, ...more } = rest
      return { ...more, ...(region !== undefined && { region }), ...all, ...target('') }
    }
    case 'bedrock-guardrail': return { ...rest, ...all, ...target(bedrockAddress(rest)) }
    case 'model-armor': return { ...rest, ...all, ...target(modelArmorAddress(rest)) }
  }
}
