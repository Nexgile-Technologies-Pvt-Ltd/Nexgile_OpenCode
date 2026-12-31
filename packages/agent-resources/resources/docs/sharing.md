# Sharing and export

Nexgile Code keeps your chats and pages on your computer. Nothing is uploaded to a hosted viewer: to share a chat or a page, export it to a file and send the file.

Every export is saved where you pick. HTML exports are single, self-contained files: they open offline in any browser, and they block all network access, so opening one never loads or sends anything.

## Export a chat

Use the **Export** button in the chat header, or right-click a chat in the sidebar (or open the chat's **···** menu), and choose one of:

- **Export as Markdown…**: a `.md` file with the chat's title, when it was created and exported, the model, and the conversation under **You** and **Nexgile Code** headings.
- **Export as HTML…**: the same content as a formatted web page (`.html`) that opens in any browser, also without a network connection.
- **Export as PDF…**: the same page printed to a PDF.

Tool calls appear as collapsible blocks with their input and result (long results are cut to 4,000 characters). Errors, plans and notices are kept; progress lines are left out. Text that looks like HTML in the chat is shown as text, never run.

## Export a page

Open the page and click **Export** in its header:

- **Export as HTML…**: one `.html` file with the page and its current data. Charts and other scripts in the page keep working in the browser. Buttons that call your sources don't: an exported copy can never reach your accounts, so they answer with "This is an exported copy of the page".
- **Export as PDF…**: the page as it looks right now, printed to a PDF.

The data in the export is the page's data at the moment you export it. Check it for anything private before you send the file.

## Give a page an address (in the browser)

Where the organisation's operator switched it on, **Export, Publish…** gives a page of a cloud workspace an address of its own. Others open it in the browser, also while the workspace sleeps. The person chooses who opens it (the people of the organisation, named people, or everybody with the link when an administrator allows that), whether visitors may write into the rows the page keeps, and for how many days. Text that looks like a key stops it; data about people is shown first. **Unpublish** ends it at once.

Only the person publishes, in the app. You have no tool for it: say where the entry is, and never say that you published something.

On a published page `window.nexgile.db` and `window.nexgile.downloads` work. Project files, live sources and saving itself answer `unavailable`, and a model answers only when an administrator allows it, so a page that is meant to be published must stay useful without them.

## Publishing to claude.ai

With a Claude account connected, a page's **Publish as Claude artifact** button puts a view-only copy on claude.ai. This is separate from export and needs your Claude account.

## Pages and chats shared before

Earlier versions could publish pages and chats to an online viewer run by the upstream project. That service is no longer used. Links created then are not managed by Nexgile Code any more, and deleting a page here can't take its old online copy down.
