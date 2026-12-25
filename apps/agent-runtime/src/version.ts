import manifest from '../package.json'

/** The version of this program. An image says which one it holds. */
export const VERSION: string = process.env.NEXGILE_AGENTS_VERSION || manifest.version
