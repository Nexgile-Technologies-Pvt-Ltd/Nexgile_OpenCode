# Releasing Nexgile Code

Nexgile Code ships signed installers for macOS, Windows and Linux through the
Nexgile update feed at `https://code.nexgile.com/releases` (issue #5; the feed
itself is issue #1). The app's auto-updater, Settings > install a different
version, and the `install-app.sh` / `install-app.ps1` installers all read from
there. So does the program for the terminal, `nexgile` (CLI-1,
[`docs/terminal/README.md`](terminal/README.md)): it is built, signed and published
with the app, in the same folder and under the same signed list.

## Cutting a release

```bash
bun run release 1.0.0-rc.1      # sets the version in every package.json and bun.lock
# write apps/electron/resources/release-notes/1.0.0.md from next.md (a release candidate uses
# the notes file of its version), with at least one bullet under a heading
git commit -am "Release 1.0.0-rc.1"
git push origin main            # then wait until Validate and Tests pass on this commit
git tag v1.0.0-rc.1
git push origin v1.0.0-rc.1     # starts the Release workflow (only Aryan may create v* tags)
```

The version follows [Versions](#versions). The **Release** workflow
(`.github/workflows/release.yml`) then:

1. **checks the version** (`prepare`, `bun run check-version --tag v1.0.0-rc.1`):
   the tag names the app version and is `v` plus `MAJOR.MINOR.PATCH`, optionally
   `-rc.N` or `-beta.N`; the version has its release notes file
   (`scripts/release/notes.ts`); and it is newer than every version of its line
   (`MAJOR.MINOR`) in `versions.json` on the release host (a 404 means nothing is
   published yet; a host that cannot be read fails a real release). A tag without a
   notes file fails here, naming the file, before any build starts;
2. **checks the commit** (the release gate, `scripts/release/gate.ts`, real
   releases only): it must be on `main` or a `release/*` branch, its newest
   Validate run must have passed, and so must the Linux jobs of its newest Tests run
   (the Windows and macOS jobs are not required yet, see `docs/ci.md` "Required
   checks"; the job summary says so). It names the run or the commit that stopped
   it. A Windows or macOS job of that Tests run that did not pass does not stop
   the release, but the log has a warning that names it and the summary lists it,
   so read it before you let the release go on;
3. builds on native runners, one per platform and architecture (issue #88):
   macOS arm64 (`macos-15`) and x64 (`macos-15-intel`), Windows x64
   (`windows-latest`) and arm64 (`windows-11-arm`), Linux x64 (`ubuntu-latest`)
   and arm64 (`ubuntu-24.04-arm`), each with `bun run build --release`, which
   refuses to start unless signing is fully set up and makes electron-builder fail
   rather than produce an unsigned macOS or Windows build. The program for the
   terminal is built by the job `terminal` on the same six machines
   (`apps/terminal/scripts/build.ts --release`, the same certificates and the same
   refusal), then installed with its install script and tried there
   (`apps/terminal/scripts/try.ts`). The six entries and the eighteen manifest keys a
   release needs (twelve of the app, six of the program for the terminal) live in one
   place, `scripts/release/matrix.ts`, which `prepare` writes as the job's matrix;
4. checks every signature (`bun run release:verify-signature --require-signed`):
   - macOS: `codesign --verify --deep --strict`, a Developer ID Application
     authority from your team, hardened runtime, a secure timestamp, Gatekeeper
     (`spctl`) accepting it as **Notarized Developer ID**, and a stapled ticket.
     This is what lets the app open without the "unidentified developer" block;
   - Windows: `Get-AuthenticodeSignature` on the installer and `Nexgile Code.exe`:
     status Valid, signer CN equal to `NEXGILE_WIN_PUBLISHER_NAME` (the
     "Verified publisher" Windows shows), and a timestamp;
   - Linux: the AppImage, `.deb`, `.rpm` and `.pacman` are all there and the
     `.rpm`'s OpenPGP signature verifies against the release key;

   then checks each installer's size and the installed (unpacked) app's size
   against the `installer` budgets in `apps/electron/quality/budgets.json`
   (`scripts/check-installer-budgets.ts`, dry runs too; docs/quality.md
   "Installer and installed-size budgets");
5. installs the Linux packages it built on every supported distribution, updates
   and uninstalls them ([Linux packages](#linux-packages), `linux-packages.yml`
   called with `release-artifacts: true`); nothing is published unless that passes;
6. publishes to the update feed (`bun run release:publish`), signing `SHA256SUMS`
   with the release key, and for the app with the update key (`SHA256SUMS.sig`,
   [How updates are checked](#how-updates-are-checked)), and downloads it back from
   the site to check it is served correctly. The one line `versions.json` shows in Settings > install a
   different version is the **notes** input, or, when it is empty (always for a
   tag push), the bold titles of the notes file's bullets. A stable release starts
   at a share of installs (`NEXGILE_ROLLOUT_START_PERCENT`, 10 when unset; a beta
   release at every install), raised later with the Rollout workflow
   ([Staged rollout](#staged-rollout)). The files of
   `releases/<version>/` are also kept as the run's artifact `release-<version>`
   (14 days);
7. makes the **GitHub Release** of the tag (`github-release`,
   `scripts/release/github-release.ts`): a draft with the notes file as its body,
   every file of `releases/<version>/` as an asset, checked against `SHA256SUMS`
   (names and sizes) before the draft is published. It is a prerelease when the
   version went to the beta channel, and marked latest only when `releases/latest/`
   moved. Only this job may write to the repository (`contents: write`), and it gets
   no bucket or signing secret;
8. for a release candidate (a `v*-rc.*` tag), starts the update test
   (`update-e2e.yml`, [Update tests on macOS and Windows](#update-tests-on-macos-and-windows))
   as a run of its own (`update-e2e`, which may only start a workflow run:
   `actions: write`), so this run and the `release` concurrency group that a halt
   waits for are not held for the hour it takes.

`publish` and `github-release` write a job summary: version, edition, channel,
whether `latest/` and `beta/` moved, the number of files, the SHA-256 of
`SHA256SUMS`, the signing key's fingerprint, the app update key's id and the GitHub
Release's address.
Read it first when a run fails.

A real release always runs from its tag: a by-hand run with **dry run** off must be
started on the tag (Run workflow > Use workflow from > the tag), or `prepare` stops.

**By hand** (Actions > Release > Run workflow):

| Input | What it does |
|---|---|
| **dry run** (on by default) | Builds unsigned, uploads nothing, skips the release gate and only warns about the published versions. It uses no environment, so it runs on `main` under the tag-only rule too. The would-be site folder is the artifact `release-site-dry-run` (7 days), and `github-release` checks it and prints the `gh` commands it would run |
| **only** (`all`, `darwin`, `win32`, `linux`) | Builds that platform only. Such a run publishes nothing and makes no GitHub Release unless it is a dry run, where `publish` requires only that platform's files |
| **notes** | The one line for `versions.json`; empty takes the notes file's titles |
| **edition** | `standard`, or `taa` ([TAA edition](#taa-edition)) |
| **force** (off by default) | Passes `--force` to `publish.ts` and lets `prepare` accept a version already listed. Only to finish a publish that stopped part-way ([When a release fails](#when-a-release-fails)): it replaces files of a version users may already have downloaded |
| **rollout percent** (empty by default) | The share of installs (0 to 100) the `latest/` and `beta/` feeds offer the release to at first (`publish.ts --rollout`, [Staged rollout](#staged-rollout)); empty takes `NEXGILE_ROLLOUT_START_PERCENT` (10 when unset) for a stable release and 100 for a beta |
| **depth reason** (empty by default) | One sentence why it is all right that numbers of Specs fell since the last stable release. Only when the step **Specs in depth** of `prepare` stopped the release ([A release](test-scenarios/depth/nights.md#a-release)); the step and this input come with the patch in #2235 |

## Before a stable release

A release candidate (`-rc.N`) goes through the manual pass of
[`docs/test-scenarios/release-checklist.md`](test-scenarios/release-checklist.md) (DSK-07) before its
stable version is tagged: real provider accounts and sign-ins, usage and balance, the marketplaces
against the real registries, screen readers, the keyboard and a custom theme, managed settings, the TAA
installers and uninstalling, on every system. Each failure gets a `[DSK-07 finding]` issue linked from
its row, and the owner decides which of them the release waits for (DSK-16).

### The go/no-go list

Every stable release (the first one is DSK-16, #465) is decided on this list. Copy the table into the
release's issue, fill **Result** for each line (passed, failed, or accepted by the owner in writing, with
a link) and attach the evidence without personal data. A line that fails makes the release a no-go until
it is fixed or the owner accepts it in writing.

| Line | Evidence | Result |
|---|---|---|
| The candidate `vX.Y.Z-rc.N` has been on the beta channel for at least 3 days (Proposed) with no halt | `versions.json` date | |
| Validate and Tests are green on the candidate's commit on Linux, Windows and macOS | run links (DSK-06, DSK-12) | |
| The DSK-07 checklist is filled for this candidate (or the owner's shortened version, with the reason) | checklist link | |
| Every `[DSK-07 finding]` issue is closed, or the owner marked it "not blocking" with a reason | issue list | |
| Signatures: `verify-signature.ts --require-signed` passed in all six build jobs (the Release run's **Check signatures**), DSK-01's check of the app inside both DMGs (`spctl --assess --type execute -vv` and `xcrun stapler validate` on the mounted app), `Get-AuthenticodeSignature` on both `.exe`, `gpg --verify SHA256SUMS.asc` and the DSK-15 update signature (`SHA256SUMS.sig`, named in `publish`'s summary) | command output | |
| `check-notices.ts` passed in all six build jobs (**Check licences and notices**, DSK-14) | run link | |
| Crash reports from the candidate reach Sentry with readable stack traces, and none before consent (DSK-08) | Sentry link, without user data | |
| The update from the previous candidate to this one worked on every system (DSK-05 step 7, DSK-15) | rehearsal record | |
| The halt and way back were rehearsed on this release line ([A bad release](#a-bad-release), [Rehearsing the launch](#rehearsing-the-launch)) | rehearsal record | |
| The download page, install guide, privacy page, security contact and support contact are live (DSK-08, DSK-09) | URLs | |
| [Supported systems](#supported-systems) and `installing.md` list only systems backed by the closing comments of DSK-03, DSK-05, DSK-06, DSK-07 and DSK-12 | the section with its run links | |
| `apps/electron/resources/release-notes/X.Y.Z.md` has a "Known issues" heading listing each accepted finding | file link | |
| Specs in depth: no number fell since the last stable release (`bun run specs:depth gate`), or a person says in one sentence why it is all right ([A release](test-scenarios/depth/nights.md#a-release)) | the output of the command, or the summary of `prepare` | |
| Size and speed numbers (DSK-10, information only, not a gate) | job summary link | |
| The candidate's Electron major is one of the latest three stable majors and its patch is the newest of that major at tag time (`bun scripts/check-electron-support.ts --release`, **Check the shipped Electron is supported** in `prepare`, DSK-17) | job log line of `prepare` | |
| Dependency advisories: `bun audit --audit-level=high --json` on the candidate's commit, filtered to the packages in DSK-14's `apps/electron/dist/meta/desktop-packages.json`, lists no high or critical advisory without an owner note (package, advisory id, why it is not reachable or the fix date) | command output | |
| No open issue labelled `product: desktop` with priority P0 or P1 that is a security bug (title or label `security`), apart from those the owner accepted in writing | issue search link | |
| Expiry dates more than 90 days away: the Developer ID Application certificate (DSK-01), the Windows signing certificate or Azure client secret (DSK-02), the Linux release key (`gpg --list-keys`, DSK-03), the `Expires` of `security.txt` (DSK-08); the Ed25519 update key has no expiry (DSK-15) | the dates | |
| Offline backups exist for the `.p12`, the `.p8`, the Linux release key with its revocation certificate, and the update signing key (owner confirms; locations not posted) | owner comment | |
| The privacy, security and support contacts each acknowledged a test message within 48 hours in the last 30 days (DSK-08 step 12) | dates | |
| The Sentry alert rules sent their test notifications in the last 30 days (DSK-08 step 11) | screenshot | |
| The network capture of DSK-08 step 7 was repeated on this candidate on one OS, with no new host (or the owner confirms no network code changed since the last capture) | host list | |
| The owner (or counsel) confirmed this candidate's `THIRD_PARTY_LICENSES.txt`, or its diff against the last confirmed list has no new licence type (DSK-14) | comment link | |

### Freeze, go and publish

1. **Freeze.** When the owner names the candidate, only fixes for this release merge to `main` until the
   stable tag. A fix after the candidate means a new candidate (`rc.N+1`), and the lines on the beta
   days, green checks, checklist, signatures, notices, update, Electron support, advisories and network
   capture are checked again for it.
2. **Go.** The owner (Aryan, or the person he names) comments "go for X.Y.Z from rc.N" on the release's
   issue with the filled table, and may change the thresholds of [Watch and widen](#watch-and-widen) in
   that comment. "No-go" names the lines that failed.
3. **Publish.** On `main`, at the candidate's commit: `bun run release X.Y.Z`, commit, push `main` only,
   wait for Validate and Tests to pass on that commit, then tag `vX.Y.Z` and push the tag (not the single
   `git push origin main vX.Y.Z` the script prints). `git log vX.Y.Z-rc.N..vX.Y.Z --oneline` then shows
   only the version commit. The release starts at `NEXGILE_ROLLOUT_START_PERCENT` ([Staged rollout](#staged-rollout)).
   Check that the four feeds of `releases/latest/` and `releases/beta/` name `X.Y.Z` with
   `stagingPercentage` set, `versions.json` lists it without `"channel": "beta"`, and the GitHub Release
   is published, not a prerelease, and marked Latest:

   ```bash
   for f in latest latest-mac latest-linux latest-linux-arm64; do curl -fsS "https://code.nexgile.com/releases/latest/$f.yml" | grep -E "^version|stagingPercentage"; done
   gh release view vX.Y.Z --json isDraft,isPrerelease
   gh release list --json tagName,isLatest --jq '.[] | select(.isLatest) | .tagName'
   ```

### Watch and widen

Proposed thresholds; the owner may change them in the go comment.

- **Watch** twice a day: Sentry issues filtered by `release:X.Y.Z`, Sentry's release health for `X.Y.Z`
  (crash-free sessions and crash-free users, from consenting installs only), DSK-05's update errors
  (`update.stage`), new GitHub issues and the support address.
- **Halt** ([A bad release](#a-bad-release), Rollout with **percent** 0) on any data-loss or security bug,
  a new crash group that reaches more than 1% of the users reporting for this release, or crash-free
  sessions below 99.5% over the last 24 hours once at least 200 sessions are reported (DSK-08's alert
  rule).
- **Widen** after 48 hours without a halt and with crash-free sessions at or above 99.5% to 50%; after 48
  more, to 100%. Before each raise, read the support address and the GitHub issues: reports come only
  from users who agreed to crash reports, so a quiet Sentry is not proof.
- **Record** each change in [the rollout record](#the-rollout-record).
- **After 100%**, install from `https://code.nexgile.com/download/` on clean machines (macOS 15 Apple
  silicon and Intel, Windows 11 x64 and Arm, Ubuntu 24.04 x64 with the `.deb` and the AppImage, Fedora 44
  with the `.rpm`): each opens with no OS warning, shows `X.Y.Z` in Settings > App > About and shows the
  licence files. On one machine per OS with the candidate installed, Check Now offers `X.Y.Z` and
  installs it. Seven days after 100%, post the summary (versions, dates, rollout steps, crash numbers,
  issues found) on the release's issue.

`scripts/release/release-health.ts` applies the halt rules to release-health numbers. Until the Sentry
project exists (#580) it reads them from a local capture endpoint, which a build made with
`NEXGILE_SENTRY_DSN=http://rehearsal@127.0.0.1:<port>/1` sends what it would send Sentry:

```bash
bun scripts/release/release-health.ts capture --port 9700 --out dist/rehearsal/envelopes.jsonl   # runs until stopped
bun scripts/release/release-health.ts health --release X.Y.Z --envelopes dist/rehearsal/envelopes.jsonl
# Release X.Y.Z: 3 sessions (1 crashed, 0 abnormal, 0 errored), crash-free sessions 66.66%, 2 users reporting
#   crash group (new): Error: ...: 1 events, 1 users (50%)
# HALT: new crash group "Error: ..." reached 1 of 2 users (50% > 1%)
```

It counts a session once, by its worst status (the app sends it when the run ends, or as `crashed`
when it crashes), crash-free sessions as Sentry does (sessions that did not end crashed), users by the
crash report ID, and a crash group (an unhandled error or a native crash) as new when no other release
in the capture has it.

### The rollout record

One table on the release's issue, one row per change of the share (the start, each raise, a halt, a
pointing back), with the numbers read at that moment. `release-health.ts record` appends a row, with the
values read from Sentry by hand or, in a rehearsal, from the capture file:

| Time (UTC) | Version | Change | Reason | Crash-free sessions | Sessions | Users reporting | Source |
|---|---|---|---|---|---|---|---|
| 2027-01-12 09:30 | 1.0.0 | 0% → 10% | published from v1.0.0 | n/a | 0 | 0 | Sentry release health |
| 2027-01-14 10:05 | 1.0.0 | 10% → 50% | 48 h, no halt, support and issues read | 99.82% | 1140 | 412 | Sentry release health |
| 2027-01-15 16:40 | 1.0.0 | 50% → 0% (halt) | new crash group "TypeError: …" at 1.4% of users (#612) | 99.61% | 2980 | 1102 | Sentry release health |

```bash
bun scripts/release/release-health.ts record --file rollout-record.md --version 1.0.0 --change 10-50 \
  --reason "48 h, no halt, support and issues read" --crash-free 99.82 --sessions 1140 --users 412
```

A halt also records the time from the decision to the end of the Rollout run ([A bad release](#a-bad-release)).

### Rehearsing the launch

Before the first stable release, the whole launch runs once against the local release site
("Rehearsing a release on the local stack" under [Publishing to code.nexgile.com](#publishing-to-codenexgilecom)) with throwaway
keys and the capture endpoint above: two builds A and B with the capture endpoint's DSN baked in,
installed on Linux (`.deb` and AppImage) and Windows (the test certificate of
[Windows: Authenticode](#windows-authenticode)), B published at 10%, raised to 50% and installed, a halt
when B's numbers meet a halt rule, 100%, and `--point-latest-to A`, each change written to a rollout
record with the capture's numbers. `installed-package.e2e.ts`'s staged rollout test does the install,
update and rollout steps on Linux with `NEXGILE_E2E_ROLLOUT_SITE` set and writes the record when
`NEXGILE_E2E_ROLLOUT_RECORD` and `NEXGILE_E2E_CAPTURE_ENVELOPES` are set too; Windows runs the same test
in `windows-signing.yml`'s `update` job. The test reads the DSN from the running app and, when no capture
answers there, starts one itself on that port, writing to `NEXGILE_E2E_CAPTURE_ENVELOPES`: on Windows
runners the capture an earlier workflow step starts has stopped by the time the test runs (run 49151026821).
When B's error never reaches the capture, the test attaches `rehearsal-probe.json` (the DSN, the crash-report
choice, whether the app reaches the capture, and the app's Sentry queue). Record the result on DSK-16 (#465).

## Versions

Nexgile Code numbers its releases with [Semantic Versioning 2.0.0](https://semver.org/)
`MAJOR.MINOR.PATCH`, its own history from the first public version on (DSK-04). **The
first public version is `1.0.0`**, with candidates `1.0.0-rc.N` (the owner's decision on
[#428](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/428#issuecomment-7363074702),
2 December 2026): `main` holds the merge of upstream Craft Agents 0.16.2, so a first
Nexgile release called `0.16.0` would look older than the upstream code it contains,
while `1.0.0` starts Nexgile's own line and is newer than every `0.x` number in
`versions.json`. Before it, the app's version was the number of the last merged
upstream release. The version policy below and the release gate are accepted as
written.

- **PATCH** for fixes only.
- **MINOR** for new features, or an upstream merge that brings features.
- **MAJOR** when settings, data folders or managed settings change in a way an older
  app cannot read.
- **Release candidates** are `X.Y.Z-rc.N` and **betas** `X.Y.Z-beta.N` (N from 1);
  both go to the beta channel. A beta sorts before a release candidate of the same
  version, and `rc.10` after `rc.9`. Every stable version has had at least one
  candidate on the beta channel first.
- The app's version follows its own history, not upstream's: the merge commit of an
  upstream merge names the upstream tag instead (upstream's own `vX.Y.Z` tags are
  kept under `upstream-tags/`, FND-07, so they cannot start a release).
- A **hotfix of an older line** is a PATCH of that line (`1.0.3` after `1.1.0`).
  It is published as usual; `releases/latest/` moves only for the newest stable
  version, so nobody is moved back.

`bun run check-version --tag <tag>` (the `prepare` job) refuses a tag that is not `v`
plus a version in this form (`v1.0`, `v1.0.0.1`, `release-1.0.0`,
`v1.0.0-alpha.1` and `v1.0.0-rc.0` are refused), and a version that is not newer
than every version of its line (`MAJOR.MINOR`) already in the edition's
`versions.json`. A dry run only warns about the published versions;
`bun run check-version --release --dry-run` runs the same checks on the app version
without a tag.

## What gets published

```
releases/<version>/   installers, .blockmap files, latest-mac.yml, latest.yml,
                      latest-linux.yml, latest-linux-arm64.yml, manifest.json,
                      nexgile-<system>.tar.gz or .zip (the program for the terminal),
                      SHA256SUMS, SHA256SUMS.asc, nexgile-code-release-key.asc,
                      SHA256SUMS.sig (the app's update signature, DSK-15)
releases/latest/      the same files for the newest stable release (its feeds may carry stagingPercentage)
releases/beta/        the same files for the newest release, beta or stable (likewise)
releases/versions.json  every published release, newest first (betas marked "channel": "beta")
docs/, auth/callback/, install-app.sh, install-app.ps1,
install-terminal.sh, install-terminal.ps1                the site (bun run site:build)
```

The GitHub Release `v<version>` of the tag holds the same files as `releases/<version>/`
and the notes file as its body. The repository is private, so only people with
access to it can download them there; users download from the update feed.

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

**The program for the terminal** has one archive for each system,
`nexgile-<darwin|linux>-<arch>.tar.gz` and `nexgile-win32-<arch>.zip`, about 350 MB
each. It has no feed: `nexgile update` and the install scripts read `manifest.json`,
where the archives stand as `terminal-<system>`. Its build writes the version, size
and SHA-256 of the archive into a note beside it (`nexgile-<system>.json`, which is
not published), and publishing refuses an archive that is not the one of its note, or
of another version. The version is not in the name of the file, so the address in
`releases/latest/` stays the same. A TAA release has no program for the terminal.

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
`packages/agent-resources/resources/docs/managed-settings.md`). An organization that sets `appUpdates` to `off`
installs each version itself: its apps ask the release area for nothing, so a release reaches them only through
that organization's own rollout, a security fix included. Versioned installers are
cached as immutable; `latest/` feeds and `versions.json` are served `no-cache`.

### The program for the terminal in package managers

`publish` also writes what three package managers need to know about the release and
keeps it for 90 days as the artifact `package-managers-<version>`
(`apps/terminal/scripts/package-managers.ts <manifest.json> <folder>`). **Nothing hands
it in by itself:** each place wants an account of the owner. The addresses in the files
lead to `releases/<version>/`, so do this after the release is out.

| Folder | For | What the owner does with it |
|---|---|---|
| `homebrew/Casks/nexgile.rb` | macOS and Linux | Once: a public repository `homebrew-tap` in the organisation on GitHub. Each release: put the file into its folder `Casks`. People then type `brew install --cask nexgile-technologies-pvt-ltd/tap/nexgile`. A release candidate has no such file |
| `winget/manifests/n/Nexgile/Terminal/<version>/` | Windows | A pull request with this folder to the list of winget; `winget validate <folder>` checks it before. The first one is looked at by a person there |
| `npm/` | every system with Node 18 or later | `npm publish <folder>` with an account of the organisation `nexgile` on npm. A release candidate goes out under the name `next` and never becomes what `npm install` takes by itself |

The package of npm is small and holds no program, because npm takes no file as large as
ours (it is known to refuse files of more than about 200 MB). Its first start fetches the
version of the package with `install-terminal.sh` or `.ps1` and holds it against the
SHA-256 in the package. After that `nexgile update` works there as everywhere. Homebrew
and winget update the program themselves, and `nexgile update` says so.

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

**Dry runs, while the Apple secrets wait on #580.** A dry run builds unsigned, and
its **Check signatures** step runs without `--require-signed`. Each app (in
`release/mac*`, inside each `.dmg` and inside each `.zip`) is then copied to a
scratch folder and signed ad hoc there (`codesign --force --deep --sign -`). The
check passes only if the copy verifies (`codesign --verify --deep --strict`) and the
same copy with one byte changed does not: a byte of `app.asar` if the app has one, else
(today, `asar: false`) a byte in the middle of the signed range of its main executable
`Contents/MacOS/Nexgile Code`, which the ad hoc signature hashes. The log line then reads
`Notarization: skipped, it needs a Developer ID signature`. A dry run never reports
notarization as passed. The release's own files are never changed. An ad hoc
signature still fails `--require-signed`, since it has no Developer ID, team or
ticket. While no Apple secret is set, the **Build** step logs `Code signing:
darwin: unsigned`, then `Not a release build, so it goes on without these` with each
missing setting on a line of its own (a release build stops on the same list), and
the dry run goes on. A dry run has no `release` environment (`release.yml`), so
secrets kept there reach only a release.

### Windows: Authenticode

Every installer (x64 and arm64), the uninstaller inside it and `Nexgile Code.exe`
must be signed by Nexgile Technologies with a timestamp (DSK-02, #395). Since
June 2023 code-signing keys must live in a hardware module, so a plain .pfx is
no longer issued for new certificates. Which method depends on where the company is
registered.

**Method chosen** (the owner's decision on
[#395](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/395#issuecomment-7363075367),
2 December 2026): **Artifact Signing** if Nexgile's registered country is on
Microsoft's eligible list; **if it is not, an OV code-signing certificate whose key
lives in Azure Key Vault Premium** (a cloud HSM, which D2 already uses). Both sign on
GitHub-hosted Windows runners, so neither needs a hardware token or a self-hosted
runner. The identity validation, the Azure account and the secrets are Aryan's: he
states the company's country and starts the validation. Record here which of the two
it is once he has.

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

**A certificate in Azure Key Vault Premium** (the method when the company cannot
use Artifact Signing). The certificate authority issues an OV code-signing
certificate for a key that Key Vault makes in its HSM and never exports.
AzureSignTool sends Key Vault each file's SHA-256 digest and writes the signature it
gets back (`scripts/release/azure-key-vault-sign.cjs`, electron-builder's sign hook,
which `signing.ts` sets as method `azure-key-vault`). `release.yml` and
`update-e2e.yml` install AzureSignTool 7.0.1 (`dotnet tool install --global
AzureSignTool --version 7.0.1`) on the Windows jobs when
`NEXGILE_AZURE_KEY_VAULT_URL` is set. To set it up:

1. Create a Key Vault with the **Premium** tier (HSM-backed keys) and Azure RBAC
   permissions, in Nexgile's Azure subscription.
2. Create the certificate in the vault with a non-exportable `RSA-HSM` key (3072
   bits), issuer "Certificate issued by a non-integrated CA", and the subject
   `CN=<the company's legal name>, O=<the same>, L=..., C=...` as the CA's
   validation will show it. Download the CSR, have the CA issue the certificate
   for it (choose a CA that accepts Azure Key Vault Premium as the key's HSM), and
   merge the issued certificate into the vault.
3. Make an app registration (service principal) with the roles **Key Vault
   Certificate User** and **Key Vault Crypto User** on that vault only.

| Name | Kind | What it is |
|---|---|---|
| `NEXGILE_AZURE_KEY_VAULT_URL` | variable | The vault's URI, e.g. `https://nexgile-signing.vault.azure.net` |
| `NEXGILE_AZURE_KEY_VAULT_CERTIFICATE` | variable | The certificate's name in the vault |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` | secret | The app registration, as for Artifact Signing above (the same names: only one of the two methods is set up) |

When both methods' variables are set, Artifact Signing is used. Each file gets a
SHA-256 signature with an RFC 3161 timestamp from `http://timestamp.digicert.com`.
The client secret reaches AzureSignTool on its command line; the hook never prints
that command line, and a failure names only the file and the exit code. Rotate the
secret as for Artifact Signing.

**A certificate on a hardware token** (only if neither method above is open): it
signs only on the machine that holds it, so the x64 Windows build moves to a
self-hosted runner:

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
| `NEXGILE_WIN_PUBLISHER_NAME` | variable | The company's legal name, exactly as the identity validation shows it (Artifact Signing's identity validation, or the CA's for a Key Vault certificate), which is the certificate's subject CN, e.g. `Nexgile Technologies Private Limited`. Windows shows it as the verified publisher; the build checks the signature against it, and the app refuses updates signed by anyone else |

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

**On Arm Windows** (`windows-11-arm`, or an Arm self-hosted runner) the methods that
run signtool (a .pfx, a certificate in the store) sign with the Windows SDK's
`signtool.exe`: electron-builder's own download (winCodeSign 2.6.0) has x64 and ia32
builds only, and electron-builder looks for one matching Node's architecture.
`scripts/build.ts` sets `SIGNTOOL_PATH` to the newest SDK signtool under
`Windows Kits\10\bin` (arm64 first, else x64, which Windows runs emulated) and fails
with that explanation when there is none. A `SIGNTOOL_PATH` set by hand is kept.
Artifact Signing and Key Vault bring their own tools and are unaffected.
Every method signs with SHA-256 only (`win.signtoolOptions.signingHashAlgorithms` in
`electron-builder.yml`, a list, which the command line cannot give): the SDK's signtool
refuses electron-builder's extra SHA-1 signature, which it asks for without `/fd`, and no
supported Windows needs a SHA-1 signature.

**Checking the path without the company's certificate**
(`.github/workflows/windows-signing.yml`, by hand, Tuesdays, and on a push to `main`
that changes the signing code). On `windows-latest` and `windows-11-arm`,
`scripts/release/test-signing.ts cert` makes a self-signed code-signing certificate
(`New-SelfSignedCertificate -Type CodeSigningCert`, subject
`CN=Nexgile Code Test Signing (not for release)`, two days, key not exportable) in
`CurrentUser\My` and trusts it in `LocalMachine\Root` of that runner only. The build
then signs through the certificate-store method above (`NEXGILE_WIN_CERT_SHA1`), the
release's own electron-builder path. The job runs the check above with
`--require-signed`; `test-signing.ts check`, which runs `signtool verify /pa` on each
installer and `Nexgile Code.exe` (each must pass), and on a copy of each with one
byte changed (each must fail), and checks that `app-update.yml` names the publisher;
installs the app with `/S /currentuser`, checks the installed executable's signature
and starts it (`installed-package.e2e.ts`). The certificate cannot reach a release:
`test-signing.ts` runs only with `NEXGILE_TEST_SIGNING=1`, on a GitHub-hosted runner,
outside `release.yml`; `scripts/build.ts` refuses `--release` while
`NEXGILE_TEST_SIGNING=1` is set; the workflow has no environment and no secret
(`scripts/__tests__/test-signing.test.ts`).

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

**The release key is not made yet** (DSK-03 step 1, the owner's action): until
`NEXGILE_LINUX_GPG_PRIVATE_KEY` is set, a real Release run stops at the Linux builds
(`--release` refuses to start without it) and dry runs build unsigned Linux
packages. When the key is made:

- Keep the secret key and its revocation certificate offline, together. GnuPG 2.1
  and later writes the certificate to `~/.gnupg/openpgp-revocs.d/<fingerprint>.rev`
  when the key is made (`gpg --gen-revoke <fingerprint>` makes another).
- Set the two secrets in the `release` environment if the GitHub plan allows
  environment secrets for this private repository (DSK-04 step 1 records which):
  then only the Release workflow's `build` and `publish` jobs, which use that
  environment, can read them. As repository secrets any workflow could; either way
  no job of `linux-packages.yml` reads them (see [Linux packages](#linux-packages)).
- Publish the full fingerprint (`gpg --fingerprint <key id>`) where the release host
  cannot change it: set `RELEASE_KEY_FINGERPRINT` in `scripts/release/release-key.ts`
  (the download page shows it, DSK-09) and write the same value in the table below and in
  `packages/agent-resources/resources/docs/installing.md` ("Checking a download", shipped
  inside the app); `scripts/__tests__/build-nexgile-site.test.ts` fails while they differ. The public key is published in the
  same folder as the files it signs, so whoever could replace those files could also
  replace the key; users compare its fingerprint with `gpg --show-keys
  nexgile-code-release-key.asc` before `rpm --import`.
- Record the expiry date below (three years after it is made, `sign 3y`) and set a
  reminder 90 days before it; DSK-16 checks it before each stable release. To extend
  it, `gpg --quick-set-expire <fingerprint> 3y`, export the key again, update the
  secret and publish the public key again: the fingerprint stays the same, and
  users re-import the same key.

| Fingerprint | Made | Expires | Reminder (90 days before) | Backup and revocation certificate offline |
|---|---|---|---|---|
| *waiting for the owner* | | | | |

**If the key leaks:**

1. Revoke it: `gpg --import <fingerprint>.rev`, then publish the revoked public key
   (`gpg --armor --export <fingerprint>`) as `nexgile-code-release-key.asc` in the
   latest release folder and on the download page, with a notice.
2. Make a new key as above, replace the two secrets, and update the fingerprint
   table here and in `installing.md`.
3. Release a new version signed with the new key.
4. Tell users to remove the old key and import the new one after checking its
   fingerprint: `gpg --delete-keys <old fingerprint>`; for rpm, `rpm -q gpg-pubkey
   --qf '%{NAME}-%{VERSION}-%{RELEASE} %{SUMMARY}\n'` lists the imported keys and
   `sudo rpm -e gpg-pubkey-<version>-<release>` removes one.

The `.deb` and `.rpm` also install an AppArmor profile
(`apps/electron/build/linux/apparmor-profile` to `/etc/apparmor.d/nexgile-code`).
Ubuntu 24.04+ blocks unprivileged user namespaces for programs without one, which
stops Electron's sandbox and the agent sandbox (bubblewrap). The profile is
`unconfined` apart from allowing user namespaces. electron-builder's post-install
script only loads it where AppArmor runs and supports `abi/4.0`. The `apparmor` job of
`linux-packages.yml` checks it on the `ubuntu-24.04` and `ubuntu-24.04-arm` hosts (not in
a container, since AppArmor is the host's): with
`kernel.apparmor_restrict_unprivileged_userns=1`, as on an Ubuntu 24.04 desktop, it installs
build A's `.deb`, checks `aa-status` lists `nexgile-code`, and runs `installed-package.e2e.ts`
with `NEXGILE_E2E_APPARMOR=1` and `NEXGILE_E2E_CHROMIUM_SANDBOX=1`: the app runs as
`nexgile-code (unconfined)`, a command it starts may make a user namespace (as bubblewrap
does) where the test runner may not, and with Chromium's sandbox on, the renderer has a user
namespace of its own; the start and chat tests run with the sandbox on too.

### The app's update key

The app checks every update against its release's `SHA256SUMS.sig`, an Ed25519
signature made with this key ([How updates are checked](#how-updates-are-checked)).

| Name | Kind | What it is |
|---|---|---|
| `NEXGILE_UPDATE_SIGNING_KEY` | secret | The update key's private key, PEM (`-----BEGIN PRIVATE KEY-----`, as `openssl genpkey -algorithm ed25519` writes it). Read by the `publish` job only |

A real release stops without it, or when its public key is not in
`apps/electron/resources/update-keys/`; a dry run signs only when it is set.

### Publishing to code.nexgile.com

The site is an **S3 bucket behind CloudFront in the AWS account `nexgile-production`**
(the owner's decision on #428; D2 puts Nexgile's own environments on AWS). The DNS
records of `code.nexgile.com` and its certificate are in the same account. Creating
them waits for the AWS accounts and the delegation of the `nexgile.com` records, which
are Aryan's (#378, items 1 and 3). `publish.ts` writes to any S3-compatible store, so
the names below also fit another host.

| Name | Kind | What it is |
|---|---|---|
| `NEXGILE_RELEASES_S3_BUCKET` | secret | Bucket name |
| `NEXGILE_RELEASES_S3_ACCESS_KEY_ID` | secret | Access key with read/write on the bucket |
| `NEXGILE_RELEASES_S3_SECRET_ACCESS_KEY` | secret | Its secret |
| `NEXGILE_RELEASES_S3_ENDPOINT` | secret | Empty for AWS S3 (an endpoint is only for another S3-compatible store) |
| `NEXGILE_RELEASES_S3_REGION` | secret | The bucket's region (`us-east-2`, where D2 starts Nexgile's environments); defaults to `us-east-1` when empty |
| `NEXGILE_RELEASES_S3_PREFIX` | secret | Optional key prefix if the site is not at the bucket root |
| `NEXGILE_SITE_URL` | variable | Optional; where the published release is checked, where `prepare` reads `versions.json`, and what manifest.json links use (default `https://code.nexgile.com`) |

The access key needs read and write on that bucket only. What the public side must
do is in the [Owner checklist](#owner-checklist).

#### Rehearsing a release on the local stack

Until the real host exists (#580, section A), the local stack stands in for it. Its
S3 server (`bun run cloud:dev`, service `s3`) has the bucket `nexgile-dev-releases`
(seed `release-site`, docs/cloud/local-stack.md "Seeds"). Anyone may read its files,
as CloudFront serves the real site, while listing it and writing to it need the
stack's key. `publish.ts` publishes a Release dry run there with the stack's endpoint
and a throwaway update key. Nothing else changes: the same upload order, cache headers,
feeds and signatures as a real release, and an empty `NEXGILE_RELEASES_S3_ENDPOINT`
still means AWS.

```bash
# The dry run's build-* artifacts (Actions > the run > Artifacts), unpacked into one folder
gh run download <run id> --pattern 'build-*' --dir /tmp/dry-run

# A throwaway update key: its public part goes into the app's key folder (untracked), the private part to a file
bun scripts/release/update-key.ts throwaway --keys-dir apps/electron/resources/update-keys --private-out /tmp/update-key.pem

export NEXGILE_RELEASES_S3_ENDPOINT=http://127.0.0.1:9500 NEXGILE_RELEASES_S3_BUCKET=nexgile-dev-releases
export NEXGILE_RELEASES_S3_ACCESS_KEY_ID=nexgile NEXGILE_RELEASES_S3_SECRET_ACCESS_KEY=nexgile-dev-s3
export NEXGILE_SITE_URL=http://127.0.0.1:9500/nexgile-dev-releases   # manifest.json links and the check after the upload
export NEXGILE_UPDATE_SIGNING_KEY="$(cat /tmp/update-key.pem)"
bun run release:publish --artifacts /tmp/dry-run --version <version> --channel stable --verify-url "$NEXGILE_SITE_URL"

# The four feeds, manifest.json, SHA256SUMS and its signature, without a key
for f in latest.yml latest-mac.yml latest-linux.yml latest-linux-arm64.yml manifest.json SHA256SUMS SHA256SUMS.sig; do
  curl -fsS -o /dev/null -w "$f %{http_code}\n" "$NEXGILE_SITE_URL/releases/latest/$f"
done
```

An app built with that key folder updates from the rehearsal when it starts with
`NEXGILE_SITE_URL=http://127.0.0.1:9500/nexgile-dev-releases` (an http: site is allowed
for this computer only). Delete the throwaway public key from
`apps/electron/resources/update-keys/` afterwards. `bun run cloud:reset` empties the bucket.

**Without Docker** (a Windows runner, where the stack's containers do not run),
`scripts/release/local-release-site.ts start --data <dir> [--port 9500] [--github-env <file>]`
runs the same server, SeaweedFS 4.55, from its release binary (pinned by SHA-256; Arm
Windows runs the x64 build) with the stack's `s3.json`, makes the bucket and checks it as
the seed does, and prints the `NEXGILE_RELEASES_S3_*` settings and `NEXGILE_SITE_URL`;
`stop --data <dir>` ends it.

**A staged rollout on the site** (DSK-05). With versions A and B built with the same
throwaway key folder, A published (`--channel stable`) and B published with
`--rollout 10`, and A installed, `installed-package.e2e.ts` moves the rollout with
`rollout.ts` and checks the installed app at each step. It places the install at 0.3
of the share (its `.updaterId`): at 10% Check Now says "You're up to date", at 50% it
downloads B, checks it against B's signed `SHA256SUMS` and installs it on restart, at
100% the feeds have no `stagingPercentage`, and after `--point-latest-to <A>` the feeds
serve A again while the install stays on B (electron-updater never downgrades).

```bash
# With the settings above in the environment, and the throwaway key's private part in NEXGILE_UPDATE_SIGNING_KEY
bun run release:publish --artifacts <A's build folder> --version <A> --channel stable --verify-url "$NEXGILE_SITE_URL"
bun run release:publish --artifacts <B's build folder> --version <B> --channel stable --rollout 10 --verify-url "$NEXGILE_SITE_URL"
sudo dpkg -i <A's build folder>/Nexgile-Code-x64.deb
NEXGILE_E2E_APP_EXECUTABLE=/opt/nexgile-code/nexgile-code NEXGILE_E2E_PACKAGE_TYPE=deb \
  NEXGILE_E2E_ROLLOUT_SITE="$NEXGILE_SITE_URL" NEXGILE_E2E_UPDATE_VERSION=<B> \
  xvfb-run -a bun run test:e2e installed-package --retries=0 -g "follows a staged rollout"
```

For an AppImage, point `NEXGILE_E2E_APP_EXECUTABLE` at a copy of A's `.AppImage` with
`NEXGILE_E2E_PACKAGE_TYPE=AppImage` (and `APPIMAGE_EXTRACT_AND_RUN=1` where FUSE is
missing); the update replaces that file. The test leaves the site serving A: publish B
again with `--force --rollout 10` before another run.

### Built into the app

Optional, same as for local builds: `SLACK_OAUTH_CLIENT_ID`, `SLACK_OAUTH_CLIENT_SECRET`,
`MICROSOFT_OAUTH_CLIENT_ID`, `MICROSOFT_OAUTH_CLIENT_SECRET`.

The code graph engine: the variable `NXGRAPH_VERSION` holds a release at one version of
nxgraph; unset, it takes the newest ([Updating the engine](cloud/code-graph.md#updating-the-engine),
which also says how this repository gets access to the package).

Crash reports ([Crash reports and source maps](#crash-reports-and-source-maps), DSK-08):

| Name | Kind | What it is |
|---|---|---|
| `NEXGILE_SENTRY_DSN` | secret | The desktop project's DSN, baked into the app. Without it crash reporting is off and the app never asks |
| `SENTRY_AUTH_TOKEN` | secret | An organisation token that may only upload release files (source maps). A `--release` build with the DSN but without it fails |
| `SENTRY_ORG` | variable | The Sentry organisation slug |
| `SENTRY_PROJECT` | variable | The desktop project's slug |

## Owner checklist

What the owner (Aryan, or whoever runs Nexgile's hosting) sets up before the first
real release (DSK-04 step 1). The signing keys of DSK-01, DSK-02, DSK-03 and DSK-15
are his too. Record on issue #428, without values, what was set
and where.

1. **Release host.** An S3 bucket in AWS `nexgile-production`, private (Block Public
   Access on), served over HTTPS at `https://code.nexgile.com` by a CloudFront
   distribution that reads it through Origin Access Control, with the DNS record (Route
   53) and the ACM certificate (in `us-east-1`, where CloudFront takes certificates) in
   the same account. The public side:
   - serves files only: no anonymous write and no bucket listing
     (`curl -s https://code.nexgile.com/releases/` has no `ListBucketResult`);
   - redirects plain HTTP to HTTPS (`301` or `308`; CloudFront's viewer protocol
     policy "Redirect HTTP to HTTPS"), or has no plain-HTTP service;
   - passes on the `Cache-Control` `publish.ts` sets on each object unchanged (on
     CloudFront, the managed cache policy `UseOriginCacheControlHeaders`):
     `public, max-age=31536000, immutable` for files in a version folder, `no-cache`
     for `releases/latest/`, `releases/beta/` and `versions.json`, so a CDN never
     keeps an old feed;
   - records how long its access logs (IP addresses, user agents) are kept: the
     host provider's retention, written here. The host stores no other personal
     data.
2. **A bucket key** that can read and write only that bucket, in the secrets of
   [Publishing to code.nexgile.com](#publishing-to-codenexgilecom).
3. **Monitoring** (proposed): an uptime check on
   `https://code.nexgile.com/releases/latest/latest.yml` every 5 minutes that alerts
   the release owner after 2 failures in a row. A host that is down makes every
   update check fail quietly in the app.
4. **Secrets** in the `release` environment, or as repository secrets when the plan
   does not give a private repository environments: the bucket secrets, the Linux
   release key (`NEXGILE_LINUX_GPG_PRIVATE_KEY`, `NEXGILE_LINUX_GPG_PASSPHRASE`,
   DSK-03 step 1), the app's update key (`NEXGILE_UPDATE_SIGNING_KEY`, DSK-15, made as in
   [How updates are checked](#how-updates-are-checked), with its public key committed
   first), the macOS and Windows signing secrets (DSK-01, DSK-02) and the
   ones [built into the app](#built-into-the-app) (the four Sentry names together, DSK-08).
5. **Protection** (decided on #428; it needs GitHub Team, which Aryan buys, #436 and
   #392): limit the `release` environment to `v*` tags (Settings > Environments >
   release > Deployment branches and tags > Selected branches and tags, a tag rule
   `v*`), and add a tag ruleset on `v*` that lets only Aryan create, update or delete
   those tags. There are no environment reviewers, since a private repository needs
   Enterprise for them. With that rule every job that uses the environment runs only
   on a `v*` tag: run Rollout and Update end-to-end by hand with `--ref v<version>`
   (Run workflow > Use workflow from > the tag). A Release dry run uses no environment
   (the owner's decision of 9 December on #428), so it still runs on `main`. Until Team is bought,
   GitHub Free gives a private repository no environment rules or rulesets (the
   rulesets API answered 403 "Upgrade to GitHub Pro or make this repository public"
   on 2026-11-28). The release gate (only commits of `main` or `release/*` that
   passed Validate and Tests) holds on every plan.
6. **The first public version number:** `1.0.0` (decided on #428).
7. **Rollout** (DSK-05): the repository variable `NEXGILE_ROLLOUT_START_PERCENT`
   (the share a stable release starts at; 10 when unset), who decides to halt a release
   (the owner, Aryan, unless they name a release owner, [A bad release](#a-bad-release)),
   and where the host's request logs are read for the downloads of each rollout step.

After the first publish, check the host (attach the output to #428):

```bash
curl -sI https://code.nexgile.com/releases/versions.json             # 200 over HTTPS
curl -s -o /dev/null -w '%{http_code}' -X PUT --data x https://code.nexgile.com/releases/probe.txt   # not 200 or 201
curl -s https://code.nexgile.com/ | grep -c ListBucketResult         # 0
curl -s https://code.nexgile.com/releases/ | grep -c ListBucketResult   # 0
curl -sI http://code.nexgile.com/releases/versions.json              # 301 or 308 to https://, or no answer
curl -sI https://code.nexgile.com/releases/<version>/Nexgile-Code-x64.AppImage | grep -i cache-control   # public, max-age=31536000, immutable
curl -sI https://code.nexgile.com/releases/beta/latest.yml | grep -i cache-control                        # no-cache
```

## When a release fails

Read the failing job's summary first (the run page, below the jobs); a failed run
notifies whoever pushed the tag. Every job can be re-run on its own:
`gh run rerun <run id> --failed` re-runs the failed jobs and everything after them,
`gh run rerun <run id> --job <job id>` one job.

| Where it stopped | What it leaves | What to do |
|---|---|---|
| `prepare`, version check | nothing | Fix what it names (the tag, the notes file, a version that is not newer), then delete the tag (`git push origin :refs/tags/v<version>`) and push it again on the fixed commit, or use the next version |
| `prepare`, release gate | nothing | A run that has not finished: wait for it, then `gh run rerun <run id> --failed`. A failed or cancelled run: fix it on `main` (a cancelled run can be re-run with `gh run rerun <its id>`), then tag the fixed commit. A commit on no `main` or `release/*` branch: tag a commit that is |
| `build`, `linux-packages` | nothing published (`fail-fast` stops the other builds) | Fix and re-run the failed jobs, or tag a new version |
| `publish`, before `versions.json` | the version folder, maybe `latest/` or `beta/`; clients still read the old feed, because the feeds and `versions.json` go last | Re-run `publish`. If it now says the version is already published, run the workflow by hand from the tag with **dry run** off and **force** on |
| `publish`, `--verify-url` | the release is published but the site does not serve it as uploaded (a CDN, a cache rule) | Fix the host, then re-run `publish` with **force** from the tag, or only check by hand |
| `github-release` | the feed is published; the GitHub Release is missing or a draft | Re-run only `github-release`: it reuses the draft, uploads only what is missing and publishes it |

Never delete a published version folder: Settings > install a different version
reads it, and `versions.json` keeps listing it. A bad release is halted and rolled
forward (DSK-05), not removed. A test tag or draft made by mistake can be removed
with `gh release delete <tag> --cleanup-tag`, only for a version `versions.json`
does not list. **force** replaces files of a version users may already have
downloaded, so it is only for a publish that stopped part-way.

Check a published release:

```bash
gh release view v1.0.0-rc.1 --json isPrerelease,assets
gh release download v1.0.0-rc.1 -D /tmp/rc && cd /tmp/rc && gpg --verify SHA256SUMS.asc SHA256SUMS && sha256sum --check SHA256SUMS
curl -fsS https://code.nexgile.com/releases/versions.json | head -20
gh run view <run id> --log > run.log && grep -c "BEGIN PGP PRIVATE KEY" run.log   # 0
```

## Staged rollout

A stable release reaches a share of installs first, then everyone (DSK-05). electron-updater
offers an update only to the installs inside the feed's `stagingPercentage`: each install
has a random ID (`<userData>/.updaterId`, sent with every feed request as the
`x-user-staging-id` header) that places it between 0 and 1, and the update is offered when
that place is below the share. A feed without the field reaches every install; `0` reaches
none. Settings > install a different version reads `releases/<version>/`, which never gets
the field, so it is never held back.

- **Start.** A tag push publishes a stable release with `stagingPercentage` equal to the
  repository variable `NEXGILE_ROLLOUT_START_PERCENT` (10 when it is unset) in the four feeds
  of `releases/latest/`, and of `releases/beta/` when it moves too. A beta release starts at
  every install. A by-hand Release run takes the input **rollout percent**.
- **Raise.** Run **Rollout** (Actions > Rollout > Run workflow) with the version and a higher
  **percent**; 100 removes the field. For a stable release the steps are 10, 50 and 100, each
  after 48 hours without a halt ([Watch and widen](#watch-and-widen)), with no rise in update
  errors (`update.stage`) and the host's request logs showing the share was reached (downloads of
  the version's installers per day); each change goes in [the rollout record](#the-rollout-record).
- **What it changes.** Only the feeds of the channel folder (`releases/latest/` or
  `releases/beta/`, under `releases/taa/` for the TAA edition), written `no-cache`. It
  refuses when a channel serves another version than the one named, so a share is never
  applied to the wrong release, and writes the before and after values to the run's
  summary. On the stable channel, `releases/beta/`'s feeds follow while they serve the
  same version (a halt stops beta installs too); a feed of a platform not built is noted
  and left alone.

```bash
# On a folder laid out like the bucket (a publish.ts --dry-run output)
bun run release:rollout 1.0.0 --percent 25 --dry-run dist/release-site
grep -H stagingPercentage dist/release-site/releases/latest/*.yml
# On the live feed, without a rebuild; on the release's tag, the only refs the release environment allows
gh workflow run rollout.yml --ref v1.0.0 -f version=1.0.0 -f percent=25 -f channel=stable -f edition=standard
```

The **Rollout** workflow (`.github/workflows/rollout.yml`) runs by hand only, in the
`release` environment with the bucket secrets only (who may run it is the environment's
protection, [Owner checklist](#owner-checklist)), in the `release` concurrency group (it
waits for a publish in progress, and a publish waits for it), within 10 minutes:

| Input | What it does |
|---|---|
| **version** (required) | The version the channel serves |
| **percent** | The share of installs, 0 to 100 (100 removes the field, 0 halts) |
| **point latest to** | A previous version: the channel serves it instead ([A bad release](#a-bad-release)) |
| **channel** | `stable` (`releases/latest/`) or `beta` (`releases/beta/`) |
| **edition** | `standard`, or `taa` (`releases/taa/`) |

Locally, `bun run release:rollout <version> --percent <n>` changes the live bucket with the
`NEXGILE_RELEASES_S3_*` settings of [Publishing to code.nexgile.com](#publishing-to-codenexgilecom);
`--channel`, `--edition`, `--point-latest-to` and `--dry-run <dir>` work as the inputs do.

## A bad release

**Who decides:** the owner (Aryan), or the release owner they name. **What starts it:** in
Sentry, a drop in crash-free sessions or a new top issue for the release (DSK-08, DSK-16);
update errors for the new version (`update.stage` and `update.version` tags, sent with
consent; proposed alert: more than 20 users in one hour); or user reports.

1. **Halt** (target: under 10 minutes from the decision). Run Rollout with **percent** 0:

   ```bash
   gh workflow run rollout.yml --ref v<bad> -f version=<bad> -f percent=0 -f channel=stable -f edition=standard
   ```

   The feeds are `no-cache`, so the next update check of every install sees the halt and is
   not offered the release. An install that already downloaded it still installs it when the
   app quits (`autoInstallOnAppQuit`): a halt stops new downloads, it recalls nothing. Record
   on the release's issue the time from the decision to the end of the Rollout run.
2. **Point `latest/` at the previous version**, when new installs must not get the bad one
   either. Run Rollout with **point latest to** `<previous>` (or
   `bun run release:rollout <bad> --point-latest-to <previous>`): the installers of
   `releases/<previous>/` are copied into `releases/latest/` on the host (no re-upload), then
   its feeds, `manifest.json`, `SHA256SUMS`, `SHA256SUMS.asc` and `SHA256SUMS.sig` (a signature
   the previous release lacks is removed), so the download page, the
   install scripts and the checksums people check by hand name the same files as the feeds
   (`releases/beta/` follows when it served either version). A platform the previous release
   lacks keeps the bad version's feed at 0. New installs and installs on older versions then
   get the previous version; installs already on the bad version stay on it (`allowDowngrade`
   is off, so nothing downgrades by itself), and a user can go back with Settings > install a
   different version. It refuses a version `versions.json` does not list, a beta release on
   the stable channel, a version folder missing a file its feeds or `manifest.json` name, and
   a channel that serves a third version.
3. **Roll forward.** Fix or revert on `main` and release a higher version
   ([Cutting a release](#cutting-a-release)); publishing it moves `latest/` again. Start it at
   100 (the **rollout percent** input of a by-hand run from the tag) when the fix must reach
   every install now, or raise it as usual. Installs on the bad version update to the fix.

Never delete the bad version's folder: `versions.json` lists it and Settings > install a
different version reads it.

**Rehearsal** (DSK-05 step 7, before the first stable release and after a change to the
updater): between two release candidates on the beta channel, on one machine per platform
(macOS 15 Apple silicon and Intel, Windows 11 x64 and Arm, Ubuntu 24.04 x64 with the AppImage
and the `.deb`):

1. install candidate 1 from `https://code.nexgile.com`, open Settings > App and switch to Beta;
2. publish candidate 2 (Release, by hand from its tag, **rollout percent** 100) and check the
   app offers it after Check Now, installs it and restarts on it;
3. `gh workflow run rollout.yml --ref v<rc2> -f version=<rc2> -f percent=0 -f channel=beta`, timing it from
   the decision, and check that a machine (or a fresh profile) still on candidate 1 reports
   "You're up to date" after Check Now.

Record on DSK-05 (#444) which machines ran it, the halt time and any machine that was missing.

## Update tests on macOS and Windows

`.github/workflows/update-e2e.yml` proves the installed app updates itself with signed builds
on `macos-15` (Apple silicon), `macos-15-intel`, `windows-latest` (x64) and `windows-11-arm`,
the runners `release.yml` builds on. Each job:

1. makes a throwaway update key that A and B trust (its public key in
   `apps/electron/resources/update-keys/`, [How updates are checked](#how-updates-are-checked)),
   builds version B, the checked-out source with the patch number raised and the prerelease
   tag `rc.<run number>` (`1.0.0` gives `1.0.1-rc.42`, `scripts/release/update-e2e.ts`; set
   with `bun run release <B>`, which commits nothing), with `--release`, and lays it out as
   `releases/latest/` with `publish.ts --dry-run`, which signs its `SHA256SUMS` with that key;
2. builds version A, the checked-out version, and installs it: macOS unzips it into
   `~/Applications`, Windows runs the installer with `/S /currentuser`;
3. runs `installed-package.e2e.ts` against the installed A with B as its update. Before
   updating, the app refuses a download that fails its checksum, reports an unreachable
   release server as "Failed to check for updates" (never "You're up to date"), and after a
   download cut off half-way shows the error with no Restart to Update button, installs
   nothing when it quits and starts as A again; it chats through a custom endpoint first.
   Then Check Now downloads B, the app checks it against B's signed `SHA256SUMS` (`main.log`
   shows the check passed), Restart to Update installs it, and the app started again is B,
   lists the chat made on A with its message, and answers a new message through the same
   endpoint without asking for the key. On Windows the app's data folder survives the
   uninstaller an update runs, and with a publisher name set the updater log shows the
   publisher check (`Verifying signature`); the updater's lines of `main.log` are attached to
   the test (artifact `update-e2e-<platform>-<arch>`).

A release candidate starts it after publishing (signed). By hand (Actions > Update end-to-end
> Run workflow): **signed** off builds without `--release`, while the signing secrets of
DSK-01 and DSK-02 are not set: the Windows legs update without a publisher check (an
`app-update.yml` without `publisherName` skips it) and the macOS legs are expected to fail at
install, since macOS updates only a signed app. **wrong publisher** (Windows, signed) builds A
expecting another publisher (`NEXGILE_WIN_PUBLISHER_NAME`) than the one that signs B: the
update must be refused with "not signed by the application owner". **only** picks `darwin`
or `win32`. The builds get the release's Sentry settings too: a signed build with
`NEXGILE_SENTRY_DSN` uploads its source maps under its test version, so an update failure
from these runs reaches Sentry readable (DSK-08 fails such a build without `SENTRY_AUTH_TOKEN`).

Linux updates are tested by `updates.e2e.ts` in `test.yml` (including the staged rollout and
a cut download) and by `installed-package.e2e.ts` in `linux-packages.yml`. The Windows
all-users install, which updates with one administrator prompt, is checked by hand.

While the company's certificate waits on the owner (#580), the `update` job of
`windows-signing.yml` runs the Windows legs with the self-signed test certificate
([Windows: Authenticode](#windows-authenticode)) on `windows-latest` and `windows-11-arm`:
it builds B and A signed with it, starts a local release site
(`local-release-site.ts`, "Rehearsing a release on the local stack" under [Publishing to code.nexgile.com](#publishing-to-codenexgilecom)),
publishes A and then B at 10%, installs A and runs the staged rollout test above with the
publisher check expected; then it uninstalls, builds A expecting another publisher, and
that install must refuse B with "not signed by the application owner".

## How updates are checked

electron-updater compares each download with the SHA-512 in the channel feed
(`latest-linux.yml` and the others), but the feeds are not signed: whoever can change
the files on the release host can change a package and its hash together, and on Linux
the package is then installed as root. So before an update may be installed, the app
checks it against its release's signed list (DSK-15, `packages/shared/src/version/update-verify.ts`):

1. when electron-updater reports the download, the app fetches
   `releases/<version>/SHA256SUMS` and `SHA256SUMS.sig` (`releases/taa/<version>/` in
   a TAA build) through the updater's own network session: each within 30 seconds,
   `SHA256SUMS` at most 64 KB and the signature at most 1 KB, with no retry inside the
   check;
2. it checks the signature with each public key it ships
   (`apps/electron/resources/update-keys/*.pem`). The signed message is
   `nexgile-update-v1\n<version>\n` followed by the exact bytes of `SHA256SUMS`, so the
   list and signature of one release copied into another release's folder fail;
3. it finds the downloaded file's name in the list and compares its SHA-256 with the
   file's (1 second for the 339 MB `.deb` in the Ubuntu 24.04 cell, half a second for
   300 MB on a 4-core machine with the file in the page cache; measured 2026-11-30).

Where each refusal is tested: `update-verify.test.ts` and `update-signature.test.ts`
(each reason, a list signed for another version, another key), `update-variants.test.ts`
(the two changed release folders below); `updates.e2e.ts` in `test.yml`
(a changed `SHA256SUMS`, a changed download, an older release's file served with that
release's own signed list, each refused in the built app); and the `update-refusals`
job of `linux-packages.yml` ([Linux packages](#linux-packages)), where an installed
`.deb` refuses a changed byte and a list copied from another release.

Only then does Settings show **Restart to Update**. A passed check is logged in
`main.log` as `Update <version> verified: <file> matches the signed SHA256SUMS (key
<id>, <n> ms)`. A failed one (`list-missing`, `signature-invalid`, `file-not-listed`
or `hash-mismatch`) deletes the download, turns install-on-quit off, logs `Update
<version> was not verified (<reason>): <detail>. The download was deleted and will not
be installed.`, shows this in Settings > App > About:

> This update could not be verified, so it was not installed. Try again later or download it from code.nexgile.com.

and, when the user allowed crash reports, sends Sentry the warning `update verification failed`
with the tags `update.stage` (`verify`), `update.version` and `update.reason`. The next
update check (next launch, the periodic check or Check Now) tries again. Settings >
install a different version runs the same check against that version's own list.

| System | What installs the update | What the check does there |
|---|---|---|
| Linux | `dpkg -i`, `dnf --nogpgcheck`, `zypper --allow-unsigned-rpm`, `rpm -U` or `pacman -U`, as root; the AppImage is replaced in place | Required. Install-on-quit is off until the download passed (it is turned off again for each new version found), and Restart to Update refuses a download that did not pass |
| Windows | The NSIS installer, after electron-updater checks its publisher (`NEXGILE_WIN_PUBLISHER_NAME`) | Restart to Update waits for the check, and a failed check deletes the download and turns install-on-quit off. Quitting during the second the check runs installs as before, behind the publisher check |
| macOS | Squirrel.Mac, which takes only an app signed with the same Developer ID | Advisory: electron-updater hands the download to Squirrel as soon as it finishes, so a failed check is shown and reported but the macOS signature check is what stops another publisher's app |

**Package managers and unsigned files** (step 0 of DSK-15, 2026-11-30): `ubuntu:24.04`
has `no-debsig` in `/etc/dpkg/dpkg.cfg`, so `dpkg -i` installs an unsigned `.deb`;
`archlinux:latest` (pacman 7.1.0) has `LocalFileSigLevel = Optional` in
`/etc/pacman.conf`, so `pacman -U` installs an unsigned `.pacman` (the Arch update and
first install work); `fedora:44` has dnf5 5.4.6 with `pkg_gpgcheck=True`, which
electron-updater's `--nogpgcheck` (dnf5's alias for `--no-gpgchecks`) turns off. None
of them would stop a changed package; the app's check does.

**Earlier releases.** Releases published before DSK-15 have no `SHA256SUMS.sig`: a build
with the check refuses them in Settings > install a different version
(`list-missing`); download them by hand from the release folder instead.

**Host overrides.** `NEXGILE_SITE_URL`, `NEXGILE_UPDATE_URL`, `NEXGILE_DOCS_URL` and
`NEXGILE_OAUTH_RELAY_URL` are followed only when they are `https:` addresses, or
`http:` to `127.0.0.1`, `localhost` or `[::1]` (the tests); any other value is
ignored and the default host is used (`packages/shared/src/nexgile-services.ts`
`readServiceUrlEnv`). At start `main.log` has `Update feed: <address>` and, for each
ignored variable, `<name> is ignored: a service URL override must be https:, or
http: to 127.0.0.1, localhost or [::1]` (the name only, never the value).

### The key folder

`apps/electron/resources/update-keys/` holds the public keys the app accepts, one
file per key named `<key id>.pem`, where the key id is the first 16 hex characters of
the SHA-256 of the public key's DER bytes. The build copies the folder into the app
(`resources/app/dist/resources/update-keys` among the installed app's files); a
packaged app reads only that copy, and `NEXGILE_UPDATE_KEYS_DIR`
names another folder for unpackaged runs (the e2e tests) only. A signature from any
key in the folder is accepted. With no key in it, a build refuses every update and a
real release refuses to publish.

```bash
bun scripts/release/update-key.ts id <key.pem>     # the key id of a public or private key
bun scripts/release/update-key.ts check            # every .pem is an Ed25519 public key named by its id
```

**Making the key** (Aryan, once, offline, as the owner decided on
[#453](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/453#issuecomment-7363073078):
it is a credential like the other signing keys; Ed25519 with OpenSSL 3 and `node:crypto`,
no new dependency):

```bash
openssl genpkey -algorithm ed25519 -out update-key.pem
openssl pkey -in update-key.pem -pubout -out update-key.pub.pem
ID="$(bun scripts/release/update-key.ts id update-key.pub.pem)"
cp update-key.pub.pem "apps/electron/resources/update-keys/$ID.pem"   # commit this: public
gh secret set NEXGILE_UPDATE_SIGNING_KEY --env release < update-key.pem   # or as a repository secret
```

Keep `update-key.pem` offline (with the Linux release key's backup), then delete it
from the computer. Commit the public key before the first release that is signed with
it: `publish.ts --require-signed-checksums` refuses to publish with a key whose public
key is not in the folder, since that release could not check the next one. Record here
the key id, when it was made and who holds the offline copy (never the key, and not
where the copy is kept):

| Key id | Made | Offline copy held by | In the app since |
|---|---|---|---|
| *waiting for the owner* | | Aryan | |

**Changing keys.** A build accepts only the keys it shipped with, so:

1. make the new key and commit its public key next to the old one;
2. publish one release, still signed with the old key: it holds both public keys;
3. replace `NEXGILE_UPDATE_SIGNING_KEY` with the new key: later releases are signed
   with it, and every build from step 2 on accepts them;
4. one release later, remove the old public key.

**If the private key is lost** (not exposed): there is no step 2. Commit a new key and
publish with it; builds that know only the lost key refuse that release, so tell their
users to download the new version by hand from code.nexgile.com.

**If the private key is exposed:** replace the secret with a new key at once, remove
the exposed public key from the folder, publish a release signed with the new key, and
tell users of builds that know only the exposed key to download the new version by
hand: those builds refuse the new release, and would accept a package signed with the
exposed key. Check the release host's files and access logs, and change the bucket
key if it may have been read too.

**Tests and CI runs** never read the release's update key: `update-e2e.yml` and
`linux-packages.yml` make a throwaway key in the job (`update-key.ts throwaway`, its
private key masked line by line in the log), put its public key into the folder before
building, and sign B with it; the unit and e2e tests make their own keys.

## Electron

Every window, the built-in browser and every page a model or a website produces
is drawn by the Chromium that Electron bundles, so a release must ship an
Electron that still gets security fixes. Electron supports "the latest three
stable major versions" (electronjs.org, "Electron Releases"; a new major comes
about every 8 weeks, so a major leaves the three about 24 weeks after it
came out). The policy (DSK-17):

- **One of the latest three stable majors.** The app is always on one of them.
- **A new major within 8 weeks** of its stable release (`x.0.0` in
  `releases.json`), so the app never depends on the oldest supported major.
- **A new patch of its major within 7 days** of its release.
- **The same exact version everywhere:** the root `package.json` `electron`
  (no `^`), `bun.lock`, `node_modules/electron/package.json` and
  `electronVersion` in `apps/electron/electron-builder.yml`.
- **Each move repeats DSK-17's steps 1 to 5:** the unit and e2e suites on Linux,
  Windows and macOS before and after (no test that passed before may fail
  after), the breaking changes of every major in between read and handled,
  `perf:bundle` and `performance.e2e.ts`, a release dry run, and the installed
  apps checked.
- **Known for the next move:** Electron 46 removes `safeStorage`'s synchronous
  methods (deprecated in 45), which the OS keychain protector
  (`apps/electron/src/main/credential-keychain.ts`) still uses; move it to the
  asynchronous ones (`encryptStringAsync`, `decryptStringAsync`) first.
- **Upstream merges keep Nexgile's version** (`docs/upstream-merges.md`,
  "Electron stays").

`scripts/check-electron-support.ts` checks it:

```bash
bun run scripts/check-electron-support.ts             # is the major supported?
bun run scripts/check-electron-support.ts --release   # and no newer patch older than 7 days
bun run scripts/check-electron-support.ts --releases-file scripts/__tests__/fixtures/electron-releases-unsupported.json
```

It reads the shipped version from `node_modules/electron/package.json` (or
`bun.lock` when nothing is installed) and the releases from
`https://releases.electronjs.org/releases.json` (prereleases do not count). It
exits 1 with `Electron <major> is not supported (supported: <a>, <b>, <c>)`, and
with `--release` also with `Electron <x.y.z> is behind <x.y.w>, released <date>`.
When the list cannot be fetched it fails with `--release` (re-run the job) and
only warns otherwise.

- **Release workflow:** `prepare` runs it with `--release` on a tag push and
  without it on a by-hand dry run, so an unsupported or stale Electron stops a
  release before anything is built.
- **Weekly:** `.github/workflows/electron-support.yml` (Mondays 05:41 UTC, and
  by hand) runs it with `--eol-within 60` and opens one issue titled
  "Electron support", or comments on the open one, when the major is not
  supported or its end of life on endoflife.date is less than 60 days away.
  Run it by hand with `releases_file` set to the fixture above to test that path.

### Electron fuses

Fuses are switches in the Electron binary that electron-builder flips when it
packages the app (`electronFuses` in `apps/electron/electron-builder.yml`), so
they apply to installed apps only, never to the development build or the e2e
suite's Electron. Decided on DSK-17 (#477, step 9):

| Fuse | Value | Why |
|---|---|---|
| `runAsNode: true` | on | Language servers (`apps/electron/src/main/lsp/index.ts`), debug runtimes (`packages/server-core/src/debug/runtimes.ts`), journeys (`packages/shared/src/journeys/run.ts`) and the sandbox bridge run the app's own binary with `ELECTRON_RUN_AS_NODE=1`. Moving them to `utilityProcess` would let this be off. |
| `enableCookieEncryption: true` | on | The built-in browser's cookies are encrypted with the OS key (Keychain, DPAPI, the Linux secret service), as Chrome's are. A one-way change: turning it off again leaves the cookie store unreadable. No public release had cookies to migrate. |
| `enableNodeOptionsEnvironmentVariable: false` | off | The app never sets `NODE_OPTIONS` or `NODE_EXTRA_CA_CERTS` for itself, so another process cannot change how its Node starts (`--require` a script, for example). A company that needs its own CA for the app's Node requests needs a setting for it, not this variable. |
| `enableNodeCliInspectArguments: true` | on | Playwright starts an app with `--inspect=0`, and `installed-package.e2e.ts` drives the installed app that way in `linux-packages.yml` and `update-e2e.yml`. The trade-off: anyone who can start the app can start it with a Node debugger. Turning it off needs those checks to drive the app without the inspector first. |

`enableEmbeddedAsarIntegrityValidation` and `onlyLoadAppFromAsar` stay unset
while the app is not packed into an asar archive (`asar: false`), and
`grantFileProtocolExtraPrivileges` keeps Electron's default while the app's own
pages load from `file://`. To see a packaged app's fuses:

```bash
bunx @electron/fuses read --app "apps/electron/release/linux-unpacked/nexgile-code"
```

`installed-package.e2e.ts` reads them back from the binary an installed app runs
from and compares them with `electronFuses` ("the installed package is the
packaged app with the Electron fuses electron-builder.yml sets"), on every
package `linux-packages.yml` and `windows-signing.yml` install. The Release dry
run of 11 Dec 2026 (run 48731355792, 0.15.11) had the table's values in its
Linux x64, Windows x64 and macOS arm64 apps.

## Supported systems

What Electron 45.8.2 (Chromium 156.0.8078.159, Node 24.24.0) runs on, from Electron's README
("Platform support") and the breaking changes of Electron 40 to 45 (DSK-17):

| System | Oldest supported | Builds |
| --- | --- | --- |
| macOS | 13 Ventura (Electron 44 dropped macOS 12 Monterey) | x64, arm64 |
| Windows | 10 | x64, arm64 (Electron 44 dropped 32-bit Windows) |
| Linux | Ubuntu, Fedora, Debian and other major distributions, in versions that both Chromium and the distribution's maker still support | x64, arm64 (Electron 44 dropped 32-bit ARM) |

The language servers, debug runtimes and journeys run on Electron's own Node
(`ELECTRON_RUN_AS_NODE`), Node 24 since this move. Each Electron move checks
this table against that release's breaking changes; DSK-09 keeps
`installing.md` in line with it.

### What has been tested

`packages/agent-resources/resources/docs/installing.md` ("Supported systems")
lists a system only when a row below backs it, or when the owner accepts
Electron's minimum for it and this section says so (none is accepted yet). The
other builds are listed there as made but not yet tested. Add a row, with its
evidence, for each recorded install run.

| System | Build | What ran | Evidence |
|---|---|---|---|
| Ubuntu 22.04, 24.04 and 26.04, x64 (Docker) | `.deb`, 0.15.11 | Install; `installed-package.e2e.ts` (the packaged app and its `package-type`, a chat without writing into `/opt`, an update to a newer build through dpkg); uninstall leaves nothing and keeps `~/.nexgile-opencode` | DSK-03, [#408 comment](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/408#issuecomment-7256454349) (b8e3f9d) |
| Ubuntu 24.04, x64 | AppImage, 0.15.11 | Opens with FUSE and with `--appimage-extract-and-run` (`linux-appimage-check.sh`) | DSK-03, same comment |
| Ubuntu 24.04, x64 | `.deb` on Electron 45.5.0 | `installed-package.e2e.ts` (first two tests), `terminal.e2e.ts`, the language servers | DSK-17, [#477 comment](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/477#issuecomment-7287701433) (bcdda9b7) |
| Ubuntu 24.04, x64 (container) | `.deb`, 0.15.11 built from the DSK-09 tree | `apt-get install ./Nexgile-Code-x64.deb`; the data and log folders it creates (below); `docs.e2e.ts` "Help menus" against the installed app (`NEXGILE_E2E_APP_EXECUTABLE=/opt/nexgile-code/nexgile-code`); `apt-get remove` takes `/opt/nexgile-code`, `/usr/bin/nexgile-code` and the menu entry and keeps the user's folders | DSK-09, [#377](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/377) |
| Ubuntu 24.04, x64 (container) | `.deb` and the other Linux files, 0.15.11 built from `main` 438379a6e and published by `publish.ts` to DSK-04's local release site (`nexgile-dev-releases`, "Rehearsing a release on the local stack") with throwaway OpenPGP and update keys | Read without a key: the feed, `manifest.json`, `SHA256SUMS`, `.asc`, `.sig` and the key answer 200, a listing and a write 403. The download page from that bucket, served at the root of an origin as CloudFront serves it (its links are root paths): one `Content-Security-Policy`, the Linux x64 AppImage offered first, all four Linux files listed, the AppImage downloads, no console error, no other host; JavaScript off shows the built list. `gpg --verify` and `sha256sum --check` on the downloaded `.deb`, `apt-get install` of it, then `install-help-live.e2e.ts` with DeepSeek against `/opt/nexgile-code/nexgile-code` | DSK-09, [#377](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/377) |
| Ubuntu 24.04, x64 (container, no AppArmor) | Dry-run Linux files, 0.15.11 built from `main` b45c23b9f by the walk | The install guide walked step by step, scripted (`NEXGILE_E2E_INSTALL_DOCS=1 bun run test:e2e install-docs`, `apps/electron/e2e/install-docs.e2e.ts`): the download page in Chromium offers the AppImage first and lists every file; `gpg --import`, `gpg --verify` and `sha256sum --check`; the install script (`curl … \| bash`, after `libfuse2t64`) and its launcher; `sudo apt install ./Nexgile-Code-x64.deb`, the command and the menu entry; the AppImage through FUSE and with `--appimage-extract-and-run` (from its extracted folder); each start opens Help > Get Help; `sudo apt remove nexgile-code` keeps the data and "Remove your data" leaves none of its folders. 44 steps, all pass. The AppArmor profile is checked only where AppArmor runs (the runner row) | DSK-09, [#377](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/377) |
| Ubuntu 26.04, x64 (GitHub runner `ubuntu-latest`, a fresh VM, images 20261129 and 20261207) | Dry-run Linux files, 0.15.11 built from `main` by the walk (b45c23b9f, 333a8979d, 5f98c9992) | The same scripted walk of the install guide (`install-docs.e2e.ts`) on a clean machine: the download page in Chromium and Firefox; the checks of a download; the install script and its launcher; the `.deb` with its command, menu entry and AppArmor profile, loaded with the user namespace restriction turned on as on Ubuntu Desktop, and the app starting under it; the AppImage through FUSE and with `--appimage-extract-and-run`; `sudo apt remove` and "Remove your data". 49 steps, all pass, in each of four runs. `ubuntu-latest` was 26.04 that day; 24.04 is the container row above | DSK-09, [Tests run 48494318009](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/48494318009) (job 149170730997), [Tests run 48599769378](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/48599769378) (job 149651061299), [Tests run 48711198532](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/48711198532) (job 149776314442), [Tests run 48734556152](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/48734556152) (job 149845030126) |
| macOS 26, Apple silicon (GitHub runner `macos-latest`, a fresh VM, image 20261130) | Dry-run macOS files, 0.15.11 built from `main` by the walk (333a8979d, 5f98c9992), unsigned | The same scripted walk of the install guide (`install-docs.e2e.ts`) on a clean machine: the download page in Chromium, Firefox, WebKit and Safari (`safaridriver`) offers the Apple silicon DMG first, lists every file and shows no script error or CSP violation; `gpg --import`, `gpg --verify` and `shasum -a 256 --check`; the install script (`curl … \| bash`) installs to `/Applications`, the app starts and Help > Get Help opens; dragging it to the Trash removes it and keeps `~/.nexgile-opencode`; the DMG (`hdiutil attach`, the app and the Applications link, drag to Applications, start, Help > Get Help, Trash); "Remove your data" leaves none of its folders. 48 steps, all pass, in each of three runs. `spctl --assess` rejects the unsigned dry-run app, as expected: Gatekeeper on a notarized build is checked on [#580](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/580). `macos-latest` was macOS 26 that day, not macOS 15 | DSK-09, [Tests run 48599769378](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/48599769378) (job 149651061270), [Tests run 48711198532](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/48711198532) (job 149776314529), [Tests run 48734556152](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/48734556152) (job 149845030304) |
| Windows Server 2025, x64 (GitHub runner `windows-latest`, a fresh VM, image 20261129) | Dry-run Windows installer, 0.15.11 built from `main` 5f98c9992 by the walk, unsigned | The same scripted walk of the install guide (`install-docs.e2e.ts`) on a clean machine: the download page in Chromium, Edge and Firefox offers `Nexgile-Code-x64.exe` first, lists every file and shows no script error or CSP violation; `Get-FileHash` matches the file's line in `SHA256SUMS`; the install script (`irm … \| iex`) installs per user, the app starts and Help > Get Help opens, its uninstaller removes the app and keeps `%USERPROFILE%\.nexgile-opencode`; the installer "only for me" (`/S /currentuser`, listed under HKCU) and "for all users" (`/S /allusers`, `C:\Program Files`, listed under HKLM), each started, Help > Get Help, then uninstalled; "Remove your data" leaves none of its folders. 51 steps, all pass. An earlier run (48711198532) stopped when the per-user installer crashed with 0xC0000005; the same steps passed before and after it. The publisher check on a signed installer is #580's | DSK-09, [Tests run 48734556152](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/48734556152) (job 149845030252) |
| Ubuntu 22.04, 24.04 and 26.04, Debian 12 and 13, Fedora 44 and 45, UBI 9, openSUSE Leap 16.0 (x64 and arm64, containers); Arch (x64); Ubuntu 24.04 VMs (x64 and arm64) | `.deb`, `.rpm`, `.pacman` and AppImage test builds A and B (`linux-packages.yml`) | `installed-package.e2e.ts` in each: the packaged app and its format, a chat, and "updates itself in the package format it was installed with" (A to B through the package manager, or the AppImage replacing itself); the tamper and wrong-key checks | [Linux packages run 48439086533](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/48439086533) on `main` bbd6520a9, dispatched for DSK-09 |
| macOS 15, Apple silicon and Intel; Windows x64 and Windows on Arm (GitHub runners) | Dry-run builds A and B, unsigned (`update-e2e.yml`, `signed=false`) | Check Now, a tampered download refused, an unreachable server reported, a cut-off download installing nothing: pass. Restart to Update: on Windows the installer starts ("Update installer has already been triggered") and the test then waits on Playwright's debugger connection ([#444](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/444#issuecomment-7571547966)); on macOS the app stays on A, as Squirrel.Mac installs only a signed app (the signed run is #580's) | [Update end-to-end run 48439082344](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/48439082344) on `main` bbd6520a9 |

Results still to come, each of which adds rows here before `installing.md` may
list more systems (DSK-16 #465 checks the list against them before the first
stable release):

- **DSK-01 #382**: macOS on clean Apple silicon and Intel Macs (Gatekeeper, `spctl`, `installed-package`).
- **DSK-02 #395**: Windows 11 x64 and ARM64 on clean machines (publisher, per-user install, uninstall leftovers); Windows 10 only if a Windows 10 22H2 machine runs the manual pass.
- **DSK-03 #408**: the other `linux-packages.yml` cells (Debian, Fedora, UBI, openSUSE, Arch) and every arm64 cell; AppArmor on an Ubuntu 24.04 VM; Ubuntu 24.04 Desktop and Fedora Workstation by hand.
- **DSK-05 #444**: updates on each OS.
- **DSK-06 #456** and **DSK-12 #417**: the test suites on Windows and macOS.
- **DSK-07 #471**: the release-readiness manual pass.

### Data folders and uninstallers

What `installing.md` ("Uninstall", "Remove your data") and `get-help.md` name:

| | macOS | Windows | Linux |
|---|---|---|---|
| `app.getPath('userData')` | `~/Library/Application Support/@nexgile/electron` | `%APPDATA%\@nexgile\electron` | `~/.config/@nexgile/electron` |
| The main log (electron-log, `app.getPath('logs')`) | `~/Library/Logs/@nexgile/electron` | `%APPDATA%\@nexgile\electron\logs` | `~/.config/@nexgile/electron/logs` |
| Chats, settings, keys, the other logs | `~/.nexgile-opencode` | `%USERPROFILE%\.nexgile-opencode` | `~/.nexgile-opencode` |
| Downloaded updates (`updaterCacheDirName` in `app-update.yml`) | `~/Library/Caches/@nexgileelectron-updater` | `%LOCALAPPDATA%\@nexgileelectron-updater` | `~/.cache/@nexgileelectron-updater` |
| Uninstaller | drag to the Trash | `Uninstall Nexgile Code.exe` in the install folder | the package manager |

The `userData` and `logs` folders are named after the app's name when Electron
first reads them. The packaged `package.json` has `name: @nexgile/electron` and
no `productName` (electron-builder's `extraMetadata` only sets `main`), and
`main/legacy-config-migration.ts`, the first import of `main/index.ts`, reads
`userData` before `app.setName('Nexgile Code')` runs, so the folder stays
`<appData>/@nexgile/electron` (which is what `legacy-user-data-migration.ts` and
`PRIVACY.md` name). If that order changes, the folder moves and these docs and
the migration must change with it.

**Read on an installed `.deb`** (DSK-09, 0.15.11 built from this tree, Ubuntu
24.04 x64, a fresh home folder): the app created `~/.config/@nexgile/electron`
(with `logs/main.log`) and `~/.nexgile-opencode` (with `logs/auto-update.log`),
and nothing under `~/.config/Nexgile Code`; `resources/app-update.yml` is
`provider: generic`, `url: https://code.nexgile.com/releases/latest`,
`updaterCacheDirName: '@nexgileelectron-updater'`. macOS and Windows: the same
code with Electron's `appData`, `logs` and cache folders, **not read on an
install yet** (DSK-01, DSK-02). The Windows uninstaller's name and what it
removes come from electron-builder's NSIS templates (`Uninstall
${productFilename}.exe`; `deleteAppDataOnUninstall: true` removes
`%APPDATA%\@nexgile\electron`, but not during an update), **not read on an
install yet** (DSK-02).

## Building locally

Linux builds need `rpmbuild`, `bsdtar` and `zstd` (`sudo apt install rpm
libarchive-tools zstd`) for the `.rpm` and `.pacman`. They can be built for arm64 on an x64 machine
(`bun run build --arch arm64`): the arm64 Electron, Agent SDK binary, node-pty,
Bun, uv and ripgrep are downloaded, and the build checks every native program in
the package is an arm64 binary. macOS and Windows builds must run on their OS.

```bash
bun run build                       # installer for this machine, unsigned unless signing variables are set
bun run release:verify-signature    # check what was built
bun run release:publish --artifacts apps/electron/release --dry-run dist/release-site
```

The build takes the newest nxgraph from GitHub Packages first and tests it; without
access it goes on with the repository's version and warns, and a `--release` build
stops ([Updating the engine](cloud/code-graph.md#updating-the-engine)).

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

What an npm package carries inside without its licence text (the libraries compiled into `tesseract.js-core`) has
`inside`, the package's name, in place of `versionFrom`: it is listed wherever that package is.

`versionFrom` names the constant the build downloads by (`<file>#<CONSTANT>`), so the
list always has the version that ships. Copy each licence text from the program's own
release of that version into `scripts/licenses/texts/` and record where it came from
in `sourceUrl` (and `note`). The release check then requires the program in the list.

**A policy failure.** `scripts/licenses/policy.json` (partly approved: its `status` says which rows wait) allows the usual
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

What the owner decided on DSK-14 (#441) shows the two other ways out. A package that is
refused can be replaced by the repository's own version through the root `package.json`'s
`overrides` (`"curry": "workspace:*"` installs `packages/curry`, an MIT implementation of
the npm package's API, for `bash-parser`). A library under the LGPL can ship as its own
file that a person can replace instead of inside `main.cjs`: libheif is copied unmodified
to `dist/resources/libheif/` and loaded from there (`scripts/build/libheif.ts`), and the
asset copy fails a build whose `main.cjs` contains it again.

The same `overrides` leave out what a package asks for and never uses: `incr-regex-package` names `eslint_d`, a program for
editors that brings the whole of ESLint 7 along. It gets a small package that is there anyway (`"eslint_d": "npm:once@1.4.0"`), so
more than 80 packages fewer are in each image of Studio.

Who shows screens names what they are made of. `@nexgile/ui` is also in the images of Studio, for a few modules that have no screen (the pictures
and the export of an artifact), so it names React, its editors and the rest of its screens under `devDependencies`, and `@nexgile/app-ui`, the web app
and the desktop app name them as `dependencies`. bun installs what stands under `peerDependencies` too, even when it is optional, so that is no place
for them. The root `package.json` names only what programs on a server load as well. `infra/__tests__/images-without-screens.test.ts` fails when a
part of a screen gets into one of the images.

### The web app, the images and the site (OPS-14)

| Deployable | Notices | The list's packages |
|---|---|---|
| Web app | `LICENSE.txt`, `NOTICE.txt` and `THIRD_PARTY_LICENSES.txt` at the root of `apps/web/dist`, shown on `/legal/notices` | `apps/web/vite-plugins/third-party-licenses.ts` during `vite build`: the packages of every chunk's module ids and asset files, workers included (`dist/meta/web-bundle.json`). The build fails on a licence the policy refuses. |
| `platform-api` and `knowledge-extract` images | `/usr/share/doc/nexgile/` holds `LICENSE`, `NOTICE`, `TRADEMARK.md` and `THIRD_PARTY_LICENSES.txt` | The `notices` stage of `infra/Dockerfile.api` runs `collect.ts --entry apps/platform-api --check --out /licenses` on the image's own production install, then `infra/notices/debian-packages.sh` appends the image's Debian packages, each pointing to its `/usr/share/doc/<package>/copyright` |
| `cloud-runner` image | the same, in `/usr/share/doc/nexgile/` | The same in `infra/Dockerfile.runner`, on `/prod` (the root package, `apps/cloud-runner` and `packages/pi-agent-server`), so the Claude Agent SDK's terms are in the list |
| The kit for Python, `sdks/python` | `LICENSE` and `NOTICE`, copies of the repository's two, which an installed kit has in its `dist-info/licenses` | None: the kit needs nothing outside the standard library, and `scripts/licenses/python-kit.ts` fails when that changes |
| `code.nexgile.com` | `LICENSE.txt` and `NOTICE.txt` at the root, linked from every docs and policy page's footer | `scripts/build-nexgile-site.ts` |

Each list follows the policy above. `bun run licenses:check` (Cloud CI's `licenses` job) checks the
installed dependency trees of the six cloud entries and the kit for Python in a few seconds, without a build, so a refused
licence fails before any image or bundle holds it. The images also carry the OCI labels `licenses`
(`Apache-2.0`), `vendor` (`Nexgile Technologies Pvt Ltd`), `source` and `title`
(`infra/tests/image-notices.test.ts`). Terms that go beyond a licence (the Agent SDK's) are
in `docs/legal/third-party-terms.md`.

```bash
bun run licenses:check
bun scripts/licenses/collect.ts --entry apps/cloud-runner --out /tmp/licenses   # one image's files, as its Dockerfile writes them
NEXGILE_IMAGE_TESTS=1 bun test ./infra/tests/image-notices.test.ts               # after building the images
```

## Crash reports and source maps

Crash reports are opt-in (`apps/electron/src/main/crash-reporting.ts`, `PRIVACY.md`). For
their stack traces to show the original files, every build makes source maps for the main
process (`dist/main.cjs.map`), the three preloads and the renderer (`dist/renderer/assets/`).
When `SENTRY_AUTH_TOKEN` is set, `bun run build` then runs (`scripts/build/sentry-sourcemaps.ts`):

```bash
sentry-cli sourcemaps inject main.cjs main.cjs.map <each preload and its .map> renderer
sentry-cli sourcemaps upload --release <version> --org $SENTRY_ORG --project $SENTRY_PROJECT <the same paths>
```

from `apps/electron/dist`, before electron-builder packages the app. `inject` writes a debug
ID into each bundle and its map, so the six build jobs and the two editions, which share
the release name (`apps/electron/package.json`'s version, what `app.getVersion()` reports),
cannot mix up their maps. The job log ends the step with `Source maps: uploaded for release
<version> in <n> s`; it should stay under 2 minutes per job.

| Build | No token | Token without `SENTRY_ORG` or `SENTRY_PROJECT` | Upload fails |
|---|---|---|---|
| `--release` with `NEXGILE_SENTRY_DSN` | fails before building | fails before building | fails |
| `--release` without the DSN | skips, and says so | fails before building | fails |
| any other build | skips, and says so | warns and skips | warns |

The token reaches `sentry-cli` only through its environment, never its command line.

**No map ships.** `electron-builder.yml` leaves out `**/*.map` after every `dist/**/*`
(each platform's `files` list repeats it, as for the notices), `bun run build` deletes the
maps of the packages it stages for `extraResources` (the language server's, ripgrep's
helpers'), and every build job of the Release workflow runs **Check no source map ships**
(`scripts/release/check-source-maps.ts`) on the unpacked app the installers are made from.

```bash
bun run scripts/release/check-source-maps.ts --platform linux --arch x64   # after bun run build
bsdtar -tf apps/electron/release/Nexgile-Code-x64.pacman | grep -c '\.map$'  # 0 (dpkg-deb -c for the .deb, rpm -qlp for the .rpm)
# A local check of one minified position against a map, without a token:
bunx sentry-cli sourcemaps resolve apps/electron/dist/renderer/assets/<bundle>.js.map -l <line> -c <column>
```

**In Sentry** (owner, DSK-08 steps 1, 3 and 11; record on #484 without values): the
organisation in Sentry's **US data region**, the desktop project with event retention set to
**90 days** (the owner's decision on #484, 2026-12-03; what `PRIVACY.md` promises), the four
names above, Sentry's built-in Electron symbol server (Project Settings > Debug Files) for
native crashes, turned on in the same setup, alert rules for a new
issue in the newest release, an issue seen by more than 1% of its users in 24 hours and
crash-free sessions under 99.5%, spike protection, and a monthly event quota: record it here.

**Deleting an install's reports.** Settings > App > Privacy shows the install's Crash report
ID once crash reports are on (a random UUID, `crashReporting.installId` in
`~/.nexgile-opencode/config.json`, made again when they are turned off and on). When someone sends it to the privacy contact (privacy@nexgile.com), search
the project for `user.id:<id>` and delete the issues or events found, then reply with the date.
Uninstalling the app deletes nothing in Sentry; turning crash reports off stops new reports only.

## Linux packages

`.github/workflows/linux-packages.yml` (DSK-03) installs every Linux package format
on the distributions Nexgile Code supports, with that distribution's own package
manager, on x64 and on arm64 (native `ubuntu-24.04-arm` runners, not emulation). It
runs every Monday at 03:23 UTC, by hand (Actions > Linux packages > Run workflow),
and inside every Release run, which passes `release-artifacts: true` so the
packages it built and signed are the ones installed; publishing waits for it.

| Job | Runs on | What it does |
|---|---|---|
| `build` | `ubuntu-latest`, `ubuntu-24.04-arm` | Build A: this commit's four packages (from a Release run: the packages that run built). Build B, the update target: the same code at a higher test version (`bun scripts/ci/linux-packages.ts next-version`: `0.15.11` becomes `0.15.12-rc.<run number>`, a version the release tag policy accepts, set with `bun run release` in the job's checkout and never committed) with its `latest-linux*.yml`. Lists every package's size in the job summary. |
| `install` | one job per cell below | In the distribution's container (`scripts/ci/linux-package-cell.sh`): for the `.rpm`, imports the public key and runs `rpm -K`; installs A with the package manager; checks the version the package manager reports; runs `apps/electron/e2e/installed-package.e2e.ts`, which also updates the app to B through the package manager; uninstalls and checks what is left. The job summary has the image, format, version, sizes and e2e result. |
| `appimage` | `ubuntu-24.04`, `ubuntu-24.04-arm` | Starts the AppImage as a normal user, once mounted with FUSE 2 and once with `--appimage-extract-and-run` (`scripts/ci/linux-appimage-check.sh`); each start passes when the window opens. |
| `signatures` | `ubuntu-latest` | The tamper and wrong-key checks (`scripts/ci/linux-signature-checks.ts`), with two throwaway keys: an `.rpm` with one byte changed and an `.rpm` signed with another key fail `rpm -K`; a changed `SHA256SUMS` gives `BAD signature`; `sha256sum -c` fails after a package changes; and the untouched files verify. |
| `update-refusals` | `ubuntu-latest` | Not in Release runs. Two `ubuntu:24.04` `.deb` cells that install A and offer it a B changed by someone who can write to the release host (DSK-15), made by the x64 `build` job with `scripts/ci/update-variants.ts` (artifact `linux-update-variants-x64`, which the install cells do not download): `refused-hash` gets B's `.deb` with one byte changed and its new SHA-512 and size in `latest-linux.yml`, under B's untouched signed `SHA256SUMS` (`changed-byte`); `refused-copied-list` gets an older release's `.deb` (A's) with that release's own genuine `SHA256SUMS` and signature, behind B's feed (`copied-list`). A must download the update, refuse it (`hash-mismatch`, `signature-invalid`), delete the download and still be A after quitting. |
| `unit-arm64` | `ubuntu-24.04-arm`, six parts | `bun scripts/ci/unit-part.ts <part>/6` on arm64 (not in Release runs). On failure it lists the failing test files; compare them with the x64 unit job of the same commit, and report a file that fails only on arm64 as a bug. |

Every job has `timeout-minutes: 30` (`unit-arm64` 60, as `test.yml`'s unit job: the
whole suite needs more than 30 minutes) and each matrix has `fail-fast: false`, so a
stuck or failing cell does not hide the others. A failing scheduled run opens or
comments on the "main is failing" issue (`main-health.yml`, [CI](ci.md)).

**Supported distributions** (`SUPPORTED_LINUX_IMAGES` in
`scripts/ci/linux-packages.ts`; the workflow test checks the matrix matches it).
Image tags and their arm64 builds were checked on Docker Hub on 2026-11-28; change
the list only with the owner's agreement, and update `installing.md` (DSK-09).

| Format | Images | Architectures |
|---|---|---|
| `.deb` | `ubuntu:22.04`, `ubuntu:24.04`, `ubuntu:26.04`, `debian:12`, `debian:13` | x64, arm64 |
| `.rpm` | `fedora:44`, `fedora:45`, `registry.access.redhat.com/ubi9/ubi` (RHEL 9 compatible), `opensuse/leap:16.0` | x64, arm64 |
| `.pacman` | `archlinux:latest` | x64 (the official image has no arm64 build) |
| AppImage | the `ubuntu-24.04` runner with `libfuse2t64` | x64, arm64 |

**The release key never reaches this workflow.** Weekly and by-hand runs sign A
and B with a throwaway key made in the `build` job (`bun
scripts/ci/linux-packages.ts throwaway-key`, no passphrase, valid one day). In a
Release run, A was signed by the Release workflow's Linux builds and only the
public part of the release key arrives here (artifact `linux-signing-key-<arch>`);
B is still signed with a throwaway key. The throwaway key is masked line by line before it
enters the job's environment, so no run log shows a private key. `scripts/__tests__/linux-packages-workflow.test.ts`
fails if a job of a workflow that `schedule` or `workflow_dispatch` can start reads
`NEXGILE_LINUX_GPG_PRIVATE_KEY` or `NEXGILE_LINUX_GPG_PASSPHRASE`, passes
`secrets: inherit`, has no `timeout-minutes`, or lets a matrix fail fast, and if
the workflow has no top-level `permissions`.

Note that an update installed by the app does not check the package signature:
electron-updater installs a downloaded `.rpm` with `dnf --nogpgcheck`, `zypper
--allow-unsigned-rpm` or `rpm -U --nodeps`, a `.deb` with `dpkg -i` and a `.pacman`
with `pacman -U`. The app checks the download against the release's signed
`SHA256SUMS` before that ([How updates are checked](#how-updates-are-checked)); the
`.rpm` signature protects an install by hand.

**The update key in these runs.** The `build` job makes a throwaway update key too
(`bun scripts/release/update-key.ts throwaway`): its public key goes into
`apps/electron/resources/update-keys/` before A and B are built, so both trust it,
and B's `SHA256SUMS` is signed with it (`update-key.ts sign`). The cells check that A
verifies B before installing it (`main.log` names the key). In a Release run A is the
Release workflow's build, which holds only the release's update keys: the cells then
run with `CELL_UPDATE_EXPECT=refused-signature` and check that A refuses B, deletes
the download and is still A after quitting. The workflow test fails if a job reads
`NEXGILE_UPDATE_SIGNING_KEY` here.

### What the cells found

First run, 2026-11-29, on real x64 builds of 0.15.11 (A) and 0.15.12-test.7 (B)
made with a throwaway key; the network there reached only the Ubuntu mirrors, so the
Debian, Fedora, UBI, openSUSE and Arch cells and everything on arm64 run in CI only.

- **Sizes (x64):** AppImage 391 MB, `.deb` 329 MB, `.rpm` 285 MB, `.pacman` 401 MB;
  `/opt/nexgile-code` takes 1.2 GB once installed. DSK-10 turns these into budgets.
- **Uninstall** (`apt remove`, Ubuntu): `/opt/nexgile-code`, the menu entry
  `/usr/share/applications/nexgile-code.desktop` and the `/usr/bin/nexgile-code` link
  are removed; the user's `~/.nexgile-opencode` is kept, as intended (DSK-09 says
  how to remove it). In a container AppArmor is not running, so electron-builder's
  after-install script does not add `/etc/apparmor.d/nexgile-code` at all; its
  removal and the sandbox under AppArmor need an Ubuntu 24.04 VM (DSK-03 step 4).
- **Fixed on the way:** a prerelease build (`0.16.0-rc.1`, `0.15.12-test.7`) wrote
  its feed as `rc-linux.yml` or `test-linux.yml`, which the build refused and the
  app never asks for; `detectUpdateChannel: false` in `electron-builder.yml` keeps
  `latest*.yml`. Package managers show a prerelease with `~` (`.deb`, `.rpm`:
  `0.15.12~test.7`) or `_` (`.pacman`), so the e2e update test and the cell compare
  in that form. The `.pacman` build needs `zstd`, which the build now checks for.
  While the package manager installs the update, electron-updater runs it
  synchronously in the app's main process, so the e2e test no longer waits for its
  click on "Restart to Update" to be acknowledged; it waits for the app to close and
  for the new version.
- **UBI** (`registry.access.redhat.com/ubi9/ubi`) has only part of RHEL's packages:
  `libnotify` and `xdg-utils`, which the `.rpm` needs and every RHEL desktop has, and
  Xvfb are missing. The cell adds AlmaLinux's BaseOS and AppStream for the same RHEL
  release (rebuilt from RHEL's sources) below UBI's own repositories, so only what UBI
  lacks comes from there, and says so in its summary. If a distribution still has no
  Xvfb, the cell runs the install, version, `rpm -K` and uninstall checks only and says
  so (`CELL_E2E=auto`).

First CI run of every cell, Release dry run of 2026-12-01 (`8e194aca`, A 0.15.11, B
0.15.12-rc.10): the `.deb` cells on Debian 12 and 13, Ubuntu 26.04 and arm64 Ubuntu 22.04
and 24.04 passed, and so did the `.pacman` cell, both AppImage checks and the tamper and
wrong-key checks. The x64 Ubuntu 22.04 cell could not refresh its package lists and said
it was not tested. Fixed after it:

- **An uninstall left files on every `.rpm` system.** fpm lists no folders in an
  `.rpm`, so rpm left the empty `/opt/nexgile-code` tree; `rpm.fpm: --directories
  /opt/nexgile-code` makes the package own it. electron-builder's after-remove script
  passes the link, not the alternative's path, to `update-alternatives --remove`:
  Debian's `update-alternatives` drops the dead alternative anyway, Fedora's and RHEL's
  do not, so `/usr/bin/nexgile-code` stayed. And rpm runs the old version's remove
  script after the new version's install script during an upgrade, so that script took
  away the AppArmor profile, and on openSUSE (no `update-alternatives`) the command, the
  new version had just added. `apps/electron/build/linux/after-remove.sh` replaces it for
  the `.deb`, `.rpm` and `.pacman`: it removes the right alternative and does nothing
  during an upgrade. The cell now also checks that the update kept
  `/usr/bin/nexgile-code`. Checked in containers with packages electron-builder built
  from this configuration: install A, upgrade to B, uninstall leaves nothing on Fedora 44
  and 45, openSUSE Leap 16.0 and Ubuntu 24.04 (and with fpm alone on Debian 12 and Arch).
- **openSUSE Leap's image has no font**, and its GTK pulls none in, so Chromium aborted
  at its first text (`SkFontMgr_FontConfigInterface ... Not implemented`). A desktop
  always has fonts: when `fc-list` finds none, the cell installs one before the e2e test
  and says so.
- **A mirror failing mid-install** (`archive.ubuntu.com:80` on the x64 Ubuntu 24.04
  cell) was reported as a package that could not be installed. The cell
  retries the install twice when apt, dnf or zypper report a download error, and then
  reports the cell as not tested (exit 3), as it already did when the lists could not
  be refreshed.

Second run, `linux-packages.yml` 46677222642 on `f158dff4`: 18 of 19 cells passed, the
Fedora, UBI 9 and arm64 openSUSE cells among them. Fixed after it (and after the first
attempts of that workflow):

- **The arm64 build stopped on a download.** GitHub answered 618 to the Bun checksum list
  twice, which curl's `--retry` does not retry. Every download of the build now uses
  `curlDownloadArgs` (`scripts/build/common.ts`): five tries, every error retried.
- **An .rpm built on GitHub's `ubuntu-latest` looked unsigned on RHEL 9 and openSUSE.**
  `ubuntu-latest` is now Ubuntu 26.04, whose rpm 6 builds RPM v6 packages and signs them
  only in the OPENPGP tag, which rpm 4 does not read: UBI 9's `rpm -K` said only `digests
  OK` (no signature) and openSUSE's zypper refused the x64 package (`Package header is not
  signed!`). The arm64 build (Ubuntu 24.04, rpm 4.18) was fine. The build now asks
  rpmbuild for an RPM v4 package (`_rpmformat 4` through fpm), signs with `rpmsign
  --resign` (rpm 6's `--addsign` puts a second signature next to the first, which failed
  the tamper check's control), and refuses a package whose signature rpm 4 cannot see
  (`checkRpmSignature`). The cell fails when `rpm -K` does not say `signatures OK`.
- **The arm64 unit job** lacked Playwright Chromium (BRW-09's journey tests), and
  `sandbox-env.test.ts` read setup-uv's `UV_CACHE_DIR` from the runner's environment.

Third run, `linux-packages.yml` 46691527955 on `9f29f9a8`: all 19 cells and both AppImage
checks passed, UBI 9 and openSUSE x64 with `rpm -K` saying `signatures OK`. The tamper
check's second throwaway key had a fingerprint holding `bad` (`...bcbadf0da2...`), which
rpm 6 prints in full, and the check of a good signature looked for `BAD` in any case, so
it called the signature bad. `rpmChecksigFailed` now matches rpm's verdicts by case and
whole word. A release key whose fingerprint held `bad` would have stopped every release.

### Running one cell locally

Docker, Bun 1.3.10, a Node 22 folder from nodejs.org (with `bin/node`; a Node built
for a newer distribution may not start in the `ubuntu:22.04` container, which has
glibc 2.35), and
`rpm libarchive-tools` (`sudo apt install rpm libarchive-tools`) for the build. The
cell script runs the e2e test from the checkout, so build in a second worktree:
`bun run release` there changes every `package.json`.

```bash
git worktree add --detach ../nexgile-linux HEAD && cd ../nexgile-linux
bun install --frozen-lockfile
export NEXGILE_LINUX_GPG_PRIVATE_KEY="$(bun scripts/ci/linux-packages.ts throwaway-key)"
mkdir -p /tmp/pkgs/a /tmp/pkgs/b
# A throwaway update key that A and B trust (its public key is put in resources/update-keys)
bun scripts/release/update-key.ts throwaway --keys-dir apps/electron/resources/update-keys --private-out /tmp/pkgs/update-key.pem

# Build A
bun run scripts/build.ts --platform linux --arch x64
node -p "require('./apps/electron/package.json').version" > /tmp/pkgs/a/VERSION
cp apps/electron/release/Nexgile-Code-x64.{AppImage,deb,rpm,pacman} /tmp/pkgs/a/
bun scripts/ci/linux-packages.ts public-key > /tmp/pkgs/a/signing-key.asc

# Build B, the update target
B="$(bun scripts/ci/linux-packages.ts next-version "$(cat /tmp/pkgs/a/VERSION)" 1)"
bun run release "$B" && bun run scripts/build.ts --platform linux --arch x64
echo "$B" > /tmp/pkgs/b/VERSION
cp apps/electron/release/Nexgile-Code-x64.{AppImage,deb,rpm,pacman} apps/electron/release/latest-linux.yml /tmp/pkgs/b/
cp /tmp/pkgs/a/signing-key.asc /tmp/pkgs/b/
NEXGILE_UPDATE_SIGNING_KEY="$(cat /tmp/pkgs/update-key.pem)" bun scripts/release/update-key.ts sign /tmp/pkgs/b "$B"

# One cell: fedora:44 with the .rpm (use deb, rpm or pacman and any image of the table)
docker run --rm -v "$PWD:/src" -w /src -v /tmp/pkgs:/pkgs:ro \
  -v "$(command -v bun):/usr/local/bin/bun:ro" -v "$NODE_DIR:/opt/node:ro" \
  fedora:44 bash scripts/ci/linux-package-cell.sh rpm /pkgs/a /pkgs/b
cat cell-summary.md

# The AppImage check (as a normal user, with libfuse2t64 fuse3 xvfb installed)
bash scripts/ci/linux-appimage-check.sh /tmp/pkgs/a/Nexgile-Code-x64.AppImage

# The tamper and wrong-key checks (needs rpm and gpg)
bun scripts/ci/linux-signature-checks.ts /tmp/pkgs/a
```

`CELL_UPDATE_EXPECT=refused-signature` (passed with `-e`) expects A to refuse B: sign
B with another throwaway key to try it. `CELL_UPDATE_EXPECT=refused-hash` expects A to
refuse a B whose package changed after its list was signed, as someone who can change
the release host's files could do (DSK-15's manual check).
`CELL_UPDATE_EXPECT=refused-copied-list` expects A to refuse a release folder holding
an older release's package with that release's own signed list. Make the two folders
with `scripts/ci/update-variants.ts` and pass one as the cell's last argument
(`/pkgs/b-changed-byte`):

```bash
# One byte of each B package changed; latest-linux*.yml rewritten to match; B's signed list untouched
bun scripts/ci/update-variants.ts changed-byte /tmp/pkgs/b /tmp/pkgs/b-changed-byte --formats deb
# A's packages and A's SHA256SUMS signed for A, behind B's feed and VERSION
NEXGILE_UPDATE_SIGNING_KEY="$(cat /tmp/pkgs/update-key.pem)" \
  bun scripts/ci/update-variants.ts copied-list /tmp/pkgs/a /tmp/pkgs/b /tmp/pkgs/b-copied-list --formats deb
```

`CELL_E2E=no` skips the e2e test (install,
version and uninstall checks only);
`CELL_E2E=yes` fails the cell when the e2e test cannot run. `DEEPSEEK_API_KEY`,
passed with `-e DEEPSEEK_API_KEY`, makes the e2e chat use DeepSeek instead of the
local fake model.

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
(`versions.json`, `<version>/`) and the version manifest. `bun run build --taa`
also writes `releases/taa/latest` as the feed into the installer's
`app-update.yml`.

```
releases/taa/latest/latest*.yml        # the TAA edition's stable channel
releases/taa/beta/latest*.yml          # its beta channel
releases/taa/<version>/...             # its installers
releases/taa/versions.json             # its version list
```

Publish a TAA release with `--edition taa`:

```bash
bun run scripts/build.ts --taa --release
bun run release:publish --artifacts <dir> --version <version> --edition taa \
  --verify-url https://code.nexgile.com
```

In GitHub Actions, run **Release** by hand from the version's tag (Use workflow
from > the tag) with **Edition** set to `taa`. A tag push always releases the
standard edition. A TAA publish never uploads the site (docs, relay page, install
scripts) and never touches `releases/` outside `releases/taa/`. `prepare` compares
the version with `releases/taa/versions.json`.

A TAA release makes **no GitHub Release**: its installers have the same file names
as the standard ones, so they cannot sit next to them on the tag's release, and
`releases/taa/` (its `versions.json` and the version folder) is its record. Its
files are also kept as the run's artifact `release-<version>-taa`.
