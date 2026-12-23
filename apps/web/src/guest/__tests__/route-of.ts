import { matchShellRoute } from '../../shell/router'

/** The name of the shell's route at `path`, without its query. */
export const shellRouteOf = (path: string): string => matchShellRoute(path.replace(/\?.*$/, '')).name
