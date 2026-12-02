#!/usr/bin/env bash
set -euo pipefail

installed=$(dpkg-query -L libnice10 | grep '/libnice\.so\.10$')
dependencies=$(ldd "$installed")
if [[ "$dependencies" != *libsoup-2.4.so* ]]; then
  exit 0
fi

# Jammy's libnice uses GUPnP IGD, which loads libsoup 2 into WebKitGTK's
# libsoup 3 process. Rebuild the same libnice source without UPnP discovery.
source_version=$(dpkg-query -W -f='${source:Version}' libnice10)
run_root() {
  if [[ $(id -u) == 0 ]]; then "$@"; else sudo "$@"; fi
}
if [[ -f /etc/apt/sources.list.d/ubuntu.sources ]]; then
  run_root sed -i 's/^Types: deb$/Types: deb deb-src/' /etc/apt/sources.list.d/ubuntu.sources
else
  sed -n 's/^deb /deb-src /p' /etc/apt/sources.list | run_root tee /etc/apt/sources.list.d/sep-chat-webkit-source.list > /dev/null
fi
run_root apt-get update -qq
run_root env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
  dpkg-dev gcc meson ninja-build libglib2.0-dev libgnutls28-dev

work=$(mktemp -d "${RUNNER_TEMP:-/tmp}/sep-chat-libnice.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
cd "$work"
apt-get source "libnice=$source_version"
mapfile -t roots < <(find "$work" -mindepth 2 -maxdepth 2 -name meson.build -printf '%h\n')
[[ ${#roots[@]} == 1 ]]
multiarch=$(dpkg-architecture -qDEB_HOST_MULTIARCH)
meson setup build "${roots[0]}" --buildtype=release --prefix=/usr --libdir="lib/$multiarch" \
  -Dcrypto-library=gnutls -Dgupnp=disabled -Dgstreamer=disabled -Dintrospection=disabled \
  -Dtests=disabled -Dexamples=disabled
meson compile -C build -j 2
DESTDIR="$work/stage" meson install -C build
replacement="$work/stage$installed"
test -f "$replacement"
dependencies=$(ldd "$replacement")
[[ "$dependencies" != *libsoup-2.4.so* && "$dependencies" != *'not found'* ]]
run_root install -m 0644 "$replacement" "$(readlink -f "$installed")"
run_root ldconfig
