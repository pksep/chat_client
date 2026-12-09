#!/usr/bin/env bash
set -euo pipefail

output=${1:?Pass the staged installation directory}
work=${2:?Pass the build directory}
jobs=${3:?Pass the number of build jobs}
multiarch=$(dpkg-architecture -qDEB_HOST_MULTIARCH)

unpack_archive() {
  local url=$1 checksum=$2 destination=$3
  local archive="$work/${url##*/}"
  curl --fail --location --silent --show-error --retry 3 "$url" -o "$archive"
  printf '%s  %s\n' "$checksum" "$archive" | sha256sum --check
  mkdir -p "$destination"
  tar -xf "$archive" --strip-components=1 -C "$destination"
}

gstreamer="$work/gstreamer"
unpack_archive https://codeload.github.com/GStreamer/gstreamer/tar.gz/refs/tags/1.28.9 \
  0fdecabb02f170b78251f7b9f1b5092073f52e70ba06c92df53fe36745041db6 "$gstreamer"
unpack_archive https://gstreamer.freedesktop.org/src/orc/orc-0.4.42.tar.xz \
  7ec912ab59af3cc97874c456a56a8ae1eec520c385ec447e8a102b2bd122c90c "$gstreamer/subprojects/orc"
unpack_archive https://libnice.freedesktop.org/releases/libnice-0.1.24.tar.gz \
  cfb5e8e778534f2f5b3c6f4958a1eb057c6b95c537c0f100817a537cf5d64fcc "$gstreamer/subprojects/libnice-0.1.24"

python3 -m venv "$work/meson"
"$work/meson/bin/pip" install 'meson==1.10.0'
meson="$work/meson/bin/meson"
"$meson" setup "$work/gstreamer-build" "$gstreamer" \
  --prefix=/usr --libdir="lib/$multiarch" --libexecdir="lib/$multiarch/gstreamer1.0" \
  --buildtype=release --wrap-mode=nodownload \
  -Dbuild-tools-source=system -Ddoc=disabled -Dintrospection=disabled -Dtests=disabled \
  -Dexamples=disabled -Ddevtools=disabled -Dges=disabled -Drtsp_server=disabled \
  -Dugly=disabled -Dpython=disabled -Dgst-examples=disabled -Dtls=disabled \
  -Dwebrtc=enabled -Dlibnice=enabled -Dlibav=enabled \
  -Dlibnice:gupnp=disabled -Dlibnice:tests=disabled \
  -Dgst-plugins-bad:sctp-internal-usrsctp=disabled -Dgst-plugins-bad:wpe=disabled
"$meson" compile -C "$work/gstreamer-build" -j "$jobs"
DESTDIR="$output" "$meson" install -C "$work/gstreamer-build" --no-rebuild

rice="$work/librice"
unpack_archive https://codeload.github.com/ystreet/librice/tar.gz/afd70fdd7ca96a39824c55e6b373bac97311f2ba \
  e7d7709c5c076000633812cf6524153fe94b7b5fa8b22c1ebaa5893809675986 "$rice"
patch --directory "$rice" -p1 < "$(dirname -- "${BASH_SOURCE[0]}")/librice-borrow-turn-config.patch"
cargo_tools="$work/cargo-tools"
mkdir -p "$cargo_tools"
cargo_c="$work/cargo-c.tar.gz"
curl --fail --location --silent --show-error --retry 3 \
  https://github.com/lu-zero/cargo-c/releases/download/v0.10.28/cargo-c-x86_64-unknown-linux-musl.tar.gz -o "$cargo_c"
printf '%s  %s\n' debde8114216946e3f48cd8ec0c92e79734ec728baacd73e99d2889b56f18b3b "$cargo_c" | sha256sum --check
tar -xf "$cargo_c" -C "$cargo_tools"
(
  cd "$rice"
  for crate in rice-io rice-proto; do
    "$cargo_tools/cargo-cinstall" cinstall --release --locked -j "$jobs" -p "$crate" --prefix=/usr \
      --libdir="/usr/lib/$multiarch" --destdir="$output"
  done
)

licenses="$output/usr/share/doc/sep-chat-librice"
mkdir -p "$licenses"
cp "$rice/LICENSE-APACHE" "$rice/LICENSE-MIT" "$licenses/"
