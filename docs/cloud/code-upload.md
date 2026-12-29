# Uploading code that is in no Git repository

For code that Nexgile cannot reach: in Subversion, Team Foundation Server or Perforce, on a network of its own, or a
delivery of another company. You export it to one archive and upload that. The platform makes a repository of it: the agent
searches it, documents and rules link to its lines, and two uploads can be compared. Nobody can push to it.

Code that is on GitHub, GitLab, Bitbucket or Azure DevOps, as Git repositories, is better connected than uploaded: then every push
arrives by itself. The program code of a database has [its own scripts](database-export.md).

## Export the code

What you need is **the files of one version**, without the history. Use the version control system's own export, not a copy
of somebody's working folder: a working folder has changes that nobody checked in, build results, and sometimes passwords in
files that the repository ignores.

Export the **same folder each time**, so that the next upload is compared file by file with this one. Put everything into
one folder first and pack that: when every file of an archive is in one folder, the folder is left off, so it may have the
version in its name.

### Subversion

```sh
svn export -r 4711 --ignore-keywords https://svn.example.com/shop/trunk shop-4711
svn info -r 4711 --show-item last-changed-date https://svn.example.com/shop/trunk
tar -czf shop-4711.tar.gz shop-4711
```

- The second command says the date of the version, which the upload form asks for.
- `--ignore-keywords` leaves `$Id$` and its like as they are. With it, a file that nobody changed is the same in the next
  export; without it, every file with such a keyword counts as changed.
- Externals are exported too. `--ignore-externals` leaves them out.
- Export a branch or tag by its address instead of `trunk`.

### Team Foundation Server and Azure DevOps (TFVC)

With `tf`, in the Developer Command Prompt of Visual Studio. The server workspace is made for the export only:

```bat
mkdir C:\export\shop-4711
cd C:\export
tf workspace /new nexgile-export /noprompt /location:server /collection:https://tfs.example.com/tfs/DefaultCollection
tf workfold /unmap $/ /workspace:nexgile-export /collection:https://tfs.example.com/tfs/DefaultCollection
tf workfold /map $/Shop/Main C:\export\shop-4711 /workspace:nexgile-export /collection:https://tfs.example.com/tfs/DefaultCollection
cd C:\export\shop-4711
tf get $/Shop/Main /recursive /version:C4711 /force /noprompt
tf changeset 4711 /noprompt
cd C:\export
tf workspace /delete nexgile-export /collection:https://tfs.example.com/tfs/DefaultCollection
powershell -Command "Compress-Archive -Path C:\export\shop-4711 -DestinationPath C:\export\shop-4711.zip"
```

- A new workspace can have a mapping of the whole server to the folder it was made in; `/unmap` removes it. When it says that
  there is none, go on.
- `tf changeset` says the date of the version.
- `Compress-Archive` cannot pack a file of more than 2 GB. `tar -a -cf shop-4711.zip shop-4711`, which Windows 10 and later
  have, does the same without that limit.

On Azure DevOps, the menu of a folder on the **Files** page has **Download as Zip**. It takes the newest version.

### Perforce

```sh
p4 print -q -K -o "shop-4711/..." "//depot/shop/main/...@4711"
p4 changes -m1 "//depot/shop/main/...@4711"
tar -czf shop-4711.tar.gz shop-4711
```

- `p4 print` needs no client workspace, and leaves out what was deleted before that changelist.
- `-K` leaves `$Id$` and its like as they are, for the reason under Subversion. Servers and clients before 2022.1 call it `-k`.
- The second command says the date of the last change at that version.
- A name with `@`, `#`, `*` or `%` in it is written as Perforce stores it, `a%40b.txt` for `a@b.txt`. `p4 sync` in a client
  workspace writes the real names; use that when the code has such files.

### Git without a connection

A Git repository that Nexgile must not or cannot connect to:

```sh
git archive --format=tar.gz --prefix=shop-4.2/ -o shop-4.2.tar.gz v4.2
git log -1 --format=%cs v4.2
```

### Another system, or a delivery

Any `.zip`, `.tar`, `.tar.gz` or `.tgz` with the source files. Pack it without a password and in one file.

- Leave out what is no source: build results, installed packages (`node_modules`, `packages`, `target`), database files, and
  the archives of older versions.
- **Look for secrets before you upload.** Values that look like passwords and keys are hidden wherever the code is shown and
  in every answer of the agent, but they stay in the stored files and in the copy that a person takes into a cloud
  workspace, exactly as in a connected repository.

## Upload it

An Admin or Owner of the project opens the project's settings, **Repositories**, and presses **Upload code**:

