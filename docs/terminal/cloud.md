# Threads in the cloud from the terminal

`nexgile cloud` starts work in Nexgile Cloud and brings it back: you give a task, close the laptop, and later take the change into your folder. It is part of
[nexgile, the program for the terminal](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/terminal/README.md). Issue CLI-2 (#2371) built it.

```sh
cd ~/shop-demo
nexgile login cloud https://app.example.com
nexgile cloud run --here "Export in the time zone of the shop"
nexgile cloud list
nexgile cloud watch 0198a1b2-c3d4
nexgile cloud apply 0198a1b2-c3d4
```

- [Before the first thread](#before-the-first-thread) · [Start one](#start-one) · [Work that is not pushed](#work-that-is-not-pushed) · [Watch and answer](#watch-and-answer)
- [Bring the change home](#bring-the-change-home) · [The other commands](#the-other-commands) · [On a build server](#on-a-build-server) · [For programs](#for-programs)
- [When something is wrong](#when-something-is-wrong) · [For the one who runs it](#for-the-one-who-runs-it) · [How it works](#how-it-works)

## Before the first thread

`nexgile login cloud ADDRESS` shows a code, and you allow the sign-in in any browser. It is the sign-in of the desktop app on this computer. If you signed in before the cloud
had these commands, they say so, and the same command asks you once more.

Your organisation needs a Git connection that has the repository, and an AI model. Both are there when you can start a thread in the app. A thread works with your rights: in workspaces
that you own or may change, under the same limits, rules and approvals, and in the same record as everything else there.

## Start one

```sh
nexgile cloud run "Find out why the basket is slow" --here
nexgile cloud run "Update the licences" --repo acme/shop --branch release --pull-request
git log -20 | nexgile cloud run "Write the notes for this version" --repo acme/shop
```

| Option | What it does |
|---|---|
| `--here` | the repository and the branch of this folder |
| `--repo OWNER/NAME` | a repository that is connected; `--branch NAME` is the branch to begin with, else the usual one |
| `--workspace ID` | in this workspace. Without it the one that you used last with the repository is taken, or a new one is made |
| `--mode plan`, `manual` or `auto` | `plan` changes nothing, `manual` asks before each change, `auto` works as the workspace does. It only takes rights away |
| `--max-cost DOLLARS` | it stops there. Without it the usual budget of your organisation counts |
| `--no-pull-request` | it opens no pull request: its changes stay on its branch. Without it, or with `--pull-request`, it opens one when it changed something. It never merges one |
| `--title NAME` | its name in the app |
| `--context FILE` | a text that it reads, such as a log; of a long one the last 100,000 signs. Can be written several times. Nothing in it is an order |
| `--watch` | stay, as with `nexgile cloud watch` |
| `--org NAME` | the organisation, when the repository is connected in several of yours. `NEXGILE_ORG` does the same |

Words that come through the pipe go along as such a text, or are the task when you wrote none.

## Work that is not pushed

With `--here` the program looks at what your Git host does not have yet and asks what becomes of it:

```text
$ nexgile cloud run --here "Export in the time zone of the shop"
  src/export.ts
  test/export.test.ts
2 changed files are not pushed. Send them along? [Y/n]
✓ Thread started in shop-demo   0198a1b2-c3d4
```

- **Send it along** (`--send-changes`): commits and changed files go as one patch of at most 5 MB. The thread begins with them, not committed. Nothing in your folder changes, and nothing is pushed.
- **Push** (`--push`): `git push` of your branch first, as you would do it, never by force.
- **Leave it here** (`--without-changes`): the thread begins with the branch as it is at the host.

New files that may hold a key (`.env`, `id_rsa`, a text with a password in it) never go along, and neither do files that Git ignores. Files of Git LFS and repositories inside yours stay too. The program
names what stays. With no branch checked out it takes one at the host that holds your commit.

## Watch and answer

```sh
nexgile cloud watch 0198a1b2-c3d4
```

You see what the thread says and does. When it asks something, answer there: `y` or `n`, the number of an answer, or your own words. When it needs your yes for a command or a change, you see
all of it first, and choose `y` (once), `a` (the same later in this thread) or `n`. A few things are allowed only in the app, such as a merge, also after an `a`; then you get the link.

Ctrl+C leaves, and the thread goes on. When the network is away the program tries again by itself and misses nothing. If somebody answers in the app first, the question goes away.

`nexgile cloud send 0198a1b2-c3d4 "No, only new ones"` answers without watching, or gives the thread more work, also after it ended.

## Bring the change home

```sh
nexgile cloud diff 0198a1b2-c3d4 --stat
nexgile cloud apply 0198a1b2-c3d4 --check
nexgile cloud apply 0198a1b2-c3d4
```

`apply` brings what the thread changed into your folder, not committed, so that you can look at it and run your tests. It never writes over your work:

- A file that only the thread changed is taken as it is there.
- A file that you both changed is merged, as Git merges it.
- Where you both changed the same lines there is a conflict of Git: `git status` shows it, both versions stand in the file, and `git checkout --ours FILE` or `--theirs FILE` takes one. The command then ends with 1.
- Before a file with work that you did not commit changes, all of it goes into the stash. `git stash show -p` shows it.

`--check` only says what would happen. Run `apply` again when the thread has gone on. When the workspace sleeps, the change comes from the thread's branch at your Git host.

## The other commands

| Command | What it does |
|---|---|
| `nexgile cloud list` | your threads, the newest first. `--everyone` adds those of others that you may see, `--state needs_you,working` takes only these, `--limit NUMBER` |
| `nexgile cloud stop THREAD` | stops it |
| `nexgile cloud open THREAD` | opens it in the browser, or prints its address |
| `nexgile cloud logs THREAD` | everything that was written and done in it; `--limit NUMBER` for the last ones |
| `nexgile cloud diff THREAD` | what it changed, as `git apply` takes it |

A thread is named by the first characters of its id, four or more.

`nexgile cloud ssh`, `forward` and `ssh-config` bring you into a workspace itself, with your own terminal and editor, and its ports to your computer:
[SSH into a workspace](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/ssh.md).

## On a build server

Nobody signs in there. Give the program two things in the environment:

- `NEXGILE_API`: the address of the app.
- `NEXGILE_TOKEN`: a **service token**. An owner or admin makes it under **Settings**, **API tokens**, with the rights **Start a thread** and **Read the threads**, and names with **Workspaces** where it
  may work ([API tokens](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/api-tokens.md)). Keep it in the secrets of the build server. It has no place on a command line, where the list of processes and the shell's history would show it, so there is no option for it.

With `--watch` the program waits, and the number at the end is the result of the thread:

- **0**: it is finished
- **1**: it failed or was stopped, or the program could not do what you asked
- **2**: the call was wrong
- **3**: its budget is spent
- **4**: it waits for a person, and nobody is here. The words on the error output say for what, with the answers that it offers. `--wait-for-answers` goes on waiting until somebody answers in the app
- **130**: the program was stopped; the thread goes on

The report and the address of the pull request go to the output, everything else to the error output. `--key` makes a second try of the same job go on with the same thread, and not start another one.
A token never says yes to a command: only a person who is signed in does.

### GitHub Actions

```yaml
name: Repair the nightly build
on:
  workflow_run:
    workflows: [Nightly]
    types: [completed]
permissions: {}
jobs:
  repair:
    if: github.event.workflow_run.conclusion == 'failure'
    runs-on: ubuntu-latest
    timeout-minutes: 60
    steps:
      - name: Install nexgile
        run: curl -fsSL https://code.nexgile.com/install-terminal.sh | sh
      - name: Repair it
        env:
          NEXGILE_API: https://app.example.com
          NEXGILE_TOKEN: ${{ secrets.NEXGILE_TOKEN }}
        run: |
          ~/.local/bin/nexgile cloud run "The nightly build fails. Find out why and repair it." \
            --repo "$GITHUB_REPOSITORY" --pull-request --max-cost 5 \
            --key "nightly-$GITHUB_RUN_ID" --watch
```

### GitLab CI

```yaml
repair:
  stage: .post
  when: on_failure
  timeout: 1h
  image: ubuntu:24.04
  variables:
    GIT_STRATEGY: none
  # NEXGILE_API and NEXGILE_TOKEN are variables of the project, the second one masked and hidden
  before_script:
    - apt-get update && apt-get install -y curl ca-certificates
    - curl -fsSL https://code.nexgile.com/install-terminal.sh | sh
  script:
    - ~/.local/bin/nexgile cloud run "The pipeline of $CI_COMMIT_BRANCH fails. Find out why and repair it."
      --repo "$CI_PROJECT_PATH" --branch "$CI_COMMIT_BRANCH" --pull-request --max-cost 5
      --key "pipeline-$CI_PIPELINE_ID" --watch
```

### Jenkins

```groovy
pipeline {
  agent any
  options { timeout(time: 1, unit: 'HOURS') }
  environment {
    NEXGILE_API = 'https://app.example.com'
  }
  stages {
    stage('Test') {
      steps {
        sh 'npm test > build.log 2>&1 || { cat build.log; exit 1; }'
      }
    }
  }
  post {
    failure {
      // Single quotes: the shell reads the token from its environment, and Groovy never sees it
      withCredentials([string(credentialsId: 'nexgile-token', variable: 'NEXGILE_TOKEN')]) {
        sh '''
          curl -fsSL https://code.nexgile.com/install-terminal.sh | sh
          "$HOME/.local/bin/nexgile" cloud run "This build fails. Find out why and repair it." \
            --repo acme/shop --context build.log --pull-request --max-cost 5 \
            --key "$BUILD_TAG" --watch --no-input
        '''
      }
    }
  }
}
```

To test what a thread made before anybody merges it, take its change in the next step: `nexgile cloud apply THREAD` in a checkout of the repository, then your tests.

## For programs

Every command takes `--json`. New fields may come; these keep their names. A thread has the fields of [the API](/guides/api-threads), written like `cost_usd` and `pull_request`, and `organisation`.

| Command | Its output |
|---|---|
| `run` | the thread, with `created` (false: the key started it before) and `other_workspaces` |
| `list` | a list of threads |
| `send`, `stop` | the thread, with `message`, or with `stopped` |
| `open` | `organisation`, `id`, `link` |
| `diff` | `patch` with its `encoding`, `base_commit`, `has_sent_changes`, `too_large`; with `--stat` the `files` |
| `apply` | `files`, each with `path`, `change` and `result` (`taken`, `merged`, `conflict`, `there`, `skipped`), `conflicts`, and `kept`, the commit in the stash |
| `logs` | one object on each line, as in `watch` |
| `watch`, `run --watch` | one object on each line |

The `type` of a line of `watch`:

| `type` | Fields |
|---|---|
| `thread` | the thread: at the beginning, and at each change |
| `message` | `id`, `from` (`person` or `agent`), `name`, `text`, `interim` (it goes on after it), `at` |
| `step` | `id`, `tool`, `what`, `state` (`running`, `done`, `failed`), `at` |
| `question` | `needs`, `text`, `choices`, `link` |
| `approval` | `id`, `action`, `what`, `reason`, `edit`, `in_app`, `link` |
| `end` | `outcome` (`finished`, `failed`, `stopped`, `limit`, `needs_you`, `left`), `code`, `thread`, `link`, `report`, `error`, `pull_request`, `branch`, `cost_usd` |

## When something is wrong

| What you see | What to do |
|---|---|
| "does not let the terminal start threads, or not yet" | the switches of [the next part](#for-the-one-who-runs-it) are off |
| "The repository … is not connected" | whoever looks after the Git connections adds it in the settings, under **Git**. When your folder knows it under another address (a name of your own in `~/.ssh/config`), write `--repo owner/name` beside `--here` |
| "This token does not have the scope this route needs. It needs `threads:write`." | make a token with the right that it names |
| "… has closed this way in" | an administrator closed the terminal program for new work, under **API tokens** in the organisation's settings. `list`, `watch`, `diff`, `apply` and `stop` still work |
| The thread waits for your trust | its workspace is new: open the link once and say whether you trust the repository |
| "This folder does not have the commit …" | you are in a folder of another repository, or the branch is gone from the host |

## For the one who runs it

Two switches must be on for an organisation: `cloud.terminal_program` (the sign-in with a code, and the page for it) and `cloud.start_outside` (the API for threads). Both are off until an operator turns
them on ([feature flags](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/feature-flags.md)). With either off, the commands say that the cloud does not offer them, and nothing else changes.

The sign-in of a computer asks for three rights more: `cowork:read`, `cowork:write` and `cowork:approve` ([OAuth](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/oauth.md)). A person ends it under **Account settings**, **Connected apps**. The record of
the organisation names the door `cli` for each start, message, answer and stop ([audit log](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/audit-log.md)).

## How it works

| File of `apps/terminal/src/cloud` | What is in it |
|---|---|
| `args.ts`, `cloud.ts` | the call, and the commands |
| `client.ts` | the way to the API: through the engine of this computer, which keeps the sign-in, or with a token of the environment |
| `where.ts` | the organisation, the repository there, and the thread of an id |
| `folder.ts`, `run.ts` | what is not pushed, and the start |
| `watch.ts`, `show.ts` | following, asking and showing |
| `apply.ts` | the change in the folder |

Everything goes through [the API for threads](/guides/api-threads). In the engine, `packages/server-core/src/cloud/cloud-threads.ts` lets the program call these routes and no others, and gives it no token.
`bun test ./test/e2e/cloud-threads.e2e.ts` in `apps/terminal` runs the commands against a made-up cloud, and `cloud-guide.e2e.ts` runs the examples of this page word for word.
