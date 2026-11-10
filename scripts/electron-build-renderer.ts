/**
 * Cross-platform renderer build script
 */

import { spawn } from "bun";
import { existsSync, rmSync, writeFileSync } from "fs";
import { EDITION_MARKER_FILE, editionChildEnv, editionMarker, resolveBuildEdition } from "./build/edition";
import { join } from "path";

const ROOT_DIR = join(import.meta.dir, "..");
const ELECTRON_DIR = join(ROOT_DIR, "apps/electron");

// Clean renderer dist first
const rendererDir = join(ELECTRON_DIR, "dist/renderer");
if (existsSync(rendererDir)) {
  rmSync(rendererDir, { recursive: true, force: true });
}

// PRV-07: the edition vite bakes in (vite.config.ts reads the same variables)
const edition = resolveBuildEdition(process.argv, process.env);

const proc = spawn({
  cmd: ["bun", "run", "vite", "build", "--config", "apps/electron/vite.config.ts"],
  cwd: ROOT_DIR,
  stdout: "inherit",
  stderr: "inherit",
  env: { ...process.env, ...editionChildEnv(edition), NODE_OPTIONS: "--max-old-space-size=4096" },
});

const exitCode = await proc.exited;
if (exitCode === 0) writeFileSync(join(rendererDir, EDITION_MARKER_FILE), editionMarker(edition));
process.exit(exitCode);
