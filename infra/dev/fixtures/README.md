# Fixture repositories of the local cloud stack

The fake GitHub (`infra/dev/fake-github/`) serves each folder here as a repository of the
installation `1001` on `acme-dev` (`infra/dev/fake-github/fixtures.json`):

- `hello-world/` is `acme-dev/hello-world`: a small TypeScript project with one failing unit test
  an agent can fix (`bun test` in the clone), and a `.nexgile/steering/` file for repository-trust
  tests.
- `specs-demo/` is `acme-dev/specs-demo`: the feature spec `demo` in `.nexgile/specs/demo/`
  (`requirements.md`, `design.md`, `tasks.md`), which the `spec-project` seed (SPC-01) imports.

Each repository is built as one commit on `main` with a fixed author and date, so its commit id
is the same on every machine. A file whose name ends in `.fixture` is committed without that
suffix: the failing test is stored as `src/greet.test.ts.fixture`, so this repository's own
`bun test` does not run it.
