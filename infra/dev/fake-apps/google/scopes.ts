/**
 * The scopes that the made-up Google Workspace knows (BAS-3, #1982): those of Google's descriptions of its interfaces
 * (https://gmail.googleapis.com/$discovery/rest?version=v1 and the same for the others), read on 2026-12-28.
 */
const PREFIX = 'https://www.googleapis.com/auth/'
/** Everything of Gmail, deleting for good too. It is the only scope that does not begin like the others. */
export const ALL_MAIL = 'https://mail.google.com/'

const NAMES = `
gmail.addons.current.action.compose gmail.addons.current.message.action gmail.addons.current.message.metadata gmail.addons.current.message.readonly gmail.compose gmail.drafts gmail.drafts.create gmail.drafts.readonly
gmail.insert gmail.labels gmail.labels.create gmail.labels.readonly gmail.messages gmail.messages.delete gmail.messages.modify gmail.messages.readonly gmail.metadata gmail.modify gmail.readonly gmail.send gmail.send.self
gmail.settings.basic gmail.settings.filters gmail.settings.filters.readonly gmail.settings.sharing
calendar calendar.acls calendar.acls.readonly calendar.app.created calendar.calendarlist calendar.calendarlist.readonly calendar.calendars calendar.calendars.readonly calendar.events calendar.events.freebusy calendar.events.owned
calendar.events.owned.readonly calendar.events.public.readonly calendar.events.readonly calendar.freebusy calendar.readonly calendar.settings calendar.settings.readonly
drive drive.appdata drive.apps.readonly drive.file drive.meet.readonly drive.metadata drive.metadata.readonly drive.photos.readonly drive.readonly drive.scripts
spreadsheets spreadsheets.readonly documents documents.readonly presentations presentations.readonly tasks tasks.readonly
contacts contacts.other.readonly contacts.readonly directory.readonly user.addresses.read user.birthday.read user.emails.read user.gender.read user.organization.read user.phonenumbers.read userinfo.email userinfo.profile
pubsub cloud-platform
youtube youtube.channel-memberships.creator youtube.force-ssl youtube.readonly youtube.upload youtubepartner youtubepartner-channel-audit yt-analytics.readonly yt-analytics-monetary.readonly`.trim().split(/\s+/)

/** `gmail.send` or the whole address of the scope: the whole address, or null when Google does not know it. */
export function scopeNamed(text: string): string | null {
  if (text === ALL_MAIL || text === 'openid') return text
  // Two short names of the sign-in itself
  if (text === 'email' || text === 'profile') return `${PREFIX}userinfo.${text}`
  const name = text.startsWith(PREFIX) ? text.slice(PREFIX.length).replace(/\/$/, '') : ''
  return NAMES.includes(name) ? PREFIX + name : null
}
/** For the routes and the commands, which name a scope without its beginning. */
export const scope = (name: string): string => {
  const found = scopeNamed(name) ?? scopeNamed(PREFIX + name)
  if (found === null) throw new Error(`no scope of Google: ${name}`)
  return found
}
export const scopesOf = (...names: string[]): readonly string[] => names.map(scope)
/** Everything that a person of a company can agree to. The keys of a whole company are not theirs to give. */
export const ALL_SCOPES: readonly string[] = ['openid', ALL_MAIL, ...NAMES.filter((name) => !['pubsub', 'cloud-platform'].includes(name)).map((name) => PREFIX + name)]
