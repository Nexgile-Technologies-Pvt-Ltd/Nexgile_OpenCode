/** The port of the Console's development server. Installed, the Runtime serves the built files on its own port. */
export const DEV_PORT = 5182

/**
 * What the development server leaves to the Runtime: addresses that begin with one of these. No file below `src` may begin so, because that
 * server gives each of them under its own path (`/api/client.ts`). The page `/connect` always has something behind its name, so `connections/` is no file of it.
 * `/assets/` holds the built files: the page on which people without an account talk (`/talk/…`) comes from the Runtime, and asks for them there.
 */
export const OF_THE_RUNTIME = ['/a2a/', '/api/v1', '/assets/', '/channel-link', '/connect?', '/connect/', '/health', '/sign-in', '/sign-out', '/talk/']
