#!/bin/sh
# Builds Lc0 for Linux x86-64 (CPU only, AVX2) from the official sources, in a temporary container.
# The Leela project does not publish a Linux executable.   Usage: scripts/lc0-linux.sh   → engines/lc0-0.32.1
set -eu
cd "$(dirname "$0")/.."
out=$(mktemp -d)
podman run --rm -i -v "$out:/out:Z" docker.io/library/debian:12 bash -s <<'IN'
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq; apt-get install -y -qq git g++ ninja-build python3-pip pkg-config zlib1g-dev ca-certificates >/dev/null
pip install -q --break-system-packages meson==1.6.1
git clone -q --depth 1 --branch v0.32.1 --recurse-submodules --shallow-submodules https://github.com/LeelaChessZero/lc0 /src
cd /src; test "$(git rev-parse v0.32.1)" = fd71a2d921b689c5f479d3227c3806c8e272d9c5
meson setup b --buildtype release -Dgtest=false -Dnative_arch=false -Dopencl=false -Dplain_cuda=false -Dcudnn=false -Ddnnl=false -Dmkl=false -Dopenblas=false -Dblas=true -Dcpp_args=-march=x86-64-v3 '-Dcpp_link_args=-static-libstdc++ -static-libgcc'
ninja -C b lc0; strip b/lc0; cp b/lc0 /out/
IN
mkdir -p engines; cp "$out/lc0" engines/lc0-0.32.1; echo "Done: engines/lc0-0.32.1"
