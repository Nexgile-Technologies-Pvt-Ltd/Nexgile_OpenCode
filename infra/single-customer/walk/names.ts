/** The made-up company around the machine of the walk (apps/web/e2e/walks/installation): what its name service knows. Every other name does not exist there. */
export const COMPANY = {
  /** The company's sign-in. */
  login: 'login.acme.test',
  /** Its own GitHub. */
  github: 'github.acme.test',
  /** Its model. */
  models: 'models.acme.test',
  /** Another model of it, which the walk plays itself, on the computer that it runs on. */
  storyteller: 'storyteller.acme.test',
  /** Its key service, with the API of AWS KMS. */
  keys: 'kms.acme.test',
  mail: 'mail.acme.test',
  /** Its own Jira, which is a Data Center. */
  jira: 'jira.fabrikam.test',
  /** The only way out, in the walk with a proxy for everything. */
  proxy: 'proxy.acme.test',
} as const
export type CompanyName = keyof typeof COMPANY

/** What the company lets through to outside, by the name that it has there: Slack, and where its lines end. */
export const OUTSIDE = { slack: 'slack.com', slackLine: 'wss-primary.slack.com' } as const

/** The installation itself. */
export const SITE = { app: 'cowork.acme.test', frames: 'cowork.acme-frames.test', storage: 'files.acme.test' } as const
/** Each preview of an app has a name below it. */
export const PREVIEWS = 'acme-previews.test'
/** Whether a name leads to the machine of the installation. */
export const isOfSite = (name: string): boolean => (Object.values(SITE) as string[]).includes(name) || name.endsWith(`.${PREVIEWS}`)

export const KEY_ARN = 'arn:aws:kms:eu-central-1:111122223333:key/0c7d3a52-5b0e-4b6e-9f59-2d2a6f1c9e10'
export const MODEL = 'acme-large'
export const WEBHOOK_SECRET = 'made-up-webhook-secret-of-the-walk'
export const GITHUB_SECRET = 'made-up-client-secret-of-the-walk'
export const PROXY_PORT = 3128

/** Two more people at the company's sign-in, beside the ones of infra/dev/seed/users.json. */
export const MORE_PEOPLE = { asker: { email: 'astrid@acme.test', name: 'Astrid Asker' }, colleague: { email: 'colin@acme.test', name: 'Colin Colleague' }, reader: { email: 'rita@acme.test', name: 'Rita Reader' } } as const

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
/** Every name that is answered in the closed network, beside the installation. What lies outside has addresses that are of no network of a company, because a chat program is reached only there; no packet leaves the walk. */
export const ANSWERED: readonly string[] = [...Object.values(COMPANY), ...Object.values(OUTSIDE)]
/** Where a name is answered in the walk's network. */
export const hereOf = (name: string): string => `10.20.0.${10 + ANSWERED.indexOf(name)}`
/** The address that the name service gives for a name. */
export function addressOf(name: string): string | null {
  if (!ANSWERED.includes(name)) return null
  return (Object.values(OUTSIDE) as string[]).includes(name) ? hereOf(name).replace(/^10/, '11') : hereOf(name)
}
/** Where the walk tells the made-up Slack, the made-up Jira and the made-up GitHub what their people do. */
export const PEOPLE_PORTS = { slack: 4145, jira: 4140, github: 4110 } as const
/** Where the walk itself answers as the second model: its computer's own address in the closed network. */
export const STORYTELLER = { host: '10.20.0.1', port: 4148 } as const
/** What Jira sends here, on the machine of the made-up company, goes on to the installation. */
export const MESSAGES_PORT = 4147
