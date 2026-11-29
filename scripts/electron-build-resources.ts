/**
 * Cross-platform resources copy script: apps/electron/resources/ and packages/agent-resources/resources/
 * into apps/electron/dist/resources/ (FND-05, scripts/build/resource-copy.ts).
 */

import { join } from "path";
import { REPO_ROOT, copyResources } from "./build/resource-copy.ts";

const destDir = join(REPO_ROOT, "apps/electron/dist/resources");

try {
  copyResources(destDir);
  console.log("📦 Copied resources to dist");
} catch (err) {
  console.error(`✗ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
