#!/usr/bin/env bash
set -euo pipefail

output=$(realpath -m "${1:?Укажите каталог результата}")
source_version=$(dpkg-query -W -f='${source:Version}' libwebkit2gtk-4.1-0)
if [[ ! "$source_version" =~ ^[0-9][a-zA-Z0-9.+:~_-]*$ ]]; then
  echo 'Не удалось определить версию исходников WebKitGTK' >&2
  exit 1
fi
run_root() {
  if [[ $(id -u) == 0 ]]; then "$@"; else sudo "$@"; fi
}
if [[ -f /etc/apt/sources.list.d/ubuntu.sources ]]; then
  run_root sed -i 's/^Types: deb$/Types: deb deb-src/' /etc/apt/sources.list.d/ubuntu.sources
else
  sed -n 's/^deb /deb-src /p' /etc/apt/sources.list | run_root tee /etc/apt/sources.list.d/sep-chat-webkit-source.list > /dev/null
fi
run_root apt-get update -qq
run_root env DEBIAN_FRONTEND=noninteractive apt-get build-dep -y "webkit2gtk=$source_version"
run_root env DEBIAN_FRONTEND=noninteractive apt-get install -y ninja-build lld libssl-dev libgstreamer-plugins-bad1.0-dev

work=$(mktemp -d "${RUNNER_TEMP:-/tmp}/sep-chat-webkit.XXXXXX")
cd "$work"
# APT проверяет хеши исходников по подписанным метаданным дистрибутива.
apt-get source "webkit2gtk=$source_version"
mapfile -t roots < <(find "$work" -mindepth 2 -maxdepth 2 -name CMakeLists.txt -printf '%h\n')
[[ ${#roots[@]} == 1 ]]
source_dir=${roots[0]}
mkdir -p "$output"
cmake -S "$source_dir" -B "$work/build" -G Ninja \
  -DPORT=GTK -DUSE_GTK4=OFF -DUSE_SOUP2=OFF \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_COMPILER=gcc-12 -DCMAKE_CXX_COMPILER=g++-12 \
  -DCMAKE_C_FLAGS_RELEASE='-O2 -DNDEBUG -g0' -DCMAKE_CXX_FLAGS_RELEASE='-O2 -DNDEBUG -g0' \
  -DCMAKE_EXE_LINKER_FLAGS=-fuse-ld=lld -DCMAKE_SHARED_LINKER_FLAGS=-fuse-ld=lld \
  -DCMAKE_INSTALL_PREFIX=/usr -DCMAKE_INSTALL_LIBDIR=lib/x86_64-linux-gnu \
  -DCMAKE_INSTALL_LIBEXECDIR=lib/x86_64-linux-gnu \
  -DCMAKE_BUILD_WITH_INSTALL_RPATH=ON \
  -DENABLE_WEB_RTC=ON -DUSE_GSTREAMER_WEBRTC=ON -DENABLE_MEDIA_STREAM=ON \
  -DENABLE_DOCUMENTATION=OFF -DENABLE_INTROSPECTION=OFF \
  -DENABLE_MINIBROWSER=OFF -DENABLE_WEBDRIVER=OFF \
  -DENABLE_SPEECH_SYNTHESIS=OFF \
  -DUSE_AVIF=OFF -DUSE_JPEGXL=OFF -DUSE_GSTREAMER_TRANSCODER=OFF \
  -DUSE_LIBBACKTRACE=OFF -DUSE_SYSPROF_CAPTURE=OFF \
  2>&1 | tee "$output/configure.log"
build_jobs=${WEBKIT_BUILD_JOBS:-}
if [[ -z "$build_jobs" ]]; then
  build_jobs=$(awk '/^MemTotal:/ { value=int($2/3145728); print (value > 0 ? value : 1) }' /proc/meminfo)
  cpus=$(nproc)
  if (( build_jobs > cpus )); then build_jobs=$cpus; fi
  if (( build_jobs > 8 )); then build_jobs=8; fi
fi
cmake --build "$work/build" --parallel "$build_jobs"
DESTDIR="$output" cmake --install "$work/build"
printf '%s\n' "$source_version" > "$output/source-version.txt"
license_dir="$output/usr/share/doc/sep-chat-webkit"
mkdir -p "$license_dir"
cp "$source_dir/Source/JavaScriptCore/COPYING.LIB" \
   "$source_dir/Source/WebCore/LICENSE-LGPL-2" \
   "$source_dir/Source/WebCore/LICENSE-LGPL-2.1" \
   "$source_dir/debian/copyright" "$license_dir/"
cat > "$license_dir/SOURCE.txt" <<EOF
WebKitGTK $source_version, Ubuntu source package webkit2gtk.
The upstream code and Ubuntu patches are unchanged.
Build option: ENABLE_WEB_RTC=ON, USE_GSTREAMER_WEBRTC=ON.
Sources and patches: https://archive.ubuntu.com/ubuntu/pool/main/w/webkit2gtk/
Reproduce: apt-get source webkit2gtk=$source_version
Build instructions: https://github.com/pksep/chat_client/blob/main/.github/scripts/build-linux-webkit.sh
EOF
rm -rf -- "$work"
