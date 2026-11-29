
/** The variables a web build reads (`envPrefix: 'NEXGILE_WEB_PUBLIC_'`, vite.config.ts). */
interface ImportMetaEnv {
  /** Crash reports go to this Sentry DSN; unset, nothing is sent (host/crash.ts). */
  readonly NEXGILE_WEB_PUBLIC_SENTRY_DSN?: string
  /** The build's commit, set by OPS-03; `dev` when unset. */
  readonly NEXGILE_WEB_PUBLIC_RELEASE?: string
}

