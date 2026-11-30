
/** The variables a web build reads (`envPrefix: 'NEXGILE_WEB_PUBLIC_'`, vite.config.ts). */
interface ImportMetaEnv {
  /** Crash reports go to this Sentry DSN; unset, nothing is sent (host/crash.ts). */
  readonly NEXGILE_WEB_PUBLIC_SENTRY_DSN?: string
  /** The build's commit, set by OPS-03; `dev` when unset. */
  readonly NEXGILE_WEB_PUBLIC_RELEASE?: string
  /** The frames origin (WEB-13, `frames/`), e.g. `https://frames.<separate domain>`; http://127.0.0.1:5181 when unset. */
  readonly NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN?: string
}

