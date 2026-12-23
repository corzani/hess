#!/bin/sh
# The Flatpak archive published on GitHub Pages, from the release's bundle: with it Hess updates like any other app
# (GNOME Software, flatpak update). Made again at every release, with only the latest version in it.
#   scripts/flatpak-pages.sh BUNDLE OUT KEY
# BUNDLE: the .flatpak the CI builds; OUT: the folder to publish; KEY: the id of the signing key, in gpg's keyring
# (GNUPGHOME if set). In OUT: repo/ (the signed archive), hess.flatpakrepo (adds the archive),
# io.github.corzani.Hess.flatpakref (installs Hess from it), Hess.flatpak (a signed bundle that updates from it)
# and index.html. The public key is packaging/flatpak/hess-repo.gpg.
set -e
cd "$(dirname "$0")/.."
bundle=$1 out=$2 key=$3
[ -f "$bundle" ] && [ -n "$out" ] && [ -n "$key" ] || { echo "usage: $0 BUNDLE OUT KEY" >&2; exit 2; }
url=${HESS_PAGES:-https://corzani.github.io/hess}
flathub=https://dl.flathub.org/repo/flathub.flatpakrepo
home=${GNUPGHOME:+--gpg-homedir=$GNUPGHOME}
gpgkey=$(base64 -w0 packaging/flatpak/hess-repo.gpg)

rm -rf "$out"; mkdir -p "$out"
ostree init --mode=archive-z2 --repo="$out/repo"
flatpak build-import-bundle --gpg-sign="$key" $home "$out/repo" "$bundle"
flatpak build-update-repo --gpg-sign="$key" $home --title=Hess --default-branch=master --prune "$out/repo"
flatpak build-bundle --repo-url="$url/repo/" --gpg-keys=packaging/flatpak/hess-repo.gpg --runtime-repo="$flathub" \
  "$out/repo" "$out/Hess.flatpak" io.github.corzani.Hess master

cat > "$out/hess.flatpakrepo" <<EOF
[Flatpak Repo]
Title=Hess
Url=$url/repo/
Homepage=https://github.com/corzani/hess
Comment=Hess, a chess analysis board
GPGKey=$gpgkey
EOF
cat > "$out/io.github.corzani.Hess.flatpakref" <<EOF
[Flatpak Ref]
Name=io.github.corzani.Hess
Branch=master
Title=Hess
Url=$url/repo/
SuggestRemoteName=hess
Homepage=https://github.com/corzani/hess
RuntimeRepo=$flathub
IsRuntime=false
GPGKey=$gpgkey
EOF
cat > "$out/index.html" <<EOF
<!DOCTYPE html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Hess for Linux (Flatpak)</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40em;margin:3em auto;padding:0 1em}code{background:#eee;padding:2px 4px;border-radius:3px}</style>
<h1>Hess for Linux (Flatpak)</h1>
<p>Install it with <a href="io.github.corzani.Hess.flatpakref">io.github.corzani.Hess.flatpakref</a> (opens in GNOME Software or KDE Discover), or:</p>
<p><code>flatpak install --user $url/io.github.corzani.Hess.flatpakref</code></p>
<p>It then updates with the other apps. The archive is signed: <a href="hess.flatpakrepo">hess.flatpakrepo</a>.
Other systems and the source: <a href="https://github.com/corzani/hess">github.com/corzani/hess</a>.</p>
</html>
EOF
touch "$out/.nojekyll"
