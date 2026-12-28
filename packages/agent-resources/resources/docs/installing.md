# Installing Nexgile Code

Nexgile Code is a desktop app for macOS, Windows and Linux. Download it from **<https://code.nexgile.com/download/>**, which offers the right file for your computer. Every release is published at `https://code.nexgile.com/releases/<version>/`, and `https://code.nexgile.com/releases/latest/` always holds the newest stable one.

## Supported systems

These are the systems a recorded test run has installed Nexgile Code on and used it:

| System | Processor | Download | Installs to |
|---|---|---|---|
| Ubuntu 22.04, 24.04 and 26.04 | x64 (Intel or AMD) | `Nexgile-Code-x64.deb` | `/opt/nexgile-code`, command `nexgile-code` |
| Ubuntu 24.04 | x64 (Intel or AMD) | `Nexgile-Code-x64.AppImage` | Wherever you put it (per user) |

Each release also has builds for the systems below. They are made from the same source, but none has been through a recorded test run yet, so this page does not list them as supported. Electron 45, which the app is built on, runs on macOS 13 Ventura or later, Windows 10 or later, and current Linux distributions; the app is built for 64-bit processors only.

| System | Processor | Download | Installs to |
|---|---|---|---|
| macOS | Apple silicon | `Nexgile-Code-arm64.dmg` | `/Applications` |
| macOS | Intel | `Nexgile-Code-x64.dmg` | `/Applications` |
| Windows | x64 | `Nexgile-Code-x64.exe` | You choose: only for you, or for all users |
| Windows | Arm | `Nexgile-Code-arm64.exe` | You choose: only for you, or for all users |
| Debian, Linux Mint and other `.deb` distributions; Ubuntu on Arm | x64, arm64 | `Nexgile-Code-<x64 or arm64>.deb` | `/opt/nexgile-code`, command `nexgile-code` |
| Fedora, RHEL, openSUSE | x64, arm64 | `Nexgile-Code-<x64 or arm64>.rpm` | `/opt/nexgile-code`, command `nexgile-code` |
| Arch Linux | x64, arm64 | `Nexgile-Code-<x64 or arm64>.pacman` | `/opt/nexgile-code`, command `nexgile-code` |
| Any Linux | x64, arm64 | `Nexgile-Code-<x64 or arm64>.AppImage` | Wherever you put it (per user) |

## Download

