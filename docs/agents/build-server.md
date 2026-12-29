# From a build server to Studio

Your packages live in Git, and your build server builds and tests everything else. It can do the same with a package: send it to Studio, get the report of
its tests, ask for the release and see when a Runtime works with it. Four requests are enough, and [a ready script](#the-ready-script) makes them. A person
still approves and signs.

This is behind the switch `studio.gaps.opn` ([switches of the new parts](new-parts.md)). What a token may do and what only people do is in
[Studio for programs](studio-for-programs.md).

If you only want each push of a branch in Studio, and nothing back, [connect the repository](git.md) and leave the rest to Studio.

## Before the first build

1. Make a token on your account page, under **API tokens**, with `studio:read`, `studio:write` and `studio:release`. Better: let an account of its own
   in your organisation make it, with the role Editor. Whoever's token sends the package cannot approve its release.
2. Keep it as a secret of the build server. It never belongs into the address of a request, a file of the repository or a log.
3. Make the project in Studio, or with `POST /api/v1/orgs/{orgId}/studio/projects`, and note its id: it stands in the address of its page.
4. Connect a [Runtime](connect-studio.md) that runs tests, or run them on the build server ([below](#tests-that-the-build-server-runs-itself)).

The page **Studio for programs** in Studio makes the token and shows the examples below with the address of your organisation.

## The ready script

[`send-to-studio.sh`](../../packages/platform-client/build-server/send-to-studio.sh) does all of it. Copy it into your repository as `ci/send-to-studio.sh`. It
needs curl, jq and tar, and says at its top which settings it reads.

```sh
export STUDIO_URL="https://<your Studio>/api/v1/orgs/<id of the organisation>/studio" STUDIO_PROJECT="<id of the project>" STUDIO_TOKEN="<the secret>"
sh ci/send-to-studio.sh agents/refunds 4711 "A lower limit"
```

It ends with 0 when all went well, and with 1 when Studio said no. Then it says why: a mistake as `agents/refunds/workflows/refund.yaml:14: …`, and each test that did not pass with the first thing that was wrong. When the line
breaks, it asks again with the same key, so nothing is done twice. With `STUDIO_UNTIL=check` it only looks for mistakes, and with `tests` it stops after the
report.

### GitHub Actions

```yaml
# .github/workflows/studio.yml
#
# Settings, Secrets and variables, Actions: the variables STUDIO_URL and STUDIO_PROJECT, and the secret STUDIO_TOKEN.
name: Refunds to Studio

on:
  push:
    branches: [main]
    paths: ["agents/refunds/**"]
  pull_request:
    paths: ["agents/refunds/**"]

permissions:
  contents: read

# one build after the other: the second one is made from what the first one sent
concurrency:
  group: studio-refunds-${{ github.ref }}

jobs:
  studio:
    # a fork gets no secrets
    if: github.event_name == 'push' || github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    timeout-minutes: 45
    steps:
      - uses: actions/checkout@v7
      - name: Send the package
        run: sh ci/send-to-studio.sh agents/refunds "github-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" "$MESSAGE"
        env:
          STUDIO_URL: ${{ vars.STUDIO_URL }}
          STUDIO_PROJECT: ${{ vars.STUDIO_PROJECT }}
          STUDIO_TOKEN: ${{ secrets.STUDIO_TOKEN }}
          STUDIO_UNTIL: ${{ github.event_name == 'pull_request' && 'check' || 'release' }}
          MESSAGE: ${{ github.event.head_commit.message }}
```

### GitLab

```yaml
# .gitlab-ci.yml
#
# Settings, CI/CD, Variables: STUDIO_URL and STUDIO_PROJECT, and STUDIO_TOKEN with the visibility "Masked and hidden". When you protect the
# token too, only protected branches get it, so the check of a merge request has none.
studio:
  image: alpine:3
  # one build after the other: the second one is made from what the first one sent
  resource_group: studio-refunds
  timeout: 45 minutes
  before_script:
    - apk add --no-cache curl jq tar
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
      changes: ["agents/refunds/**/*"]
      variables:
        STUDIO_UNTIL: check
    - if: $CI_PIPELINE_SOURCE == "push" && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
      changes: ["agents/refunds/**/*"]
  script:
    - sh ci/send-to-studio.sh agents/refunds "gitlab-$CI_JOB_ID" "$CI_COMMIT_TITLE"
```

### Azure Pipelines

```yaml
# azure-pipelines.yml
#
# Edit the pipeline, Variables: STUDIO_URL and STUDIO_PROJECT, and STUDIO_TOKEN with "Keep this value secret".
trigger:
  # one build after the other: the second one is made from what the first one sent
  batch: true
  branches:
    include: [main]
  paths:
    include: [agents/refunds]

pr:
  branches:
    include: [main]
  paths:
    include: [agents/refunds]

pool:
  vmImage: ubuntu-latest

jobs:
  - job: studio
    timeoutInMinutes: 45
    steps:
      - checkout: self
      - script: sh ci/send-to-studio.sh agents/refunds "azure-$BUILD_BUILDID-$SYSTEM_JOBATTEMPT" "$BUILD_SOURCEVERSIONMESSAGE"
        displayName: Send the package
        env:
          # a secret reaches a script only when it is named here
          STUDIO_TOKEN: $(STUDIO_TOKEN)
          ${{ if eq(variables['Build.Reason'], 'PullRequest') }}:
            STUDIO_UNTIL: check
```

Every other build server works the same way: keep the token as a secret, give it to the script as `STUDIO_TOKEN`, and let one build of a package run after
the other. Never write a text of somebody else, such as the title of a pull request, into the command itself: give it as a variable, as the examples do.

## The four requests

In the examples `$STUDIO` is `https://<your Studio>/api/v1/orgs/<id of the organisation>/studio`. The [OpenAPI file](../cloud/rest-api.md) of your Studio,
`https://<your Studio>/api/v1/openapi.json?area=studio`, holds every request with an example.

### 1. Send the package

```sh
tar -czf refunds.tar.gz -C agents/refunds .
curl -X POST "$STUDIO/projects/$PROJECT/package" \
  -H "Authorization: Bearer $TOKEN" -H "Idempotency-Key: build-4711" \
  -F package=@refunds.tar.gz --form-string message="Build 4711: a lower limit"
```

```json
{
  "version": 13, "saved": true, "joined": null,
  "check": { "warnings": 0, "findings": [] },
  "map": { "approved": 4, "notApproved": 1 },
  "left": { "total": 1, "files": [{ "file": "README.md", "why": "no_part" }] },
  "tests": { "state": "started", "isNew": true, "run": { "id": "01a2…", "state": "waiting", "version": 13 } }
}
```

The archive is a `.tar.gz`, `.tar` or `.zip` with the folder of `agent-package.yaml`, up to 2,000 files and 20 MB. It is the whole package: what is not in
it is not in the new version either. Only the [notes](notes.md) that people left on the pictures stay, unless the archive brings some.

| Field | What it says |
| --- | --- |
| `package` | The file. The only field that has to be there |
| `message` | What is new, up to 500 characters. It stands beside the version |
| `base` | The number of the version from which the package was made, or `newest`: see [below](#when-somebody-changed-the-project-in-studio) |
| `tests` | `no`: the tests do not begin |
| `runtime`, `area` | Where the tests run: the name or the id of a Runtime, and one of its areas for tests. Needed only when there is a choice |

**A package with a mistake is not kept.** The answer is 400 `validation_failed`, and `details.mistakes` names each one with its file, its line and what to do:

```json
{ "error": { "code": "validation_failed", "message": "The package has a mistake: workflows/refund.yaml, line 14: …",
  "details": { "reason": "package", "total": 1, "mistakes": [{ "code": "unknown_field", "file": "workflows/refund.yaml", "line": 14, "path": ["steps", 0], "message": "…", "fix": "…" }] } } }
```

`POST …/package/check` with the same file says the same and keeps nothing: for a pull request.

**`map`** counts the entries of the business map. A person approves each of them in Studio once, whatever the file says about it, and a release needs them all.

**`tests`** says whether they began. If not, `why` is `not_asked`, `no_tests`, `no_place` (no connected Runtime takes tests), `several_places` (name one) or
`others_run` (a project has one run at a time), and `message` says it in words. The version is kept in each of these cases.

#### The same request twice

With the same `Idempotency-Key` the same request gives the same answer for a day, and the work is done once. Use the number of the build. The same key with
another package is 409 `idempotency_key_reused`. Without a key nothing bad happens either: exactly the package that is there already makes no new version
(`saved: false`), and tests that ran for it do not run again (`isNew: false`).

#### When somebody changed the project in Studio

**Approving an entry of the map does not stop a build.** Your repository holds the words of an entry, and Studio holds who approved them. As long as the
words stay the same, the approval stays with them in each next version, also when the file in your repository says `state: draft`. Other words need a person
again, and so does an entry that somebody took out of the map. The same goes for a [note](notes.md) on a picture: it stays, unless the package brings notes
of its own.

Nobody's work is lost without a word. When somebody changed anything else since the last package of a program, the answer is 409 `conflict` with
`details.reason: changed_since` and the two numbers. Then:

- Take the version of Studio into the repository: `GET …/projects/$PROJECT/versions/{version}/download?as=zip` gives it as a file. Send the package that you
  made from it with `base` and the number of that version.
- Or send the package with an older `base`, the version from which you made it. What others changed since then stays (`joined`), and when both changed
  the same place, the answer is 409 with the places.
- Or say `base=newest`: the package takes the place of whatever is there. The old version stays in the history.

### 2. Wait for the report

```sh
curl "$STUDIO/projects/$PROJECT/test-runs/$RUN?wait=45" -H "Authorization: Bearer $TOKEN"
```

The request answers as soon as the tests are over, or after `wait` seconds, up to 45. Repeat it until `isOver` is `true`. Then `run.state` is `done` with the
`report`, or `failed` or `stopped` without one, and `run.message` says why. `report.result` is `passed`, `failed` or `passed_with_exception`, and
`report.reasons` says why the tests are not enough for a release. When the connection breaks, ask again: the report stays, for another token too.

#### Tests that the build server runs itself

Send the package with `tests=no`, run the [tests](tests.md) with the keys of your models, and add their [report](test-report.md):

```sh
nexgile-agents test agents/refunds --report report.json
curl -X POST "$STUDIO/projects/$PROJECT/test-reports" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"content\": \"$(base64 -w0 report.json)\"}"
```

### 3. Ask for the release

```sh
curl -X POST "$STUDIO/projects/$PROJECT/releases" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -H "Idempotency-Key: release-4711" -d '{"version": 13, "words": "A lower limit for refunds."}'
```

409 `conflict` with `details.reason: not_ready` names in `details.needs` everything that is missing, such as an entry of the map that nobody approved.

### 4. Follow it to a Runtime

```sh
curl "$STUDIO/projects/$PROJECT/releases/$RELEASE/progress?until=published&wait=45" -H "Authorization: Bearer $TOKEN"
```

| `step` | What it means |
| --- | --- |
| `asked` | A second person has to approve it in Studio |
| `approved` | Somebody has to sign it |
| `published` | Runtimes can install it |
| `working` | At least one Runtime works with it in an area for real work. `places` says which version works in which area, and `isTest` marks the areas for tests: they count only for a release that was asked for tests |
| `refused`, `withdrawn`, `taken_back`, `outdated` | It ends here. `outdated`: the project was changed after you asked |

`until` is `approved`, `published` or `working`. `isReached` says whether the release is there, and `isOver` that nobody has to ask again. People need hours
for this, so a build should not wait for them: end it here, and let a later one ask.

## What can go wrong

| Answer | What it means |
| --- | --- |
| 400 `validation_failed` | A mistake of the package (`details.reason: package`), or of a field (`details[].path`) |
| 401 `unauthenticated` | The token ended, was revoked, or this is something that only people do (`details.reason: session_only`) |
| 403 `forbidden` | The token misses a right, which the message names, or its person may only look |
| 404 `not_found` | There is no such project, or the person of the token does not see it |
| 409 `conflict` | `changed_since`, `locked` ([a lock](project-locks.md)), `not_ready`, `idempotency_key_reused`: `details.reason` says which |
| 413 `payload_too_large` | The file is larger than a package can be |
| 429 `rate_limited`, 503 `unavailable` | Too much at once. `Retry-After` says after how many seconds to try again |

A person's token sends up to 30 packages in a minute.
