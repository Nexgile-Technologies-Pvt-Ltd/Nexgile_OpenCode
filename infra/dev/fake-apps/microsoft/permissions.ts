/**
 * The permissions of Microsoft Graph that the made-up Microsoft knows (BAS-3, #1982), as
 * https://learn.microsoft.com/en-us/graph/permissions-reference lists them: whether an app gets one in the name of a person, in its
 * own name, or both, and whether an administrator has to agree to the one of a person. For an app in its own name one always has to.
 */
type Rights = 'person' | 'admin' | 'app' | 'person+app' | 'admin+app'

export const GRAPH_PERMISSIONS: Readonly<Record<string, Rights>> = {
  'User.Read': 'person',
  'User.ReadBasic.All': 'person+app',
  'User.Read.All': 'admin+app',
  'Directory.Read.All': 'admin+app',
  'MailboxSettings.Read': 'person+app',
  'Mail.ReadBasic': 'person+app',
  'Mail.ReadBasic.All': 'app',
  'Mail.Read': 'person+app',
  'Mail.ReadWrite': 'person+app',
  'Mail.Send': 'person+app',
  'Mail.Read.Shared': 'person',
  'Mail.ReadWrite.Shared': 'person',
  'Mail.Send.Shared': 'person',
  'Calendars.ReadBasic': 'person',
  'Calendars.ReadBasic.All': 'app',
  'Calendars.Read': 'person+app',
  'Calendars.ReadWrite': 'person+app',
  'Calendars.Read.Shared': 'person',
  'Calendars.ReadWrite.Shared': 'person',
  'Place.Read.All': 'admin+app',
  'Files.Read': 'person',
  'Files.ReadWrite': 'person',
  'Files.Read.All': 'person+app',
  'Files.ReadWrite.All': 'person+app',
  'Sites.Read.All': 'person+app',
  'Sites.ReadWrite.All': 'person+app',
  'Sites.Manage.All': 'person+app',
  'Sites.FullControl.All': 'admin+app',
  'Sites.Selected': 'person+app',
  'Tasks.Read': 'person',
  'Tasks.ReadWrite': 'person',
  'Tasks.Read.All': 'app',
  'Tasks.ReadWrite.All': 'app',
  'Group.Read.All': 'admin+app',
  'Group.ReadWrite.All': 'admin+app',
  'Team.ReadBasic.All': 'person+app',
  'Channel.ReadBasic.All': 'person+app',
  'ChannelMessage.Send': 'person',
  'ChannelMessage.Read.All': 'admin+app',
  'ChannelMessage.ReadWrite': 'admin',
  'ChannelSettings.Read.All': 'admin+app',
  'ChannelSettings.ReadWrite.All': 'admin+app',
  'TeamSettings.Read.All': 'admin+app',
  'TeamSettings.ReadWrite.All': 'admin+app',
  'Team.Create': 'person+app',
  'Channel.Create': 'admin+app',
  'Channel.Delete.All': 'admin+app',
  'TeamMember.Read.All': 'admin+app',
  'TeamMember.ReadWrite.All': 'admin+app',
  'ChannelMember.Read.All': 'admin+app',
  'ChannelMember.ReadWrite.All': 'admin+app',
  'Chat.ReadBasic': 'person',
  'Chat.ReadBasic.All': 'app',
  'Chat.Read.All': 'app',
  'Chat.ReadWrite.All': 'admin+app',
  'Chat.Read': 'person',
  'Chat.ReadWrite': 'person',
  'Chat.Create': 'person+app',
  'ChatMessage.Send': 'person',
  'ChatMember.Read': 'admin',
  'ChatMember.ReadWrite': 'admin',
  'ChatMember.Read.All': 'app',
  'ChatMember.ReadWrite.All': 'app',
  'OnlineMeetings.Read': 'person',
  'OnlineMeetings.ReadWrite': 'person',
  'OnlineMeetings.Read.All': 'app',
  'OnlineMeetings.ReadWrite.All': 'app',
  'OnlineMeetingTranscript.Read.All': 'admin+app',
}

/**
 * Those of SharePoint's own interface, which is another service with tokens of its own: https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins-modernize/understanding-rsc-for-msgraph-and-sharepoint-online
 * With `SharePoint:` in front, because some of them have the name of one of Graph.
 */
export const OF_SHAREPOINT = 'SharePoint:'
const SHAREPOINT_PERMISSIONS: Readonly<Record<string, Rights>> = {
  'SharePoint:AllSites.Read': 'person',
  'SharePoint:AllSites.Write': 'person',
  'SharePoint:AllSites.Manage': 'person',
  'SharePoint:AllSites.FullControl': 'admin',
  'SharePoint:Sites.Selected': 'app',
  'SharePoint:Sites.Manage.All': 'app',
  'SharePoint:Sites.FullControl.All': 'app',
}
const ALL: Readonly<Record<string, Rights>> = { ...GRAPH_PERMISSIONS, ...SHAREPOINT_PERMISSIONS }

/** The name as the reference writes it: the sign-in takes capitals and small letters alike. */
export const permissionNamed = (name: string): string | undefined => Object.keys(ALL).find(p => p.toLowerCase() === name.toLowerCase())
export const forPerson = (name: string): boolean => ALL[name] !== undefined && ALL[name] !== 'app'
export const forApp = (name: string): boolean => (ALL[name] ?? '').endsWith('app')
export const needsAdmin = (name: string): boolean => (ALL[name] ?? '').startsWith('admin')
