# The reader of old workbooks

`xlsx-0.20.3.tgz` is SheetJS Community Edition 0.20.3 (Apache-2.0), byte for byte as its maker gives it at
`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`:

```
sha256 8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8
```

`src/services/office-markdown.ts` reads `.xls` files with it that somebody attaches to a chat. Every other workbook is read by our own code.

**Why it is here and not from npm.** Its maker stopped at 0.18.5 there, and that version has two known faults: a workbook made with bad intent changes the
program that reads it ([GHSA-4r6h-8v6p-xvw6](https://github.com/advisories/GHSA-4r6h-8v6p-xvw6), repaired in 0.19.3) or keeps it busy
([GHSA-5pgg-2g8v-p4x9](https://github.com/advisories/GHSA-5pgg-2g8v-p4x9), repaired in 0.20.2). An install from the maker's own address would need that
address on every machine and in every build; a packed file needs none, and `bun.lock` keeps its hash.

**A new version:** look at <https://cdn.sheetjs.com/xlsx/> once a month with the other dependency updates, since Dependabot and `bun audit` do not know a packed
file.

1. Put the new file here, take the old one away, and write its version and sha256 above.
2. Write its name into `packages/server-core/package.json`, and run `bun install --ignore-scripts`.
3. `bun test ./packages/server-core/src/services/office-markdown.test.ts`

The images that install this package copy this folder first (`infra/Dockerfile.api`, `infra/Dockerfile.backup` and `infra/Dockerfile.runner`;
`infra/__tests__/dockerfile-manifests.test.ts` checks it).
