# Contributing to Nexgile Code

Thank you for your interest in contributing to Nexgile Code, which is based on Craft Agents (see [NOTICE](NOTICE) and [TRADEMARK.md](TRADEMARK.md))! This document provides guidelines and instructions for contributing.

## Getting Started

### Prerequisites

- [Bun](https://bun.sh/) runtime
- Node.js 18+ (for some tooling)
- macOS, Linux, or Windows

### Development Setup

1. Clone the repository:
   ```bash
   git clone https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode.git
   cd Nexgile_OpenCode
   ```

2. Install dependencies:
   ```bash
   bun install
   ```

3. Set up environment variables:
   ```bash
   cp .env.example .env
   # Edit .env with your credentials
   ```

4. Run in development mode:
   ```bash
   bun run electron:dev
   ```

## Development Workflow

### Branch Naming

Use descriptive branch names:
- `feature/add-new-tool` - New features
- `fix/resolve-auth-issue` - Bug fixes
- `refactor/simplify-agent-loop` - Code refactoring
- `docs/update-readme` - Documentation updates

### Making Changes

1. Create a feature branch from `main`
2. Make your changes
3. Run type checking: `bun run typecheck:all`
4. Commit your changes with clear, descriptive messages
5. Push to your fork and create a pull request

### Code Style

- We use TypeScript throughout the codebase
- Follow existing patterns in the codebase
- Use meaningful variable and function names
- Add comments for complex logic

### Type Checking

Before submitting a PR, ensure all type checks pass:

```bash
bun run typecheck:all
```

CI runs `validate:ci`, which adds the shared package tests, the document-tool smoke tests and the i18n checks:

```bash
bun run validate:ci
```

### Writing tests that mock modules

`bun test` runs every `*.test.ts(x)` file in one process, so whatever a file changes for the process stays for
the files that run after it. `mock.module()` in particular replaces the module for the rest of the run, and the
first mock of a module fixes the names it exports: if a file mocks `electron` without `shell`, every later file
that imports `shell` fails to load.

- Mocking `electron`: spread the shared stub and override only what the test needs,
  `mock.module('electron', () => ({ ...electronStub, app: fakeApp }))`, with `electronStub` imported from
  `apps/electron/src/main/__tests__/support/electron-stub.ts`. Add a value to the stub when the main process
  starts importing a new one from `electron`.
- Mocking another module: copy the real one before the mock and spread it,
  `const actual = { ...(await import('./config')) }` then `mock.module('./config', () => ({ ...actual, load }))`,
  and put the real one back for the files after yours: `afterAll(() => { mock.module('./config', () => actual) })`.
  Put back the copy, never a namespace (`import * as`, `await import()`): a namespace shows the mock once it is in
  place. Where a test only needs to change one or two functions, prefer `spyOn(module, 'fn')` and restore it in
  `afterAll`.
- A test that must replace a module for its whole file, and cannot restore it, goes in a `*.isolated.ts` file:
  the root `test` script runs each of those in its own process.
- A test that draws pages in Chromium takes the run's browser from `launchTestBrowser()` and gives it back with
  `releaseTestBrowser()` (`packages/shared/src/artifacts/__tests__/test-browser.ts`) instead of launching and
  closing its own: on Bun before 1.3.14 a second browser in the process can hang (docs/ci.md).
- Put back what you change: environment variables (`process.env.TZ` by setting the zone in force back by name
  before deleting it, as Bun before 1.4 keeps the last zone set), globals, timers and module caches. The run
  shares one config dir: a file that adds AI connections or settings writes `config.json` back as it found it
  in `afterAll`, and a file whose thread runners mark chats as threads calls `forgetThreadSessions()`
  (`@nexgile/shared/agent`) after each test, or a later file's chat `s1` is a thread.
- Write each test so that it passes in any order: `bun test --randomize` shuffles the files and the tests and
  describes inside each file, and Bun has no way to keep one file's order (`describe.serial` does not). A test
  makes what it reads (its own page, branch, PR or runner) or asks a shared helper that makes it once, and leaves
  what it changes as it found it (an `afterEach`, or a `finally`). Setup that every describe needs goes in a
  file-level `beforeAll`, not in the first describe's. Check a file with a few seeds:
  `bun test --randomize --seed=1 <file>`.

`scripts/__tests__/mock-module-hygiene.test.ts` fails when a shared-process file mocks a module without spreading
the stub or the real module, or never puts the real module back; a justified exception goes in its allow-list with the reason, and in a
`// mock-module-hygiene: <reason>` comment above the mock. A file that passes alone and fails in `bun run test`
has picked up another file's change: [docs/ci.md](docs/ci.md#a-test-that-passes-alone-and-fails-in-the-full-run)
says how to find which file.

### Running the tests on Windows

You need Windows 11 (x64; a VM is fine), Git for Windows (several tests use its Git Bash), Bun 1.3.10 (CI's
version: `iex "& {$(irm https://bun.com/install.ps1)} -Version 1.3.10"`), Node 22, Python 3 and uv (for
`test:doc-tools`). In PowerShell:

```powershell
bun install --frozen-lockfile
npx playwright install chromium
bun run test 2>&1 | Tee-Object win-unit.log
bun run electron:build
$env:PLAYWRIGHT_JSON_OUTPUT_NAME = "win-e2e.json"
bun run test:e2e -- --reporter=list,json
```

Without `PLAYWRIGHT_JSON_OUTPUT_NAME` the JSON reporter writes to the console, mixed with the list. One file or
a few: `bun run test:e2e -- oauth enterprise mcp-servers project-create-threads`. Tests that play the browser
or the GitHub CLI use stand-ins that run on Windows too; [docs/ci.md](docs/ci.md#windows-dsk-06) lists them, the
tests that run only on Windows, and the ones skipped there with the reason. Some need more than the hosted
runner has: `sandbox.e2e.ts` needs WSL 2 with bubblewrap, `computer-use-cursor.e2e.ts` an interactive desktop,
and `office-addins.e2e.ts` a person to choose Yes in Windows' certificate warning (`$env:NEXGILE_E2E_OFFICE_TRUST
= "1"`).

### Running the tests on a Mac

You need macOS 14 or later (Apple silicon; CI's `macos-latest` is arm64), the Xcode command line tools
(`xcode-select --install`), Git, Bun 1.3.10 (CI's version: `curl -fsSL https://bun.com/install | bash -s
"bun-v1.3.10"`), Node 22, Python 3 and uv (for `test:doc-tools`):

```bash
bun install --frozen-lockfile
npx playwright install chromium
bun run test 2>&1 | tee mac-unit.log
bun run electron:build
PLAYWRIGHT_JSON_OUTPUT_NAME=mac-e2e.json bun run test:e2e -- --reporter=list,json
```

The e2e app starts with Chromium's mock keychain (`--use-mock-keychain`, as Electron's own tests do): the
unsigned development build would otherwise ask the Keychain for its encryption key in a dialog, and the window
never shows until someone answers it. Set `NEXGILE_E2E_REAL_KEYCHAIN=1` to test against your login Keychain,
and answer the dialog. `sandbox.e2e.ts` runs with the macOS sandbox (`sandbox-exec`) there, and the browser and
GitHub CLI stand-ins of [docs/ci.md](docs/ci.md#windows-dsk-06) work on a Mac too. Some tests need what a hosted
runner cannot grant: `computer-use.e2e.ts` runs its desktop part only with `NEXGILE_E2E_COMPUTER_USE=1`, after
you give the test runner's app Accessibility and Screen Recording in System Settings > Privacy & Security.
[docs/ci.md](docs/ci.md#macos-dsk-12) lists what differs on macOS.

## Pull Request Process

1. **Title**: Use a clear, descriptive title
2. **Description**: Explain what the PR does and why
3. **Testing**: Describe how you tested the changes
4. **Screenshots**: Include screenshots for UI changes

### PR Template

```markdown
## Summary
Brief description of changes

## Changes
- Change 1
- Change 2

## Testing
How you tested these changes

## Screenshots (if applicable)
```

## Project Structure

```
Nexgile_OpenCode/
├── apps/
│   ├── electron/                   # Desktop GUI (primary interface)
│   └── cli/                        # Internal test client for the headless server (not shipped)
└── packages/
    ├── core/                       # @nexgile/core - Shared types
    ├── shared/                     # @nexgile/shared - Business logic
    ├── ui/                         # @nexgile/ui - React components
    ├── server-core/                # @nexgile/server-core - RPC transport, handlers, session management
    ├── server/                     # @nexgile/server - Internal headless test server (not shipped)
    ├── pi-agent-server/            # Pi agent subprocess (JSONL over stdio)
    └── session-tools-core/         # Session-scoped tool implementations
```

## Key Areas

- **Agent Logic**: `packages/shared/src/agent/`
- **Authentication**: `packages/shared/src/auth/`
- **MCP Integration**: `packages/shared/src/mcp/`
- **Sessions**: `packages/server-core/src/sessions/`
- **RPC Handlers**: `packages/server-core/src/handlers/rpc/`
- **UI Components**: `packages/ui/src/`
- **Electron App**: `apps/electron/`

## Questions?

- Open an issue for bugs or feature requests
- Start a discussion for questions or ideas

## License

By contributing, you agree that your contributions will be licensed under the Apache License 2.0.
