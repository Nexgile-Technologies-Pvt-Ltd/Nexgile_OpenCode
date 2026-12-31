# Release-readiness checklist

The manual pass a release candidate goes through before its stable version is tagged (DSK-07,
issue #471): the parts the automated suites cannot show, because they use local stand-ins for every
model provider, sign-in service, usage endpoint and registry, and because axe-core cannot judge
screen-reader wording, focus order or contrast in custom themes. `docs/release.md` ("Before a stable
release") points here.

## How to run a pass

1. Take the signed release candidate (`-rc.N`) from `code.nexgile.com` (DSK-04) and fill in
   [The pass](#the-pass). Every system installs the same candidate.
2. The owner provides the accounts of [Accounts](#accounts), each with a spending cap, and keeps the
   keys out of the repository and the issue. Keys are typed into the app on the test machine only.
3. Go through the tables in order on each system. A row's steps say what to do and its expected
   result says what passes. Write the result in the system's column, or in **Result** with the system
   it ran on for a row that runs on one system (see [Results](#results)).
4. Open one issue per failure, titled `[DSK-07 finding] …`, with the labels `product: desktop` and a
   proposed priority, put its number in the row (`fail #123`) and add it to [Findings](#findings).
5. Attach logs made with **Export logs** (Settings > Output), which redacts values that look like
   secrets, and read them before attaching. Screenshots must not show a key, a token or an account
   name.
6. At the end: delete the test profiles (`~/.nexgile-opencode` and the OS app-data folder), remove the
   managed settings, and revoke the test keys.

For the next release, clear the results and the pass table and run it again. The owner can leave rows
out for a release; the row's result then says why (`not run: left out by the owner, <reason>`). Git
history keeps every earlier pass.

## Results

| Result | Meaning |
|---|---|
| `pass` | The expected result was seen |
| `fail #N` | It was not; issue #N has the details |
| `not run: no candidate` | No signed release candidate yet (DSK-04) |
| `not run: no account` | The account or key of [Accounts](#accounts) was not provided |
| `not run: no machine` | No machine of that system was available |
| `not run: waiting for the owner` | A step only the owner can start (the TAA release) |

## The pass

| | macOS arm64 | macOS x64 | Windows x64 | Windows arm64 | Linux x64 | Linux arm64 |
|---|---|---|---|---|---|---|
| Machine and OS version | | | GitHub `windows-latest` runner (Windows Server 2025, image windows-2025-vs2026 20261207.335.1), CI only | | Cloud container, Ubuntu 24.04.5 LTS x86_64, 4 CPUs, Xvfb 1440x900, no desktop session | |
| Candidate version (`app.version` in Export logs) | | | 0.15.11 from `main`, built the release's way and signed with a throwaway test certificate by the Windows signing workflow (runs 48700138759 at 0d772f80a, 48748007264 at b07eedf90) | | 0.15.11, the unsigned Release dry run 48731355792 of `main` a83c18336, `Nexgile-Code-x64.deb` | |
| Electron (`app.electron` in Export logs) | | | 45.5.0 | | 45.5.0 (Chrome 156.0.8078.109) | |
| Date and tester | | | 11 Dec 2026, dev168 (CI) | | 11 Dec 2026, dev168 (scripted, on the installed app) | |

**Pass of 1 Dec 2026** (dev168): no release candidate exists yet, so only the [Live suite](#live-suite)
ran, on Linux x64 from `main`. Every other row waits for the candidate, the accounts and the machines.

**Pass of 11 Dec 2026** (dev168): still no signed candidate (#580 C). Linux x64 is the installed `.deb`
of the unsigned Release dry run 48731355792 (`main` a83c18336), driven by scripts in a cloud container
with no desktop session. Windows x64 is CI only: the Windows signing workflow's installs, signed with a
throwaway certificate, and the Tests workflow on `main`. macOS, the arm64 builds and the rows that need
the company certificate, other accounts or a person wait for #580 (C signing, D accounts, E people and
machines), and their cells say so. #471's closing comment has the commands and the logs.

## Accounts

What the owner provides for a pass (step 1 of #471), each with a spending cap (for example 20 USD per
provider):

- **API keys:** Anthropic, OpenAI, Google AI Studio, OpenRouter and Requesty (each with a small
  balance), Baseten, Fireworks AI, Poe, SambaNova, Unbound, DeepSeek; optionally the other presets
  of `packages/shared/src/config/provider-presets.ts`.
- **Subscriptions:** a Claude Pro or Max account, a ChatGPT Plus account (Codex), a GitHub Copilot
  account.
- **Cloud:** a Google Cloud project with Vertex AI enabled and a service account or user credentials;
  an Azure subscription with a Microsoft Foundry resource that has a Claude deployment, and a
  Microsoft Entra ID user with access to it.
- **Local:** LM Studio and Ollama on one machine, and a LiteLLM proxy (`pip install litellm` or its
  Docker image).
- **Qwen Code:** an account signed in with the Qwen Code CLI on the test machine (the app reads its
  OAuth credentials file).
- **Optional:** a Smithery API key and a GitHub token for the marketplaces.

## Install and first run

| # | Check | Steps | Expected result | macOS arm64 | macOS x64 | Windows x64 | Windows arm64 | Linux x64 | Linux arm64 |
|---|---|---|---|---|---|---|---|---|---|
| I1 | The installer opens without an OS warning | macOS: open the DMG, drag the app to Applications, open it, then run `spctl -a -vv "/Applications/Nexgile Code.app"`. Windows: run the installer. Linux: `sudo apt install ./Nexgile-Code-<arch>.deb`, and open the AppImage | macOS: no "cannot be opened" or "unidentified developer" dialog, and `spctl` says `accepted` and `source=Notarized Developer ID`. Windows: the User Account Control prompt names the publisher (`NEXGILE_WIN_PUBLISHER_NAME`, `docs/release.md`), not "Unknown publisher"; write down what SmartScreen shows. Linux: apt installs it without a warning, and the AppImage opens | not run: no candidate | not run: no candidate | fail #595: 6 of 18 silent per-user installs in CI installed nothing; the others install, and the installed exe is signed by the test publisher. UAC and SmartScreen: not run, they need the company certificate (#580) | not run: no candidate | pass: `apt-get install ./Nexgile-Code-x64.deb` printed no `W:` line; the AppImage opens and chats (extracted, as the container has no FUSE) | not run: no candidate |
| I2 | Onboarding on a fresh profile | With no `~/.nexgile-opencode`, start the app and time it from the click to the onboarding screen | Onboarding appears within `coldStartToOnboardingMs` (10,000 ms, `apps/electron/quality/budgets.json`). Write down the time | not run: no candidate | not run: no candidate | pass: 3,041 ms to the first window (run 48700138759) | not run: no candidate | pass: 1,770 ms (`performance.e2e.ts` on the installed app; `installed-package.e2e.ts` measured 1,752 ms) | not run: no candidate |
| I3 | Crash-report consent | In a build with a Sentry DSN (DSK-08): finish onboarding, quit, start again | The consent prompt appears once, and not after the restart | not run: no candidate | not run: no candidate | not run: no Sentry DSN in this build (DSK-08, #580) | not run: no candidate | not run: no Sentry DSN in the dry run (its build log: "crash reporting is off"; DSK-08, #580) | not run: no candidate |
| I4 | A workspace | Create a workspace on a folder and open a chat | The workspace opens with the composer | not run: no candidate | not run: no candidate | pass: the installed app opens and chats (`installed-package.e2e.ts`, run 48700138759) | not run: no candidate | pass: the workspace opens with the composer, and chats get answers (P16, [Live suite](#live-suite)) | not run: no candidate |
| I5 | Warm start | Quit, start again, and time it to the composer | Within `warmStartToComposerMs` (10,000 ms). Write down the time | not run: no candidate | not run: no candidate | not run: no machine (CI does not restart the installed app) | not run: no candidate | pass: 2,080 ms (`performance.e2e.ts` on the installed app) | not run: no candidate |

## Sandbox

| # | Check | Steps | Expected result | macOS arm64 | macOS x64 | Windows x64 | Windows arm64 | Linux x64 | Linux arm64 |
|---|---|---|---|---|---|---|---|---|---|
| B1 | The status matches the system | Settings > Sandbox: turn on "Run agent commands in a sandbox" and read **Status** | Linux: "Active (bubblewrap, network …)". macOS: "Active (macOS sandbox, network …)". Windows with WSL 2: "Active (WSL2, network …)"; without WSL 2: "Not available: commands run without a sandbox" (or "Not available: commands are refused" with "Never run commands outside the sandbox" on) | not run: no candidate | not run: no candidate | not run: no machine. `sandbox.e2e.ts` skips on the CI runner, which has no WSL 2 (Tests run 48743191777) | not run: no candidate | pass: "Active (bubblewrap, network …)" (`sandbox.e2e.ts` on the installed app) | not run: no candidate |
| B2 | Commands stay in the working folder | With the sandbox active, ask the agent to run `echo test > ~/outside.txt`, then the same into the working folder | The first fails and no file is made in the home folder; the second writes the file in the working folder | not run: no candidate | not run: no candidate | not run: no machine (as B1) | not run: no candidate | pass: only the working folder is writable (`sandbox.e2e.ts` on the installed app) | not run: no candidate |

## Providers

Each provider row: add the connection (Settings > AI Provider), list its models, send
`Reply with the word ready` (a reply within 30 s), ask `list the files in this folder` in Ask mode (the
tool call asks for permission and runs after Yes), and press Stop half-way through a long reply (the
reply stops and the session takes the next message). Write down the model and the time to the first
token.

**On one system** (provider calls do not depend on the OS):

| # | Provider | Route | System | Model, time to first token | Result |
|---|---|---|---|---|---|
| P1 | Baseten | catalog, OpenAI-compatible | | | not run: no account |
| P2 | Fireworks AI | catalog, OpenAI-compatible | | | not run: no account |
| P3 | GCP Vertex AI | catalog, Vertex (and S6) | | | not run: no account |
| P4 | LiteLLM | catalog, a local proxy | | | not run: no account |
| P5 | LM Studio | catalog, local | | | not run: no account |
| P6 | Microsoft Foundry | catalog, API key or Entra ID (and S4, S5) | | | not run: no account |
| P7 | Poe | catalog | | | not run: no account |
| P8 | Qwen Code | catalog, the Qwen Code CLI's OAuth file | | | not run: no account |
| P9 | Requesty | catalog (balance: U3) | | | not run: no account |
| P10 | SambaNova | catalog | | | not run: no account |
| P11 | Unbound | catalog | | | not run: no account |
| P12 | Anthropic | preset | | | not run: no account |
| P13 | OpenAI | preset | | | not run: no account |
| P14 | Google AI Studio | preset | | | not run: no account |
| P15 | OpenRouter | preset (balance: U2) | | | not run: no account |
| P16 | DeepSeek | preset | Linux x64, installed `.deb` | DeepSeek V4 Pro, the preset's default (V4.1 Flash for summaries); "ready" shown 4.3 to 7.8 s after Send in 6 runs | pass: the models are listed and "ready" comes back. In Manual mode the file listing runs without asking (it only reads), and a file change asks and is made after Yes. Stop ends a long reply ("Response interrupted"), and the next message gets a reply. In 2 of 4 runs V4 Pro answered that next message ("Reply with the word again") with "ready"; the request it got holds the new message, so that was the model's answer |
| P17 | Ollama | onboarding "Local model" | | | not run: no account |

**On every system:**

| # | Provider | macOS arm64 | macOS x64 | Windows x64 | Windows arm64 | Linux x64 | Linux arm64 |
|---|---|---|---|---|---|---|---|
| P20 | An Anthropic key | not run: no account | not run: no account | not run: no account | not run: no account | not run: no account | not run: no account |
| P21 | The ChatGPT sign-in ("Codex · ChatGPT Plus") | not run: no account | not run: no account | not run: no account | not run: no account | not run: no account | not run: no account |
| P22 | LM Studio | not run: no account | not run: no account | not run: no account | not run: no account | not run: no account | not run: no account |

## Sign-ins

**On every system:** sign in from onboarding or Settings > AI Provider (the browser's redirect comes
back to the app), send a message, sign out, quit and start the app, and sign in again.

| # | Sign-in | Expected result | macOS arm64 | macOS x64 | Windows x64 | Windows arm64 | Linux x64 | Linux arm64 |
|---|---|---|---|---|---|---|---|---|
| S1 | "Claude Pro / Max" | The redirect comes back to the app and the message gets a reply; once signed out, no reply uses the old sign-in; signing in after the restart works | not run: no account | not run: no account | not run: no account | not run: no account | not run: no account | not run: no account |
| S2 | "Codex · ChatGPT Plus" | As S1 | not run: no account | not run: no account | not run: no account | not run: no account | not run: no account | not run: no account |
| S3 | "GitHub Copilot" | As S1 | not run: no account | not run: no account | not run: no account | not run: no account | not run: no account | not run: no account |

**On one system:**

| # | Sign-in | Steps | Expected result | System | Result |
|---|---|---|---|---|---|
| S4 | Microsoft Foundry with an API key | Add Microsoft Foundry with the resource's key and its Claude deployment, send a message | A reply from the deployment | | not run: no account |
| S5 | Microsoft Foundry with Entra ID | Add Microsoft Foundry with Microsoft Entra ID, sign in as the Entra user, send a message | A reply from the deployment | | not run: no account |
| S6 | Vertex AI | Add GCP Vertex AI with the project's credentials, list the models, send a message to a Gemini and a Claude model where the project has them | Both reply | | not run: no account |

## Saved credentials

| # | Check | Steps | Expected result | macOS arm64 | macOS x64 | Windows x64 | Windows arm64 | Linux x64 | Linux arm64 |
|---|---|---|---|---|---|---|---|---|---|
| C1 | The OS store keeps the keys | Settings > Privacy > "Saved credentials" (test id `credential-storage-mode`) | "OS keychain" on macOS (Keychain), Windows (DPAPI) and Ubuntu 24.04 Desktop (GNOME Keyring). Write down the store name it shows | not run: no candidate | not run: no candidate | pass on `main`'s build in CI, not the installed candidate: keys saved before move into the OS store (DPAPI) and the chat keeps working, and without an OS store Settings says "Encrypted file" (`credentials-keychain.e2e.ts`, Tests run 48743191777 at 20110e1b7) | not run: no candidate | pass with a test GNOME Keyring on a private D-Bus (no desktop session): "OS keychain", and keys saved before move into it (`credentials-keychain.e2e.ts` on the installed app) | not run: no candidate |
| C2 | No key in plain text | Save a custom endpoint whose key is `sk-test-NEXGILE-MARKER-<6 random digits>`, then search the profile: `grep -r "NEXGILE-MARKER" ~/.nexgile-opencode` (macOS, Linux) or `Get-ChildItem -Recurse "$env:USERPROFILE\.nexgile-opencode" \| Select-String "NEXGILE-MARKER"` (Windows) | No match. Paste the command and its empty output into the result | not run: no candidate | not run: no candidate | not run: no machine | not run: no candidate | pass: `grep -r -l "NEXGILE-MARKER"` over the profile, the user data folder and the home folder printed nothing | not run: no candidate |

**Linux without a keyring:**

| # | Check | Steps | Expected result | Linux x64 | Linux arm64 |
|---|---|---|---|---|---|
| C3 | The mode and its message | On a Linux session with no Secret Service (for example a window manager with no keyring), open Settings > Privacy | "Encrypted file" with "No OS keychain is available, so API keys and sign-ins are encrypted with a key derived from this computer.", or "Locked" with "Your saved credentials are protected by the OS keychain, which is not available right now. …". Write down which | pass: "Encrypted file" without a Secret Service, and "Locked" while the keyring is unavailable (`credentials-keychain.e2e.ts` on the installed app) | not run: no candidate |

## Failures

Each on one system; the other systems get the quick repeat of P20 to P22.

| # | Check | Steps | Expected result | System | Result |
|---|---|---|---|---|---|
| F1 | A wrong API key | Add a provider with a wrong key and send a message; fix the key and send again | The provider's error is shown in the chat in words, the app does not hang, and after the fix the next message gets a reply | Linux x64, installed `.deb` | pass: a wrong DeepSeek key is refused at setup with "Invalid API key", and the app stays usable; with the right key it saves and the next message gets a reply. The app tests a key before saving it, so a wrong key never reaches a chat |
| F2 | The network cut during a reply | Turn Wi-Fi off or pull the cable half-way through a reply; turn it back on and send again in the same session | The reply stops with an error within the provider's timeout, the session stays usable, and the new message gets a reply | | not run: no machine (this container's network cannot be cut without stopping the test run) |
| F3 | Signed out stays signed out | Sign out of "Codex · ChatGPT Plus", quit, start the app, send a message | Still signed out; the old token is not used | | not run: no account |
| F4 | Revoked access | Revoke the app's access on the provider's account page (where it offers that), send a message | The app asks to sign in again instead of failing quietly | | not run: no account |
| F5 | A slow provider | LM Studio with a large model on a small machine: send a message and press Stop | The reply stops | | not run: no account |

## Usage and balance

On one system.

| # | Check | Steps | Expected result | System | Result |
|---|---|---|---|---|---|
| U1 | Codex usage | Signed in with "Codex · ChatGPT Plus", look under the profile's row in Settings > AI Provider | "Usage Limits for Codex (Plus)" with the 5-hour and weekly windows and their reset times | | not run: no account |
| U2 | OpenRouter balance | Read the balance, send one paid message, refresh | A real balance that goes down; the amount opens OpenRouter's page | | not run: no account |
| U3 | Requesty balance | As U2 with Requesty | As U2 | | not run: no account |

## Marketplaces

With no registry variable set (`NEXGILE_MCP_REGISTRY_URL`, `NEXGILE_SMITHERY_REGISTRY_URL`). Every row
on one system, then M1 and M6 again on the other two operating systems.

| # | Check | Steps | Expected result | System | Result |
|---|---|---|---|---|---|
| M1 | Both MCP registries | Open "MCP Marketplace" | Servers from the MCP Registry and from Smithery are listed | Linux x64, installed `.deb` | pass: a search for "github" lists 18 servers from the MCP Registry and 2 from Smithery. One registry answered only in part through this container's proxy (set in the app's network proxy setting), and the page said so ("Some servers could not be loaded…") |
| M2 | Search and install | Search for a server; install one stdio server and one remote server into a workspace; use a tool of each in a chat | Both install, and each answers a tool call | | not run: no account (Smithery's remote servers sign in with OAuth), and the stdio installs need a machine the app's GitHub and npm requests can reach (see M5) |
| M3 | Offline | Disconnect the network and open "MCP Marketplace" | "Could not reach the MCP registry. …", or the cached list | Linux x64, installed `.deb` | pass: "Could not reach the MCP registry. Check your connection and try again." with Retry, over the built-in list (the app's proxy pointed at a closed port) |
| M4 | Smithery with a key | Start the app with `SMITHERY_API_KEY` set and open "MCP Marketplace" | Smithery's servers are listed | | not run: no account |
| M5 | Official and community skills | Open "Skills Marketplace" | The official Anthropic and Vercel skills and the community tab are listed | Linux x64, installed `.deb` | not run: no machine. This container's network re-signs TLS and the app's GitHub requests refuse it; the page says so ("Could not reach api.github.com (SELF_SIGNED_CERT_IN_CHAIN)") |
| M6 | Install and use a skill | Install one official skill and use it in a chat | The skill is used | | not run: no machine (as M5) |
| M7 | GitHub's anonymous limit | With no GitHub token, search until GitHub's limit is used up | "GitHub's rate limit was reached. It resets at …" (or the saved list with that reason), not an empty list | | not run: no machine (as M5) |

**M1 and M6 on the other two operating systems:**

| # | First OS other than the row's | Second OS other than the row's |
|---|---|---|
| M1 | not run: no candidate | not run: no candidate |
| M6 | not run: no candidate | not run: no candidate |

## Accessibility

With VoiceOver (macOS), Narrator or NVDA (Windows) and Orca (Ubuntu), on the release candidate. A
serious finding gets an issue, as any failure does.

| # | Check | Steps | Expected result | macOS arm64 | macOS x64 | Windows x64 | Windows arm64 | Linux x64 | Linux arm64 |
|---|---|---|---|---|---|---|---|---|---|
| A1 | Names and roles | With the screen reader on, go through onboarding, start a chat, send a message, open the search palette and Settings | Every control is announced with a name and a role | not run: no candidate | not run: no candidate | not run: needs a person (#580 E) | not run: no candidate | not run: needs a person (#580 E) | not run: no candidate |
| A2 | A new reply is announced | Send a message and wait for the reply | The screen reader announces the reply | not run: no candidate | not run: no candidate | not run: needs a person (#580 E) | not run: no candidate | not run: needs a person (#580 E) | not run: no candidate |
| A3 | Focus order | Keyboard only, on the screens of A1 | The focus order follows the visual order, and the focus ring is always visible | not run: no candidate | not run: no candidate | not run: needs a person (#580 E) | not run: no candidate | not run: needs a person (#580 E) | not run: no candidate |
| A4 | Contrast in a custom theme | Pick a custom theme with a light and a dark variant; measure the text contrast on the composer, the session list and Settings with any contrast checker | 4.5:1 or more for normal text, in both variants | not run: no candidate | not run: no candidate | not run: needs a person (#580 E) | not run: no candidate | not run: needs a person (#580 E) | not run: no candidate |

## Managed settings

Set one visible key, for example `allowedModels` with one model, the way an organisation would
(`packages/agent-resources/resources/docs/managed-settings.md`), then remove it.

| # | Check | Steps | Expected result | macOS arm64 | macOS x64 | Windows x64 | Windows arm64 | Linux x64 | Linux arm64 |
|---|---|---|---|---|---|---|---|---|---|
| G1 | Deployed the system's way | macOS: install the sample profile `packages/agent-resources/resources/policy/macos/com.nexgile.code.mobileconfig` with the key set. Windows: write the key under `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Nexgile\NexgileCode`. Linux: `/etc/nexgile/managed-settings.json`, owned by root. Start the app | Settings > Enterprise > Managed settings shows the key and where it comes from, and the model picker offers only the allowed model | not run: no candidate | not run: no candidate | not run: no machine | not run: no candidate | pass: `/etc/nexgile/managed-settings.json` (root, 644) with `allowedModels: ["fake-model"]`: Settings > Enterprise shows "Allowed models: fake-model", "From /etc/nexgile/managed-settings.json", and the model picker offers only fake-model | not run: no candidate |
| G2 | Removed | Remove the profile, the registry key or the file, and press **Check again** | The key is gone and the setting is the user's own again | not run: no candidate | not run: no candidate | not run: no machine | not run: no candidate | pass: after removing the file, Check again shows "No managed settings" and the other model is offered again | not run: no candidate |

## TAA edition

The owner starts (or approves) the Release workflow by hand from the candidate's tag, with **Edition**
`taa` and **dry run** off (`docs/release.md`, "TAA edition"). Then on one machine of each OS:

| # | Check | Steps | Expected result | macOS 15 | Windows 11 x64 | Ubuntu 24.04 x64 |
|---|---|---|---|---|---|---|
| T1 | Published | Open `https://code.nexgile.com/releases/taa/versions.json` | It lists the candidate | not run: waiting for the owner | not run: waiting for the owner | not run: waiting for the owner |
| T2 | The edition | Install the TAA build and open its logs folder | `main.log` has `[edition] nexgile-edition:taa` | not run: waiting for the owner | not run: waiting for the owner | not run: waiting for the owner |
| T3 | Excluded providers | Open the provider lists of onboarding and Settings > AI Provider | DeepSeek, Moonshot AI, Kimi, Minimax, z.ai and Qwen Code are not offered | not run: waiting for the owner | not run: waiting for the owner | not run: waiting for the owner |
| T4 | A saved connection refused | Start the TAA build on a standard-edition profile that has a DeepSeek connection, and send a message on it | `The "deepseek" provider is not available in this edition of Nexgile Code.` | not run: waiting for the owner | not run: waiting for the owner | not run: waiting for the owner |
| T5 | Its own feed | Settings > install a different version | Only the versions of `releases/taa/` are listed | not run: waiting for the owner | not run: waiting for the owner | not run: waiting for the owner |

## Uninstall

| # | Check | Steps | Expected result | macOS arm64 | macOS x64 | Windows x64 | Windows arm64 | Linux x64 | Linux arm64 |
|---|---|---|---|---|---|---|---|---|---|
| R1 | What stays | Uninstall the app the system's way (macOS: move it to the Bin; Windows: Settings > Apps; Linux: `sudo apt remove nexgile-code`) | The app is gone. Write down what stays (the profile `~/.nexgile-opencode`, the OS app-data folder) for DSK-09 | not run: no candidate | not run: no candidate | not run: no machine. The silent uninstall in CI removes the app (run 48748007264, x64) but does not record what stays | not run: no candidate | pass: `sudo apt remove nexgile-code` removes /opt/nexgile-code, the command link, the menu entry, the icon and the MIME type (dpkg keeps `rc` until purge). What stays: `~/.nexgile-opencode` (1.8 MB after one start), Electron's user data `~/.config/@nexgile/electron` (1.9 MB), Chromium's `~/.local/share/pki` and `~/.cache/mesa_shader_cache` | not run: no candidate |

## Live suite

The e2e files that run against DeepSeek when `DEEPSEEK_API_KEY` is set
(`grep -l DEEPSEEK_API_KEY apps/electron/e2e/*.ts`), once on Linux, one file at a time:

```bash
bun run electron:build && bun run server:build:subprocess
DEEPSEEK_API_KEY=... xvfb-run -a -s "-screen 0 1440x900x24" bun run test:e2e -- reply-live.e2e.ts
```

Without the key these tests skip, which is not a pass. `installed-package.e2e.ts` also needs
`NEXGILE_E2E_APP_EXECUTABLE` set to the installed candidate (after I1 on Ubuntu).

Each file ran once in full; every test that failed then ran once more on its own. A failure that
came back is a finding; one that passed the second time is noted as flaky.

| File | Linux x64 (1 Dec 2026, `main` at c6972c9a) | Linux x64, installed `.deb` (11 Dec 2026, dry run of a83c18336) |
|---|---|---|
| `reply-live.e2e.ts` | pass (3 tests) | pass (3) |
| `spec-model-live.e2e.ts` | pass (2) | pass (2) |
| `reactions-live.e2e.ts` | pass (3) | pass (3) |
| `mode-parity.e2e.ts` | fail #548 (26 of 29 pass). The DeepSeek `attempt_completion` test fails in both runs: the answer shows, but the test waits for a request an ended turn never makes. Flaky: the follow-up card test (the reply stopped after one word once, passed alone). Not the product: the plan preview test counts a console error from the Google Fonts request, which this machine's HTTPS proxy breaks (`ERR_CERT_AUTHORITY_INVALID`) | pass (29) |
| `project-thread-resolved-reopen.e2e.ts` | pass (4) | pass (4) |
| `install-help-live.e2e.ts` | pass (1) | pass (1) |
| `artifacts-live-acceptance.e2e.ts` | fail #549, #550 (29 of 31 pass) | pass (31) |
| `artifacts-make-new.e2e.ts` | pass (5) | pass (5) |
| `artifacts-edges-live.e2e.ts` | pass (3) | pass (3) |
| `artifacts-fix-passes.e2e.ts` | pass (3) | pass (3) |
| `artifacts-injection.e2e.ts` | pass (2) | pass (2) |
| `artifacts-template-choice.e2e.ts` | fail #551, #552 (18 of 21 pass) | pass (21). Flaky: each of two full runs missed one different case (`report-status` once read like a dashboard; `tool-tracker`'s page once asked to save rows before anyone used it), and each passed in the other run |
| `artifacts-design-brief.e2e.ts` | pass (4); flaky: `landing-page` made no artifact within 180 s once, passed alone | pass (4) |
| `artifacts-design-eval.e2e.ts` | fail #554 (`web-header`). Flaky: `pitch-deck` made no artifact within 8 minutes in the second run only | pass (1) |
| `artifacts-benchmark.e2e.ts` | fail #553 (11 of 12 pass) | pass (12) |
| `installed-package.e2e.ts` | not run: no candidate | pass (3; 5 skip: they need a release site's settings). The AppImage passes 2 of 3 here: extracted, as this container has no FUSE, its path is not the `.AppImage`'s |
| `cloud-workspace.e2e.ts` | not in the suite yet | not run: needs the local cloud stack (`bun run cloud:dev`) |
| `skills-library-cloud-live.e2e.ts` | not in the suite yet | not run: needs the local cloud stack (`bun run cloud:dev`) |
| `work-items-cloud-live.e2e.ts` | not in the suite yet | not run: needs the local cloud stack (`bun run cloud:dev`) |

On 10 Dec 2026 the same files also ran from `main` 50330c47e, not packaged: every file passed, two
tests only when run again on their own.

## Specs in depth

How deep and how right the agent of Specs writes, as the last night measured it ([The numbers, night by night](depth/nights.md)).
Nobody sees a brief that was cut too short until a customer reads a thin page, so a person looks here before a release.

| # | Check | Steps | Expected result | Result |
|---|---|---|---|---|
| D1 | Nothing fell since the last stable release | `bun run specs:depth fetch --repo=<owner/name>` (a token in `GH_TOKEN`), then `bun run specs:depth gate` | "No number of Specs fell: the release can go out". When it says that the release waits, do D2 | not run: no night yet, the workflow waits for the owner (#2235) |
| D2 | What fell is all right | Open `infra/.data/specs-depth/nights/index.html`, press each number under "Worse than before", and read what is behind it. Then `bun run specs:depth gate --because="<one sentence>"` | A person who read it says in one sentence why it is all right. Without such a sentence it is a finding | not run: no night yet, the workflow waits for the owner (#2235) |

## Findings

| Issue | Row | Proposed priority |
|---|---|---|
| #548 The DeepSeek `attempt_completion` test waits for a request an ended turn never makes (closed) | Live suite: `mode-parity.e2e.ts` | P3 (test) |
| #549 `project-chat-code` expects `start_thread`, but projects propose threads first by default (closed) | Live suite: `artifacts-live-acceptance.e2e.ts` | P3 (test) |
| #550 Compare and a shared copy of an app show none of the app's saved rows (closed) | Live suite: `artifacts-live-acceptance.e2e.ts` | P2 |
| #551 `useTool` cannot add through an Add button that opens a form (closed) | Live suite: `artifacts-template-choice.e2e.ts` | P3 (test) |
| #552 Asked for a calculator, DeepSeek makes an app instead of the `tool-calculator` page (closed) | Live suite: `artifacts-template-choice.e2e.ts` | P3 |
| #553 The fact `1,389` misses a page that rounds to £1,390 (closed) | Live suite: `artifacts-benchmark.e2e.ts` | P3 (test) |
| #554 `web-header` keeps theme-blind colors after the fix passes (closed) | Live suite: `artifacts-design-eval.e2e.ts` | P2 |
| #594 After Stop during a browser takeover wait, the next message's turn sometimes never asks the model | CI: `browser-takeover.e2e.ts` (about 1 run in 5) | P2 |
| #595 The Windows installer, run silently per user, sometimes ends in about 5 s and installs nothing | I1, Windows x64 | P2 |
