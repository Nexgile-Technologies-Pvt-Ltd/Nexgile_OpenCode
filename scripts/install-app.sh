#!/bin/bash
#
# Install Nexgile Code (macOS / Linux).
#
#   curl -fsSL https://code.nexgile.com/install-app.sh | bash               # newest release
#   curl -fsSL https://code.nexgile.com/install-app.sh | bash -s -- 0.15.7  # a specific release
#
# NEXGILE_VERSION=<version> also picks a release.
# NEXGILE_RELEASES_URL overrides the release area (default https://code.nexgile.com/releases).
# Each release folder (latest/ or <version>/) holds the electron-builder feed files
# (latest-mac.yml, latest-linux.yml, latest-linux-arm64.yml) next to the installers.
# A Linux feed lists the AppImage, .deb, .rpm and .pacman of one architecture; this
# script installs the AppImage for the current user (no root needed).

set -e

VERSIONS_URL="${NEXGILE_RELEASES_URL:-https://code.nexgile.com/releases}"
VERSIONS_URL="${VERSIONS_URL%/}"
REQUESTED_VERSION="${1:-${NEXGILE_VERSION:-latest}}"
REQUESTED_VERSION="${REQUESTED_VERSION#v}"
DOWNLOAD_DIR="$HOME/.nexgile-opencode/downloads"

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
BLUE='\033[0;34m'
BOLD='\033[1m'
NC='\033[0m' # No Color

info() { printf "%b\n" "${BLUE}>${NC} $1"; }
success() { printf "%b\n" "${GREEN}>${NC} $1"; }
warn() { printf "%b\n" "${YELLOW}!${NC} $1"; }
error() { printf "%b\n" "${RED}x${NC} $1"; exit 1; }

# Detect OS
OS="$(uname -s)"
case "$OS" in
    Darwin) OS_TYPE="darwin" ;;
    Linux)  OS_TYPE="linux" ;;
    *)      error "Unsupported operating system: $OS" ;;
esac

# Check for required dependencies
DOWNLOADER=""
if command -v curl >/dev/null 2>&1; then
    DOWNLOADER="curl"
elif command -v wget >/dev/null 2>&1; then
    DOWNLOADER="wget"
else
    error "Either curl or wget is required but neither is installed"
fi

# Check if yq is available (optional, for YAML parsing)
HAS_YQ=false
if command -v yq >/dev/null 2>&1; then
    HAS_YQ=true
fi

# Download function that works with both curl and wget
# Usage: download_file <url> [output_file] [show_progress]
download_file() {
    local url="$1"
    local output="$2"
    local show_progress="${3:-false}"

    if [ "$DOWNLOADER" = "curl" ]; then
        if [ -n "$output" ]; then
            if [ "$show_progress" = "true" ]; then
                curl -fL --progress-bar -o "$output" "$url"
            else
                curl -fsSL -o "$output" "$url"
            fi
        else
            curl -fsSL "$url"
        fi
    elif [ "$DOWNLOADER" = "wget" ]; then
        if [ -n "$output" ]; then
            if [ "$show_progress" = "true" ]; then
                wget --show-progress -q -O "$output" "$url"
            else
                wget -q -O "$output" "$url"
            fi
        else
            wget -q -O - "$url"
        fi
    else
        return 1
    fi
}

# Read one field (url or sha512) of the feed entry for an architecture and file type.
# YAML format: a files array whose entries have url, sha512, size and arch fields,
# in any order. A feed can list several files per architecture (zip and dmg on macOS;
# AppImage, deb, rpm and pacman on Linux), so the file extension picks one.
# Usage: get_field_from_yaml <yaml> <arch> <extension> <field>
get_field_from_yaml() {
    local yaml="$1"
    local target_arch="$2"
    local target_ext="$3"
    local field="$4"

    local url="" sha512="" arch="" started=false

    emit_if_match() {
        if [ "$started" = true ] && [ "$arch" = "$target_arch" ] && [[ "$url" == *".$target_ext" ]]; then
            if [ "$field" = "url" ]; then echo "$url"; else echo "$sha512"; fi
            return 0
        fi
        return 1
    }

    while IFS= read -r line; do
        # A new file entry starts with "- "
        if [[ $line =~ ^[[:space:]]*-[[:space:]]+[a-z0-9]+: ]]; then
            emit_if_match && return 0
            url="" sha512="" arch="" started=true
            line="${line/-/ }"
        elif [[ $line =~ ^[a-zA-Z] ]]; then
            # Back at the top level (path:, sha512:, releaseDate:): the files list ended
            emit_if_match && return 0
            started=false
            continue
        fi
        if [[ $line =~ ^[[:space:]]+url:[[:space:]]*(.+) ]]; then url="${BASH_REMATCH[1]}"; fi
        if [[ $line =~ ^[[:space:]]+sha512:[[:space:]]*(.+) ]]; then sha512="${BASH_REMATCH[1]}"; fi
        if [[ $line =~ ^[[:space:]]+arch:[[:space:]]*(.+) ]]; then arch="${BASH_REMATCH[1]}"; fi
    done <<< "$yaml"
    emit_if_match && return 0

    return 1
}

