#!/bin/bash
# Installs Multisurf into /Applications from the latest GitHub release.
#
#   curl -fsSL https://kenzieabq.github.io/multisurf/install.sh | bash
#
# Files downloaded with curl aren't marked as coming from the internet, so macOS
# opens the app without the "can't be verified" prompt. The app itself is the same
# one the website's download button gives you.
set -euo pipefail

REPO="KenzieABQ/multisurf"
APP="/Applications/Multisurf.app"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Multisurf is a Mac app." >&2
  exit 1
fi

# Real hardware, even from a Terminal running under Rosetta.
if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = "1" ]; then arch="arm64"; else arch="x64"; fi

if pgrep -xq Multisurf; then
  echo "Multisurf is open. Quit it first (⌘Q; this stops running servers), then run this again." >&2
  exit 1
fi

tmp="$(mktemp -d)"
mount=""
cleanup() {
  [ -n "$mount" ] && hdiutil detach "$mount" -quiet 2>/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT

echo "Downloading Multisurf for $( [ "$arch" = arm64 ] && echo "Apple silicon" || echo "Intel" )…"
curl -fL --progress-bar "https://github.com/$REPO/releases/latest/download/Multisurf-$arch.dmg" -o "$tmp/Multisurf.dmg"

mount="$tmp/volume"
mkdir -p "$mount"
hdiutil attach "$tmp/Multisurf.dmg" -nobrowse -readonly -quiet -mountpoint "$mount"

if [ -d "$APP" ]; then
  echo "Replacing the Multisurf in Applications. Your servers and settings are kept."
  rm -rf "$APP"
fi
ditto "$mount/Multisurf.app" "$APP"
xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true

echo "Installed. Opening Multisurf…"
open "$APP"
