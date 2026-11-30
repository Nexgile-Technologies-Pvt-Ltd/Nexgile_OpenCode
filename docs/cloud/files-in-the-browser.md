# Files in the browser

In the web app, the files of a workspace are on its cloud runner, not on your computer. This page says what opens in the
browser, how large a file can be, and what an HTML page's preview does with the files next to it. The technical detail is in
WEB-09 (#409); what else differs from the desktop app is in [Features in the browser](features-in-the-browser.md).

## What opens where

| You open | In the browser |
|---|---|
| A picture (PNG, JPEG, GIF, WebP, SVG) | The app's picture preview. An SVG is drawn as a picture, so a script inside it never runs. |
| A PDF | The app's PDF preview. |
| A Word, Excel or PowerPoint file | The app's Office preview, drawn on the frames site. |
| Markdown, text and code | The app's own preview or editor. |
| An HTML page a chat wrote | The chat's **Preview** button shows the page, with the files of its folder (below). |
| Any other file (a zip, a binary) | A download under the file's own name. The browser saves it and never opens it in the app's page. |
| **Show in folder** | A notice with the file's path on the runner, **Copy path** and **Download**. |

Session files, attachments and thread reports show their pictures' thumbnails from the runner.

A creation's **Open in browser** opens the creation in a tab of its own, with its versions, Comment, Edit and Export. **Open
in chat** there goes back to the workspace, in that tab.

## How large a file can be

The browser and the runner talk through one connection, and one answer on it carries at most about **11.7 MB** of a file.

- A file larger than that shows **Too large to preview** with its size and the limit, and the app does not read it.
- Its **Download** button is turned off for now: downloads and uploads above the limit come with WEB-14, which moves large
  files through the platform's storage instead of the connection.
- An export of a creation that comes out larger is refused with its size and the limit, and so is a PDF that comes out
  larger. Export fewer slides or pages at a time.
- Anything shown in a frame (a creation, a page, a preview) can be at most 20 MB; a file stops earlier, at the read limit.

## An HTML page and its files

On the desktop, a page's preview reads the files of its folder straight from your disk. In the browser the page is shown on
the frames site, which cannot reach the runner, so the app reads the page's files first and puts them inside the page:
stylesheets (and the pictures and fonts they name), scripts, pictures (`src` and `srcset`), video, audio and their
subtitles.

Some files are left out, and a line above the page says how many. Open it for each file and the reason:

| Reason | Which files |
|---|---|
| Outside the page's folder | A path that leaves the folder (`../secret.js`), an absolute path, one on another drive, or a web address (`https://…`): a preview has no network, as on the desktop. |
| Hidden file | A file or folder whose name starts with a dot (`.env`, `.git/config`). |
| Not found | A file the page names that is not there. |
| Too large for a preview | Files that would take the page with its files over the 20 MB a frame shows. |
| Imported by a module script | What a `<script type="module">` imports: a preview loads one page and its own files only, so a page built from many modules shows without them. Build the page into one script, or open it from a web server. |

Nothing outside the page's folder is ever read: the app checks each path by its spelling before it asks the runner, and the
runner checks it again against the workspace's folders.

## Settings files

**Edit mcp.json**, **Create hooks** and a mode's **config** or **rules** file open in the app's editor, for the workspace or a
folder of it. The user and global files of these settings are the runner's own in the cloud: they do not open, and the app
says so. Change those settings on their Settings pages instead.

## Save as PDF

Save as PDF of a chat, a page or a board is printed by the cloud runner on a page with no network, and the PDF downloads. The
menu item shows only where the runner prints (not on the development server).
