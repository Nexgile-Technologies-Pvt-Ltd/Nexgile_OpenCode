/**
 * What the IT service has around its agent in the walk of "Studio without gaps" (FIN-1, #2087): the guides in a made-up SharePoint, a help site, and a made-up Teams. The Runtime reaches
 * Microsoft under its real names, through the proxy of `../dev/fake-document-company.ts`, so nothing here needs an account, and nothing leaves this machine.
 *
 * The area has the service desk and an account at SharePoint, as an administrator has written them into the settings. Everything else is made on the pages: the knowledge base and its
 * sources, the release, who answers for the agent, and the bot in Teams.
 */
import { join } from 'node:path'
import { DEV_REAL_AREA, DOCUMENTS_FOLDER, PAGE_READERS_FOLDER } from '../../scripts/agents-dev.ts'
import { pressIn, type Shown, shownIn } from '../../apps/agent-runtime/src/__tests__/cards-there.ts'
import { DEV_ENTRA, startFakeApps } from '../dev/fake-apps.ts'
import { CHAT_SERVICES } from '../dev/fake-document-company/connections.ts'
import { startDocumentCompany } from '../dev/fake-document-company.ts'
import { readsHere, startPageReaders } from '../dev/fake-page-readers.ts'
import { startFakeWebsite } from '../dev/fake-website.ts'

/** The names of the people in Teams, as `infra/dev/fake-apps/people.ts` has them: `mia`, `olivia` and the others. */
export interface HelpDesk {
  ports: { apps: number; documents: number; pageReaders: number; website: number }
  /** The switches of the area. */
  features: readonly string[]
  /** What somebody types into the page Channels. */
  bot: { appId: string; tenant: string; secret: string }
  website: string
  /** `{ path, content }`, or with `grants` who may open it: somebody changes a guide in SharePoint. */
  guide(input: Record<string, unknown>): Promise<unknown>
  /** What the administrator writes at Microsoft: where the bot listens. */
  nameTheBot(runtime: string): Promise<void>
  /** Mia writes to the bot in Teams. */
  say(person: string, text: string): Promise<unknown>
  /** What the bot has said to them, and the addresses that its buttons open. */
  shown(person: string): Array<Shown & { links: string[] }>
  press(person: string, id: string, button: string, fields?: Record<string, string>): Promise<unknown>
  /** Nobody answers at Microsoft Teams any more, or somebody does again. */
  teams(isThere: boolean): Promise<void>
  close(): Promise<void>
}

/** `folder`: where the settings of the Runtime stand. The certificates that it trusts go there. */
export async function openHelpDesk(folder: string): Promise<HelpDesk> {
  const apps = await startFakeApps({ port: 0, ownNames: CHAT_SERVICES })
  const documents = await startDocumentCompany({ folder: join(folder, DOCUMENTS_FOLDER), chats: apps.url })
  // the switch "files" has the services that read scans with it, so no page of a guide goes to a real one
  const pages = await startPageReaders({ folder: join(folder, PAGE_READERS_FOLDER), reads: readsHere(null) })
  const website = startFakeWebsite()
  return {
    ports: { apps: apps.port, documents: Number(new URL(documents.url).port), pageReaders: Number(new URL(pages.url).port), website: website.port },
    features: ['chat', 'channels', 'knowledge', 'files', 'connections', 'settings'],
    bot: { appId: DEV_ENTRA.bot.clientId, tenant: DEV_ENTRA.tenantId, secret: DEV_ENTRA.bot.clientSecret },
    website: website.origin,
    async guide(input) {
      const answer = await fetch(`${documents.url}/_dev/file`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ site: '/sites/it-service', library: 'Documents', ...input }) })
      if (!answer.ok) throw new Error(await answer.text())
      return answer.json()
    },
    nameTheBot: (runtime) => apps.do('teams', 'bot', { messaging_endpoint: `${runtime}/api/v1/channels/teams/${DEV_REAL_AREA}` }),
    say: (person, text) => apps.do('teams', 'say', { person, text }),
    shown(person) {
      const messages = (apps.state('teams').conversations as Array<{ person: string | null; messages: Array<{ id: string; attachments?: unknown }> }>).find((one) => one.person === person)?.messages ?? []
      const linksOf = (id: string): string[] => [...JSON.stringify(messages.find((one) => one.id === id)?.attachments ?? []).matchAll(/"type":"Action\.OpenUrl"[^{}]*?"url":"([^"]+)"/g)].map(([, url]) => url!)
      return shownIn(apps, 'teams', person).map((one) => ({ ...one, links: linksOf(one.id) }))
    },
    press: (person, id, button, fields) => pressIn(apps, 'teams', person, { id }, button, fields),
    teams: (isThere) => (isThere ? apps.resume() : apps.pause()),
    async close() {
      await Promise.all([apps.stop(), documents.close(), pages.close(), website.stop()])
    },
  }
}
