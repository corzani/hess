#!/bin/sh
# Builds Scan (international draughts, Hub protocol) from source, in a temporary container.
# Scan does not publish executables: the lidraughts version is used (Scan 3.0 by Fabien Letouzey, GPL-3.0).
# Usage: scripts/scan-linux.sh   → engines/scan-3.0/scan (with scan.ini and data/), to add with «Add from file».
set -eu
cd "$(dirname "$0")/.."
out=$(mktemp -d)
podman run --rm -i -v "$out:/out:Z" docker.io/library/debian:12 bash -s <<'IN'
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq; apt-get install -y -qq git g++ make ca-certificates >/dev/null
git clone -q https://github.com/RoepStoep/scan /src
cd /src; git checkout -q a4b8b633fd09c8aced5e1bc1a4b0753c0fe5878a
cd src; touch .depend; make -s CXXFLAGS='-pthread -std=c++11 -fno-rtti -O2 -mpopcnt -flto' LDFLAGS='-pthread -O2 -flto -static-libstdc++ -static-libgcc' >/dev/null
strip scan; mkdir -p /out/data; cp scan /out/; cp ../data/eval ../data/book /out/data/
IN
# The endgame bitbases are not in the project: bb-size 0. Variants: chosen through Hub (normal = international draughts).
cat > "$out/scan.ini" <<'INI'
variant = normal
book = true
book-ply = 4
book-margin = 4
ponder = false
threads = 1
tt-size = 24
bb-size = 0
INI
rm -rf engines/scan-3.0; mkdir -p engines; cp -r "$out" engines/scan-3.0; chmod -R u+w,go+rX engines/scan-3.0; rm -rf "$out"
echo "Done: engines/scan-3.0/scan"
