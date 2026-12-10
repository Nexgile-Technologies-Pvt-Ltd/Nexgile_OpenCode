/**
 * Cross-platform main process build script
 * Loads .env and passes OAuth defines to esbuild
 */

import { spawn } from "bun";
import { copyFileSync, existsSync, readFileSync, statSync, mkdirSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { buildAppBuildWorker } from "./build/app-build-worker";
import { compileCraftyInput } from "./build/crafty-input";
import { writeCopiedFilesMeta } from "./licenses/collect";
import { EDITION_MARKER_FILE, editionDefineFlag, editionMarker, editionViteDefine, resolveBuildEdition, type BuildEdition } from "./build/edition";
import { buildPiAgentServer as bundlePiAgentServer } from "../packages/pi-agent-server/build.ts";

const ROOT_DIR = join(import.meta.dir, "..");
const DIST_DIR = join(ROOT_DIR, "apps/electron/dist");
const OUTPUT_FILE = join(DIST_DIR, "main.cjs");
const INTERCEPTOR_SOURCE = join(ROOT_DIR, "packages/shared/src/unified-network-interceptor.ts");
const INTERCEPTOR_OUTPUT = join(DIST_DIR, "interceptor.cjs");
const EXTENSION_HOST_SOURCE = join(ROOT_DIR, "apps/electron/src/extension-host/index.ts");
const EXTENSION_HOST_OUTPUT = join(DIST_DIR, "extension-host.cjs");
const SESSION_TOOLS_CORE_DIR = join(ROOT_DIR, "packages/session-tools-core");
// Call MCP tools as code (MCP-09): the script sandbox's worker and QuickJS wasm, next to main.cjs
// (packages/shared/src/agent/tool-script/run-tool-script.ts resolveCodemodeRuntime)
const CODEMODE_WORKER_OUTPUT = join(DIST_DIR, "codemode-worker.mjs");
const CODEMODE_WASM_OUTPUT = join(DIST_DIR, "quickjs.wasm");
const CRAFTY_NATIVE_SOURCE = join(ROOT_DIR, "apps/electron/src/crafty-native/host.ts");
const CRAFTY_NATIVE_OUTPUT = join(DIST_DIR, "crafty-native.cjs");
// DSK-14: every bundle writes the list of files it contains here (esbuild/Bun metafiles), and
// scripts/licenses/collect.ts lists the packages they come from in THIRD_PARTY_LICENSES.txt
const META_DIR = join(DIST_DIR, "meta");

// Load .env file if it exists
function loadEnvFile(): void {
  const envPath = join(ROOT_DIR, ".env");
  if (existsSync(envPath)) {
    const content = readFileSync(envPath, "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith("#")) {
        const eqIndex = trimmed.indexOf("=");
        if (eqIndex > 0) {
          const key = trimmed.slice(0, eqIndex).trim();
          let value = trimmed.slice(eqIndex + 1).trim();
          if ((value.startsWith('"') && value.endsWith('"')) ||
              (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
          }
          process.env[key] = value;
        }
      }
    }
  }
}

// Get build-time defines for esbuild (OAuth, Sentry DSN, etc.)
// The main bundle's source map (main.cjs.map) is uploaded to Sentry by scripts/build.ts
// (scripts/build/sentry-sourcemaps.ts, DSK-08) and never packaged.
// NOTE: Google OAuth credentials are NOT baked into the build - users provide their own
// via source config. See README_FOR_OSS.md for setup instructions.
function getBuildDefines(): string[] {
  const definedVars = [
    "SLACK_OAUTH_CLIENT_ID",
    "SLACK_OAUTH_CLIENT_SECRET",
    "MICROSOFT_OAUTH_CLIENT_ID",
    "MICROSOFT_OAUTH_CLIENT_SECRET",
    "NEXGILE_SENTRY_DSN",
    "NEXGILE_DEV_RUNTIME",
  ];

  return definedVars.map((varName) => {
    const value = process.env[varName] || "";
    return `--define:process.env.${varName}="${value}"`;
  });
}

// Wait for file to stabilize (no size changes)
async function waitForFileStable(filePath: string, timeoutMs = 10000): Promise<boolean> {
  const startTime = Date.now();
  let lastSize = -1;
  let stableCount = 0;

  while (Date.now() - startTime < timeoutMs) {
    if (!existsSync(filePath)) {
      await Bun.sleep(100);
      continue;
    }

    const stats = statSync(filePath);
    if (stats.size === lastSize) {
      stableCount++;
      if (stableCount >= 3) {
        return true;
      }
    } else {
      stableCount = 0;
      lastSize = stats.size;
    }

    await Bun.sleep(100);
  }

  return false;
}

// Verify a JavaScript file is syntactically valid
async function verifyJsFile(filePath: string): Promise<{ valid: boolean; error?: string }> {
  if (!existsSync(filePath)) {
    return { valid: false, error: "File does not exist" };
  }

  const stats = statSync(filePath);
  if (stats.size === 0) {
    return { valid: false, error: "File is empty" };
  }

  const proc = spawn({
    cmd: ["node", "--check", filePath],
    stdout: "pipe",
    stderr: "pipe",
  });

  const stderr = await new Response(proc.stderr).text();
  const exitCode = await proc.exited;

  if (exitCode !== 0) {
    return { valid: false, error: stderr || "Syntax error" };
  }

  return { valid: true };
}

// Verify Session Tools Core package exists (raw TypeScript, bundled by consumers)
// No build step needed - it exports TypeScript directly like other packages
function verifySessionToolsCore(): void {
  console.log("🔍 Verifying Session Tools Core...");

  // Verify source exists
  const sourceFile = join(SESSION_TOOLS_CORE_DIR, "src/index.ts");
  if (!existsSync(sourceFile)) {
    console.error("❌ Session tools core source not found at", sourceFile);
    process.exit(1);
  }

  console.log("✅ Session tools core verified");
}

// Build the unified network interceptor (bundled CJS loaded via --require into Node-based SDK subprocesses)
async function buildInterceptor(): Promise<void> {
  console.log("🔌 Building unified network interceptor...");

  const proc = spawn({
    cmd: [
      "bun", "run", "esbuild",
      INTERCEPTOR_SOURCE,
      "--bundle",
      "--platform=node",
      "--format=cjs",
      `--outfile=${INTERCEPTOR_OUTPUT}`,
      `--metafile=${join(META_DIR, "interceptor.json")}`,
    ],
    cwd: ROOT_DIR,
    stdout: "inherit",
    stderr: "inherit",
  });

  const exitCode = await proc.exited;

  if (exitCode !== 0) {
    console.error("❌ Interceptor build failed with exit code", exitCode);
    process.exit(exitCode);
  }

  if (!existsSync(INTERCEPTOR_OUTPUT)) {
    console.error("❌ Interceptor output not found at", INTERCEPTOR_OUTPUT);
    process.exit(1);
  }

  console.log("✅ Interceptor built successfully");
}

// Build the extension host (#67): runs VS Code extensions in an Electron utilityProcess
async function buildExtensionHost(): Promise<void> {
  console.log("🧩 Building extension host...");

  const proc = spawn({
    cmd: [
      "bun", "run", "esbuild",
      EXTENSION_HOST_SOURCE,
      "--bundle",
      "--platform=node",
      "--format=cjs",
      "--external:electron",
      `--outfile=${EXTENSION_HOST_OUTPUT}`,
      `--metafile=${join(META_DIR, "extension-host.json")}`,
    ],
    cwd: ROOT_DIR,
    stdout: "inherit",
    stderr: "inherit",
  });

  const exitCode = await proc.exited;

  if (exitCode !== 0 || !existsSync(EXTENSION_HOST_OUTPUT)) {
    console.error("❌ Extension host build failed with exit code", exitCode);
    process.exit(exitCode || 1);
  }

  console.log("✅ Extension host built successfully");
}

// The tool-script sandbox (MCP-09): pi-codemode starts its worker from a file and compiles the
// QuickJS wasm from disk, neither of which exists inside the main.cjs bundle.
async function buildCodemodeRuntime(): Promise<void> {
  console.log("🧮 Building tool-script sandbox worker...");
  // The package exports import conditions only, so resolve as an import would (Bun.resolveSync)
  const workerSource = Bun.resolveSync("@earendil-works/pi-codemode/worker", join(ROOT_DIR, "packages/shared"));
  const proc = spawn({
    cmd: [
      "bun", "run", "esbuild",
      workerSource,
      "--bundle",
      "--platform=node",
      "--format=esm",
      `--outfile=${CODEMODE_WORKER_OUTPUT}`,
      `--metafile=${join(META_DIR, "codemode-worker.json")}`,
    ],
    cwd: ROOT_DIR,
    stdout: "inherit",
    stderr: "inherit",
  });
  const exitCode = await proc.exited;
  if (exitCode !== 0 || !existsSync(CODEMODE_WORKER_OUTPUT)) {
    console.error("❌ Tool-script worker build failed with exit code", exitCode);
    process.exit(exitCode || 1);
  }
  const wasmSource = Bun.resolveSync("quickjs-wasi/quickjs.wasm", dirname(workerSource));
  copyFileSync(wasmSource, CODEMODE_WASM_OUTPUT);
  writeCopiedFilesMeta(join(META_DIR, "copied-codemode.json"), ROOT_DIR, [wasmSource]);
  console.log("✅ Tool-script sandbox built successfully");
}

// Build the Pi Agent Server (subprocess for Pi SDK sessions)
async function buildPiAgentServer(edition: BuildEdition): Promise<void> {
  console.log("🥧 Building Pi Agent Server...");
  try {
    // PRV-07: the edition is baked into the Pi agent server too; DSK-14: its metafile lists the bundled packages
    await bundlePiAgentServer(undefined, { define: editionViteDefine(edition), metafile: join(META_DIR, "pi-agent-server.json") });
  } catch (err) {
    console.error("❌ Pi agent server build failed:", err);
    process.exit(1);
  }
  console.log("✅ Pi agent server built successfully");
}

// Build Crafty's native host (spike): a utility process that loads the selection-hook N-API
// module. The module stays external; electron-builder.yml ships it (and node-gyp-build, which
// loads its prebuild) from the root node_modules into app/node_modules on macOS. It's declared in
// the root package.json, not the app's, so @electron/rebuild never compiles it.
async function buildCraftyNative(): Promise<void> {
  console.log("🖱️  Building Crafty native host...");

  for (const pkg of ["selection-hook", "node-gyp-build"]) {
    if (!existsSync(join(ROOT_DIR, "node_modules", pkg, "package.json"))) {
      console.error(`❌ ${pkg} not found in the root node_modules, where electron-builder.yml ships it from. Run 'bun install'.`);
      process.exit(1);
    }
  }

  const proc = spawn({
    cmd: [
      "bun", "run", "esbuild",
      CRAFTY_NATIVE_SOURCE,
      "--bundle",
      "--platform=node",
      "--format=cjs",
      `--outfile=${CRAFTY_NATIVE_OUTPUT}`,
      `--metafile=${join(META_DIR, "crafty-native.json")}`,
      "--external:electron",
      "--external:selection-hook",
    ],
    cwd: ROOT_DIR,
    stdout: "inherit",
    stderr: "inherit",
  });

  const exitCode = await proc.exited;
  if (exitCode !== 0) {
    console.error("❌ Crafty native host build failed with exit code", exitCode);
    process.exit(exitCode);
  }

  if (!existsSync(CRAFTY_NATIVE_OUTPUT)) {
    console.error("❌ Crafty native host output not found at", CRAFTY_NATIVE_OUTPUT);
    process.exit(1);
  }

  console.log("✅ Crafty native host built successfully");
}

// Crafty's native input addon (spike: the double-tap trigger), loaded by the native host. Without it
// the double-tap is gone, so a Mac build fails rather than ship without it.
async function buildCraftyInput(): Promise<void> {
  if (process.platform !== "darwin") return;
  console.log("⌘  Building Crafty native input addon...");
  try {
    await compileCraftyInput(ROOT_DIR);
  } catch (error) {
    console.error("❌ Crafty native input addon build failed:", error instanceof Error ? error.message : error);
    process.exit(1);
  }
  console.log("✅ Crafty native input addon built successfully");
}

async function main(): Promise<void> {
  loadEnvFile();

  // Ensure dist directory exists
  if (!existsSync(DIST_DIR)) {
    mkdirSync(DIST_DIR, { recursive: true });
  }
  mkdirSync(META_DIR, { recursive: true });

  // Verify session tools core exists (shared utilities for session-scoped tools)
  verifySessionToolsCore();

  // PRV-07: standard or TAA, fixed at build time (scripts/build/edition.ts)
  const edition = resolveBuildEdition(process.argv, process.env);
  console.log(`🏷️  Building the ${edition} edition`);

  // Build Pi agent server (subprocess for Pi SDK sessions)
  await buildPiAgentServer(edition);

  // Build unified network interceptor (CJS bundle for Node.js --require)
  await buildInterceptor();

  // Build the extension host (CJS bundle run by utilityProcess.fork)
  await buildExtensionHost();

  // Tool-script sandbox worker + wasm (Call MCP tools as code, MCP-09)
  await buildCodemodeRuntime();

  // The app artifact compiler's worker + esbuild.wasm (ART-67), beside main.cjs
  console.log("🧩 Building the app compiler worker...");
  await buildAppBuildWorker(DIST_DIR);
  console.log("✅ App compiler worker built");

  // Build Crafty's native host (utility process with the selection-hook module)
  await buildCraftyNative();
  await buildCraftyInput();

  const buildDefines = [...getBuildDefines(), editionDefineFlag(edition)];

  console.log("🔨 Building main process...");

  const proc = spawn({
    cmd: [
      "bun", "run", "esbuild",
      "apps/electron/src/main/index.ts",
      "--bundle",
      "--platform=node",
      "--format=cjs",
      "--outfile=apps/electron/dist/main.cjs",
      "--metafile=apps/electron/dist/meta/main.json",
      // DSK-08: main.cjs.map, for readable crash reports (scripts/build/sentry-sourcemaps.ts)
      "--sourcemap",
      "--external:electron",
      // Claude Agent SDK is pure ESM (sdk.mjs) and calls `createRequire(import.meta.url)`
      // at module init. esbuild's CJS bundling leaves the synthesized `import_meta.url`
      // undefined for inner ESM modules, which throws ERR_INVALID_ARG_VALUE on load.
      // Externalize so Node loads the SDK natively as ESM (with a real import.meta.url).
      // Electron 39 ships Node 22.x which supports require() of ESM without TLA, so the
      // bundled main.cjs's `require('@anthropic-ai/claude-agent-sdk')` works.
      "--external:@anthropic-ai/claude-agent-sdk",
      // node-pty (session terminals) is a native module: loaded from node_modules at runtime.
      "--external:@lydell/node-pty",
      // The agent-resources package (FND-05) reads import.meta.url, which a CJS bundle does not have.
      // bootstrapServer imports it only when given no root, and the desktop always passes __dirname,
      // so it is never loaded here: kept out of main.cjs instead of bundled with an empty import.meta.
      "--external:@nexgile/agent-resources",
      // Replace grammY's bundled polyfills (node-fetch@2 + abort-controller@3)
      // with native Node globals. esbuild otherwise renames the polyfill's
      // `class AbortSignal` to `_AbortSignal` to dodge collision with the
      // global, which then breaks node-fetch@2's `constructor.name` check and
      // fails every Telegram API call with a TypeError.
      "--alias:node-fetch=./apps/electron/src/main/shims/node-fetch.cjs",
      "--alias:abort-controller=./apps/electron/src/main/shims/abort-controller.cjs",
      // DSK-14 (#441): libheif (LGPL-3.0) stays its own file, dist/resources/libheif/libheif-bundle.js, that a
      // person can replace; the shim loads it at run time (scripts/build/libheif.ts)
      "--alias:libheif-js/wasm-bundle=./apps/electron/src/main/shims/libheif-js.cjs",
      ...buildDefines,
    ],
    cwd: ROOT_DIR,
    stdout: "inherit",
    stderr: "inherit",
  });

  const exitCode = await proc.exited;

  if (exitCode !== 0) {
    console.error("❌ esbuild failed with exit code", exitCode);
    process.exit(exitCode);
  }

  // Wait for file to stabilize
  console.log("⏳ Waiting for file to stabilize...");
  const stable = await waitForFileStable(OUTPUT_FILE);

  if (!stable) {
    console.error("❌ Output file did not stabilize");
    process.exit(1);
  }

  // Verify the output
  console.log("🔍 Verifying build output...");
  const verification = await verifyJsFile(OUTPUT_FILE);

  if (!verification.valid) {
    console.error("❌ Build verification failed:", verification.error);
    process.exit(1);
  }

  // PRV-07: the marker that proves which edition this build is
  writeFileSync(join(DIST_DIR, EDITION_MARKER_FILE), editionMarker(edition));

  console.log("✅ Build complete and verified");
  process.exit(0);
}

main();
