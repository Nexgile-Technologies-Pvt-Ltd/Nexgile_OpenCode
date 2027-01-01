# E0. Independence from upstream, release and privacy

Test scenarios for issues #1 to #8. See [README.md](README.md) for how to run them and what each result means.

## #1 [E0-1] Own auto-update feed and version manifest

**Audit result:** 🔧 Fixed. Check Now while offline said "You're up to date", and a download that failed its checksum showed nothing. Now both show an error; new e2e covers both.

**Acceptance criteria**

- `publish.url` in `apps/electron/electron-builder.yml` (line 76, currently `https://thecraftagents.com/electron/latest`) points at a Nexgile-owned update feed.
- `packages/shared/src/version/manifest.ts` fetches the version manifest from Nexgile, not from `thecraftagents.com`.
- `apps/electron/src/main/auto-update.ts` and the installer scripts `scripts/install-app.sh` and `scripts/install-app.ps1` no longer reference `thecraftagents.com`.
- Auto-update downloads and installs a Nexgile-published release on macOS, Windows and Linux.
- Settings "Check Now" (Check for Updates) finds a newer Nexgile release and installs it (KR-05).
- A user can downgrade to an earlier Nexgile release (KR-05 lists downgrade as part of the Kiro feature).
- A network capture during an update check shows no request to `thecraftagents.com`.
- Every checklist row listed above (KR-05) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 1.1 | Settings > Check Now with a newer release on the Nexgile feed | Finds it, downloads it and installs it on restart; the new version starts | e2e updates › Check Now finds a newer Nexgile release… |
| 1.2 | Downgrade: pick an earlier release in Settings | Earlier release installs; the launch check does not update straight back (held) | e2e updates › installs an earlier Nexgile release… / a held release is not downloaded on launch… |
| 1.3 | Corner: update server unreachable (offline) when the user presses Check Now | A readable error in Settings, no crash, the app keeps working and a later check still works | FIXED this audit: NEW e2e updates › an unreachable release server is an error, not "up to date" |
| 1.4 | Corner: the downloaded file does not match the checksum in the feed | The update is refused, nothing is installed, the running version stays | FIXED this audit: NEW e2e updates › a download that fails its checksum is never installed |
| 1.5 | Corner: version list is missing, malformed or has duplicates | Invalid entries dropped, an unavailable list is reported (never an empty success) | unit manifest.test.ts |
| 1.6 | Corner: every request during an update check goes to the Nexgile host | No request to thecraftagents.com | e2e updates (request log) + unit manifest › never upstream |
| 1.7 | Signed installers update on macOS and Windows | Installs over the signed build | Manual on macOS/Windows (not testable from Linux CI here) |

**End-to-end tests (real app)**