get_sha512_from_yaml() { get_field_from_yaml "$1" "$2" "$3" sha512; }
get_filename_from_yaml() {
    local url
    url=$(get_field_from_yaml "$1" "$2" "$3" url) || return 1
    echo "$url"
    return 0
}

# Detect architecture
case "$(uname -m)" in
    x86_64|amd64) arch="x64" ;;
    arm64|aarch64) arch="arm64" ;;
    *) error "Unsupported architecture: $(uname -m)" ;;
esac

# Set platform-specific variables
if [ "$OS_TYPE" = "darwin" ]; then
    platform="darwin-${arch}"
    APP_NAME="Nexgile Code.app"
    INSTALL_DIR="/Applications"
    ext="zip"
    yml_file="latest-mac.yml"
else
    # x64 and arm64 (issue #88). electron-updater's feed for x64 is latest-linux.yml,
    # for other architectures latest-linux-<arch>.yml.
    platform="linux-${arch}"
    APP_NAME="Nexgile-Code-${arch}.AppImage"
    INSTALL_DIR="$HOME/.local/bin"
    ext="AppImage"
    if [ "$arch" = "x64" ]; then
        yml_file="latest-linux.yml"
    else
        yml_file="latest-linux-${arch}.yml"
    fi
fi

echo ""
info "Detected platform: $platform"

mkdir -p "$DOWNLOAD_DIR"
mkdir -p "$INSTALL_DIR"

# Fetch the electron-builder feed file of the requested release folder
RELEASE_URL="$VERSIONS_URL/$REQUESTED_VERSION"
info "Fetching release info from $RELEASE_URL..."
manifest_yaml=$(download_file "$RELEASE_URL/$yml_file") || manifest_yaml=""

if [ -z "$manifest_yaml" ]; then
    error "Failed to fetch release info from $RELEASE_URL/$yml_file"
fi

# Extract version from YAML manifest. There are two yq programs: the jq-based one and mikefarah's (GitHub's
# runners, Homebrew, snap), which reads other expressions. Whatever yq gives nothing, the plain parser reads.
version=""
if [ "$HAS_YQ" = true ]; then
    version=$(echo "$manifest_yaml" | yq -r '.version' 2>/dev/null) || version=""
fi
if [ -z "$version" ] || [ "$version" = "null" ]; then
    version=$(echo "$manifest_yaml" | grep -m1 '^version:' | sed 's/^version:[[:space:]]*//')
fi

if [ -z "$version" ]; then
    error "Failed to extract version from manifest"
fi

info "Version: $version"

# Extract sha512 and filename for our architecture
if [ "$HAS_YQ" = true ]; then
    checksum=$(echo "$manifest_yaml" | yq -r ".files[] | select(.arch == \"$arch\" and (.url | test(\"[.]${ext}\$\"))) | .sha512" 2>/dev/null | head -n 1) || checksum=""
    filename=$(echo "$manifest_yaml" | yq -r ".files[] | select(.arch == \"$arch\" and (.url | test(\"[.]${ext}\$\"))) | .url" 2>/dev/null | head -n 1) || filename=""
fi
if [ -z "$checksum" ] || [ "$checksum" = "null" ]; then
    checksum=$(get_sha512_from_yaml "$manifest_yaml" "$arch" "$ext") || checksum=""
    filename=$(get_filename_from_yaml "$manifest_yaml" "$arch" "$ext") || filename=""
fi

