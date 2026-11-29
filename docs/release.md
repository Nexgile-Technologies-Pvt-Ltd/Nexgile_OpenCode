# Releasing Nexgile Code

Nexgile Code ships signed installers for macOS, Windows and Linux through the
Nexgile update feed at `https://code.nexgile.com/releases` (issue #5; the feed
itself is issue #1). The app's auto-updater, Settings > install a different
version, and the `install-app.sh` / `install-app.ps1` installers all read from
there.

## Cutting a release

```bash
bun run release 0.16.0          # sets the version in every package.json and bun.lock
git commit -am "Release 0.16.0"
git tag v0.16.0
git push origin main v0.16.0    # starts the Release workflow
```

The **Release** workflow (`.github/workflows/release.yml`) then:

1. checks the tag matches the app version (`bun run check-version --tag v0.16.0`);
2. builds on native runners, one per platform and architecture (issue #88):
   macOS arm64 (`macos-15`) and x64 (`macos-15-intel`), Windows x64
   (`windows-latest`) and arm64 (`windows-11-arm`), Linux x64 (`ubuntu-latest`)
   and arm64 (`ubuntu-24.04-arm`), each with `bun run build --release`, which
   refuses to start unless signing is fully set up and makes electron-builder fail
   rather than produce an unsigned macOS or Windows build;
3. checks every signature (`bun run release:verify-signature --require-signed`):
   - macOS: `codesign --verify --deep --strict`, a Developer ID Application
     authority from your team, hardened runtime, a secure timestamp, Gatekeeper
     (`spctl`) accepting it as **Notarized Developer ID**, and a stapled ticket.
     This is what lets the app open without the "unidentified developer" block;
   - Windows: `Get-AuthenticodeSignature` on the installer and `Nexgile Code.exe`:
     status Valid, signer CN equal to `NEXGILE_WIN_PUBLISHER_NAME` (the
     "Verified publisher" Windows shows), and a timestamp;
   - Linux: the AppImage, `.deb`, `.rpm` and `.pacman` are all there and the
     `.rpm`'s OpenPGP signature verifies against the release key;
4. publishes to the update feed (`bun run release:publish`), signing `SHA256SUMS`
   with the release key, and downloads it back from the site to check it is
   served correctly.

To try the pipeline without secrets, run the workflow by hand (Actions >
Release > Run workflow) with **dry run** on. Builds are unsigned and the
would-be site folder is attached to the run as `release-site-dry-run`.

## What gets published

```
releases/<version>/   installers, .blockmap files, latest-mac.yml, latest.yml,
                      latest-linux.yml, latest-linux-arm64.yml, manifest.json,
                      SHA256SUMS, SHA256SUMS.asc, nexgile-code-release-key.asc
releases/latest/      the same files for the newest stable release
releases/beta/        the same files for the newest release, beta or stable
releases/versions.json  every published release, newest first (betas marked "channel": "beta")
docs/, auth/callback/, install-app.sh, install-app.ps1   the site (bun run site:build)
```

Installers (issue #88), for `<arch>` = `x64` and `arm64`:

| Platform | Files | Feed |
|---|---|---|
| macOS | `Nexgile-Code-<arch>.dmg`, `Nexgile-Code-<arch>.zip` | `latest-mac.yml` (both architectures) |
| Windows | `Nexgile-Code-<arch>.exe` (per-user or all-users installer) | `latest.yml` (both architectures) |
| Linux x64 | `Nexgile-Code-x64.AppImage`, `.deb`, `.rpm`, `.pacman` | `latest-linux.yml` |
| Linux arm64 | `Nexgile-Code-arm64.AppImage`, `.deb`, `.rpm`, `.pacman` | `latest-linux-arm64.yml` |

The macOS and Windows builds of the two architectures run on separate runners
and their feeds are merged; electron-updater picks the file whose name has the
running architecture. Linux uses one feed per architecture, as electron-updater
expects, and an installed app updates in the format it was installed with (the
`.deb`, `.rpm` and `.pacman` carry `resources/package-type`). Every feed entry
carries an `arch` field for the install scripts. `manifest.json` lists each
platform's main installer as `<platform>-<arch>` and the other Linux packages as
`linux-<arch>-deb`, `-rpm` and `-pacman`. Before uploading, every installer's size
and SHA-512 are checked against its feed, and every platform, architecture and
Linux format must be present.

**Why separate macOS builds instead of one universal app:** the app bundles
per-architecture native programs (the Agent SDK's ~210 MB binary, Bun, uv,
ripgrep, node-pty), so a universal app would double every download. Intel Macs
get the `x64` build; Apple silicon the `arm64` one.

Upload order keeps clients consistent: the version folder first (installers
before the feeds that point at them), then `releases/latest/`, then
`versions.json`. `releases/latest/` only moves when the release is the newest
one, so a hotfix for an older line does not downgrade everyone. Publishing a
version twice is refused unless `--force` is passed.

**Update channels (issue #79).** A version with a prerelease tag
(`1.4.0-beta.1`) is published on the beta channel unless `--channel stable` is
passed; `--channel beta` puts any version there. A beta release moves only
`releases/beta/`; a stable one moves `releases/latest/` and also `releases/beta/`
when it is the newest overall, so beta users never stay behind stable. The app
reads `latest/` on the Stable channel and `beta/` on Beta (Settings > App >
Update channel, or the organization's `updateChannel` managed setting, see
`apps/electron/resources/docs/managed-settings.md`). Versioned installers are
cached as immutable; `latest/` feeds and `versions.json` are served `no-cache`.

## Secrets and settings

Add these to a GitHub **environment named `release`** (Settings > Environments),
which the build and publish jobs use. "Secret" means an environment secret;
"variable" means an environment variable (not secret).

### macOS: Developer ID signing and notarization

Needs an Apple Developer Program membership (organization) and a
**Developer ID Application** certificate (DSK-01, #382). Notarize with an
**App Store Connect API key**: it does not depend on one person's Apple ID and
its two-factor prompts. These six secrets are the whole set:

| Name | Kind | What it is |
|---|---|---|
| `MACOS_CERTIFICATE_P12_BASE64` | secret | The Developer ID Application certificate and private key exported as .p12, base64-encoded (`base64 -i cert.p12`; PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("cert.p12"))`) |
| `MACOS_CERTIFICATE_PASSWORD` | secret | The .p12 export password |
| `APPLE_TEAM_ID` | secret | 10-character Team ID (developer.apple.com > Membership); the signature check compares the app's team with it |
| `APPLE_API_KEY_P8` | secret | Contents of the App Store Connect API key's .p8 file (Users and Access > Integrations > Team Keys; downloadable once) |
| `APPLE_API_KEY_ID` | secret | That key's ID |
| `APPLE_API_ISSUER` | secret | The issuer ID shown above the Team Keys list |

**Leave `APPLE_ID` and `APPLE_APP_SPECIFIC_PASSWORD` unset.** Setting either one
selects the older Apple ID method (as electron-builder does), which then also
needs the other and `APPLE_TEAM_ID`. `APPLE_TEAM_ID` on its own selects nothing.
Set a secret without pasting it into a web form:
`gh secret set MACOS_CERTIFICATE_P12_BASE64 --env release < cert.b64`.

The key's role: use the least privileged one that
`xcrun notarytool history --key <.p8> --key-id <id> --issuer <issuer>` accepts
(this file said Developer; the `@electron/notarize` README says App Manager;
Apple's notarization pages name none) and record it on DSK-01.

`scripts/build.ts` writes `APPLE_API_KEY_P8` to a private `nexgile-notary-*`
temporary folder for electron-builder (which reads the key as a path) and
removes that folder when the build ends, successful or not.

**Entitlements** (`apps/electron/build/entitlements.mac.plist`), each with the reason it is there:

| Entitlement | Why |
|---|---|
| `com.apple.security.cs.allow-jit` | V8 (Electron, the bundled Bun) compiles JavaScript at run time |
| `com.apple.security.cs.allow-unsigned-executable-memory` | kept until a build without it passes `installed-package.e2e.ts` and a terminal session (DSK-01 step 4, needs a Mac) |
| `com.apple.security.cs.disable-library-validation` | lets the app load libraries not signed with Nexgile's team ID (native modules such as node-pty, bundled helpers); it weakens the hardened runtime, so it is the first candidate to drop in the same review |
| `com.apple.security.device.audio-input` | voice input: the hardened runtime refuses the microphone without it (`NSMicrophoneUsageDescription` is in `electron-builder.yml`) |

**Bundled programs.** Notarization needs every Mach-O file in the bundle signed
with the Developer ID, the hardened runtime and a secure timestamp. Besides
Electron, the app ships the Agent SDK's native `claude` binary, Bun, uv,
ripgrep (`rg`), node-pty (`pty.node`, `spawn-helper`) and the language server
packages. electron-builder signs everything inside the `.app` after the
`afterPack` hook, so only a file added after that (an `afterSign` hook, or a
script that changes the app after electron-builder) would show up in
`notarytool log` as unsigned. List them on a built app with:

```bash
find "Nexgile Code.app" -type f -perm +111 -exec codesign -dv {} \; 2>&1 | grep -E "^Executable|Authority=Developer ID"
```

The listing of the first signed build is attached to DSK-01.

**Certificate expiry and revocation.** A Developer ID Application certificate
expires (the date is in the developer account; record it here and set a reminder
a month before). After expiry a new certificate is needed to sign updates;
apps already signed keep working. If the private key leaks, the Account Holder
revokes the certificate, and then *every* app signed with it stops installing
and launching, so a leak needs an emergency release signed with a new
certificate.

**Checks.** `bun run release:verify-signature --platform darwin --require-signed`
checks the app in `release/mac*`, the app inside each `.dmg` (mounted
read-only) and the app inside each `.zip` (the file macOS updates download):
`codesign --verify --deep --strict`, the Developer ID authority and team, the
hardened runtime, a secure timestamp, `spctl` accepting it as notarized and a
stapled ticket. A ZIP cannot carry a ticket itself, so the app's is checked.

### Windows: Authenticode

Every installer (x64 and arm64), the uninstaller inside it and `Nexgile Code.exe`
must be signed by Nexgile Technologies with a timestamp (DSK-02, #395). Since
June 2023 code-signing keys must live in a hardware module, so a plain .pfx is
no longer issued for new certificates. Pick one method; which one depends on
where the company is registered.

**Method chosen:** not yet. It waits on the owner (DSK-02 step 1); record it here.

**Artifact Signing (formerly Azure Trusted Signing).** Microsoft renamed the
service; electron-builder 26.4.0 still installs and calls the `TrustedSigning`
PowerShell module, and this repository still calls the method
`azure-trusted-signing` and passes `-c.win.azureSignOptions.*`. Public Trust
certificates are only for organisations registered in the countries Microsoft's
"Quickstart: Set up Artifact Signing" lists (on 2026-11-28: the United States,
Canada, the European Union, the United Kingdom, Australia, New Zealand, Japan,
South Korea, Singapore, Switzerland, Norway and Israel; India is not on the list).
Check that list before anything else. If the company is eligible: create an
Artifact Signing account, complete identity validation (needs the "Artifact
Signing Identity Verifier" role), create a Public Trust certificate profile, and
an app registration (service principal) with the "Artifact Signing Certificate
Profile Signer" role on that profile.

| Name | Kind | What it is |
|---|---|---|
| `NEXGILE_AZURE_SIGNING_ENDPOINT` | variable | Account endpoint, e.g. `https://eus.codesigning.azure.net` |
| `NEXGILE_AZURE_SIGNING_ACCOUNT` | variable | Artifact Signing account name |
| `NEXGILE_AZURE_SIGNING_PROFILE` | variable | Certificate profile name |
| `AZURE_TENANT_ID` | secret | Directory (tenant) ID of the app registration |
| `AZURE_CLIENT_ID` | secret | Application (client) ID |
| `AZURE_CLIENT_SECRET` | secret | Client secret (it expires: record the date here) |

*Rotating the client secret:* in the app registration's Certificates & secrets,
add a new client secret, set it with
`gh secret set AZURE_CLIENT_SECRET --env release` (paste it at the prompt), run
a Release dry run, then delete the old secret. Set a reminder a month before the
expiry. A federated credential (OpenID Connect from GitHub Actions) would remove
the secret, but `signing.ts` requires `AZURE_CLIENT_SECRET` today (or
`AZURE_CLIENT_CERTIFICATE_PATH`), so that is a separate change.

The first signed run installs the `TrustedSigning` module from the PowerShell
Gallery (`-MinimumVersion 0.5.0`); record the version its log shows here.

**A certificate on a hardware token or cloud HSM** (from a certificate
authority, for a company that cannot use Artifact Signing): it signs only on the
machine that holds it, so the x64 Windows build moves to a self-hosted runner:

| Name | Kind | What it is |
|---|---|---|
| `NEXGILE_WIN_CERT_SHA1` | variable | The certificate's SHA-1 thumbprint in the runner's certificate store (`-c.win.signtoolOptions.certificateSha1`) |
| `NEXGILE_WIN_RUNNER` | variable | The self-hosted runner's label. When set, `release.yml` runs the `win32-x64` build there instead of `windows-latest`; unset, every job uses its GitHub-hosted runner |

Authenticode does not depend on the CPU of the signing machine, so the arm64
installer can be built and signed there too with `--arch arm64` (check that the
binaries are arm64, for example with `dumpbin /headers`).

Rules for that runner (it holds the signing token):

- Register it to this repository only, not the organisation, with a label that
  only `release.yml` uses.
- Never let `validate.yml` or `test.yml` pick it: they run code from pull
  requests. `scripts/__tests__/installers.test.ts` fails when either names
  `self-hosted` or `NEXGILE_WIN_RUNNER`, and the workflow rules
  (`docs/ci.md`) refuse a self-hosted runner in any pull request workflow.
- Only the owner and the person he names can sign in to the machine.
- Configure it with `--ephemeral` and reimage it between jobs if the token
  setup allows; if it does not, write down why here.

**A .pfx certificate** (only for an existing exportable certificate):
`WINDOWS_CERTIFICATE_PFX_BASE64` (secret, base64 of the .pfx) and
`WINDOWS_CERTIFICATE_PASSWORD` (secret).

For every method also set:

| Name | Kind | What it is |
|---|---|---|
| `NEXGILE_WIN_PUBLISHER_NAME` | variable | The certificate's subject CN exactly, e.g. `Nexgile Technologies Private Limited`. Windows shows it as the verified publisher; the build checks the signature against it, and the app refuses updates signed by anyone else |

**Checks.** `bun run release:verify-signature --platform win32 --require-signed`
runs `Get-AuthenticodeSignature` (one PowerShell call) on:

- each installer `.exe`, and the uninstaller inside it (electron-builder signs
  `Uninstall Nexgile Code.exe`, embeds it and deletes its own copy, so the check
  unpacks it with 7-Zip, which GitHub's Windows images have; set `NEXGILE_7Z`
  to its path elsewhere), and `Nexgile Code.exe`: status Valid, signer CN =
  `NEXGILE_WIN_PUBLISHER_NAME`, a timestamp;
- the programs the app starts itself (`resources/vendor/bun/bun.exe`,
  `resources/app/resources/bin/win32-<arch>/uv.exe`, ripgrep's `rg.exe` and the
  Agent SDK's `claude.exe`): Valid and timestamped, signed by Nexgile or by
  their own vendor (printed as `signed by its vendor "<CN>"`). If one is
  unsigned, sign it in the build (electron-builder's `signExts`, or a sign step
  before packaging);
- every other `.exe` and `.dll` in `win-unpacked/`: listed with its signer;
  only a broken signature (anything but Valid or NotSigned) fails.

A changed byte in a signed file gives `HashMismatch`, and the check fails.

A signed installer shows Nexgile as the verified publisher straight away.
SmartScreen's "Windows protected your PC" prompt is a separate reputation check
that fades as downloads of signed builds accumulate; signing alone does not
remove it, and nothing should try to work around it.

### Linux

Linux has no OS code signing; distributions check OpenPGP signatures. One key
signs the `.rpm` inside the package (`rpm -K`, dnf and zypper check it once the key
is imported) and `SHA256SUMS` (published as `SHA256SUMS.asc`, covering the
AppImage, `.deb` and `.pacman`). The public key is published next to each release
as `nexgile-code-release-key.asc`. The feeds also carry SHA-512 checksums that the
updater and the install scripts verify.

| Name | Kind | What it is |
|---|---|---|
| `NEXGILE_LINUX_GPG_PRIVATE_KEY` | secret | The release key, ASCII-armored (`gpg --armor --export-secret-keys <fingerprint>`). Used by the Linux build jobs and the publish job |
| `NEXGILE_LINUX_GPG_PASSPHRASE` | secret | Its passphrase (leave unset for a key without one) |

To make a key: `gpg --quick-gen-key "Nexgile Code Release <release@nexgile.com>" rsa4096 sign 3y`.
Keep a backup of it offline; users import the public key once, so changing it later
means they must import the new one.

The `.deb` and `.rpm` also install an AppArmor profile
(`apps/electron/build/linux/apparmor-profile` to `/etc/apparmor.d/nexgile-code`).
Ubuntu 24.04+ blocks unprivileged user namespaces for programs without one, which
stops Electron's sandbox and the agent sandbox (bubblewrap). The profile is
`unconfined` apart from allowing user namespaces. electron-builder's post-install
script only loads it where AppArmor runs and supports `abi/4.0`.

### Publishing to code.nexgile.com

The site is a static bucket behind `code.nexgile.com` (any S3-compatible store:
Cloudflare R2, AWS S3, Backblaze B2).

| Name | Kind | What it is |
|---|---|---|
| `NEXGILE_RELEASES_S3_BUCKET` | secret | Bucket name |
| `NEXGILE_RELEASES_S3_ACCESS_KEY_ID` | secret | Access key with read/write on the bucket |
| `NEXGILE_RELEASES_S3_SECRET_ACCESS_KEY` | secret | Its secret |
| `NEXGILE_RELEASES_S3_ENDPOINT` | secret | Endpoint for non-AWS stores, e.g. `https://<account>.r2.cloudflarestorage.com` (leave empty for AWS) |
| `NEXGILE_RELEASES_S3_REGION` | secret | Optional; defaults to `auto` with an endpoint, `us-east-1` without |
| `NEXGILE_RELEASES_S3_PREFIX` | secret | Optional key prefix if the site is not at the bucket root |
| `NEXGILE_SITE_URL` | variable | Optional; where the published release is checked and what manifest.json links use (default `https://code.nexgile.com`) |

### Built into the app

Optional, same as for local builds: `NEXGILE_SENTRY_DSN`,
`SLACK_OAUTH_CLIENT_ID`, `SLACK_OAUTH_CLIENT_SECRET`,
`MICROSOFT_OAUTH_CLIENT_ID`, `MICROSOFT_OAUTH_CLIENT_SECRET`.

## Building locally

Linux builds need `rpmbuild` and `bsdtar` (`sudo apt install rpm libarchive-tools`)
for the `.rpm` and `.pacman`. They can be built for arm64 on an x64 machine
(`bun run build --arch arm64`): the arm64 Electron, Agent SDK binary, node-pty,
Bun, uv and ripgrep are downloaded, and the build checks every native program in
the package is an arm64 binary. macOS and Windows builds must run on their OS.

```bash
bun run build                       # installer for this machine, unsigned unless signing variables are set
bun run release:verify-signature    # check what was built
bun run release:publish --artifacts apps/electron/release --dry-run dist/release-site
```

Builds must run on the target OS (`--platform` defaults to the host). The
signing variables above work locally too (with the raw names `CSC_LINK`,
`CSC_KEY_PASSWORD`, `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`; `APPLE_API_KEY` may be a
path to the .p8). A `.env` file at the repository root is read as well.

To try a dry-run release in the app, serve the folder and point the app at it:

```bash
cd dist/release-site && python3 -m http.server 8787
NEXGILE_SITE_URL=http://127.0.0.1:8787 <run an older build of the app>
```

## Licences and notices

Every installer carries a `licenses` folder (DSK-14): `Nexgile Code.app/Contents/Resources/licenses/`
on macOS, and `resources/licenses/` next to the executable on Windows and Linux
(`/opt/nexgile-code/resources/licenses/` for the `.deb`, `.rpm` and `.pacman`).
**Settings > App > About > Open-source notices > Show** opens it.

| File | Comes from |
|---|---|
| `LICENSE`, `NOTICE`, `TRADEMARK.md` | the repository root |
| `THIRD_PARTY_LICENSES.txt` | `scripts/licenses/collect.ts`: one section, with its licence texts, per npm package whose files are in a bundle, per package `electron-builder.yml` copies (`files` and `extraResources`, read from the file), per artifact-kit component, and per downloaded program in `scripts/licenses/binaries.json` |
| `LICENSE.electron.txt`, `LICENSES.chromium.html` | `node_modules/electron/dist/` (electron-builder deletes the originals on macOS, so these copies are the only ones there) |

How the list stays true:

- `bun run electron:build` writes a metafile per bundle to `apps/electron/dist/meta/`
  (main process, workers, preloads, renderer, and the files copied in as they are),
  then `apps/electron/dist/licenses/` and `dist/meta/desktop-packages.json`, the
  shipped package list as JSON (name, version, source). Neither folder is part of
  the app's `files`; `extraResources` copies `dist/licenses` to `licenses`.
- `bun run build` lists the licences again once the Agent SDK, ripgrep, node-pty and
  the other `extraResources` packages are staged, and applies the licence policy. With
  `--release`, every policy exception also needs the owner's approval.
- Every build job of the Release workflow runs **Check licences and notices**
  (`scripts/release/check-notices.ts`) after **Check signatures**, dry runs too. It fails
  when one of the six files is missing or empty, when `THIRD_PARTY_LICENSES.txt` does not
  name Electron, the Agent SDK, React and every program of `binaries.json`, or when it
  lacks a package that this build's metafiles or `desktop-packages.json` name, so a list
  left over from an older build cannot pass.

```bash
bun run licenses:desktop                         # the licence policy alone, after bun run electron:build
bun scripts/licenses/collect.ts --entry apps/electron --out apps/electron/dist/licenses
bun run scripts/release/check-notices.ts         # after bun run build: every unpacked app in apps/electron/release
bun run scripts/release/check-notices.ts --platform linux --arch x64
```

The folder is about 17 MB unpacked, almost all of it Chromium's credits
(`LICENSES.chromium.html`, about 15 MB, which Electron already ships on Windows and
Linux); it compresses to about 2 MB in an installer.

**Adding a downloaded program.** A program that is downloaded by the build rather than
installed from npm (Bun, uv, ripgrep) needs an entry in `scripts/licenses/binaries.json`:

```json
{
  "name": "uv",
  "versionFrom": "scripts/build/common.ts#UV_VERSION",
  "licence": "MIT OR Apache-2.0",
  "textFile": ["scripts/licenses/texts/uv-LICENSE-MIT", "scripts/licenses/texts/uv-LICENSE-APACHE"],
  "sourceUrl": "https://github.com/astral-sh/uv/tree/0.10.6"
}
```

`versionFrom` names the constant the build downloads by (`<file>#<CONSTANT>`), so the
list always has the version that ships. Copy each licence text from the program's own
release of that version into `scripts/licenses/texts/` and record where it came from
in `sourceUrl` (and `note`). The release check then requires the program in the list.

**A policy failure.** `scripts/licenses/policy.json` (status Proposed) allows the usual
permissive licences, denies `AGPL-*` and `SSPL-*`, and treats a package without a
licence, `UNLICENSED` or `SEE LICENSE IN <file>` as unknown. A denied or unknown licence
fails the build with the package, its licence and the chain that pulls it in, for
example `@nexgile/electron > lib-a > agpl-pkg`. Do not change the dependency in the
same change; comment on the issue with the package and chain for the owner. If the
owner keeps it, add an exception with the exact licence that was reviewed and a reason:

```json
{ "package": "some-package", "licence": "LGPL-3.0", "reason": "Why it is acceptable", "approvedBy": "" }
```

`package` may end in `-*` for a family of platform packages. Until `approvedBy` holds
the name of whoever approved it on the issue, development builds and dry runs pass and
print it as pending, and `bun run build --release` fails. An exception for another
licence than the one installed does not apply, so a licence change is reviewed again.

## TAA edition

The same source builds two editions (PRV-07). The **standard** edition has every
provider and model. The **TAA** edition leaves out the providers of companies
domiciled in China (DeepSeek, Moonshot AI and Kimi, Minimax, z.ai, Qwen Code and
the Pi SDK's Qwen, Xiaomi and Ant Ling plans), every Chinese-origin model in the
fetched and built-in model lists (`taaRestrictedModelIdPattern` in
`packages/shared/src/config/taa.ts`), and OpenRouter routes through
Chinese-domiciled hosts. A saved connection to one of them is refused with
"… is not available in this edition of Nexgile Code".

```bash
bun run electron:build:taa          # the app in apps/electron/dist
bun run build --taa                 # an installer
cat apps/electron/dist/.nexgile-edition   # nexgile-edition:taa
```

The edition is baked into the bundles at build time. Nothing reads it at run
time, so no environment variable or managed setting on an installed build can
change it. When building, `NEXGILE_EDITION=taa` alone in a shell or `.env` is
ignored with a warning; only `--taa` or the scripts above make a TAA build. The
main process logs `[edition] nexgile-edition:<edition>` at startup.

Each edition has its own update feed, so an update never turns a TAA install
into a standard one. The standard edition reads `releases/` and the TAA edition
`releases/taa/` on the same site (`editionReleasesFolder` in
`packages/shared/src/nexgile-services.ts`; with `NEXGILE_UPDATE_URL` set, a TAA
build reads `<that url>/taa`). The app picks its tree from the edition baked
into it, for updates (`latest`, `beta`), Settings > install a different version
(`versions.json`, `v<version>/`) and the version manifest. `bun run build --taa`
also writes `releases/taa/latest` as the feed into the installer's
`app-update.yml`.

```
releases/taa/latest/latest*.yml        # the TAA edition's stable channel
releases/taa/beta/latest*.yml          # its beta channel
releases/taa/v<version>/...            # its installers
releases/taa/versions.json             # its version list
```

Publish a TAA release with `--edition taa`:

```bash
bun run scripts/build.ts --taa --release
bun run release:publish --artifacts <dir> --version <version> --edition taa \
  --verify-url https://code.nexgile.com
```

In GitHub Actions, run **Release** by hand with **Edition** set to `taa`. A tag
push always releases the standard edition. A TAA publish never uploads the site
(docs, relay page, install scripts) and never touches `releases/` outside
`releases/taa/`.
