# The command line `nexgile-agents`

One command for a laptop and for a build server: it makes, checks, packs and signs [agent packages](package-format.md). It is one file that needs Node.js 22 or later, and nothing else.

The kit is not on npm yet. Build the file from this repository, with [Bun](https://bun.sh) 1.4.4 or later:

```sh
bun install
bun packages/adk/scripts/build.ts ~/bin      # writes ~/bin/nexgile-agents.mjs
alias nexgile-agents="node ~/bin/nexgile-agents.mjs"
```

## Begin

```sh
nexgile-agents init my-agent     # a small package that works: an agent, a workflow, a test
nexgile-agents check my-agent    # every mistake, with its file and line
nexgile-agents build my-agent    # one file: my-agent/.nexgile/my-agent-0.1.0.tar.gz

nexgile-agents keygen ~/keys/mine.pem       # once: a private key, and mine.pem.pub for everybody
nexgile-agents sign my-agent --released-by person:mia@acme.test --key-file ~/keys/mine.pem
nexgile-agents verify my-agent/.nexgile/my-agent-0.1.0.release.tar.gz --public-key ~/keys/mine.pem.pub
```

## Commands

`nexgile-agents <command> --help` shows the options, the exit codes and an example of each.

| Command | Does | Options |
| --- | --- | --- |
| `init [folder]` | Writes a small package. It never changes a file that is there | `--name <name>`: another name than that of the folder |
| `check [folder]` | Names every mistake of a package | |
| `build [folder]` | Checks the package and packs it into one archive, with the same bytes on every system. Prints the path of the archive, and the digest on the error output | `--out <file>`: a place of your choice, but not in the package itself |
| `diff <before> [after]` | Says what the change of a package means, the riskier parts first. Each side is a folder or an archive of `build` or `sign`; without `[after]`, the current folder | `--refuse-riskier`: end with 1 when a change is riskier, or when nobody can say whether it is |
| `keygen <file>` | Makes a pair of keys: the private one in `<file>`, for you alone, and the public one in `<file>.pub`. It never replaces a key | |
| `sign [folder]` | Checks the package, signs it and packs it into one [release](release.md). Prints the path of the release | `--released-by <person>`: who releases it, needed<br>`--key-file <file>`: the private key; without it, the variable `NEXGILE_SIGNING_KEY`<br>`--report <file>`: the report of the tests<br>`--out <file>`: a place of your choice |
| `verify <file>` | Says who has signed a release, and that nothing was changed since, or why it is refused | `--public-key <file>`: somebody whom you trust, once or several times<br>`--require-report`: refuse a release without a report of the tests |
| `runs [run]` | The runs of an area, the newest first, or one of them with everything that happened. What came in and went out is only in `--json`, when the role of the key may see it | `--search <text>`: the beginning of the key of a case, a receipt or an id<br>`--state <states>`: such as `waiting,overdue`<br>`--package <name>`<br>`--limit <number>`: 20 without it, up to 200<br>`--runtime <address>` and `--access-key-file <file>`: see [below](#ask-a-runtime) |
| `version` | The version of the command and the format of packages that it reads | |

Every command has these options too:

- `--json` prints one JSON object on the standard output, also for an error: `{ "ok": false, "error": { "code", "message" } }`. New fields can come, and none goes away.
- `--yes` asks nothing. Without a terminal nothing is ever asked.
- `--help`

A folder is the one in which `agent-package.yaml` stands; without one, the current folder. Names that begin with a dot, such as `.git` and `.nexgile`, are no part of a package. A link is an error, because its other end would not be in the archive.

## Keys

A secret is never an argument of the command, because every program of a machine can read those and a shell keeps them. The private key comes from a file or from the variable `NEXGILE_SIGNING_KEY`, and no command prints it, also not in an error. `sign` warns when others on the machine may read the file.

`keygen` writes what `openssl genpkey -algorithm ed25519` writes, and `sign` takes a key of openssl too, but not one with a password. On Windows a file has the rights of its folder: choose one below your user folder. `verify` knows only the keys that you give it. That a key was revoked, or has ended, is in the settings of the Runtime.

## Ask a Runtime

`runs` asks a [Runtime](runtime.md). An administrator of an area makes an access key for the program, with one role in this one area, so the command needs no name of an area:

```sh
export NEXGILE_RUNTIME=https://tools.example.com/agents
export NEXGILE_ACCESS_KEY=...      # from the secrets of your build server; or --access-key-file <file>
nexgile-agents runs --state waiting
```

- **The address** needs `https://`. Only a Runtime on the same machine may do without. The key goes to this address alone: the command follows no redirect.
- **A proxy** is taken from `HTTPS_PROXY` and `NO_PROXY`, with Node.js 22.21 or later.
- **The certificate of a company** is trusted when the system trusts it. Otherwise set `NODE_EXTRA_CA_CERTS` to its PEM file.
- **Another version of the Runtime** is no problem as long as it knows what is asked. A newer one may say more: `--json` passes it on. When it does not know the question, the command names both versions and ends with 1.

## Findings

One line for each, as compilers write them, so that editors and terminals make a link of it:

```
my-agent/workflows/sort-letter.yaml:19:11 wrong_value steps[0].kind: The kind of a step is one of "agent", "read", …
```

That is the file from where you stand, the line and the column, the code, the place in the file, and what to write. `check` prints them on the standard output; every other command prints them on the error output, because there they are why it did not work. A warning has the word `warning` before its code, and does not stop anything.

## Differences

`diff` reads the meaning and not the text. A comment, the order of fields and a default that is written out are no change; it names such files at the end.

```
after/ontology/actions/book-refund.yaml:22:8 riskier action.limit changed in book-refund: max "5000.00" -> "8000.00"
```

`riskier` lets the package do more, or fewer people and checks look at it. `safer` is the opposite, and `neutral` neither. `unclear` guards an action, and nobody can say from the file whether it is more or less, such as another currency. `--json` has the two values whole.

## Exit codes

| Code | Means |
| --- | --- |
| 0 | Good |
| 1 | The package, or what you asked for, has a problem. `verify` refuses a release with this code |
| 2 | Wrong use: a command, an option or a folder that does not exist |
| 3 | The Runtime does not know you, or does not let you |
| 4 | The Runtime cannot be reached, or cannot answer now |
| 130 | Stopped with Ctrl+C |

A file is written whole or not at all. After Ctrl+C, on a full disk or without the right to write, the old file is there as it was, and nothing lies beside it.

There are no colours and no moving signs, so a log of a build server reads like a terminal.

## Check every pull request

For GitHub Actions. Put `nexgile-agents.mjs` into the repository of your package, here as `tools/nexgile-agents.mjs`, and this file as `.github/workflows/agent-package.yml`:

```yaml
name: Agent package
on: pull_request
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
      - name: Check the package
        run: node tools/nexgile-agents.mjs check my-agent
      - name: Pack it
        run: node tools/nexgile-agents.mjs build my-agent --out "$RUNNER_TEMP/my-agent.tar.gz"
```

A finding ends the step with code 1, and the pull request shows a red check. In another build system, the last two lines are all that is needed.