# Validate checksum format (SHA512 base64 = 88 characters)
if [ -z "$checksum" ] || [ ${#checksum} -lt 80 ]; then
    error "Architecture $arch not found in $yml_file"
fi

# Use default filename if not found
if [ -z "$filename" ]; then
    filename="Nexgile-Code-${arch}.${ext}"
fi

info "Expected sha512: ${checksum:0:20}..."

# Download installer
installer_url="$RELEASE_URL/$filename"
installer_path="$DOWNLOAD_DIR/$filename"

info "Downloading $filename..."
echo ""
if ! download_file "$installer_url" "$installer_path" true; then
    rm -f "$installer_path"
    error "Download failed"
fi
echo ""

# Verify checksum (sha512, base64 encoded)
info "Verifying checksum..."
if command -v openssl >/dev/null 2>&1; then
    actual=$(openssl dgst -sha512 -binary "$installer_path" | base64 | tr -d '\n')
elif [ "$OS_TYPE" = "darwin" ]; then
    # macOS: shasum outputs hex, convert to base64
    actual=$(shasum -a 512 "$installer_path" | cut -d' ' -f1 | xxd -r -p | base64 | tr -d '\n')
else
    # Linux: sha512sum outputs hex, convert to base64
    actual=$(sha512sum "$installer_path" | cut -d' ' -f1 | xxd -r -p | base64 | tr -d '\n')
fi

if [ "$actual" != "$checksum" ]; then
    rm -f "$installer_path"
    error "Checksum verification failed\n  Expected: $checksum\n  Actual:   $actual"
fi

success "Checksum verified!"

# Platform-specific installation
if [ "$OS_TYPE" = "darwin" ]; then
    # macOS installation (from ZIP)
    zip_path="$installer_path"

    # Quit the app if it's running (use bundle ID for reliability)
    APP_BUNDLE_ID="com.nexgile.code"
    if pgrep -x "Nexgile Code" >/dev/null 2>&1; then
        info "Quitting Nexgile Code..."
        osascript -e "tell application id \"$APP_BUNDLE_ID\" to quit" 2>/dev/null || true
        # Wait for app to quit (max 5 seconds) - POSIX compatible loop
        i=0
        while [ $i -lt 10 ]; do
            if ! pgrep -x "Nexgile Code" >/dev/null 2>&1; then
                break
            fi
            sleep 0.5
            i=$((i + 1))
        done
        # Force kill if still running
        if pgrep -x "Nexgile Code" >/dev/null 2>&1; then
            warn "App didn't quit gracefully. Force quitting (unsaved data may be lost)..."
            pkill -9 -x "Nexgile Code" 2>/dev/null || true
            # Wait longer for macOS to release file handles
            sleep 3
        fi
    fi

    # Remove existing installation if present
    if [ -d "$INSTALL_DIR/$APP_NAME" ]; then
        info "Removing previous installation..."
        rm -rf "$INSTALL_DIR/$APP_NAME"
    fi

    # Extract ZIP to temp directory
    info "Extracting..."
    temp_dir=$(mktemp -d)
    if ! unzip -q "$zip_path" -d "$temp_dir"; then
        rm -rf "$temp_dir"
        rm -f "$zip_path"
        error "Failed to extract ZIP"
    fi

    # Find the .app in the extracted contents
    app_source=$(find "$temp_dir" -maxdepth 1 -name "*.app" -type d | head -1)

    if [ -z "$app_source" ]; then
        rm -rf "$temp_dir"
        rm -f "$zip_path"
        error "No .app found in ZIP"
    fi

    # Copy app to /Applications
    info "Installing to $INSTALL_DIR..."
    cp -R "$app_source" "$INSTALL_DIR/$APP_NAME"

    # Clean up
    info "Cleaning up..."
    rm -rf "$temp_dir"
    rm -f "$zip_path"

    # Remove quarantine attribute if present
    xattr -rd com.apple.quarantine "$INSTALL_DIR/$APP_NAME" 2>/dev/null || true

    echo ""
    echo "─────────────────────────────────────────────────────────────────────────"
    echo ""
    success "Installation complete!"
    echo ""
    printf "%b\n" "  Nexgile Code has been installed to ${BOLD}$INSTALL_DIR/$APP_NAME${NC}"
    echo ""
    printf "%b\n" "  You can launch it from ${BOLD}Applications${NC} or by running:"
    printf "%b\n" "    ${BOLD}open -a 'Nexgile Code'${NC}"
    echo ""

else
    # Linux installation
    appimage_path="$installer_path"

    # New paths
    APP_DIR="$HOME/.nexgile-opencode/app"
    WRAPPER_PATH="$INSTALL_DIR/nexgile-code"
    APPIMAGE_INSTALL_PATH="$APP_DIR/$APP_NAME"

    # Kill the app if it's running
    if pgrep -f "Nexgile-Code.*AppImage" >/dev/null 2>&1; then
        info "Stopping Nexgile Code..."
        pkill -f "Nexgile-Code.*AppImage" 2>/dev/null || true
        sleep 2
    fi

    # Create directories
    mkdir -p "$APP_DIR"
    mkdir -p "$INSTALL_DIR"

    # Remove existing AppImages (any architecture)
    rm -f "$APP_DIR"/Nexgile-Code-*.AppImage

    # Install AppImage
    info "Installing AppImage to $APP_DIR..."
    mv "$appimage_path" "$APPIMAGE_INSTALL_PATH"
    chmod +x "$APPIMAGE_INSTALL_PATH"

    # Create wrapper script
    info "Creating launcher at $WRAPPER_PATH..."
    cat > "$WRAPPER_PATH" << 'WRAPPER_EOF'
#!/bin/bash
# Nexgile Code launcher - handles Linux-specific AppImage issues

APPIMAGE_PATH="$HOME/.nexgile-opencode/app/__APPIMAGE_NAME__"
ELECTRON_CACHE="$HOME/.config/@nexgile"
ELECTRON_CACHE_ALT="$HOME/.cache/@nexgile"

# Verify AppImage exists
if [ ! -f "$APPIMAGE_PATH" ]; then
    echo "Error: Nexgile Code not found at $APPIMAGE_PATH"
    echo "Reinstall: curl -fsSL https://code.nexgile.com/install-app.sh | bash"
    exit 1
fi

# Ensure DISPLAY is set (required for X11)
if [ -z "$DISPLAY" ]; then
    export DISPLAY=:0.0
fi

# Clear stale cache referencing AppImage mount paths
# AppImage creates a new /tmp/.mount_NexgilXXXX each launch, so any cached path is stale
for cache_dir in "$ELECTRON_CACHE" "$ELECTRON_CACHE_ALT"; do
    if [ -d "$cache_dir" ] && grep -rq '/tmp/\.mount_Nexgil' "$cache_dir" 2>/dev/null; then
        rm -rf "$cache_dir"
    fi
done

# Set APPIMAGE for auto-update
export APPIMAGE="$APPIMAGE_PATH"

# Launch with --no-sandbox (AppImage extracts to /tmp, losing SUID on chrome-sandbox)
exec "$APPIMAGE_PATH" --no-sandbox "$@"
WRAPPER_EOF

    # The launcher points at this architecture's AppImage
    sed -i "s/__APPIMAGE_NAME__/$APP_NAME/" "$WRAPPER_PATH"
    chmod +x "$WRAPPER_PATH"

    # Migrate old installation
    OLD_APPIMAGE="$INSTALL_DIR/Nexgile-Code-x64.AppImage"
    [ -f "$OLD_APPIMAGE" ] && rm -f "$OLD_APPIMAGE"

    echo ""
    echo "─────────────────────────────────────────────────────────────────────────"
    echo ""
    success "Installation complete!"
    echo ""
    printf "%b\n" "  AppImage: ${BOLD}$APPIMAGE_INSTALL_PATH${NC}"
    printf "%b\n" "  Launcher: ${BOLD}$WRAPPER_PATH${NC}"
    echo ""
    printf "%b\n" "  Run with: ${BOLD}nexgile-code${NC}"
    echo ""
    printf "%b\n" "  Add to PATH if needed:"
    printf "%b\n" "    ${BOLD}echo 'export PATH=\"\$HOME/.local/bin:\$PATH\"' >> ~/.bashrc${NC}"
    echo ""

    # FUSE check: the AppImage needs FUSE 2's library, libfuse.so.2 (the install guide's "Linux" section). Not the
    # `fuse` package or `fusermount`: on Ubuntu 22.04 and later `fuse` replaces fuse3, which the desktop depends on,
    # and FUSE 2's library works there with fuse3's fusermount3
    if ! { ldconfig -p 2>/dev/null || /sbin/ldconfig -p 2>/dev/null; } | grep -q 'libfuse\.so\.2'; then
        warn "FUSE 2 (libfuse.so.2) not found: the AppImage needs it."
        printf "%b\n" "  Install: ${BOLD}sudo apt install libfuse2t64${NC} (Ubuntu 24.04 and later)"
        printf "%b\n" "           ${BOLD}sudo apt install libfuse2${NC} (older Ubuntu, Debian)"
        printf "%b\n" "           ${BOLD}sudo dnf install fuse-libs${NC} (Fedora)"
        printf "%b\n" "           ${BOLD}sudo pacman -S fuse2${NC} (Arch)"
        printf "%b\n" "  Or run it without FUSE: ${BOLD}$APPIMAGE_INSTALL_PATH --appimage-extract-and-run${NC}"
    fi

    echo ""
    printf "%b\n" "  For a system-wide install with your package manager, use the packages in"
    printf "%b\n" "  ${BOLD}$RELEASE_URL/${NC}: Nexgile-Code-${arch}.deb (Ubuntu, Debian, Mint),"
    printf "%b\n" "  Nexgile-Code-${arch}.rpm (Fedora) or Nexgile-Code-${arch}.pacman (Arch)."
fi
