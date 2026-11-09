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
2. builds on native runners: macOS arm64 (`macos-15`), macOS x64
   (`macos-15-intel`), Windows x64 and Linux x64, each with
   `bun run build --release`, which refuses to start unless signing is fully set up
   and makes electron-builder fail rather than produce an unsigned macOS or Windows build;
3. checks every signature (`bun run release:verify-signature --require-signed`):
   - macOS: `codesign --verify --deep --strict`, a Developer ID Application
     authority from your team, hardened runtime, a secure timestamp, Gatekeeper
     (`spctl`) accepting it as **Notarized Developer ID**, and a stapled ticket.
     This is what lets the app open without the "unidentified developer" block;
   - Windows: `Get-AuthenticodeSignature` on the installer and `Nexgile Code.exe`:
     status Valid, signer CN equal to `NEXGILE_WIN_PUBLISHER_NAME` (the
     "Verified publisher" Windows shows), and a timestamp;
4. publishes to the update feed (`bun run release:publish`) and downloads it back
   from the site to check it is served correctly.

To try the pipeline without secrets, run the workflow by hand (Actions >
Release > Run workflow) with **dry run** on. Builds are unsigned and the
would-be site folder is attached to the run as `release-site-dry-run`.

## What gets published

```
releases/<version>/   installers, .blockmap files, latest-mac.yml, latest.yml,
                      latest-linux.yml, manifest.json, SHA256SUMS
releases/latest/      the same files for the newest release
releases/versions.json  every published release, newest first
docs/, auth/callback/, install-app.sh, install-app.ps1   the site (bun run site:build)
```

Installers are `Nexgile-Code-arm64.dmg`/`.zip`, `Nexgile-Code-x64.dmg`/`.zip`,
`Nexgile-Code-x64.exe` and `Nexgile-Code-x64.AppImage`. The two macOS builds'
feeds are merged into one `latest-mac.yml`; every feed entry carries an `arch`
field for the install scripts. Before uploading, every installer's size and
SHA-512 are checked against its feed, and all four platforms must be present.

Upload order keeps clients consistent: the version folder first (installers
before the feeds that point at them), then `releases/latest/`, then
`versions.json`. `releases/latest/` only moves when the release is the newest
one, so a hotfix for an older line does not downgrade everyone. Publishing a
version twice is refused unless `--force` is passed. Versioned installers are
cached as immutable; `latest/` feeds and `versions.json` are served `no-cache`.

## Secrets and settings

Add these to a GitHub **environment named `release`** (Settings > Environments),
which the build and publish jobs use. "Secret" means an environment secret;
"variable" means an environment variable (not secret).

### macOS: Developer ID signing and notarization

Needs an Apple Developer Program membership (organization) and a
**Developer ID Application** certificate.

| Name | Kind | What it is |
|---|---|---|
| `MACOS_CERTIFICATE_P12_BASE64` | secret | The Developer ID Application certificate and private key exported from Keychain Access as .p12, base64-encoded (`base64 -i cert.p12`) |
| `MACOS_CERTIFICATE_PASSWORD` | secret | The .p12 export password |
| `APPLE_TEAM_ID` | secret | 10-character Team ID (developer.apple.com > Membership) |
| `APPLE_ID` | secret | Apple ID email of a team member, used by notarytool |
| `APPLE_APP_SPECIFIC_PASSWORD` | secret | App-specific password for that Apple ID (appleid.apple.com > Sign-In and Security) |

Instead of `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` you can notarize with an
App Store Connect API key (Users and Access > Integrations > Team Keys, role
Developer): `APPLE_API_KEY_P8` (the .p8 file contents), `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`.

### Windows: Authenticode

Since June 2023 code-signing keys must live in a hardware module, so a plain
.pfx is no longer issued for new certificates. Pick one method:

**Azure Trusted Signing (recommended).** Create a Trusted Signing account and a
Public Trust certificate profile in Azure (identity validation for Nexgile
Technologies), and an app registration (service principal) with the
"Trusted Signing Certificate Profile Signer" role on it.

| Name | Kind | What it is |
|---|---|---|
| `NEXGILE_AZURE_SIGNING_ENDPOINT` | variable | Account endpoint, e.g. `https://eus.codesigning.azure.net` |
| `NEXGILE_AZURE_SIGNING_ACCOUNT` | variable | Trusted Signing account name |
| `NEXGILE_AZURE_SIGNING_PROFILE` | variable | Certificate profile name |
| `AZURE_TENANT_ID` | secret | Directory (tenant) ID of the app registration |
| `AZURE_CLIENT_ID` | secret | Application (client) ID |
| `AZURE_CLIENT_SECRET` | secret | Client secret |

**A .pfx certificate** (only for an existing exportable certificate):
`WINDOWS_CERTIFICATE_PFX_BASE64` (secret, base64 of the .pfx) and
`WINDOWS_CERTIFICATE_PASSWORD` (secret).

**A certificate in the Windows certificate store** (hardware token or cloud HSM
on a self-hosted runner): set `NEXGILE_WIN_CERT_SHA1` to its thumbprint.

For every method also set:

| Name | Kind | What it is |
|---|---|---|
| `NEXGILE_WIN_PUBLISHER_NAME` | variable | The certificate's subject CN exactly, e.g. `Nexgile Technologies Private Limited`. Windows shows it as the verified publisher; the build checks the signature against it, and the app refuses updates signed by anyone else |

A signed installer shows Nexgile as the verified publisher straight away.
SmartScreen's "unrecognized app" prompt is a separate reputation check that
fades as downloads of signed builds accumulate; it is not removed by signing alone.

### Linux

AppImages are not code-signed. `SHA256SUMS` is published in each release folder
(`sha256sum -c SHA256SUMS`), and the feeds carry SHA-512 checksums that the
updater and installers verify.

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