- Check Now finds a newer Nexgile release, downloads it and installs it on restart (KR-05) (`e2e/updates.e2e.ts`)
- installs an earlier Nexgile release from Settings and holds the newest one (KR-05 downgrade) (`e2e/updates.e2e.ts`)
- a held release is not downloaded on launch, but Check Now and newer releases still update (KR-05) (`e2e/updates.e2e.ts`)
- a download that fails its checksum is never installed, and an unreachable release server is an error, not "up to date" (KR-05) (`e2e/updates.e2e.ts`)
- updates itself in the package format it was installed with (`e2e/installed-package.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/version/__tests__/manifest.test.ts` (9 tests): point at the Nexgile release area, never upstream; follow NEXGILE_SITE_URL so tests and staging can use another host; orders by major, minor and patch numerically; sorts a prerelease before its release; accepts {versions:[...]}, sorts newest first and keeps date and notes; accepts a plain array of version strings; drops invalid and duplicate entries; reads /releases/versions.json from the Nexgile release area; reports an unavailable list instead of returning nothing
- `packages/shared/src/config/__tests__/update-hold.test.ts` (1 tests): stores, reads back and clears the held release in config.json
- `scripts/__tests__/install-app.test.ts` (3 tests): installs the newest release from the Nexgile feed and verifies its checksum; installs a given earlier version; stops on an unknown version without installing anything
- `apps/electron/src/main/__tests__/post-update-setup.isolated.ts` (2 tests): is not a post-update launch on a first launch or the same version; goes setting-up → done, broadcasts both and records the version

## #2 [E0-2] Own OAuth relay or loopback-only OAuth

**Audit result:** ✅ Pass (Linux). Production Slack sign-in needs code.nexgile.com deployed and the redirect URL added (Sweety TODO).

**Acceptance criteria**

- Every OAuth flow that goes through `packages/shared/src/auth/oauth-relay.ts` (`OAUTH_RELAY_CALLBACK_URL`, `wrapPreparedOAuthFlowForRelay`, used by `packages/shared/src/sources/credential-manager.ts`) completes through a Nexgile-hosted relay or a loopback redirect instead of `https://thecraftagents.com/auth/callback`.
- Slack OAuth (`packages/shared/src/auth/slack-oauth.ts`) works with the new callback, including the legacy Slack relay `SLACK_LEGACY_RELAY_CALLBACK_URL` (`https://thecraftagents.com/auth/slack/callback`, line 40). The comment at `credential-manager.ts:454` that requires the upstream callback to be registered in the Slack app is updated.
- The redirect-URI note in `.env.example` (line 16) names the new callback.
- A network capture of every source sign-in shows no request to `thecraftagents.com`.
- Source connections that were authorized before the change keep working or ask the user to reconnect, with no silent failure.
- Verified in the desktop app on macOS, Windows and Linux.
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 2.1 | Sign in to an MCP source with OAuth | Provider redirects straight to http://localhost:<port>/callback; token exchanged; no hosted relay | e2e oauth |
| 2.2 | Slack sign-in (needs HTTPS) | Goes through https://code.nexgile.com/auth/callback?port=<n> and back to the loopback server | unit oauth-relay › forwards ?port= requests… |
| 2.3 | Corner: relay asked to forward to a privileged/odd port or a non-loopback http target | Refused | unit oauth-relay › rejects ports outside the unprivileged range… / refuses insecure or malformed targets |
| 2.4 | Corner: tampered or malformed relay state | Rejected, flow fails with an error instead of continuing | unit oauth-relay › rejects malformed relay state |
| 2.5 | Corner: sources authorized before the change | Keep working with stored tokens; an expired one asks to reconnect | unit credential-manager-expiry / token-refresh-manager |
| 2.6 | Slack app registered with the Nexgile redirect URL in production | Real Slack sign-in works | Manual: needs code.nexgile.com deployed and the Slack app redirect URL added (Sweety TODO) |

**End-to-end tests (real app)**

- MCP source sign-in redirects straight to the loopback callback, with no hosted relay (`e2e/oauth.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/auth/__tests__/oauth-relay.test.ts` (10 tests): round-trips the relay callback target and inner state; rejects malformed relay state; keeps the inner flow state but rewrites auth URL state and redirect_uri; is the Nexgile relay page, never the upstream Craft relay; follows NEXGILE_OAUTH_RELAY_URL; recognises the desktop callback server; forwards ?port= requests to the desktop callback server with every other parameter; rejects ports outside the unprivileged range or that are not plain numbers; unwraps a state envelope to its return target with the inner state; refuses insecure or malformed targets and unknown requests
- `packages/shared/src/sources/__tests__/oauth-relay.test.ts` (7 tests): non-loopback (self-hosted server) Google flows use the Nexgile relay page; desktop Google flows redirect straight to the loopback callback, with no relay; desktop MCP flows register and use the loopback callback; non-loopback MCP flows use the Nexgile relay page; skips the relay for MCP sources with oauthRelay: false; passes mcp.scopes through to the authorization URL; uses the Nexgile relay, never the upstream Craft relay
- `packages/shared/src/sources/__tests__/slack-oauth-relay.isolated.ts` (7 tests): accepts the desktop callback server target; rejects targets the legacy relay cannot serve; builds the registered relay redirect for a port; desktop flows use the Nexgile relay page ?port= mode and no relay envelope; desktop flows started with a callback port behave the same way; non-loopback (self-hosted server) flows use the relay envelope; desktop flows redirect straight to the loopback callback (no relay)
- `packages/shared/src/auth/__tests__/oauth-callback-url.test.ts` (3 tests): uses callbackUrl when provided; falls back to callbackPort when callbackUrl not provided; callbackUrl takes precedence over callbackPort
- `packages/session-tools-core/src/handlers/source-oauth.test.ts` (5 tests): ${name}: a valid token needs no sign-in; ${name}: an expired token that refreshes needs no sign-in card; ${name}: a failed refresh asks the user to sign in; ${name}: a source that needs auth skips the refresh and asks to sign in; MCP: still refreshes before asking to sign in
- `scripts/__tests__/build-nexgile-site.test.ts` (3 tests): publishes a docs page (and heading anchor) for every in-app doc link; publishes an OAuth relay page whose script forwards to the desktop callback; publishes the command-line installers, which read the Nexgile release feed

## #3 [E0-3] Point docs links and agent system prompt at Nexgile docs

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- The agent system prompt (`packages/shared/src/prompts/system.ts` lines 788 and 944, which point at `https://thecraftagents.com/docs`) points at Nexgile documentation.
- The Help menu (`apps/electron/src/main/menu.ts`, `packages/app-ui/src/shared/menu-schema.ts:302`) and `TopBar.tsx` open Nexgile docs.
- Every link built by `packages/shared/src/docs/doc-links.ts` and every source guide referenced by `packages/shared/src/docs/source-guides.ts` resolves to a page that exists on the Nexgile docs site.
- The prompt text in `packages/app-ui/src/renderer/components/ui/EditPopover.tsx:370` that tells the agent to read the upstream docs points at Nexgile docs.
- `git grep thecraftagents.com/docs` returns no user-visible or agent-visible string outside release notes.
- Verified in the desktop app on macOS, Windows and Linux.
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 3.1 | Help menu, top bar help and doc links | Open the bundled Nexgile docs in the app, never the upstream site | e2e docs |
| 3.2 | Agent system prompt docs pointer | Points at the bundled docs folder, not thecraftagents.com/docs | unit system.test.ts |
| 3.3 | Corner: every doc link and source guide target exists | Each link resolves to a bundled page | unit doc-links.test.ts |
| 3.4 | Corner: `git grep thecraftagents.com/docs` | No user- or agent-visible hit outside release notes | Audit grep (README "Static checks") |

**End-to-end tests (real app)**

- Help menus and doc links open the bundled Nexgile docs in-app, not the upstream site (`e2e/docs.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/docs/__tests__/doc-links.test.ts` (7 tests): point at the Nexgile docs site; every feature resolves to a bundled page and, when given, an existing heading; every relative link between bundled docs points at an existing page and heading; maps doc URLs back to the bundled page and anchor; ignores other URLs and anything that could leave the docs folder; follows NEXGILE_DOCS_URL when the docs are hosted elsewhere; bundled docs, the system prompt and UI strings do not point at the upstream docs
- `packages/shared/src/prompts/__tests__/system.test.ts` (39 tests): keeps the default static prompt below the budget; limits subagents only where the Agent tool exists (Claude); treats date/time as current now without overriding explicit dated content; distinguishes Explore plan-gating from Ask/Execute execution; always lists Guarded mode (the prompt is snapshotted per session) and keeps Execute prompt-free; includes required MCP metadata guidance in the mini-agent prompt; keeps automations defined as a first-class feature area; defangs working-directory values inside prompt context blocks; lists the session's extra folders (multi-root, E2-10), defanged; uses backend-neutral debug log querying guidance (rg/grep via Bash); does not mention Grep in call_llm tool-dependency guidance; points at the MCP resource and prompt tools for existing sources on every backend; includes the Git Conventions block when the arg is explicitly true; omits the Git Conventions block when the arg is explicitly false; falls back to getCoAuthorPreference() when the arg is omitted (#576); falls back to getCoAuthorPreference() === true when the arg is omitted and the user has not opted out; drops the legacy <project_working_directory> line; always renders the memory path; assets path is always present; renders an asset manifest when assets are present; points memory writes at the append-only tool, never at rewriting the file; lists saved project URLs with title and note, and tells the agent to fetch on demand; omits the URL block when the project has no saved URLs; defangs a closing tag smuggled into a saved URL title; omits the manifest entirely when there are no assets; emits the <project_memory> wrapper only when memory content is present; defangs a closing block tag embedded in details so the block is not terminated early; defangs a closing tag in memory content (case- and whitespace-insensitive); defangs a closing block tag in an asset filename so a crafted upload cannot break out; strips control chars/newlines from an asset filename so it cannot forge extra manifest lines; defangs a block terminator embedded in a path or MIME type (defense-in-depth); leaves the default prompt unchanged when the profile is default; stays within the coding budget (preferences are stubbed out here); keeps the coding essentials; teaches the app features a coding session uses; gives the subagent guidance only to Claude, which has the Agent tool; shares those sections with the default prompt instead of copying them; drops the desktop-workflow sections whose tools the coding profile does not register; honors the co-author preference like the default prompt; still appends the user preferences (only the base prompt is swapped)

## #4 [E0-4] Replace upstream sharing with local export (HTML, PDF, Markdown)

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Session sharing no longer calls `${VIEWER_URL}/s/api`. `packages/server-core/src/sessions/SessionManager.ts` calls it in four places: share (line 5763), update share (5827), revoke share (5873) and revoke on session delete (6567).
- Page publishing in `packages/shared/src/pages/publisher.ts` no longer uploads to `thecraftagents.com/p/api`.
- The share menu (`packages/app-ui/src/renderer/components/app-shell/chat-header/ChatShareMenu.tsx`) offers local export to HTML, PDF and Markdown and writes the file to a location the user picks.
- An individual artifact (a Page) can be exported locally as HTML or PDF (CW-21).
- An exported HTML file opens offline in a standard browser.
- `VIEWER_URL` is removed from `packages/shared/src/branding.ts` or no longer used, and `apps/viewer` is dropped from the product as section 2 recommends.
- Every checklist row listed above (CW-21) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 4.1 | Export a chat as HTML, PDF and Markdown from the share menu | File written where the user picks; HTML opens offline | e2e export › exports a chat to HTML, PDF and Markdown… |
| 4.2 | Export a Page with its data | Offline HTML and PDF | e2e export › exports a Page with its data… |
| 4.3 | Corner: exported HTML is opened with the network off | Renders fully; CSP blocks any network request | e2e export (offline check) |
| 4.4 | Corner: user cancels the save dialog | Nothing written, no error toast | unit export.test.ts |
| 4.5 | Corner: nothing calls the upstream share or publish APIs | No /s/api or /p/api request | unit export.test.ts + desktop-only-scope.test.ts |

**End-to-end tests (real app)**

- exports a chat to HTML, PDF and Markdown, and the HTML opens offline (CW-21) (`e2e/export.e2e.ts`)
- exports a Page with its data to offline HTML and to PDF (CW-21) (`e2e/export.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/export/__tests__/export.test.ts` (9 tests): is a complete document that blocks all network access; shows raw HTML from chat text as text, but keeps tool-call blocks; keeps web links and drops script and remote image URLs; renders the chat with its title, speakers and tool calls; inlines the bridge stand-in and the data snapshot into the page head; gives static pages no scripts at all; wraps a fragment into a document; answers the page like the app does: init on ready, refused actions; makes a safe file name

## #5 [E0-5] Code signing, notarization and a release CI pipeline

**Audit result:** ✅ Pass (Linux) / 🖐 Manual. Pipeline tested; signing certificates and secrets are Sweety TODOs, so signed builds are not verifiable here.

**Acceptance criteria**

- macOS builds are signed with a Developer ID and notarized. Signing and notarization are commented out today ("disabled by default for local builds", `apps/electron/electron-builder.yml` around line 127).
- Windows installers are Authenticode-signed.
- A release CI workflow builds, signs and publishes the macOS, Windows and Linux artifacts to the Nexgile update feed (E0-1). Today `.github/workflows/` has only `validate.yml` and `validate-server.yml`.
- Every file referenced by a root `package.json` script either exists or the script entry is removed. A check of `package.json` on `f9cb588` found these referenced paths missing (the report counts 13): `apps/marketing/vite.config.ts`, `scripts/build.ts`, `scripts/check-raw-sends.sh`, `scripts/check-task-tool-checks.sh`, `scripts/check-version.ts`, `scripts/copy-assets.ts`, `scripts/electron-dev.sh`, `scripts/fresh-start.ts`, `scripts/lint-i18n-staged.sh`, `scripts/lint-i18n-strings.sh`, `scripts/oss-sync.ts`, `scripts/release.ts`, `scripts/sync-secrets.sh`, `scripts/tail-electron-logs.sh`, `scripts/typecheck-staged.sh`.
- A signed and notarized macOS build opens without the Gatekeeper "unidentified developer" block, and the Windows installer shows Nexgile as the verified publisher.
- Every checklist row listed above (CW-02) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 5.1 | Release pipeline output is installable by the app | The app installs a release produced by the pipeline | e2e release-pipeline |
| 5.2 | Every package.json script points at an existing file | No missing script targets | unit package-scripts.test.ts |
| 5.3 | Corner: pipeline run without signing secrets | Builds unsigned artifacts and says signing was skipped (never fails silently) | unit release-pipeline.test.ts |
| 5.4 | macOS notarized build opens without Gatekeeper block; Windows shows Nexgile as publisher | Signed and verified | Manual: needs Apple/Windows signing credentials (Sweety TODO) |

**End-to-end tests (real app)**

- the app installs a release published by the release pipeline (issue #5) (`e2e/release-pipeline.e2e.ts`)

**Unit and integration tests**

- `scripts/__tests__/release-pipeline.test.ts` (22 tests): reads the architecture from artifact names; merges the two macOS feeds with zips first and refuses conflicting builds; prepares one release folder from all four builds; refuses mismatched versions, missing or corrupt files, and missing platforms; keeps versions.json newest first without duplicates; lays out releases/<version>/, releases/latest/ and versions.json like the app expects; does not move latest/ for an older hotfix, and refuses to publish a version twice; publishes beta releases to releases/beta/ only, and stable releases to both channels (issue #79); picks the channel from the version unless --channel is given; uploads the site folder but never lets it overwrite releases/; checks a live site serves exactly what was published; needs the upload settings for a real publish; parses the publish command line; leaves local macOS builds unsigned and never picks a keychain identity; signs and notarizes macOS release builds; configures Azure Trusted Signing, a .pfx, or a store certificate on Windows; accepts a notarized Developer ID app and explains what is wrong otherwise; requires a valid, timestamped Authenticode signature from the Nexgile publisher; checks every package carries the app version and the tag matches; bumps the version in every package without reformatting; builds for the host platform only; is consistent across packages
- `scripts/__tests__/package-scripts.test.ts` (3 tests): ${dir === '.' ? 'root' : dir}: every referenced file exists; finds files after cd, with bun run, and ignores flags and globs; has the release scripts the release workflow uses
- `scripts/__tests__/electron-builder-config.test.ts` (4 tests): ${platform}: the platform files list does not make electron-builder package the whole source tree; names installers the way the feed, the install scripts and docs expect; signs macOS with the hardened runtime and keeps signing settings out of the file; publishes to the Nexgile update feed

## #6 [E0-6] Separate namespaces from upstream with a migration

**Audit result:** ✅ Pass + new test. New e2e: upgrade from ~/.craft-agent in the real app (setup, chats, saved key kept; old folder untouched; copied once).

**Acceptance criteria**

- The app stores its data in a Nexgile-owned config directory instead of `~/.craft-agent` (the backlog uses `~/.nexgile/` for global steering in E6-1).
- The `nexgilecode://` URL scheme is registered on macOS, Windows and Linux and handles every deep link that `craftagents://` handles today.
- Environment variables use a Nexgile prefix instead of `CRAFT_*`.
- Workspace packages use a Nexgile scope instead of `@craft-agent/*`, and `typecheck:all` and the test suite still pass.
- On first launch after upgrade, a migration moves existing data (workspaces, sessions, sources, credentials, skills, automations, projects) from `~/.craft-agent` to the new directory with no data loss. Tested on all three operating systems.
- Verified in the desktop app on macOS, Windows and Linux.
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 6.1 | Fresh install | Data goes to ~/.nexgile; env vars use NEXGILE_*; links use nexgilecode:// | e2e onboarding + unit paths.test.ts |
| 6.2 | Upgrade from a build that kept data in ~/.craft-agent (real app) | First launch copies workspaces, chats, sources, credentials and settings; the old chat is listed and the model still answers; ~/.craft-agent is left untouched | NEW e2e legacy-migration › upgrading from ~/.craft-agent keeps setup, chats and the saved key, once |
| 6.3 | Corner: second launch after migration | Runs once; later edits are not overwritten by a new copy | unit legacy-config-migration › runs only once |
| 6.4 | Corner: ~/.nexgile already in use | Never overwritten | unit legacy-config-migration › never overwrites a new directory that is already in use |
| 6.5 | Corner: NEXGILE_CONFIG_DIR points elsewhere | No copy | unit legacy-config-migration › skips when the config dir is overridden |
| 6.6 | Corner: paths with regex characters, Windows-escaped paths, $CRAFT_* automation variables | Rewritten correctly | unit legacy-config-migration (path rewriting tests) |
| 6.7 | Corner: upstream craftagents:// links | Not handled by Nexgile Code | unit deep-link-scheme › does not handle the upstream craftagents:// scheme |
| 6.8 | Upgrade on macOS and Windows | Same as Linux | Manual on macOS/Windows (not testable from Linux CI here) |

**End-to-end tests (real app)**

- shows the welcome screen and keeps all app state in the configured folder (`e2e/onboarding.e2e.ts`)
- "Setup later" opens the default workspace, and it stays open after a restart (`e2e/onboarding.e2e.ts`)
- upgrading from ~/.craft-agent keeps setup, chats and the saved key, once (#6) (`e2e/legacy-migration.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/config/__tests__/legacy-config-migration.test.ts` (14 tests): rewrites absolute and home-relative paths; leaves similarly named directories alone; rewrites JSON-escaped Windows paths; handles home directories containing regex characters; rewrites $VAR, ${VAR} and %VAR% references; does not touch bare words; copies every data category, rewrites paths, and leaves the legacy dir untouched; runs only once; skips when there is no legacy directory; skips when the config dir is overridden; never overwrites a new directory that is already in use; merges into a pre-created new directory without overwriting its files; skips when the new directory is the legacy directory (symlinked); workspaces, sessions and credentials written under ~/.craft-agent are readable from ~/.nexgile
- `apps/electron/src/main/__tests__/legacy-user-data-migration.test.ts` (4 tests): copies browser partitions, local storage and logs but not caches or locks; never overwrites files already in the new directory and runs once; skips when there is no legacy directory; skips when userData is still the legacy directory
- `apps/electron/src/main/__tests__/deep-link-scheme.test.ts` (7 tests): parses compound view routes; parses MCP install links (#69); parses action routes with and without a workspace; leaves OAuth callbacks to the auth handler; does not handle the upstream craftagents:// scheme; is declared for the installers (macOS Info.plist, Linux .desktop); is the runtime default registered with setAsDefaultProtocolClient
- `packages/shared/src/config/__tests__/paths.test.ts` (3 tests): defaults to ~/.nexgile; honors NEXGILE_CONFIG_DIR; CONFIG_DIR is the resolver evaluated against the real environment

## #7 [E0-7] Remove out-of-scope surfaces from the desktop build

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- The "Connect to remote server" option is turned off in the desktop app (`packages/app-ui/src/renderer/components/workspace/AddWorkspaceStep_ConnectRemote.tsx`).
- The messaging gateway is removed or hidden behind a feature flag that is off by default: the `@craft-agent/messaging-gateway` dependency (`apps/electron/package.json:40`) and the `messaging-whatsapp-worker` extra resource (`apps/electron/electron-builder.yml` lines 119, 184, 211). The desktop app shows no Telegram, WhatsApp or Lark surface.
- `apps/webui` is removed from the product and from release builds.
- `apps/viewer` is removed (share is replaced by local export in E0-4).
- `apps/test-client` is not shipped. It may stay as an internal test tool (`--validate-server` in CI).
- `packages/server` and `Dockerfile.server` are not shipped.
- Verified in the desktop app on macOS, Windows and Linux.
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 7.1 | No remote-server, server-mode or messaging (Telegram, WhatsApp, Lark) surface in the app | None shown | e2e desktop-only › shows no remote-server… |
| 7.2 | Corner: an old config with a remote-server workspace and server-mode settings | Cleared on startup with a backup; active workspace fixed | e2e desktop-only › clears a remote-server workspace… |
| 7.3 | Corner: stored messaging tokens | Deleted; other credentials untouched | unit removed-surfaces.test.ts |
| 7.4 | Corner: code reintroduces remoteServer / isWebUI checks | Guard test fails | unit desktop-only-scope.test.ts |

**End-to-end tests (real app)**

- shows no remote-server, server-mode or messaging surface (`e2e/desktop-only.e2e.ts`)
- clears a remote-server workspace and old server-mode settings on startup (`e2e/desktop-only.e2e.ts`)

**Unit and integration tests**

- `scripts/__tests__/desktop-only-scope.test.ts` (8 tests): has no web UI, viewer, messaging packages or server Dockerfile; keeps the CLI and headless server private (internal test tools only); the desktop app does not depend on the messaging gateway, CLI or headless server; release packaging ships no messaging worker, CLI or headless server; has no root scripts that build or run the web UI, server releases or the WhatsApp worker; has no Messaging or Server pages in Settings; has no messaging, remote-connection or server-mode RPC channels; offers no "Connect to remote server" step when adding a workspace
- `apps/electron/src/main/__tests__/removed-surfaces.test.ts` (4 tests): removes remote-server workspaces, keeps a backup and fixes the active workspace; deletes stored messaging tokens and leaves other credentials alone; does nothing (and writes no backup) for a config without removed settings; appends to an existing backup instead of overwriting it

## #8 [E0-8] Own crash reporting with opt-in consent; privacy policy; rewrite README and NOTICE

**Audit result:** ✅ Pass (Linux) / 🖐 Manual. Needs the Nexgile Sentry DSN build secret for real crash reports (Sweety TODO).

**Acceptance criteria**

- Crash reports go to a Nexgile-owned Sentry DSN. Today Sentry is set up in `apps/electron/src/main/index.ts` (`Sentry.init` at line 21) from the `SENTRY_ELECTRON_INGEST_URL` env var.
- The app shows an opt-in consent prompt, and no crash report is sent unless the user opted in.
- A Nexgile privacy policy is published.
- `README.md` and `NOTICE` describe Nexgile Code and state that it is based on Craft Agents (Apache-2.0).
- Verified in the desktop app on macOS, Windows and Linux.
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 8.1 | First launch with a crash-report DSN in the build | Asks before sending; nothing sent until opt-in; choice remembered | e2e privacy |
| 8.2 | Change the choice in Settings > Privacy | Takes effect at once | e2e privacy › the Privacy section… |
| 8.3 | Corner: build without DSN | Never asks, cannot send | e2e privacy › a build without a DSN… |
| 8.4 | Corner: breadcrumbs from before the opt-in | Dropped | unit crash-reporting › keeps only breadcrumbs recorded after the opt-in |
| 8.5 | Real Sentry project receives reports | Report arrives | Manual: needs NEXGILE_SENTRY_DSN secret (Sweety TODO) |

**End-to-end tests (real app)**

- asks before sending crash reports, sends nothing until the user opts in, and remembers the choice (`e2e/privacy.e2e.ts`)
- the Privacy section in Settings shows and changes the crash report choice (`e2e/privacy.e2e.ts`)
- a build without a DSN never asks and cannot send (`e2e/privacy.e2e.ts`)

**Unit and integration tests**

- `apps/electron/src/main/__tests__/crash-reporting.test.ts` (8 tests): drops every envelope while consent is not granted, and sends once it is; uses the DSN baked into the build; has no DSN when the build has none (nothing can be sent); ignores a runtime DSN in packaged builds but accepts it in development builds; never reads the upstream Craft Agents ingest variable; defaults to unset, and persists granted / denied; keeps only breadcrumbs recorded after the opt-in; leaves events alone when no choice time is known
