/** The sign-in to MCP servers: who signs in, how this program is known there, and what comes back. */
export { issuerProblem } from './answer.ts'
export { challengeOf, scopesOf, type Challenge } from './challenge.ts'
export { assertionFor, CLIENT_NAME, clientByDocument, clientDocument, clientInOf, programKey, programKeysOf, programSigner, register, signInSettings, waysToBeKnown, type ClientIn, type KnownClient, type ProgramKey, type SignInFor } from './client.ts'
export { findSignIn, hostOf, isFor, scopeFor, type SignInService } from './discover.ts'
