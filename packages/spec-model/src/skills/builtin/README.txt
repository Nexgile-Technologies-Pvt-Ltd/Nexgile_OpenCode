Built-in Specs skills (SSK-3): one `<name>.md` per skill, with front matter `name` (the file's name without `.md`),
`description`, `category` and `version` (a positive integer: raise it whenever the text changes, so each project's
copy shows "A newer version is available"). Then run `bun packages/spec-model/scripts/builtin-skills.ts`.
The writing-rules skills (SSK-2) are built-in skills too; they live in `../writing-rules/` and are never deleted.
See docs/specs/skills.md, "Built-in skills".