The [download page](https://code.nexgile.com/download/) shows the files for your system first, and every file of the release with its size and SHA-256 checksum.

Or use the install script, which picks the right download for your computer, checks its checksum and installs it for your user:

```bash
curl -fsSL https://code.nexgile.com/install-app.sh | bash          # macOS, Linux (AppImage)
```

```powershell
irm https://code.nexgile.com/install-app.ps1 | iex                 # Windows
```

### Checking a download

Each release folder has `SHA256SUMS` and, signed with Nexgile's release key, `SHA256SUMS.asc` and the key itself, `nexgile-code-release-key.asc`. The key file sits next to the files it signs, so check its fingerprint before you trust it: `gpg --show-keys nexgile-code-release-key.asc` must show the fingerprint below, which is also on the download page.

Release key fingerprint: The release key is not published yet. Its fingerprint will be shown here with the first signed release.

Then, in the folder with your download and those three files:

```bash
gpg --import nexgile-code-release-key.asc
gpg --verify SHA256SUMS.asc SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS       # on macOS: shasum -a 256 --check --ignore-missing SHA256SUMS
```

On Windows, compare the hash PowerShell prints with the file's line in `SHA256SUMS`:

```powershell
(Get-FileHash .\Nexgile-Code-x64.exe -Algorithm SHA256).Hash
```

The `.rpm` is also signed inside the package. Import the key once with `sudo rpm --import nexgile-code-release-key.asc`, then `rpm -K Nexgile-Code-x64.rpm` reports the signature as OK.

## macOS

Download the file for your Mac's processor. To tell which you have, open the Apple menu > **About This Mac**: "Chip" means Apple silicon (`Nexgile-Code-arm64.dmg`), "Processor" means Intel (`Nexgile-Code-x64.dmg`). The Apple silicon build runs natively; the Intel build would run under Rosetta on an Apple silicon Mac, more slowly.

Open the `.dmg` and drag **Nexgile Code** to **Applications**, then eject the disk image and open the app from Applications. If macOS says that it cannot check the app or that the app is damaged, see [Troubleshooting](#troubleshooting).

## Windows

Run the installer. It asks who to install for:

- **Only for me** (the default): installs to `%LOCALAPPDATA%\Programs\Nexgile Code` and needs no administrator rights.
- **Anyone who uses this computer**: installs to `C:\Program Files\Nexgile Code` and asks for administrator rights once. Updates keep this choice and ask again when they install.

For managed deployment (Intune, Group Policy, SCCM) run the installer silently:

```powershell
.\Nexgile-Code-x64.exe /S /allusers        # for all users
.\Nexgile-Code-x64.exe /S /currentuser     # for the signed-in user
```

Add `/D=<folder>` (last, without quotes) to choose the folder.

On Windows on Arm use `Nexgile-Code-arm64.exe`; it runs natively, while the x64 build runs under emulation, more slowly.

Windows SmartScreen may show "Windows protected your PC" for a program that few people have downloaded yet. Choose **More info** and check the publisher it names before you choose **Run anyway**; if it names no publisher or another one, do not run it and check the download (see [Checking a download](#checking-a-download)).

## Linux

Use the package for your distribution so it installs like any other app, with a menu entry and the `nexgile-code` command:

```bash
sudo apt install ./Nexgile-Code-x64.deb        # Ubuntu, Debian, Linux Mint
sudo dnf install ./Nexgile-Code-x64.rpm        # Fedora, RHEL
sudo zypper install ./Nexgile-Code-x64.rpm     # openSUSE
sudo pacman -U ./Nexgile-Code-x64.pacman       # Arch Linux
```

On arm64 machines use the `arm64` files. The package manager installs the libraries the app needs.

The `.deb` and `.rpm` add an AppArmor profile (`/etc/apparmor.d/nexgile-code`) on systems that use AppArmor and restrict user namespaces (Ubuntu 24.04 and later). Without it Ubuntu would stop the app's sandbox and the agent sandbox from starting. The profile does not limit what the app can do. Local additions go in `/etc/apparmor.d/local/nexgile-code`.

The AppImage works on any distribution without root: make it executable and run it.

```bash
chmod +x Nexgile-Code-x64.AppImage
./Nexgile-Code-x64.AppImage
```

It needs FUSE 2 (`libfuse2t64` on Ubuntu 24.04 and later, `libfuse2` on older Ubuntu and Debian, `fuse-libs` on Fedora, `fuse2` on Arch). Without it, run it with `--appimage-extract-and-run`.

## Updates

The app updates itself from Nexgile's release server, `https://code.nexgile.com/releases`. It checks once at launch and downloads a newer release in the background; **Settings > App > About > Check Now** checks at once. When a release has downloaded, **Restart to Update** installs it. See [App settings](./app-settings.md#updates).

- **Update channel.** **Stable** gets tested releases; **Beta** gets new features first, including release candidates. Change it in **Settings > App > About > Update channel**. An organisation can set the channel for everyone ([Managed settings](./managed-settings.md), `updateChannel`); the setting then shows it and cannot be changed.
- **Install a different version.** **Settings > App > About > Install a different version** lists every published release, so you can go back to an earlier one.
- **Your organisation installs the versions.** An organisation that rolls out each version itself can switch the app's own updates off ([Managed settings](./managed-settings.md#rolling-out-versions-yourself), `appUpdates`). The app then looks for nothing, and **Settings > App > About** says who installs new versions.
- **New releases may arrive over a few days.** A release may reach everyone gradually rather than at once, so a colleague can be offered it before you.

Updates keep the format you installed: the AppImage replaces itself, a `.deb`, `.rpm` or `.pacman` install downloads the new package and installs it with your package manager, asking for your password, and Windows updates keep the "only for me" or "all users" choice.

## Uninstall

### macOS

Quit Nexgile Code (**Nexgile Code > Quit Nexgile Code**), then drag **Nexgile Code** from **Applications** to the Trash. Your data stays; see [Remove your data](#remove-your-data).

### Windows

Open **Settings > Apps > Installed apps**, find **Nexgile Code**, and choose **Uninstall**. To uninstall silently, run the uninstaller in the install folder:

```powershell
& "$env:LOCALAPPDATA\Programs\Nexgile Code\Uninstall Nexgile Code.exe" /S       # installed only for you
& "C:\Program Files\Nexgile Code\Uninstall Nexgile Code.exe" /S                 # installed for all users (as administrator)
```

The uninstaller removes the app, its shortcuts, and its app-data folder `%APPDATA%\@nexgile\electron` (cookies of the built-in browser, window state and the app's main log). It keeps `%USERPROFILE%\.nexgile-opencode`, so a reinstall finds your chats and settings.

If you installed with the install script, it also added the `nexgile-code` command, which the uninstaller leaves: delete the folder `%LOCALAPPDATA%\Nexgile Code\bin` and remove it from your user **Path** (search the Start menu for "Edit environment variables for your account").

### Linux

```bash
sudo apt remove nexgile-code        # .deb
sudo dnf remove nexgile-code        # .rpm on Fedora, RHEL (sudo zypper remove nexgile-code on openSUSE)
sudo pacman -R nexgile-code         # .pacman
```

For the AppImage, delete the `.AppImage` file. Your data stays; see below.

### Remove your data

Uninstalling keeps your data, so a reinstall finds it. To remove it too, quit the app and delete these folders:

| What | macOS | Windows | Linux |
|---|---|---|---|
| Chats, workspaces, settings, saved keys and sign-ins, the app's other logs | `~/.nexgile-opencode` | `%USERPROFILE%\.nexgile-opencode` | `~/.nexgile-opencode` |
| Built-in browser cookies and sign-ins, window state | `~/Library/Application Support/@nexgile/electron` | `%APPDATA%\@nexgile\electron` (the uninstaller removes it) | `~/.config/@nexgile/electron` |
| The app's main log | `~/Library/Logs/@nexgile/electron` | `%APPDATA%\@nexgile\electron\logs` | `~/.config/@nexgile/electron/logs` |
| Downloaded updates, if any | `~/Library/Caches/@nexgileelectron-updater` | `%LOCALAPPDATA%\@nexgileelectron-updater` | `~/.cache/@nexgileelectron-updater` |

Deleting `~/.nexgile-opencode` deletes every chat, workspace, setting and saved API key or sign-in, and cannot be undone. If you set `NEXGILE_CONFIG_DIR`, that folder is used instead of `~/.nexgile-opencode`.

```bash
# Linux
rm -rf ~/.nexgile-opencode ~/.config/@nexgile/electron ~/.cache/@nexgileelectron-updater
# macOS
rm -rf ~/.nexgile-opencode "$HOME/Library/Application Support/@nexgile/electron" ~/Library/Logs/@nexgile/electron ~/Library/Caches/@nexgileelectron-updater
```

```powershell
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue "$env:USERPROFILE\.nexgile-opencode", "$env:APPDATA\@nexgile\electron", "$env:LOCALAPPDATA\@nexgileelectron-updater"
```

The key that encrypts saved credentials is kept in your Keychain on macOS and in your keyring on Linux (on Windows it is in the app-data folder above). With `~/.nexgile-opencode` gone it has nothing left to unlock; on macOS you can also delete it in Keychain Access, where its name ends in "Safe Storage".

## Troubleshooting

**The app does not open.**

- **macOS says it cannot check the app for malicious software, or that the app is damaged.** Check the download first (see [Checking a download](#checking-a-download)). If the checksum matches, tell us through [Get help](./get-help.md) instead of working around the warning.
- **Windows Defender or SmartScreen blocks the installer.** Check the download and the publisher Windows names (see [Windows](#windows)), then tell us through [Get help](./get-help.md) if it is still blocked.
- **Ubuntu 24.04 or later: the app from the `.deb` does not start, and running `nexgile-code` in a terminal shows a sandbox error.** Check that `/etc/apparmor.d/nexgile-code` exists; if it does not, install the `.deb` again. If it does, load it with `sudo apparmor_parser -r /etc/apparmor.d/nexgile-code`.
- **The AppImage does nothing, or says `dlopen(): error loading libfuse.so.2`.** Install FUSE 2 (see [Linux](#linux)) or run it with `--appimage-extract-and-run`.

**Settings says "This update could not be verified, so it was not installed."** The app checks each update against the release's signed list of checksums before installing it. This one did not match, so the app deleted the download. The next check (at the next launch, or **Check Now**) tries again. If you keep seeing it, download the release from the download page, check it as [Checking a download](#checking-a-download) says, and tell us through [Get help](./get-help.md).

**Updates fail.** Check that `https://code.nexgile.com/releases/versions.json` opens in your browser; a firewall or proxy may block the release server. Then choose **Help > Export Logs** and send the zip (it includes `auto-update.log`) as [Get help](./get-help.md) says.

**Behind a proxy.** Set the proxy in **Settings > App > Network**; the app and its agents use it. Update checks and downloads use your system's proxy settings, so set the proxy there as well.

**Something else.** See [Get help](./get-help.md).

## Open-source notices

The licences of Nexgile Code and of the open-source packages and programs it includes are in the `licenses` folder of the installed app: `Nexgile Code.app/Contents/Resources/licenses` on macOS, `resources\licenses` in the install folder on Windows, and `/opt/nexgile-code/resources/licenses` for the Linux packages. **Settings > App > About > Open-source notices > Show** opens it.
