# Trial of two durable engines (AFD-3, #1355)

DBOS 5.9.0 and Temporal (server 1.29.3, TypeScript 1.28.0) behind one small interface (`contract.ts`), with the same programs (`program.ts`). This folder stays on its branch and never goes to `main`; the choice is in `docs/adr/0034-durable-engine.md`.

`./run-all.sh` runs everything and writes the raw output to `results/`. One test by itself: `bun test1-stop.ts dbos 200`, `bun test2-wait.ts temporal`, `bun test2b-deadline.ts dbos`, `bun test3-upgrade.ts dbos`, `./test4-offline.sh dbos`, `bun corner-cases.ts dbos worker-hangs-and-wakes-up`. The engines are `dbos`, `temporal` (worker in Bun) and `temporal-node` (worker in Node.js).
