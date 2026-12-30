# Publish the libraries and the kits

Six packages go to four public registries, all with one command and with one number: that of the Runtime with which they come out. This page is for whoever makes a release. How somebody gets a library is in [Libraries for your programs](program-libraries.md#get-one).

**On 30 December 2026 nothing is published.** The accounts at the registries are not made yet, so the workflow runs as a dry run on every push. Everything here was tried with made-up registries that refuse what the real ones refuse. The steps for the accounts are [below](#once-the-accounts), and in the [issue for the owner](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).

| Registry | Package | What it is |
| --- | --- | --- |
| npm | `@nexgile/runtime` | The library for programs in TypeScript and JavaScript |
| npm | `@nexgile/adk` | The kit to write agents in TypeScript, with the command line `nexgile-agents` |
| PyPI | `nexgile-runtime` | The library for programs in Python |
| PyPI | `nexgile-adk` | The kit to write agents in Python |
| Maven Central | `com.nexgile:nexgile-runtime` | The library for programs in Java |
| NuGet | `Nexgile.Runtime` | The library for programs in C# |

## Look before a release

```sh
bun run libraries:publish --dry-run --version 1.8.0
```

It builds each package from a copy of its sources, checks it like its registry does, sends it to registries on this machine, installs it from there into an empty project, and runs its first example against [`agents:dev`](local-stack.md). At the end it says what would go out, with the size of each, and `nothing was published`. It takes about a minute, and ends with an error when one line is not `ok`.

It needs what `agents:dev` needs, and Node.js 22, Python 3.10 with `uv`, a JDK 17 with Maven, the .NET SDK 8 and `gpg`. It names what is missing. `--only npm-runtime,pypi-runtime` takes some of them.

What the check finds:

| | |
| --- | --- |
| No licence | The file `LICENSE`, the field of the licence, and for a kit the list of the licences of everything that is inside |
| A file that does not belong there | Each package has a list of what may be in it. No tests, no settings of a developer, no source maps with our paths |
| Something that must stay here | A key, a token, an address of staging, the path of a developer |
| A README that the registry cannot show | A way that leads to a file of the repository, HTML that is taken out, a picture that is not there |
| A version that is there already | Asked at the real registry. `--offline` leaves it out |
| A name that belongs to somebody else | The same |

## Make a release

1. The Runtime comes first: [a new version for customers](runtime.md#a-new-version-for-customers).
2. Set the tag on the same commit of `main`, with the same number, and push it:

   ```sh
   git tag agents-v1.8.0 && git push origin agents-v1.8.0
   ```

3. The workflow [`libraries-publish.yml`](../../.github/workflows/libraries-publish.yml) builds the files once, tries them on Linux, macOS and Windows, and writes down where they were built. Then it waits. Open the run in GitHub, look at the output of the dry run, and approve the environment `libraries`.
4. When it is done, tell our own list. Only the first release needs it for the Console, whose Runtime knows its own number, but Studio shows the newest of the list:

   ```sh
   bun run libraries:publish note 1.8.0      # looks first whether every registry has it
   ```

   Commit `packages/agent-spec/src/program-libraries/releases.json`. From then on the pages show the one line, and not only the way with a file.

**A preview** has a number such as `1.8.0-rc.1`. Python calls it `1.8.0rc1`. npm gets it under the name `next`, so whoever names no version never gets it. No page offers it. **A repair of an older line**, such as `1.7.3` after `1.8.0`, goes to npm under `v1.7`, so that `1.8.0` stays the newest.

### It broke off in the middle

Press **Re-run failed jobs** in GitHub. What a registry has already is looked at and left as it is, byte for byte the same, and only the rest is sent. The command never sends anything as long as one of the names belongs to somebody else, or as long as a registry has other files under this number: then take the next number.

### Who may publish

Only the job `publish`, and it asks all of this before anything is sent:

- The run is one of our own repository, not of a fork.
- It was started by the push of the tag `agents-v<version>`, and the commit of the tag is on `main`. A branch cannot.
- Somebody has approved the environment `libraries` in this run. Without required reviewers in the settings nobody has, and the command refuses.
- The variable `LIBRARIES_PUBLISH` is `on`.

npm, PyPI and NuGet ask GitHub themselves which workflow it is (trusted publishing), so no key of theirs lies anywhere. Maven Central has no such way: its token and the key for the signatures are secrets of the environment `libraries`, which only an approved job can read.

## What is published stays

A version is never changed and never taken away, because somebody's build needs it. A wrong one is **marked**, and the next number is the repair:

```sh
bun run libraries:publish mark-wrong 1.6.1 --reason "It loses the key when it tries again. Take 1.6.2"
```

With `--dry-run` it only says what it would do. It also writes the reason into our own list, so that the pages show it: commit the file. What a registry does not let a program do, the command names with the address of the page.

| Registry | What marks a version | Who can | What a customer sees |
| --- | --- | --- | --- |
| npm | [`npm deprecate`](https://docs.npmjs.com/deprecating-and-undeprecating-packages-or-package-versions) | The command, with a token of a person in `NPM_TOKEN` | A warning with the reason at each install |
| PyPI | [Yank](https://docs.pypi.org/project-management/yanking/) | A person, on the page of the release | `pip install` without a number passes it by. With the number it comes, with a warning and the reason |
| NuGet | [Unlist](https://learn.microsoft.com/nuget/nuget-org/policies/deleting-packages) and [deprecate](https://learn.microsoft.com/nuget/nuget-org/deprecate-packages) | The command takes it off the list, with a key in `NUGET_API_KEY`. A person writes the reason on the page of the package | It is found no more, and a project that names it goes on. With the reason written, `dotnet list package --deprecated` shows it |
| Maven Central | [Nothing](https://central.sonatype.org/faq/can-i-change-a-component/) | Nobody | Nothing. Only our own list says it |

## Check where a package was built

Every file has a proof that names the repository, the commit and the workflow it was built with. Whoever has the file can check it, also a file that came on a stick:

```sh
gh attestation verify nexgile_runtime-1.8.0-py3-none-any.whl --repo Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode
```

The registries have commands of their own:

| Registry | Command |
| --- | --- |
| npm | [`npm audit signatures`](https://docs.npmjs.com/verifying-registry-signatures) in the project |
| PyPI | [`pypi-attestations verify pypi --repository https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode <address of the file>`](https://docs.pypi.org/attestations/consuming-attestations/) |
| Maven Central | The signature beside each file: `gpg --verify nexgile-runtime-1.8.0.jar.asc nexgile-runtime-1.8.0.jar`. Which key it is stands in the issue for the owner, as soon as there is one |
| NuGet | `dotnet nuget verify Nexgile.Runtime.1.8.0.nupkg` for the signature of the registry. It is written into the file, so take it out before you ask for ours: `zip -d Nexgile.Runtime.1.8.0.nupkg .signature.p7s`, then `gh attestation verify` as above |

## Once: the accounts

Whoever owns the names of the company does this one time. `bun run libraries:publish names` says whether each name is free. On 30 December 2026 all of them were.

1. **npm.** Make the organization `nexgile`. In the settings of each of the two packages, add a [trusted publisher](https://docs.npmjs.com/trusted-publishers): GitHub Actions, this repository, the workflow `libraries-publish.yml`, the environment `libraries`, and allow it to publish directly. A name that has no package yet gets its first version by hand: take the files that the workflow has built, and `npm publish <file> --access public`.
2. **PyPI.** Add a [pending publisher](https://docs.pypi.org/trusted-publishers/creating-a-project-through-oidc/) for `nexgile-runtime` and for `nexgile-adk`, with the same four values. It does not hold the name until the first release.
3. **Maven Central.** Prove the [namespace](https://central.sonatype.org/register/namespace/) `com.nexgile` with an entry in the DNS of the domain. Make a [token](https://central.sonatype.org/publish/generate-portal-token/) and a [GPG key](https://central.sonatype.org/publish/requirements/gpg/), and publish its public half.
4. **NuGet.** Add a [trusted publishing policy](https://learn.microsoft.com/nuget/nuget-org/trusted-publishing) with the same values, and ask for the [prefix](https://learn.microsoft.com/nuget/nuget-org/id-prefix-reservation) `Nexgile.`.
5. **GitHub.** Make the environment `libraries` with required reviewers, and let only tags `agents-v*` use it. Its secrets are `MAVEN_CENTRAL_USERNAME`, `MAVEN_CENTRAL_PASSWORD`, `MAVEN_GPG_KEY` and `MAVEN_GPG_PASSPHRASE`. Set the variable `LIBRARIES_NUGET_USER` to the name of the account at NuGet, and at the very end `LIBRARIES_PUBLISH` to `on`.
6. Begin with a preview, such as `agents-v1.8.0-rc.1`, and install each package from its registry.

## How it is tested

| | What | When |
| --- | --- | --- |
| `scripts/__tests__/libraries.test.ts` | The contents of each package against a list, every finding of the check, who may publish | On every push |
| `bun run test:libraries` | The whole way against made-up registries: a release that breaks off, a name that is taken, a mirror of a company with a password, Python 3.10 and 3.13, Java 17 and 21, .NET 8 and 10, Node.js, Bun and a browser, from one version to the next, files without internet, and both kits writing the same package. About two minutes | In the workflow, and by hand |
| `bun run libraries:publish --dry-run` | Install and first example on Linux, macOS and Windows, in a folder with spaces in its name | In the workflow |

The made-up registries are in `scripts/libraries/made-up`. Each refusal there names the document of the real one that says so.