| Field | What it is |
|---|---|
| Archive | The file, at most 2 GB. |
| Name of the code | What the system is called. It stays the same for every version, and documents name the code by it: "Shop" becomes `upload/Shop`. |
| Name of this version | The revision, release or delivery. |
| Date of this version | The day the code is from, not the day of the upload. No later than today. |

The file is sent in parts. A part that does not arrive is sent again, so a short break of the network does no harm; the page
must stay open until it is done. Then the platform reads the archive, which takes a few minutes for a large one, and the row
says what became of it.

**Upload the next version** on the same row adds the next delivery. The archive must hold the whole code again.

### What is checked

The archive is read as a list of names that somebody wrote, on a machine that keeps none of its files on a disk. It is
refused as a whole, with the reason and the file it is about, when

- a file would be written outside of the folder it is unpacked into (`../../etc/cron`, `C:\Windows\…`, `/etc/passwd`),
- a link points outside of the archive,
- a file becomes more than 500 times larger when it is unpacked,
- it has more than 200,000 files, or more than 8 GB unpacked,
- it needs a password, is packed in a way that is not read here, is damaged, is one part of several, or ends too early.

Left out, and listed on the page of the code with the reason, are a file of more than 50 MB, devices and other special files,
a name that Git cannot keep, and the folders in which `.git`, `.svn`, `.hg`, `$tf` and their like keep their own files.

A version that is refused changes nothing: the one before stays as it is.

## What you can do with it

The code is a repository of the project like any other, so the index, the code graph, links, coverage, evidence of rules and
the agent's answers work as for a connected one. **Uploaded code** on the project's page **Designs** lists it for everyone who
reads the project. Its page shows

- each version with its name, date, number of files and Git tag (`upload-1`, `upload-2`, …), and what was left out;
- **What changed** between two versions: the files that are new, changed and gone, with the changed lines of each;
- each file, with marked lines when a link names them.

Each upload is one commit, with the name and the date you gave. After it the project is looked at as after a push: links and
evidence follow their lines or are marked, new code is listed on the Design page, and the impact on the documents is worked
out. A release or baseline names a version of it.

### In a cloud workspace

A person who may edit the project's documents can take the code into a cloud workspace of their own: **Open in a new
workspace** on its page, or **Uploaded code** on the page for a new workspace. The workspace has the newest version.

**An agent there can change the copy, but it cannot push and cannot open a pull request**, because there is no repository to
push to. It is told so before it starts, and a push is refused with the reason. It gives its change as a patch, which you
apply in your own version control system.

Three things to know:

- Who has access to a workspace sees the code in it, also somebody who is not in the project. Share it with care.
- Such a workspace may reach the address of this product, because it fetches the code from there; one without uploaded code may
  not.
- When a person may no longer edit the project's documents, the code leaves their workspaces, and what they changed in it goes
  too. The next version replaces the copy's `main`; branches in it stay.

### Who may what

| | Owner, Admin of the organisation; Admin of the project | Editor | Commenter, Viewer |
|---|---|---|---|
| Read the code, its versions and what changed | yes | yes | yes |
| Upload, next version, delete | yes | no | no |
| Take it into a cloud workspace | yes | yes | no |

A person who cannot see the project sees nothing of it. Uploading, deleting and who did it are in the
[audit log](audit-log.md), by numbers: never a name or a path of the code.

### Delete it

**Delete** removes the uploaded files, the repository with all its versions and the search index, and the copies in
workspaces. Links and evidence that name its lines stay in the documents and are marked as missing.

The files are stored encrypted, in the storage region of the organisation, and go with the project or the organisation when
that is deleted.

While the kill switch [`specs.code_uploads`](../runbooks/kill-switches.md#specscode_uploads) is off, nothing new is uploaded
and no workspace gets the code; what is there can be read and deleted. The limits are in [limits.md](limits.md).

## How it is tested

- The commands for Subversion 1.14 and Perforce 2024.2 were run on Linux in December 2026, on a repository of each made for
  it, with names of other scripts, links, keywords and a deleted file, and `git archive` with Git 2.43. The archives were
  uploaded.
- **The commands for TFVC were not run**: they need a Team Foundation Server or an Azure DevOps organisation with TFVC. They
  follow Microsoft's reference of [`workspace`](https://learn.microsoft.com/en-us/azure/devops/repos/tfvc/workspace-command),
  [`workfold`](https://learn.microsoft.com/en-us/azure/devops/repos/tfvc/workfold-command) and
  [`get`](https://learn.microsoft.com/en-us/azure/devops/repos/tfvc/get-command). The steps to check them are in the list of
  what needs an outside account.
- The archives that must be refused are made byte by byte in `archives/__tests__/archives.test.ts`; the upload, the versions
  and the workspace are in `code-uploads.integration.ts` and `specs-code-upload.e2e.ts`.
