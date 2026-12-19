#!/bin/sh
# Builds the app in a Debian 12 container, without installing anything on the system.
#   scripts/build.sh                        → release/: program, .deb and .rpm
#   scripts/build.sh cargo test [-- --ignored]   tests of the Rust part
set -e
cd "$(dirname "$0")/.."
cache="${XDG_CACHE_HOME:-$HOME/.cache}/chess-gui-tauri"; mkdir -p "$cache/registry" "$cache/target"
podman image exists chess-tauri-build || podman build -t chess-tauri-build -f scripts/Containerfile scripts
run() { podman run --rm --security-opt label=disable -v "$PWD":/w -v "$cache/registry":/usr/local/cargo/registry -v "$cache/target":/t -e CARGO_TARGET_DIR=/t "$@"; }
if [ "$1" = cargo ]; then run -w /w/src-tauri chess-tauri-build "$@"; exit; fi
[ -d node_modules ] || npm install --no-audit --no-fund
npx vite build
run -w /w chess-tauri-build node node_modules/@tauri-apps/cli/tauri.js build --bundles deb,rpm
rm -rf release; mkdir release
cp "$cache/target/release/chess-gui" "$cache"/target/release/bundle/deb/*.deb "$cache"/target/release/bundle/rpm/*.rpm release/
ls -l release
