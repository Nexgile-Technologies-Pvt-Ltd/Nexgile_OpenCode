# Document Tool Smoke Tests

This folder contains smoke tests for bundled CLI tools under `packages/agent-resources/resources/scripts/`.

## Run all tool smoke tests

From `packages/agent-resources/resources` (a folder name with a hyphen cannot be a Python module path):

```bash
cd packages/agent-resources/resources
python3 -m unittest \
  scripts.tests.test_pdf_tool_smoke \
  scripts.tests.test_xlsx_tool_smoke \
  scripts.tests.test_docx_tool_smoke \
  scripts.tests.test_pptx_tool_smoke \
  scripts.tests.test_img_tool_smoke \
  scripts.tests.test_ical_tool_smoke \
  scripts.tests.test_doc_diff_smoke \
  scripts.tests.test_markitdown_smoke
```

Or use the root script:

```bash
bun run test:doc-tools
```

## Run a single suite

```bash
cd packages/agent-resources/resources
python3 -m unittest scripts.tests.test_xlsx_tool_smoke
```

## Notes

- Tests execute the **wrapper binaries** in `resources/bin/*` (not scripts directly).
- The shared harness configures `NEXGILE_UV`, `NEXGILE_SCRIPTS`, and `PATH`.
- If bundled `uv` is missing for your platform, harness falls back to `uv` on PATH.
- Tests create temporary fixtures at runtime and clean them up automatically.

## Contributor expectation

If you modify any script in `packages/agent-resources/resources/scripts/` or wrapper in `apps/electron/resources/bin/`, update/add relevant smoke tests in this folder.
