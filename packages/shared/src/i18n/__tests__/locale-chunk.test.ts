/**
 * FND-08 step 6: until `apps/web/vite.config.ts` exists (WEB-01), the web
 * build's locale rule is `localeChunk()` in ../vite.ts. This builds a
 * two-file fixture (an entry that imports en.json, and a module it imports)
 * with Vite and checks that the locale comes out as its own
 * `locale-en-<hash>.js` chunk, with a hash that only the locale moves.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build, type Rollup } from "vite";
import { localeChunk, localeOfModuleId } from "../vite";

const EN_JSON = resolve(import.meta.dir, "../locales/en.json");
const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** Builds `main.ts` (imports en.json and `./greet`) and returns the emitted chunks. */
async function buildFixture(greeting: string, manualChunks?: (id: string) => string | undefined): Promise<Rollup.OutputChunk[]> {
  const root = mkdtempSync(join(tmpdir(), "locale-chunk-"));
  dirs.push(root);
  writeFileSync(join(root, "greet.ts"), `export const greet = (name: string) => ${JSON.stringify(greeting)} + name\n`);
  writeFileSync(
    join(root, "main.ts"),
    [
      `import en from ${JSON.stringify(EN_JSON)}`,
      `import { greet } from "./greet"`,
      // The whole object is used, as i18next's resources use it (a single property would be tree-shaken).
      `document.title = greet(String(Object.keys(en).length))`,
      "",
    ].join("\n"),
  );
  const result = await build({
    root,
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: false,
      modulePreload: false,
      rollupOptions: {
        input: join(root, "main.ts"),
        output: manualChunks ? { manualChunks } : {},
      },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rollup.RollupOutput[];
  return outputs.flatMap((o) => o.output).filter((f): f is Rollup.OutputChunk => f.type === "chunk");
}

const LOCALE_FILE = /^assets\/locale-en-[A-Za-z0-9_-]{8}\.js$/;

describe("localeOfModuleId", () => {
  it("knows the shared locale files by real path, package path, Windows path and Rollup query", () => {
    expect(localeOfModuleId("/repo/packages/shared/src/i18n/locales/en.json")).toBe("en");
    expect(localeOfModuleId("/app/node_modules/@nexgile/shared/src/i18n/locales/en.json")).toBe("en");
    expect(localeOfModuleId("C:\\Users\\Zoë Dev\\Nexgile Code\\packages\\shared\\src\\i18n\\locales\\en.json")).toBe("en");
    expect(localeOfModuleId("/repo/packages/shared/src/i18n/locales/zh-Hans.json?commonjs-proxy")).toBe("zh-Hans");
    expect(localeOfModuleId("\0/repo/packages/shared/src/i18n/locales/de.json")).toBe("de");
  });

  it("leaves every other module alone", () => {
    expect(localeOfModuleId("/repo/packages/shared/src/i18n/registry.ts")).toBeUndefined();
    expect(localeOfModuleId("/repo/node_modules/some-lib/i18n/locales/en.json")).toBeUndefined();
    expect(localeOfModuleId("/repo/packages/shared/src/i18n/locales/en.json.ts")).toBeUndefined();
    expect(localeOfModuleId("")).toBeUndefined();
  });

  it("names the chunk locale-<code> and returns undefined otherwise, so it composes", () => {
    const rule = localeChunk();
    expect(rule(EN_JSON)).toBe("locale-en");
    expect(rule("/repo/apps/web/src/main.tsx")).toBeUndefined();
  });
});

describe("a Vite build with localeChunk()", () => {
  it("emits the locale as a separate locale-en-<hash>.js chunk that the entry imports", async () => {
    const chunks = await buildFixture("Hello, ", localeChunk());
    const locale = chunks.find((c) => LOCALE_FILE.test(c.fileName));
    const entry = chunks.find((c) => c.isEntry);
    expect(locale?.fileName).toMatch(LOCALE_FILE);
    expect(entry).toBeDefined();
    expect(entry!.imports).toContain(locale!.fileName);
    // The strings live in the locale chunk only.
    expect(locale!.code).toContain("Most capable for complex work");
    expect(entry!.code).not.toContain("Most capable for complex work");
    expect(entry!.code.length).toBeLessThan(10_000);

    const gzipKb = gzipSync(Buffer.from(locale!.code), { level: 6 }).length / 1024;
    console.log(`locale chunk ${locale!.fileName}: ${Math.round(locale!.code.length / 1024)} KB, ${Math.round(gzipKb)} KB gzipped`);
    // The whole of en.json is in the chunk (over 100 KB), and nothing much larger than the locale is (under 800 KB).
    // The upper bound is not the strings' budget. People pay for them where an app loads them at start, and those
    // budgets are checked after each app's build: the web's start-up strings (`localeChunkGzipKb`, 160 KB, WEB-12
    // splits en.json) and the desktop renderer's start-up code (`rendererInitialJsGzipKb`), in
    // apps/{web,electron}/quality/budgets.json. The whole file was 230 KB on 18 Dec 2026 and 274 KB on 19 Dec,
    // 35% of it `specs.*`, when this bound was raised from 250 KB (#796), and 500 KB on 23 Dec with the enterprise plan's
    // pages (#850), when it was raised from 500 KB: those strings load with the Specs area, not at start. On 25 Dec it was
    // 650 KB with the pages of Studio (#1351), which load with the Studio area, and the bound was raised from 650 KB.
    expect(gzipKb).toBeGreaterThan(100);
    expect(gzipKb).toBeLessThan(800);
  }, 60_000);

  it("keeps the locale chunk's name when only code changes, so browsers keep their cached copy", async () => {
    const first = await buildFixture("Hello, ", localeChunk());
    const second = await buildFixture("Welcome back, ", localeChunk());
    const localeName = (chunks: Rollup.OutputChunk[]) => chunks.find((c) => LOCALE_FILE.test(c.fileName))!.fileName;
    const entryName = (chunks: Rollup.OutputChunk[]) => chunks.find((c) => c.isEntry)!.fileName;
    expect(localeName(second)).toBe(localeName(first));
    expect(entryName(second)).not.toBe(entryName(first));
  }, 60_000);

  it("without the rule, the locale is inside the entry (what the rule fixes)", async () => {
    const chunks = await buildFixture("Hello, ");
    expect(chunks.some((c) => LOCALE_FILE.test(c.fileName))).toBe(false);
    expect(chunks.find((c) => c.isEntry)!.code).toContain("Most capable for complex work");
  }, 60_000);
});
