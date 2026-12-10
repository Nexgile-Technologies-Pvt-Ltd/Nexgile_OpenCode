## What this changes

<!-- One or two sentences, and the issue it closes (closes #N). -->

## How it was tested

<!-- The tests added or run, and any manual check. -->

## Checklist

- [ ] Tests added or updated for the change.
- [ ] Every new RPC channel has its cloud entry in `packages/protocol/src/cloud-availability.ts` (host, status, issue when planned, `minRole`, kind and note), and `docs/cloud-features.md` and the help page `cloud-differences.md` are regenerated (`bun run scripts/cloud-availability/render-docs.ts`, then with `--user`).
- [ ] No secret, token or personal detail in the code, fixtures, logs or this description.
