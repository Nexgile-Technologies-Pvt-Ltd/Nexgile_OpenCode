/**
 * Microsoft Teams as a chat program of Cowork (DOR-6, docs/cloud/teams.md). Each company registers a bot of its own, for its own tenant alone. Two ways to connect
 * it: with a client secret, or with a certificate, which Microsoft asks for from March 2027 on before it gives a bot the files of its own chats.
 *
 * Teams has no page that asks whether an app may come in. The app file names the bot by its number, so it is there once the bot is connected, and somebody
 * gives it to Teams.
 *
 * Read on 31 December 2026: https://learn.microsoft.com/en-us/azure/bot-service/bot-service-quickstart-registration and
 * https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/apps-upload
 */
import type { Channel } from '@nexgile/agent-runtime/chat'
import { CERTIFICATE_PROBLEMS, placeOfRoom, placeUnder, readCertificate, READS_CHANNEL, TeamsWorkChannel } from '@nexgile/agent-runtime/chat/teams'
import { type ChatProgramField, COWORK_THREAD_LIMITS } from '@nexgile/platform-client'
import type { ChatProgramKind, ChatWay, KindDeps, OpenProgram, PreparesFor } from '../kinds.ts'
import { BOT_NAME, TEAMS_RIGHTS, teamsAppFile } from './app.ts'

/** What a program of Teams needs to know of itself, beside its secrets. */
interface TeamsProgram {
  way: 'secret' | 'certificate'
  appId: string
  /** By its number, also when somebody gave its domain. */
  tenantId: string
}

const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i
const ADMIN_CENTER = 'https://admin.teams.microsoft.com/policies/manage-apps'
const EXAMPLE = '0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9'

const botOf = ({ appId, tenant }: { appId: string; tenant: string }, credential: Record<string, string>, { fetch, now, at }: KindDeps): TeamsWorkChannel =>
  new TeamsWorkChannel(
    { appId, tenant, name: BOT_NAME, knowsPeople: false, mostOfAFile: COWORK_THREAD_LIMITS.fileBytes, secret: async () => credential.secret || null, certificate: async () => credential.certificate || null },
    { fetch, now, ...(at !== undefined && { at }) },
  )

const field = (name: string, label: string, hint: string, more: Partial<ChatProgramField> = {}): ChatProgramField => ({ name, label, hint, isSecret: false, ...more })
const BOTH = [
  field('appId', 'Microsoft App ID', `In the Azure portal, on the page Configuration of the bot. Such as ${EXAMPLE}.`),
  field('tenant', 'Tenant', 'App Tenant ID on the same page, or the domain of the tenant, such as contoso.onmicrosoft.com. With the domain, people see here which company it is.'),
]

/** What one can see without asking Microsoft, as the page shows it below the field. */
const PROBLEMS = {
  appId: `This is no Microsoft App ID. It is a number such as ${EXAMPLE}.`,
  tenant: 'This is no tenant. Give the App Tenant ID, or a domain such as contoso.onmicrosoft.com.',
  secretId: 'This is the number of the secret ("Secret ID"). The secret itself stands beside it, under "Value".',
  secretSpace: 'There is a space or a line break in this secret. Copy only what stands under "Value".',
} as const
const ofTheText = (problem: string) => `This text ${problem}.`
/** What the pages show in the language of whoever reads them (EVR-5, `scripts/i18n/built-in-words.ts`). */
export const TEAMS_PROBLEMS = [...Object.values(PROBLEMS), ...Object.values(CERTIFICATE_PROBLEMS).map(ofTheText)]

function problem(name: string, value: string, now: Date): string | null {
  if (name === 'appId') return GUID.test(value) ? null : PROBLEMS.appId
  if (name === 'tenant') return GUID.test(value) || DOMAIN.test(value) ? null : PROBLEMS.tenant
  if (name === 'secret') {
    if (GUID.test(value)) return PROBLEMS.secretId
    return /\s/.test(value) ? PROBLEMS.secretSpace : null
  }
  const read = readCertificate(value)
  if ('problem' in read) return ofTheText(read.problem)
  return read.until <= now ? `This certificate ended on ${read.until.toISOString().slice(0, 10)}. Make a new one.` : null
}

const wayOf = (way: TeamsProgram['way'], proof: ChatProgramField): ChatWay => ({
  way,
  fields: [...BOTH, proof],
  problem,
  fileAfter: true,
  prepares({ settings, address, now }: PreparesFor) {
    const { appId } = (settings ?? {}) as Partial<TeamsProgram>
    if (appId === undefined) return { file: null, link: null }
    return { file: { name: 'nexgile-teams-app.zip', type: 'application/zip', text: Buffer.from(teamsAppFile({ appId, address, at: now })).toString('base64'), isBase64: true }, link: ADMIN_CENTER }
  },
  async connect(fields, deps) {
    const [appId, tenant] = [fields.appId!.toLowerCase(), fields.tenant!.toLowerCase()]
    const tenantId = await botOf({ appId, tenant }, fields, deps).signsInAt()
    return {
      outsideId: `${tenantId}/${appId}`,
      // the number of a tenant says nothing to anybody
      name: GUID.test(tenant) ? 'Microsoft Teams' : tenant,
      botName: BOT_NAME,
      settings: { way, appId, tenantId } satisfies TeamsProgram,
      credential: fields,
    }
  },
})

export const TEAMS: ChatProgramKind = {
  kind: 'teams',
  title: 'Microsoft Teams',
  door: 'teams',
  guide: 'cowork-teams',
  ways: [
    wayOf('secret', field('secret', 'Client secret', 'What stands under "Value" when you make it: Certificates & secrets of the app in Microsoft Entra.', { isSecret: true })),
    wayOf('certificate', field('certificate', 'Certificate and its key', 'One text with both, as PEM. Microsoft Entra gets the certificate alone, never the key.', { isSecret: true, isLong: true })),
  ],
  rights: TEAMS_RIGHTS,
  // no bot can write in a private channel: https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-and-group-conversations
  placeOf: ({ outsideId, isPrivate }) => (isPrivate && outsideId.includes('/') ? null : placeOfRoom(outsideId)),
  placeUnder,
  // Teams tells a bot of the signs on its own messages alone
  listens: { hasMarks: false, hasOpenRooms: false, rights: ({ outsideId }) => [`${READS_CHANNEL}@${outsideId.split('/')[0]!}`] },
  // a new secret is made at Microsoft Entra, and an administrator allows the app in the admin center. A team agrees in Teams itself, which has no address for that
  appPage: ({ settings, state, word }, at) =>
    at !== undefined || state !== 'login' ? null : word === 'BotDisabledByAdmin' ? ADMIN_CENTER : `https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Credentials/appId/${String(settings.appId)}`,
  open({ settings, credential }: OpenProgram, deps: KindDeps): Channel {
    const { appId, tenantId } = settings as unknown as TeamsProgram
    return botOf({ appId, tenant: tenantId }, credential, deps)
  },
}
