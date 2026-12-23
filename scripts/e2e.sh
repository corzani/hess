#!/bin/sh
# Runs the tests on the real app inside the container of scripts/Containerfile.e2e, the same here and on GitHub.
# Without network (only the container's own loopback, for the tests' local servers).
#   scripts/e2e.sh                       all of test/e2e
#   scripts/e2e.sh test/e2e/board.test.ts --test-name-pattern=layout
# The app tested: release/hess, or CHESS_APP.
set -e
cd "$(dirname "$0")/.."
tag="localhost/hess-e2e:$(sha256sum scripts/Containerfile.e2e | cut -c1-12)"
podman image exists "$tag" || podman build -t "$tag" -f scripts/Containerfile.e2e scripts
app="$(realpath "${CHESS_APP:-release/hess}")"
[ -x "$app" ] || { echo "$app missing: run npm run dist first" >&2; exit 1; }
[ $# -gt 0 ] || set -- 'test/e2e/*.test.ts'
exec podman run --rm --init --network none --security-opt label=disable \
  -v "$PWD":/w -v "$app":/app/hess:ro -e CHESS_APP=/app/hess -w /w "$tag" \
  sh -c 'mkdir -p -m 700 "$XDG_RUNTIME_DIR" && exec node --test --test-force-exit --test-timeout=90000 --test-concurrency=2 "$@"' sh "$@"
