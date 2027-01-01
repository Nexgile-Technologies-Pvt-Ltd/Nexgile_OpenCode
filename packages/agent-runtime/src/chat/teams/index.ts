/** Agents in Microsoft Teams (CHN-2). docs/agents/teams-channel.md is the page. */
export { TeamsChannel, type TeamsBot } from './teams.ts'
export { placeOfRoom, placeUnder, READS_CHANNEL, READS_FILES, TEAMS_ACTION, TeamsWorkChannel } from './work.ts'
export { CERTIFICATE_PROBLEMS, readCertificate } from './certificate.ts'
export { directoryIdOf } from './proof.ts'
export { appFile, type AppFile, appZip, rightsForFiles, SCHEMAS, VERSION, versionAt } from './app-file.ts'
export type { TeamsDeps, TeamsSettings } from './service.ts'
