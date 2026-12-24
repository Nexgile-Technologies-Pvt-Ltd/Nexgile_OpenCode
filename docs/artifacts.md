# Artifacts and delivered files

## Opening a delivered file

Files a thread or a session delivers to a project's **Library** open the way you read them, inside Nexgile:

- **Web pages** (`.html`, `.htm`) open rendered. The page runs in a sandbox: it can't reach the app, your files or the network, so a page that loads data from the internet shows without it. **View source** shows the page's code.
- **Word, Excel and PowerPoint files** (`.docx`, `.xlsx`, `.pptx`) open in a read-only preview: a document's headings, text, numbered and bulleted lists, tables, text boxes, notes and pictures; each sheet of a workbook as a grid (a formula shows its last saved value, or the formula when none was saved); each slide of a deck in order, with its pictures. A chart, a diagram or a picture it cannot draw is named in its place. The preview is made on your computer, with nothing sent anywhere. **Open in system app** opens the file in Word, Excel or PowerPoint.
- Markdown, PDF and pictures open as before.

A file that can't be previewed (damaged, or larger than 30 MB) says so and offers **Open in system app**.

File links in a chat still open the way a developer reads them: an `.html` link opens as code.

## Documents, code, pictures and diagrams

An artifact opens in its own view, with Copy, Download, the version, and a light/dark switch that is the artifact's own, separate from the app's.

- **Documents** open as a page: the title, the date and who wrote it, then the text in a reading column, with tables, formulas and diagrams drawn in place. A **Contents** list of the headings sits beside the page on a wide window (a **Contents** menu on a narrow one) and takes you to each heading. Copy gives the Markdown; Download saves a `.md` file. A diagram with a mistake in it shows the mistake and its text instead of a blank space. Printing gives a clean document.
- **Code** opens with line numbers, highlighting, its language and a **Wrap lines** switch. Long files stay smooth to scroll. Download saves the file with its language's extension: a bash script as `.sh`, Python as `.py`.
- **Pictures (SVG)** are shown on a plain well, fitted to the view or at 100%. Anything in the file that could run or load from the internet (scripts, event handlers, outside links) is taken out first, and the view says so when it did.
- **Pages (HTML)** run in a closed frame: the page's own script works, but it cannot reach the app, your files or what the app keeps in its storage. A page with live data shows new numbers the moment the agent or a scheduled refresh writes them, without reloading. The light/dark switch reaches the page too, so a page written to follow it changes with it. An older version is shown as it was, without its live data.
- **Diagrams (Mermaid)** are drawn in the artifact's colours, with a **Source** switch to read the text behind them. The agent checks a diagram before saving it, so a broken one is fixed rather than stored.

## How the agent designs a page

When you ask for a page, a report, a dashboard or a diagram, the agent first reads the artifacts guide that ships with the app (`~/.nexgile-opencode/docs/artifacts.md`, refreshed at every start). It tells the agent to:

- **Follow your look first.** Your own words decide the look, then your project's design tokens (a Tailwind config, CSS variables, a theme file), and only then the agent's own choice for the subject. It names the palette it chose in one line of its reply.
- **Keep the page contract.** One self-contained page that works offline, follows light and dark mode, and fits a phone (390 px) as well as a desktop window (1280 px), with readable contrast.
- **Use the bundled kit.** Charts, maths, diagrams, highlighted code and twelve open-licence font families come with the app (Settings > App > About lists them with their licences), so a page never loads anything from the internet.
- **Start from a template.** Eighteen designed pages in twelve categories (dashboards, KPI cards, landing pages, headers, reports, proposals, case studies, comparisons, pricing, tools, roadmaps and articles), each on one of twelve design styles, sit in `~/.nexgile-opencode/docs/artifact-templates/`. You can open them in a browser to see the kind of page to expect.

Each kind of artifact (doc, code, page, SVG, Mermaid diagram, slides, design, sheet, data, whiteboard) has its own short guide in `~/.nexgile-opencode/docs/artifact-types/`.
