/**
 * The whole table of the platform's routes, for a call of one that is in no part (`platform.ts`). In a file of its own: it brings some 300
 * files, and their names, which the browser fetches together, would else stand in what every page loads first (about 3 KB, which the budget of `docs/quality.md` does not count).
 */
export const allRoutes = async () => (await import('@nexgile/platform-client/routes')).ROUTES
