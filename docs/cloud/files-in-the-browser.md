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
| A 3D model (glTF, GLB, STL, OBJ) | The app's viewer for models ([below](#3d-models)). |
| Markdown, text and code | The app's own preview or editor. Code is every language the platform reads, COBOL, JCL and PL/I included, and files known by their name (`Dockerfile`, `Makefile`, `Cargo.lock`, `.gitignore`). A link with a line (`refunds.rs:49`) opens there. |
| An HTML page a chat wrote | The chat's **Preview** button shows the page, with the files of its folder (below). |
| Any other file (a zip, a binary), and **Download** in a file link's menu | A download under the file's own name. The browser saves it and never opens it in the app's page. |
| **Show path** (a file's or a chat's menu) | A notice with the file's path on the runner, **Copy path** and **Download**. |

Session files, attachments and thread reports show their pictures' thumbnails from the runner.

A creation's **Open in browser** opens the creation in a tab of its own, with its versions, Comment, Edit and Export. **Open
in chat** there goes back to the workspace, in that tab.

## How large a file can be

The browser and the runner talk through one connection, and one answer on it carries at most about **11.7 MB** of a file.
Larger files go through the platform's storage instead (below, "Large files").

- A picture, text or Office file larger than that shows **Too large to preview** with its size and the limit, and the app
  does not read it. Its **Download** button saves it through storage.
- A long text (over 2,000 lines) shows at once, and takes its colours as you scroll. One over 100,000 lines stays without
  colours, and the first 800,000 lines are shown. A JSON file over 200,000 characters shows as text in place of a tree.
- A PDF up to **200 MiB** opens in the preview through storage; a larger one shows **Too large to preview** with Download.
  The same holds for a 3D model.
- An export of a creation that comes out larger is refused with its size and the limit, and so is a PDF that comes out
  larger. Export fewer slides or pages at a time.
