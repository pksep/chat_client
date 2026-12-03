#!/usr/bin/env bash
set -euo pipefail

output=$(realpath -m "${1:?Укажите каталог результата}")
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
source_version=2.52.6
run_root() {
  if [[ $(id -u) == 0 ]]; then "$@"; else sudo "$@"; fi
}
work=$(mktemp -d "${RUNNER_TEMP:-/tmp}/sep-chat-webkit.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
cd "$work"
mkdir -p "$output"
build_jobs=${WEBKIT_BUILD_JOBS:-}
if [[ -z "$build_jobs" ]]; then
  build_jobs=$(awk '/^MemTotal:/ { value=int($2/3145728); print (value > 0 ? value : 1) }' /proc/meminfo)
  cpus=$(nproc)
  if (( build_jobs > cpus )); then build_jobs=$cpus; fi
  if (( build_jobs > 8 )); then build_jobs=8; fi
fi

bash "$script_dir/build-linux-rtc-dependencies.sh" "$output" "$work" "$build_jobs"
run_root cp -a "$output/usr/." /usr/
run_root ldconfig
pkg-config --atleast-version=1.22 gstreamer-webrtc-1.0
pkg-config --atleast-version=0.1.1 rice-io
pkg-config --atleast-version=0.1.1 rice-proto

archive="webkitgtk-$source_version.tar.xz"
curl --fail --location --silent --show-error --retry 3 "https://webkitgtk.org/releases/$archive" -o "$archive"
printf '%s  %s\n' 179a2ea3f8f6edd4be7f31fdc55afc57bd0729f1fba648c61d4181539ac116fc "$archive" | sha256sum --check
tar -xf "$archive"
source_dir="$work/webkitgtk-$source_version"
cmake -S "$source_dir" -B "$work/build" -G Ninja \
  -DPORT=GTK -DUSE_GTK4=OFF \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_COMPILER=gcc-12 -DCMAKE_CXX_COMPILER=g++-12 \
  -DCMAKE_C_FLAGS_RELEASE='-O2 -DNDEBUG -g0' -DCMAKE_CXX_FLAGS_RELEASE='-O2 -DNDEBUG -g0' \
  -DCMAKE_EXE_LINKER_FLAGS=-fuse-ld=lld -DCMAKE_SHARED_LINKER_FLAGS=-fuse-ld=lld \
  -DCMAKE_INSTALL_PREFIX=/usr -DCMAKE_INSTALL_LIBDIR=lib/x86_64-linux-gnu \
  -DCMAKE_INSTALL_LIBEXECDIR=lib/x86_64-linux-gnu \
  -DCMAKE_BUILD_WITH_INSTALL_RPATH=ON \
  -DENABLE_WEB_RTC=ON -DUSE_GSTREAMER_WEBRTC=ON -DUSE_LIBRICE=ON \
  -DENABLE_MEDIA_STREAM=ON -DENABLE_BUBBLEWRAP_SANDBOX=ON \
  -DENABLE_DOCUMENTATION=OFF -DENABLE_INTROSPECTION=OFF \
  -DENABLE_MINIBROWSER=OFF -DENABLE_WEBDRIVER=OFF \
  -DENABLE_SPEECH_SYNTHESIS=OFF \
  -DUSE_AVIF=OFF -DUSE_JPEGXL=OFF \
  -DUSE_LIBBACKTRACE=OFF -DUSE_SYSPROF_CAPTURE=OFF \
  2>&1 | tee "$output/configure.log"
for option in ENABLE_BUBBLEWRAP_SANDBOX ENABLE_WEB_RTC USE_GSTREAMER_WEBRTC USE_LIBRICE; do
  grep -Fxq "$option:BOOL=ON" "$work/build/CMakeCache.txt"
done
cmake --build "$work/build" --parallel "$build_jobs"
DESTDIR="$output" cmake --install "$work/build"
printf '%s\n' "$source_version" > "$output/source-version.txt"
license_dir="$output/usr/share/doc/sep-chat-webkit"
mkdir -p "$license_dir"
cp "$source_dir/Source/JavaScriptCore/COPYING.LIB" \
   "$source_dir/Source/WebCore/LICENSE-LGPL-2" \
   "$source_dir/Source/WebCore/LICENSE-LGPL-2.1" "$license_dir/"
cat > "$license_dir/SOURCE.txt" <<EOF
WebKitGTK $source_version: https://webkitgtk.org/releases/$archive
GStreamer 1.28.9: https://github.com/GStreamer/gstreamer/tree/1.28.9
librice 0.4.3: https://github.com/ystreet/librice/tree/v0.4.3
Build options: ENABLE_WEB_RTC=ON, USE_GSTREAMER_WEBRTC=ON, USE_LIBRICE=ON.
Build instructions: https://github.com/pksep/chat_client/blob/main/.github/scripts/build-linux-webkit.sh
EOF
