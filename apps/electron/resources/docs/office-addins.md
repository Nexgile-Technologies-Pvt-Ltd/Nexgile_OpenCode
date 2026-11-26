# Office Add-ins Guide

Nexgile Code has add-ins for **Excel** and **PowerPoint**. They connect to the desktop app, share what the user selects, let the user chat with the agent from a task pane, and run the changes the agent makes with the `office_*` tools. Context is shared across the apps: the agent (and the add-in in another document) can see the selection of every connected workbook and presentation.

## Setup (the user does this once)

1. **Settings → Office add-ins → Turn on Office add-ins.** The app starts a local HTTPS server at `https://localhost:47318` (the port can be changed). Only this computer can reach it.
2. **Trust the certificate.** Office loads add-ins only over HTTPS. The app creates its own certificate authority on this computer (`~/.nexgile-opencode/office-addins/ca.pem`) and a localhost certificate it signs. "Trust certificate" adds the authority to the macOS login keychain or the Windows user certificate store. On Linux it adds it to the browser NSS database with `certutil` (for Office on the web in Chrome/Chromium).
3. **Install the add-ins.** On macOS and Windows, "Install" sideloads both add-ins into desktop Office. Restart Excel and PowerPoint, then open **Home → Nexgile**. In Office on the web, upload the manifest file instead: **Home → Add-ins → More Add-ins → Upload My Add-in**.
4. **Pair.** The task pane asks for the 6-digit pairing code shown in Settings. Each code works once and expires after 10 minutes. After pairing, the add-in stays connected in every document of that Office app.

## What the task pane does

- Shows the connected document and the current selection (shared with the app as you click around).
- **From your other documents:** the selection shared by the add-in in other workbooks and presentations, with **Insert here** (an Excel range becomes a table on the selected slide; slide text becomes rows in Excel).
- **Ask Nexgile:** a chat with the agent about this document. Each document gets its own chat in the app (named "Excel: Book.xlsx"), created in the workspace chosen in Settings. Every message carries the document's context.
- **Changes made by Nexgile:** a log of the actions the agent ran in this document.

## Agent tools

The tools exist only while Office add-ins are turned on.

| Tool | Use |
|------|-----|
| `office_list_documents` | Connected documents, their ids, and what is selected |
| `office_get_context` | The shared context of one document (`documentId`) or all of them |
| `office_excel` | `list_sheets`, `read_range`, `write_range`, `format_range`, `add_sheet`, `create_chart`, `select_range` |
| `office_powerpoint` | `read_slides`, `add_slide`, `set_shape_text`, `insert_text`, `insert_table`, `delete_slide`, `select_slide`, `insert_pptx` |

- `documentId` can be left out when only one document of that app is connected; the most recently active one is used.
- Excel addresses are A1 style (`B2:D10`, or `Sheet2!A1`). `write_range` takes a 2-D array (`values` or `formulas`); a single-cell address is the top-left corner. Read before you overwrite.
- PowerPoint slide numbers start at 1. Get shape ids from `read_slides` before `set_shape_text`.
- To move numbers from Excel to a slide: `office_excel` `read_range`, then `office_powerpoint` `insert_table` with the values.
- To add a designed deck: export a `slides` block to .pptx (or make one with `pptx-tool`) and call `insert_pptx` with its absolute path.
- Changing tools (`office_excel`, `office_powerpoint`) are blocked in Explore mode and follow the session's permission mode otherwise.

## Troubleshooting

| Problem | Fix |
|---------|-----|
| The task pane is blank or says the certificate is not trusted | Trust the certificate in Settings, then restart Office |
| "Nexgile Code is not reachable" | Open Nexgile Code and check that Office add-ins are on and the status says Running |
| "No Excel document is connected" | Open the Nexgile add-in from the Home tab in that document |
| Port already in use | Change the port in Settings, then install the add-ins again (the manifests contain the port) |
