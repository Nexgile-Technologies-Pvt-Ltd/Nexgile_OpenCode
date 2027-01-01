/** The made-up company around the machine of the walk (apps/web/e2e/walks/installation): what its name service knows. Every other name does not exist there. */
export const COMPANY = {
  /** The company's sign-in. */
  login: 'login.acme.test',
  /** Its own GitHub. */
  github: 'github.acme.test',
  /** Its model. */
  models: 'models.acme.test',
  /** Its key service, with the API of AWS KMS. */
  keys: 'kms.acme.test',
  mail: 'mail.acme.test',
  /** The only way out, in the walk with a proxy for everything. */
  proxy: 'proxy.acme.test',
} as const
export type CompanyName = keyof typeof COMPANY

/** The installation itself. */
export const SITE = { app: 'cowork.acme.test', frames: 'cowork.acme-frames.test', storage: 'files.acme.test' } as const

export const KEY_ARN = 'arn:aws:kms:eu-central-1:111122223333:key/0c7d3a52-5b0e-4b6e-9f59-2d2a6f1c9e10'
export const MODEL = 'acme-large'
export const WEBHOOK_SECRET = 'made-up-webhook-secret-of-the-walk'
export const GITHUB_SECRET = 'made-up-client-secret-of-the-walk'
export const PROXY_PORT = 3128

/** One entry of the gateway's log. */
export type Seen =
  | { kind: 'name'; name: string; isKnown: boolean; at: number }
  | { kind: 'packet'; proto: string; to: string; name: string | null; port: number; at: number }
  | { kind: 'request'; to: string; method: string; path: string; status: number; at: number }
  | { kind: 'proxy'; to: string; isKnown: boolean; at: number }
  | { kind: 'mail'; to: string[]; subject: string; text: string; at: number }

/** One question of the asker (asker.ts). `status` 0: nobody answered. */
export interface Asked { what: 'platform' | 'page'; status: number; isRight: boolean; at: number; ms: number }

/** The company's own network, as its name service says it: one address for each service. */
export const COMPANY_NET = '10.20.0.0/24'
export function addressOf(name: string): string | null {
  const at = (Object.values(COMPANY) as string[]).indexOf(name)
  return at < 0 ? null : `10.20.0.${10 + at}`
}