- Anything shown in a frame (a creation, a page, a preview) can be at most 20 MB; a file stops earlier, at the read limit.
- The editor opens a text of up to 5 MB, and its **Search** and **Replace** leave larger files out ("Files over 5 MB are not
  searched." stands under a search without results). The terminal's `rg` and the agent read them all.

## 3D models

A `.gltf`, `.glb`, `.stl` or `.obj` file opens in a viewer, in the web app and in the desktop app, from the Explorer, Quick
Open, a link in a chat or a list of files.

- **Turn** (drag), **Zoom** (the wheel, two fingers, or drag with **Zoom** pressed), Shift and drag to move, **Fit**, **From
  above**, and **Wire** for the edges of the triangles only. With the keyboard: the arrow keys turn, with Shift they move,
  plus and minus zoom, and F fits.
- Above the model stand the number of its triangles and its size: wide, deep, high. A glTF file says metres. STL and OBJ files
  hold numbers without a unit, and the viewer says so.
- **Picture for the chat** puts what you see into the message box of the open chat.
- Files that a model names (its data, its colours, its pictures) are read from its own folder. What is missing is named, and
  the model is shown without it. An address in a model is never opened, and nothing in it is run.
- A file that cannot be shown says why: damaged, without a surface, an old glTF (version 1), corners packed with Draco or
  meshopt, more than 6 million triangles, or over 200 MiB (then with Download).
- The code that draws is loaded with the first model, not with the app. The browser needs WebGL 2.

**The agent** looks at a model with its tool `look_at_3d_model`: pictures from a corner, the front, the back, the left, the
right, above and below, with the size and the triangles. The workspace draws them itself, without a graphics card, with plain
colours. The file must lie in a folder of the chat or be uploaded, and the files that are kept from the agent (`.env`, keys,
the ignore files) stay closed. The most is 100 MB and 2 million triangles. A model that sees no pictures gets the numbers.

## An Office file in a chat

A Word, Excel or PowerPoint file attached to a message reaches the agent as text beside the file. An Excel workbook has each
value in its column, with Excel's own letters and row numbers, so an answer can name the cell; an empty cell leaves its place
empty, days and money read as Excel shows them, and an empty or hidden sheet says so. A table of a Word document stays a table.
A PowerPoint deck has its slides in the order they are shown, with their tables and speaker notes. A `.doc` or `.ppt` (the older
formats), a damaged file, one with a password and one without any text are not sent, and a warning in the chat says why.

## Unsaved changes

An edit in the editor stays in the page until **Save** (Ctrl+S): closing the editor or opening another chat keeps it.
Closing a file's last tab asks before it drops the changes, and so does the browser when the page is closed or loaded again.
When the agent, or someone else in the workspace, changed the file in the meantime, the editor says so over the text, also
after the connection to the workspace was lost: **Reload from disk** takes their version, **Keep my version** saves yours.

## Files that are not UTF-8

A source from before UTF-8 (a Java properties file, a COBOL copybook, a Windows resource file) keeps the character set it is
in. Which one that is comes from its bytes: Windows-1252, ISO 8859-1, UTF-16, Shift JIS, GB18030, or UTF-8 with a byte order
mark. The app, on the desktop and in the browser, treats such a file like this:

| Where | What happens |
|---|---|
| The editor | Shows the text and names the character set in the status bar. **Save** writes the file back in it. |
| A character the set does not have | Nothing is saved, and the notice names the set and the characters. |
| A file with characters that are broken already | Opens to read only, with a notice: a save would change them. |
| Search | Finds the lines. A search text with letters outside ASCII is only found in UTF-8 and UTF-16 files. |
| Replace | Writes the replacement in the file's set, or leaves the file alone and says so. |
| Source Control, previews | Show the text in the file's own set. |
| The agent | Reads the text and is told the set. An edit keeps the set; one that would lose a character is refused. |
| The review of a turn | Shows the changes in the file's own set. **Reject** puts the lines back in it, for one change as for the file. |

EBCDIC is not among them: such a file is shown as binary. A project can name its code page for
[the code index](code-index.md), which then reads it.

## Large files

A file larger than one answer travels between your browser and the workspace's runner through the platform's object
storage, never through the connection (WEB-14, #400). The connection to a development runner has no platform behind it, so
there the 11.7 MB limit stays.

| | Largest file | How |
|---|---|---|
| Upload (a Library's **Add files**, a project chat's paperclip, the app's other file choosers) | **480 MiB** (503,316,480 bytes) | Hashed in your browser, sent to storage, checked, then copied into the workspace |
| Download (**Download**, opening a file) | **2 GiB** | Copied from the workspace to storage, then saved by the browser from a signed link |
| PDF preview | **200 MiB** | As a download, read into the page |

**An upload**, file by file, with a notice that shows the file's name and its phase:

1. **Checking the file**: your browser works out the file's SHA-256 in the background, 8 MiB at a time, so even a 480 MiB
   file is never all in memory.
2. **Uploading**: the browser sends the file straight to storage with a signed link that is valid for 15 minutes and only
   for that size, type and hash. The percentage is the browser's own count of bytes sent.
3. **Adding it to the workspace**: storage checks the size, type and hash; the runner then copies the file into the
   workspace's `.nexgile/uploads/` folder, checks the hash again, and the copy in storage is deleted.

What a project's Library takes in is kept once: the Library copies the file, and the upload in `.nexgile/uploads/` is
deleted. A file uploaded for a chat or for the editor stays there, since the chat refers to it by its path.

**Cancel** stops the upload until the runner starts copying it; nothing is added to the workspace. The app also tells the
platform, which deletes whatever reached storage and frees the upload's place at once, so it no longer counts toward the 4
in flight. The same happens when an upload fails on the way (a refused or unanswered request, a stored copy that does not
match, the runner refusing it). Once the runner has started copying, the file is added anyway. A project Library's **Add files** first checks the Library's own limits (100
files, 480 MB each, 2 GB in all) and refuses the whole pick with the Library's words before anything is sent.

**When it does not work**, the notice says why:

| The notice says | Why | What to do |
|---|---|---|
| Too many uploads at once. Try again in N seconds. | You have 4 uploads in flight (an upload is in flight from its start until the runner has it, or until it is cancelled or fails), or the workspace had 60 in the last hour (or the runner is busy with 10) | **Retry** after the wait |
| File storage is not available right now | Storage or the platform did not answer | **Retry**; the notice's reference (`Reference: …`) is what support asks for |
| The workspace is out of space | The workspace's disk is full | Delete files in the workspace, then add the file again |
| … changed on the way and was not added | The stored copy is not the file you picked | Add it again |
| The workspace stopped before … was added | The workspace stopped during the upload | Start the workspace, then **Retry** |
| This feature is turned off for now | Uploads are switched off for your organisation (`cloud.uploads`) | Downloads still work |

While a notice with **Retry** is up, the screen that asked for the files waits; closing the notice leaves that file out.

A chat's own attachments (the paperclip or a drop in a chat's message box) keep the desktop app's limit and do not go
through storage. To give a chat a larger file, add it to the project's Library or the workspace and name it in the message.

**A download** shows "Preparing the download…" while the runner copies the file to storage; the browser's own download then
saves it to disk without the page holding it in memory. A file over 2 GiB is refused before anything is copied. A text or
code file too large for the editor, or a binary one, opens there as "This file is too large to open in the editor" or
"This file is binary and can't be shown in the editor", with **Download** below; its menu in Session Files, **Show path**, gives the
notice with **Download** too.

**How long copies stay in storage**: an upload's copy is deleted as soon as the runner has it, or as soon as the upload is
cancelled or fails; anything left over (an upload the browser never finished or cancelled, for example because the tab was
closed, and a download) expires after **one day** and does not count toward your organisation's storage. Only the
person who started a transfer can read its copy.

The web app's Content Security Policy allows the storage origin (`NEXGILE_WEB_PUBLIC_OBJECT_STORAGE_ORIGIN`, the origin of
`OBJECT_STORAGE_PUBLIC_ENDPOINT`) in `connect-src`, `img-src` and `media-src`, for the uploads, the PDF previews and the
videos of documents ([docs/specs/attachments.md](../specs/attachments.md#embeds)); the local stack sets it to its S3 server.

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
