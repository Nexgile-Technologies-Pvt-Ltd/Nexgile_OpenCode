#!/bin/bash
# After-remove script of the .deb, .rpm and .pacman (DSK-03), in place of electron-builder's
# templates/linux/after-remove.tpl. electron-builder fills the two placeholders below, so this file
# uses no other dollar-brace names.
#
# Two things differ from electron-builder's script:
# - It hands update-alternatives the alternative's path (/opt/...), not the link. Debian's
#   update-alternatives drops a dead alternative by itself, but Fedora's, RHEL's and openSUSE's do not,
#   so /usr/bin/${executable} and /etc/alternatives/${executable} were left after an uninstall.
# - It does nothing when an upgrade removes the old version. rpm runs the old version's remove script
#   after the new version's install script, with $1 = the number of versions left (1), so
#   electron-builder's script removed the AppArmor profile (and, without update-alternatives, as on
#   openSUSE, the command) the new version had just installed. dpkg passes "upgrade"; pacman runs
#   post_upgrade instead.

case "$1" in
  upgrade|failed-upgrade) exit 0 ;;
esac
if [ "$1" -ge 1 ] 2>/dev/null; then
  exit 0
fi

if type update-alternatives >/dev/null 2>&1; then
  update-alternatives --remove '${executable}' '/opt/${sanitizedProductName}/${executable}' >/dev/null 2>&1 || true
fi
# A link made without update-alternatives (its fallback, or an install by an older script) points nowhere now
if [ -L '/usr/bin/${executable}' ] && [ ! -e '/usr/bin/${executable}' ]; then
  rm -f '/usr/bin/${executable}'
fi

APPARMOR_PROFILE_DEST='/etc/apparmor.d/${executable}'
if [ -f "$APPARMOR_PROFILE_DEST" ]; then
  rm -f "$APPARMOR_PROFILE_DEST"
fi
