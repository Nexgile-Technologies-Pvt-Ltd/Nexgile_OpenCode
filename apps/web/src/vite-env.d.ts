
/** The variables a web build reads (`envPrefix: 'NEXGILE_WEB_PUBLIC_'`, vite.config.ts). */
interface ImportMetaEnv {
  /** Crash reports go to this Sentry DSN; unset, nothing is sent (host/crash.ts). */
  readonly NEXGILE_WEB_PUBLIC_SENTRY_DSN?: string
  /** The build's commit, set by OPS-03; `dev` when unset. */
  readonly NEXGILE_WEB_PUBLIC_RELEASE?: string
  /** The frames origin (WEB-13, `frames/`), e.g. `https://frames.<separate domain>`; http://127.0.0.1:5181 when unset. */
  readonly NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN?: string
  /**
   * The address below which previews have theirs (SHW-6), the same as platform-api's `PLATFORM_PREVIEWS_ADDRESS`: the app may show the editor of a
   * workspace in a frame (`build/security-headers.ts`). Unset, the editor opens in a tab of its own.
   */
  readonly NEXGILE_WEB_PUBLIC_PREVIEWS_ADDRESS?: string
  /** The Nexgile account server's own registration page (decision D4); `/sign-up` links to it when set (WEB-03). */
  readonly NEXGILE_WEB_PUBLIC_ACCOUNT_SIGNUP_URL?: string
  /** The Nexgile account server's profile page, where name and email change; `/account` links to it when set (WEB-03). */
  readonly NEXGILE_WEB_PUBLIC_ACCOUNT_URL?: string
  /** The public status page (OPS-04 step 9), set per environment by OPS-03; unset, the Help menu has no status item. */
  readonly NEXGILE_WEB_PUBLIC_STATUS_URL?: string
  /**
   * Where beta feedback goes (OPS-10 step 9), set per environment by OPS-03: an https address or a `mailto:` address.
   * The Help menu's "Send feedback" item shows only with it set and while the beta allow-list is on.
   */
  readonly NEXGILE_WEB_PUBLIC_FEEDBACK_URL?: string
  /**
   * The support mailbox (OPS-09 step 6), set per environment by OPS-03: one plain address. The Help menu's "Report a
   * problem" drafts an email to it, and is hidden while it is unset.
   */
  readonly NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL?: string
  /**
   * The local stack's model addresses the AI connection form accepts (WEB-06), exact `host:port` entries separated by
   * commas; set by `cloud:dev` only. A production build with it set fails (`build/guards.ts`).
   */
  readonly NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS?: string
}


/** The legal pages' texts, `src/legal/*.md`, and the notices, read and checked by build/legal-documents.ts (OPS-14). */
declare module 'virtual:nexgile-legal-documents' {
  const legal: import('./legal/documents').LegalModule
  export default legal
}

/** The guides for a customer's administrators, `docs/specs/connect-*.md`, read and checked by build/guides.ts (SRC-2). */
declare module 'virtual:nexgile-guides' {
  const guides: import('./guides/guides').GuidePages
  export default guides
}

/** The strings the build keeps out of the shell's locale chunk (build/locale-split.ts); empty in the development server. */
/** EVR-5: the texts of the other languages, in the parts of the English ones (build/languages.ts). */
declare module 'virtual:nexgile-locales' {
  const languages: Readonly<Record<string, Readonly<Record<string, () => Promise<{ default: Record<string, string> } | void>>>>>
  export default languages
}

/** EVR-5: how far each language is, for the page of the languages. */
declare module 'virtual:nexgile-locales-state' {
  const state: { stay: readonly string[]; languages: Readonly<Record<string, { texts: number; translated: number; changed: number; refused: number }>> }
  export default state
}

declare module 'virtual:nexgile-locale-en-app' {
  const messages: Record<string, string>
  export default messages
}
declare module 'virtual:nexgile-locale-en-specs' {
  const messages: Record<string, string>
  export default messages
}
declare module 'virtual:nexgile-locale-en-studio' {
  const messages: Record<string, string>
  export default messages
}
declare module 'virtual:nexgile-locale-en-settings' {
  const messages: Record<string, string>
  export default messages
}
declare module 'virtual:nexgile-locale-en-map' {
  const messages: Record<string, string>
  export default messages
}
declare module 'virtual:nexgile-locale-en-cowork' {
  const messages: Record<string, string>
  export default messages
}
