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
| A folder | A notice with its path, **Copy path** and **Download as .zip** ([below](#large-files)). |

**What is a link in an answer.** A path between words, and one that the agent writes as code, in bold or in quotes, with a line or without
(`src/main.rs:49`, `invoices/`, `reports/March 2027.xlsx`); a link of the agent to a file or a folder, also when its name has spaces or is a single word. Code that is
more than a path, such as `node src/index.js`, and everything in a block of code stay as they are. The same holds in the desktop app.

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

## A file in a chat

The agent gets each file of a message in a folder of its chat, just as it was given, with its path. What a model cannot read itself gets
a text beside it (`packages/server-core/src/services/office-markdown.ts`):

| Given | What the agent gets |
| --- | --- |
| Word, PowerPoint, with their templates and the files with macros (`.docx` `.dotx` `.docm`, `.pptx` `.potx` `.ppsx` `.pptm`) | The text with its tables, comments, tracked changes, struck words, headers and footers, and where the arrows of a drawing go. The slides of a deck are in the order they are shown, with the speaker's notes |
| Excel, and spreadsheets of LibreOffice (`.xlsx` `.xltx` `.xlsm` `.xls` `.xlsb` `.ods`) | Each value in its column, with Excel's own letters and row numbers, so an answer can name the cell. An empty cell leaves its place empty, days and money read as Excel shows them, an empty or hidden sheet says so, and the notes on cells follow |
| Texts and presentations of LibreOffice, rich text, drawings (`.odt` `.odp` `.odg`, `.rtf`, `.vsdx` `.drawio`) | The text, with the tables and the arrows |
| An email (`.eml` `.msg`) | Who wrote to whom and what, and every attached file as a file of its own |
| A picture | It is shown to the model: at most 8,000 pixels wide or high, and a smaller copy of a large one. SVG, AVIF, BMP, ICO, HEIC and TIFF are shown as a PNG or JPEG copy, up to 20 pages of a scan or a fax as one picture each. The picture as it was given lies beside the copy, and a download gives that one |
| Anything else | The file. Asked to read a PDF, an archive, a database or a film line by line, the agent is told what the file is and which command reads it |

Words that a person who opens the file does not see, such as white ones on white, are left out, and the text says that there were some. A
`.doc` or `.ppt` (the older formats), a damaged Office file or picture, and a file with a password are not sent, and a warning in the chat
says why. A file without any text is sent: its text says so, and names the pictures in it.

## Unsaved changes

An edit in the editor stays in the page until **Save** (Ctrl+S): closing the editor or opening another chat keeps it.
Closing a file's last tab asks before it drops the changes, and so does the browser when the page is closed or loaded again.
When the agent, or someone else in the workspace, changed the file in the meantime, the editor says so over the text, also
after the connection to the workspace was lost: **Reload from disk** takes their version, **Keep my version** saves yours.

It holds the other way round too: what you save while the agent works stays. An agent that wants to put a whole new text in the
place of a file which changed since it last read or wrote it, a day ago too, is told to read the file again first; you are not
asked about such a change. An edit of some lines goes on, because it leaves yours alone. Of the agent's commands, one that
itself holds the new text (`cat > page.html <<EOF`) is looked at in the same way; what a program writes that a command starts
is not.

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
| Upload (the Explorer, a Library's **Add files**, a project chat's paperclip, the app's other file choosers) | **1 GB** (1,024 MiB), or less where the organisation chose less | In parts of 8 MiB, checked, then copied into the workspace |
| Download (**Download**, opening a file) | **2 GiB** | Copied from the workspace to storage, then saved by the browser from a signed link |
| PDF preview | **200 MiB** | As a download, read into the page |

**An upload**, file by file, with its name and how far it is:

1. **Checking the file**: your browser works out the file's SHA-256 in the background, 8 MiB at a time, so a file of 1 GB
   is never all in memory.
2. **Uploading**: the file goes in parts of 8 MiB, three at the same time, each with a checksum of its own. Three files go at
   the same time, and the others wait.
3. **Checking what arrived**: storage joins the parts and compares the size, type and hash with the file's.
4. **Adding it to the workspace**: the runner copies the file into the workspace, checks the hash again, and the copy in
   storage is deleted.

**Pause** holds an upload, and **Go on** sends the rest. The other files go meanwhile.

**When the line breaks** (another network, a lid that was closed, a platform that starts again) nothing has to be pressed.
The upload says "Nothing gets through right now. It goes on by itself.", asks again after a few seconds and then less often, and
at once when the browser has a network again. Only the parts that were on their way are sent a second time.

**When the page is closed**, a file that was added in the Explorer goes on by itself when the workspace is opened again in
the same browser, within **24 hours** after it began. For that the browser keeps a copy of the file until it has arrived; the
copy goes when the file is taken off the list, after a day, and when the person signs out. Where the browser has no room for the
copy, it asks for the file again and goes on where it was. A file that was chosen elsewhere (a Library, a chat) goes on
when the same file is chosen again. With the workspace open in two tabs, one of them sends and both show how far it is.

**Cancel** (in the Explorer, the cross) stops the upload until the runner starts copying it; nothing is added to the workspace. The app also tells the
platform, which deletes whatever reached storage and frees the upload's place at once, so it no longer counts toward the 4
in flight. Once the runner has started copying, the file is added anyway. A project Library's **Add files** first checks the Library's own limits (100
files, 1 GB each, 2 GB in all) and refuses the whole pick with the Library's words before anything is sent.

What a project's Library takes in is kept once: the Library copies the file, and the upload in `.nexgile/uploads/` is
deleted. A file uploaded for a chat or for the editor stays there, since the chat refers to it by its path.

### Adding files to a folder

The **Explorer** of a workspace adds files to a folder: press **Add files to …** at its top, which names the folder that is
chosen in the tree, or drop files on a folder. A file keeps its name. Where the name is taken it becomes `name (2).ext`, and the
list says so: nothing is ever overwritten. Folders are not taken, only files.

Below the tree stands what one file may have at most and how much room the workspace's disk has. Both are looked at before the
first byte is sent, together with what is on its way already. The room is what may still be written until the disk counts as
full (95 percent).

| Not added | Why |
|---|---|
| A file for `.git` or `.nexgile`, or anywhere below them | What lies there runs or decides something. |
| `.env`, `*.pem`, `*.key`, `credentials.json` and the like | The files that the app never shows. Write them in the terminal, or use [secrets](secrets-and-keys.md). |
| Anything, for a person who only views the workspace | The button is not there, and the workspace refuses it. |

Somebody who loses the right to add files while one is on its way is told so with the next part, and nothing of the file is
added.

### The largest file, for an organisation

An owner or admin chooses a smaller largest file under **Settings, Workspaces, Files from a computer**; every member reads it there.
It counts from the next file on, in the Explorer, chats and Libraries of every workspace of the organisation, and the platform
refuses a larger file whichever way it is asked. Each change is in the [audit log](audit-log.md) (`org.file_limit_changed`). When two
people change it at the same time, the second one is told and nothing is saved. An installation can allow less for everybody with
`PLATFORM_FILE_UPLOAD_MAX_MB` ([platform-api](platform-api.md)).

### When an upload does not work

It says why:

| What it says | Why | What to do |
|---|---|---|
| Waits for your other uploads… | You have 4 uploads in flight (an upload is in flight from its start until the runner has it, or until it is cancelled or fails), or the workspace had 60 in the last hour | Nothing: it goes on by itself |
| Nothing gets through right now | The line, the platform or storage does not answer | Nothing: it goes on by itself |
| … is larger than … | The limit of the platform or of the organisation | Nothing of the file was sent |
| … needs …, and the workspace has … free | The workspace's disk has no room for it | Delete files in the workspace, then add the file again |
| The workspace is out of space | The disk filled up on the way | Delete files, then **Try again**: what was sent is kept |
| … changed on the way and was not added | The stored copy is not the file you picked | Add it again |
| … was changed, renamed or deleted on your computer | The browser cannot read the file any more | Choose it again |
| You may not add files to this workspace | You only view it, or your right ended on the way | Ask an owner of the workspace |
| This feature is turned off for now | Uploads are switched off for your organisation (`cloud.uploads`) | Downloads still work |

While a notice with **Retry** is up, the screen that asked for the files waits; closing the notice leaves that file out.

**A file in a chat** (the paperclip, a drop or a paste in a message box) goes with the message up to 11.7 MB. A larger one, or one that is too much
together with the others of the message, goes this same way, with the same notice and up to the same limit, and the message names it. It then lies in
the workspace like any upload. A message that is sent before such a file has arrived would go without it, so it waits in the box and the app says so.
The file goes to the chat that it was chosen for, also when you look at another chat meanwhile. Where uploads are switched off, and in the desktop app,
a larger file is refused with its size. In a first message, which also starts a workspace, the limit for a message counts.

A file that is dropped beside a message box is not taken. It does not open in place of the page.

**A download** shows "Preparing the download…" while the runner copies the file to storage; the browser's own download then
saves it to disk without the page holding it in memory. A file over 2 GiB is refused before anything is copied. A text or
code file too large for the editor, or a binary one, opens there as "This file is too large to open in the editor" or
"This file is binary and can't be shown in the editor", with **Download** below; its menu in Session Files, **Show path**, gives the
notice with **Download** too.

**A folder** comes as one .zip file, while the switch [`cloud.folder_download`](../runbooks/kill-switches.md#cloudfolder_download) is on for the
organisation: **Download as .zip** in the menu of a folder in the Explorer (a right click, or Shift+F10), and in the notice of a folder, which opens from a
folder that a chat names, from a folder among the files of a chat and from **Show path** above them. The menu of a file in the Explorer has **Download**.

- It holds at most 10,000 files and 2 GiB. A larger folder says so, and the folders in it can be taken one by one.
- It holds the files that the person can also download one by one, and no other. `.git`, `node_modules` and links stay out, and a notice names what did.
- Names that Windows does not take (`10:30.md`, `con.txt`) are changed in the .zip file, and of `Plan.md` and `plan.md` one becomes `plan (2).md`. Names
  in every script, the time of the last change and a program's right to run are kept.
- The .zip file is made while it is sent, so a workspace whose disk is full can still give its files. The files in it are not made smaller.
- A file that changes meanwhile ends the download with **Retry**. A log that only grows is there as it was at the start.

**How long copies stay in storage**: an upload's copy is deleted as soon as the runner has it, or as soon as the upload is
given up; anything left over (an upload the browser never finished or cancelled, for example because the tab was
closed, and a download) expires after **one day** and does not count toward your organisation's storage. Only the
person who started a transfer can read its copy.

The web app's Content Security Policy allows the storage origin (`NEXGILE_WEB_PUBLIC_OBJECT_STORAGE_ORIGIN`, the origin of
`OBJECT_STORAGE_PUBLIC_ENDPOINT`) in `connect-src`, `img-src` and `media-src`, for the PDF previews and the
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
