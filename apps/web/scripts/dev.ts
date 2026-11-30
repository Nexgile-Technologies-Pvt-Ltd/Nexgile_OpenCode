/**
 * `bun run --cwd apps/web dev` (WEB-13): the web app's Vite server and the frames origin's dev server
 * (`frames/dev-server.ts`), as two children with one set of addresses. When either stops, so does
 * the other, with its exit code; Ctrl+C stops both.
 *
 *   NEXGILE_WEB_PORT                   5180    the web app (vite.config.ts)
 *   NEXGILE_WEB_HOST                           the address it listens on (Vite's `localhost` when unset)
 *   NEXGILE_FRAMES_PORT                5181    the frames origin, http://127.0.0.1:<port>
 *   NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN           replaces that origin (the bundle reads it too)
 *   NEXGILE_FRAMES_APP_ORIGINS                 the app origins frames accept, by default
 *                                              http://localhost:<web port> and http://127.0.0.1:<web port>
 *
 * Arguments go to Vite.
 */
import { join } from 'node:path'

export function devEnvironment(env: Record<string, string | undefined>): Record<string, string> {
  const webPort = env.NEXGILE_WEB_PORT || '5180'
  const framesPort = env.NEXGILE_FRAMES_PORT || '5181'
  return {
    NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: env.NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN || `http://127.0.0.1:${framesPort}`,
    NEXGILE_FRAMES_APP_ORIGINS: env.NEXGILE_FRAMES_APP_ORIGINS || `http://localhost:${webPort},http://127.0.0.1:${webPort}`,
  }
}

if (import.meta.main) {
  const cwd = join(import.meta.dir, '..')
  const env = { ...process.env, ...devEnvironment(process.env) }
  const children = [
    // As the script was before (`vite`): the installed bin, run the way `bun run` runs it
    Bun.spawn([process.execPath, 'run', 'vite', ...process.argv.slice(2)], { cwd, env, stdio: ['inherit', 'inherit', 'inherit'] }),
    Bun.spawn([process.execPath, 'run', 'frames/dev-server.ts'], { cwd, env, stdio: ['inherit', 'inherit', 'inherit'] }),
  ]
  let stopping = false
  const stopAll = (signal: NodeJS.Signals = 'SIGTERM') => {
    stopping = true
    for (const child of children) if (child.exitCode === null) child.kill(signal)
  }
  process.on('SIGINT', () => stopAll('SIGINT'))
  process.on('SIGTERM', () => stopAll('SIGTERM'))
  const first = await Promise.race(children.map(child => child.exited))
  if (!stopping) stopAll()
  await Promise.all(children.map(child => child.exited))
  process.exit(first)
}
