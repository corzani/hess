#!/bin/sh
# Costruisce l'app in un container Debian 12, senza installare nulla nel sistema.
#   scripts/costruisci.sh                        → pronto/: programma, .deb e .rpm
#   scripts/costruisci.sh cargo test [-- --ignored]   test della parte Rust
set -e
cd "$(dirname "$0")/.."
cache="${XDG_CACHE_HOME:-$HOME/.cache}/chess-gui-tauri"; mkdir -p "$cache/registry" "$cache/target"
podman image exists chess-tauri-build || podman build -t chess-tauri-build -f scripts/Containerfile scripts
run() { podman run --rm --security-opt label=disable -v "$PWD":/w -v "$cache/registry":/usr/local/cargo/registry -v "$cache/target":/t -e CARGO_TARGET_DIR=/t "$@"; }
if [ "$1" = cargo ]; then run -w /w/src-tauri chess-tauri-build "$@"; exit; fi
[ -d node_modules ] || npm install --no-audit --no-fund
npx vite build
run -w /w chess-tauri-build node node_modules/@tauri-apps/cli/tauri.js build --bundles deb,rpm
rm -rf pronto; mkdir pronto
cp "$cache/target/release/chess-gui" "$cache"/target/release/bundle/deb/*.deb "$cache"/target/release/bundle/rpm/*.rpm pronto/
ls -l pronto
