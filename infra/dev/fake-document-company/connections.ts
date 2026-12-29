/** What a program that connects to the made-up document systems has to know of them (`../fake-document-company.ts`). Nothing here opens anything but them. */

/** The app of the Runtime at Microsoft: it reads the sites that somebody has given it, and who may open what is there. */
export const COMPANY_APP = { clientId: '7c1d5f0e-0000-4000-a000-0000000000cc', name: 'Nexgile Runtime' } as const

/** The names that lead here through the proxy. */
export const COMPANY_HOSTS = [
  'login.microsoftonline.com', 'graph.microsoft.com', 'fabrikam.sharepoint.com', 'oauth2.googleapis.com', 'www.googleapis.com', 'admin.googleapis.com',
  'fabrikam.atlassian.net', 'api.atlassian.com', 'api.media.atlassian.com', 'api.notion.com',
] as const
/**
 * The chat programs of `../fake-apps.ts` that the same proxy leads to when it knows where they are (`--chats`), so that a bot which somebody sets up on the page Channels goes its
 * real way too. Their sign-in stands at `login.microsoftonline.com`, beside that of the documents: the tenant in the address says whose it is.
 */
export const CHAT_SERVICES = ['teams', 'slack', 'telegram'] as const
export const CHAT_HOSTS = [
  'smba.trafficmanager.net', 'login.botframework.com', 'fabrikam-my.sharepoint.com', 'slack.com', 'files.slack.com', 'hooks.slack.com', 'fabrikam.slack.com', 'wss-primary.slack.com', 'api.telegram.org',
] as const
/** The connections of an area to what is here: their settings, and the file in the folder with what each one signs in with. */
export const COMPANY_CONNECTIONS = {
  'company-sharepoint': { settings: { system: 'sharepoint', tenant: '5dc8a8f7-5e45-4c47-ab76-5d4b01ea3e2e', client_id: COMPANY_APP.clientId, sites: ['https://fabrikam.sharepoint.com/sites/it-service'], sign_in: 'certificate' }, file: 'sharepoint.pem' },
  'company-drive': { settings: { system: 'google_drive', sign_in: 'key' }, file: 'google.json' },
  'company-wiki': { settings: { system: 'confluence', url: 'https://fabrikam.atlassian.net', sign_in: 'token' }, file: 'confluence.token' },
  'company-notes': { settings: { system: 'notion', sign_in: 'token' }, file: 'notion.token' },
} as const
export type CompanyConnection = keyof typeof COMPANY_CONNECTIONS
