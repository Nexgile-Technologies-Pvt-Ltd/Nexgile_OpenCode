# Installing Nexgile Code

Nexgile Code runs on macOS, Windows and Linux, on both Intel/AMD (x64) and ARM (arm64) processors. Every release is published at `https://code.nexgile.com/releases/<version>/`, and `https://code.nexgile.com/releases/latest/` always holds the newest one.

| System | Download | Installs to |
|---|---|---|
| macOS 12 or later, Apple silicon | `Nexgile-Code-arm64.dmg` | `/Applications` |
| macOS 12 or later, Intel | `Nexgile-Code-x64.dmg` | `/Applications` |
| Windows 10/11, x64 | `Nexgile-Code-x64.exe` | You choose: only for you, or for all users |
| Windows 11, ARM64 | `Nexgile-Code-arm64.exe` | You choose: only for you, or for all users |
| Ubuntu, Debian, Linux Mint | `Nexgile-Code-x64.deb` / `Nexgile-Code-arm64.deb` | `/opt/nexgile-code`, command `nexgile-code` |
| Fedora, RHEL, openSUSE | `Nexgile-Code-x64.rpm` / `Nexgile-Code-arm64.rpm` | `/opt/nexgile-code`, command `nexgile-code` |
| Arch Linux | `Nexgile-Code-x64.pacman` / `Nexgile-Code-arm64.pacman` | `/opt/nexgile-code`, command `nexgile-code` |
| Any Linux | `Nexgile-Code-x64.AppImage` / `Nexgile-Code-arm64.AppImage` | Wherever you put it (per user) |

The quickest way is the install script, which picks the right download for your machine and checks its checksum:

```bash
curl -fsSL https://code.nexgile.com/install-app.sh | bash          # macOS, Linux (AppImage, per user)
```

```powershell
irm https://code.nexgile.com/install-app.ps1 | iex                 # Windows (per user)
```

## macOS

Open the `.dmg` and drag **Nexgile Code** to **Applications**. Download the build for your Mac's processor (Apple menu > About This Mac: "Chip" means Apple silicon, "Processor" means Intel). Release builds are signed with Nexgile's Developer ID and notarized by Apple, so they open without the "unidentified developer" warning.

## Windows

Run the installer. It asks who to install for:

- **Only for me** (the default): installs to `%LOCALAPPDATA%\Programs\Nexgile Code` and needs no administrator rights.
- **Anyone who uses this computer**: installs to `C:\Program Files\Nexgile Code` and asks for administrator rights once. Updates keep this choice and ask again when they install.

For managed deployment (Intune, Group Policy, SCCM) run the installer silently:

```powershell
Nexgile-Code-x64.exe /S /allusers        # for all users
Nexgile-Code-x64.exe /S /currentuser     # for the signed-in user
```

Add `/D=<folder>` (last, without quotes) to choose the folder. On ARM64 Windows use `Nexgile-Code-arm64.exe`; it runs natively, while the x64 build runs under emulation.

Release installers are signed by Nexgile Technologies, so Windows names it as the verified publisher. While a new version has few downloads, SmartScreen may still show "Windows protected your PC": choose **More info**, check that the publisher is Nexgile Technologies, then **Run anyway**.

To uninstall, use **Settings > Apps > Installed apps**. Your settings and sessions in `%USERPROFILE%\.nexgile-opencode` are kept, so a reinstall finds them; to remove them too, delete that folder (`Remove-Item -Recurse "$env:USERPROFILE\.nexgile-opencode"` in PowerShell).

## Linux

Use the package for your distribution so it installs like any other app, with a menu entry and the `nexgile-code` command:

```bash
sudo apt install ./Nexgile-Code-x64.deb        # Ubuntu, Debian, Linux Mint
sudo dnf install ./Nexgile-Code-x64.rpm        # Fedora
sudo pacman -U ./Nexgile-Code-x64.pacman       # Arch Linux
```

On ARM64 machines use the `arm64` files. The package manager installs the libraries the app needs. Uninstall with `sudo apt remove nexgile-code`, `sudo dnf remove nexgile-code` or `sudo pacman -R nexgile-code`. Your settings and sessions in `~/.nexgile-opencode` are kept, so a reinstall finds them; to remove them too, delete that folder (`rm -rf ~/.nexgile-opencode`).

The `.deb` and `.rpm` add an AppArmor profile (`/etc/apparmor.d/nexgile-code`) on systems that use AppArmor and restrict user namespaces (Ubuntu 24.04 and later). Without it Ubuntu would stop the app's sandbox and the agent sandbox from starting. The profile does not limit what the app can do. Local additions go in `/etc/apparmor.d/local/nexgile-code`.

The AppImage works on any distribution without root: make it executable (`chmod +x`) and run it. It needs FUSE 2 (`libfuse2` on Ubuntu/Debian, `fuse-libs` on Fedora, `fuse2` on Arch).

### Checking a download

Each release folder has `SHA256SUMS` and, signed with Nexgile's release key, `SHA256SUMS.asc` and the key itself, `nexgile-code-release-key.asc`:

```bash
gpg --import nexgile-code-release-key.asc
gpg --verify SHA256SUMS.asc SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS
```

The `.rpm` is also signed inside the package. Import the key once with `sudo rpm --import nexgile-code-release-key.asc`, then `rpm -K Nexgile-Code-x64.rpm` reports the signature as OK.

## Open-source notices

The licences of Nexgile Code and of the open-source packages and programs it includes are in the `licenses` folder of the installed app: `Nexgile Code.app/Contents/Resources/licenses` on macOS, `resources\licenses` in the install folder on Windows, and `/opt/nexgile-code/resources/licenses` for the Linux packages. **Settings > App > About > Open-source notices > Show** opens it.

## Updates

The app updates itself from the same release server (**Settings > App > About**, see [App settings](./app-settings.md#updates)). It keeps the format you installed: the AppImage replaces itself, a `.deb`, `.rpm` or `.pacman` install downloads the new package and installs it with your package manager, asking for your password. Windows updates keep the "only for me" or "all users" choice.
