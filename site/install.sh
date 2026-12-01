#!/bin/bash
# Installs Multisurf from the latest GitHub release: into /Applications when this
# account can write there, otherwise into ~/Applications, which needs no administrator
# (and where Multisurf can still update itself).
#
#   curl -fsSL https://kenzieabq.github.io/multisurf/install.sh | bash
#
# Files downloaded with curl aren't marked as coming from the internet, so macOS
# opens the app without the "can't be verified" prompt. The app itself is the same
# one the website's download button gives you.
set -euo pipefail

REPO="KenzieABQ/multisurf"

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

# Where to put it: an existing copy in ~/Applications stays there; otherwise
# /Applications if this account may change it, else ~/Applications.
system="/Applications/Multisurf.app"
user_dir="$HOME/Applications"
user="$user_dir/Multisurf.app"
can_use_system() {
  [ -w /Applications ] || return 1
  [ ! -e "$system" ] || [ -w "$system" ]
}
if [ -d "$user" ]; then
  APP="$user"
elif can_use_system; then
  APP="$system"
else
  APP="$user"
fi

install_to() {
  local dest="$1"
  mkdir -p "$(dirname "$dest")" || return 1
  if [ -d "$dest" ]; then
    echo "Replacing the Multisurf in $(dirname "$dest"). Your servers and settings are kept."
    rm -rf "$dest" || return 1
  fi
  ditto "$mount/Multisurf.app" "$dest" || return 1
  xattr -dr com.apple.quarantine "$dest" 2>/dev/null || true
}

if ! install_to "$APP" 2>/dev/null; then
  if [ "$APP" = "$system" ]; then
    echo "This account can't change /Applications, so Multisurf goes in your own Applications folder instead."
    APP="$user"
    install_to "$APP"
  else
    echo "Couldn't install into $APP." >&2
    exit 1
  fi
fi

if [ "$APP" = "$user" ] && [ -d "$system" ] && [ ! -w "$system" ]; then
  echo "An older Multisurf is still in /Applications and needs an administrator to remove. You can leave it; use the one in your Applications folder."
fi

echo "Installed in $(dirname "$APP"). Opening Multisurf…"
open "$APP"
