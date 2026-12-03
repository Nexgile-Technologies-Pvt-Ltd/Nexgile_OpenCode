# Images and attachments

How images get into a spec document, and files onto comments and work items, for support and for the web app's help
link. The browser side is `apps/web/src/specs/editor/attachments/`, `apps/web/src/specs/comments/CommentAttachments.tsx`
and `apps/web/src/specs/items/ItemAttachments.tsx`; the service and its API are the "Attachments" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#attachments) (SPC-17).

A document never holds a file's bytes. An image in a document is a Markdown image whose address is the attachment's
own page of the API, `![](/api/v1/orgs/<organisation>/attachments/<id>)`, and the file lives in the organisation's
storage. Only people who may read the document (or the comment's document, or the work item's project) can open it.

## Images in a document

- **Paste** a screenshot or a copied image, **drag** image files onto the document, or choose **Insert image** in the
  document toolbar and pick files. Each image is uploaded where the caret (or the drop) was.
- While it uploads, a placeholder says how far it is, then "Checking image…" while the server checks the file. Only you
  see the placeholder; the others see the image once it is checked and in the document, within a second.
- Pasted text that carries images inside it (from a word processor or a screenshot tool, as `data:` images) goes in as
  text, and its images are uploaded the same way: no image is ever stored inside the Markdown.
- **Cancel upload** stops an upload. If an upload fails, the placeholder says why. **Retry** appears when trying again
  may work (storage or the network failed, or the check is taking long: "Still checking this file"); **Remove** takes
  the placeholder away. Nothing is added to the document until the image is ready.
- Images are PNG, JPEG, GIF or WebP, up to 10 MB, at most 20,000 pixels a side and 100 million pixels, and a document
  can hold 200. SVG is not accepted.
- In Suggesting mode an image you add is a suggested insertion like typed text. Suggestions sent through the server
  (Commenters) cannot add images from the editor.
- An image whose address is another organisation's attachment, or another project's, is not loaded: "This image comes
  from elsewhere and isn't shown here". Nothing is requested from it. An image whose file was removed shows "This image is no
  longer available"; one that failed to load shows "Image could not be loaded" with **Retry**.
- Deleting an image from the text does not delete its file at once: an older version of the document may still show it,
  and restoring that version brings it back. Files no version uses are deleted 30 days after the image was deleted.

## Files on comments

- Under the reply box, **Attach** adds files to your reply: up to 5, each up to 10 MB, images, PDFs and text files
  (`.txt`, `.md`, `.csv`, `.json`, `.log`). The reply is posted first, then its files are attached to it.
- Images show as thumbnails under the comment and open full size; other files show their name and size and download.
- Everyone who can read the document sees them. Commenters can attach files to their own comments.

## Files on work items

- The **Attachments** section of a work item lists its files (at most 20), with their size and who attached them.
  Each name downloads the file.
- **Attach file** uploads files; each row shows its progress, and a failed one its reason with Retry or Remove.
- Editors, Admins and Owners (people who may change the item) attach and delete files. Deleting is immediate.

## What is refused

| What you see | Why |
| --- | --- |
| This file is larger than 10 MB. | The file is over the size limit. |
| This file can't be attached: it isn't an image, PDF or text file of the type it says it is. | The type is not allowed (SVG, HTML, programs, archives), or the bytes are not what the name says. |
| This image is too large to show (at most 20,000 pixels a side). | The image's header says it is too wide, too tall or has too many pixels. |
| This file looks like it holds a credential, so it wasn't attached. Remove it and try again. | A key, token or private key was found in a text file. The file is deleted. |
| No more files can be attached here. | 5 per comment, 20 per work item or 200 images per document. |
| You've uploaded many files in the last hour. Try again later. | 60 uploads per person an hour. |
| Your organisation's storage is full | The organisation reached its storage quota. |
| Uploads are paused for now. Try again later. | An operator turned uploads off (`cloud.uploads`). Images already there still show. |

## Exporting to the repository

When a spec is exported to its repository ([repository.md](repository.md)), each image of its documents is committed
to the spec's `assets/` folder as `assets/<id>-<name>`, and the Markdown in the commit points there, so the picture
shows on GitHub next to the text. The document here keeps its own image addresses. `<name>` keeps only letters,
digits, `.`, `_` and `-`, so a file name can never place the image outside the spec's folder. Importing the commit back
gives the same document, byte for byte. A spec's download (zip) holds the images too.

An image added in the repository (a file in the spec's `assets/` folder that a document links to, such as
`![Diagram](assets/diagram.png)`) is checked as an upload is when the import is previewed: the preview lists it as new,
or refused with the reason. Applying the import makes it an image of the document, counted toward the organisation's
storage. One that is refused, or past the storage quota, is left out and its link stays as written.
