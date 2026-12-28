# Sheet cells

The cells of a sheet: addresses and ranges (`src/refs.ts`), formulas and their results (`src/formula.ts`), the XML parts of an Excel
workbook (`src/xlsx-parts.ts`) and numbers as Excel shows them (`src/xlsx-values.ts`). It imports nothing.

The sheet artifact (`packages/shared/src/artifact-types/sheet`), the readers of files (`packages/file-readers`) and the agent Runtime
use the same code, so a value reads the same in each of them.
