#!/usr/bin/env bash
set -euo pipefail

image=$(realpath "$1")
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root=$(mktemp -d "${RUNNER_TEMP:-/tmp}/sep-chat-linux-media.XXXXXX")
trap 'rm -rf -- "$root"' EXIT
chmod +x "$image"
(cd "$root" && "$image" --appimage-extract > extract.log)
export APPDIR="$root/squashfs-root"
for module in libnss3.so libsoftokn3.so libfreeblpriv3.so libsoftokn3.chk libfreeblpriv3.chk; do
  if [[ ! -s "$APPDIR/usr/lib/$module" ]]; then
    echo "Не упакован криптомодуль NSS: $module" >&2
    exit 1
  fi
done
desktop="$APPDIR/sep-chat.desktop"
if [[ ! -s "$APPDIR/.DirIcon" || ! -s "$APPDIR/sep-chat.png" ]] ||
    ! grep -Fxq 'StartupWMClass=sep-chat' "$desktop" ||
    ! grep -Fxq 'Icon=sep-chat' "$desktop"; then
  echo 'AppImage не содержит ярлык и иконку для окна sep-chat' >&2
  exit 1
fi
hook="$APPDIR/apprun-hooks/linuxdeploy-plugin-gstreamer.sh"
if [[ ! -f "$hook" ]]; then
  echo 'AppImage содержит GStreamer без собственного набора плагинов' >&2
  exit 1
fi

cc "$script_dir/linux-media-probe.c" -o "$root/media-probe" $(pkg-config --cflags --libs gstreamer-1.0)
# Те же пути плагинов и scanner, что используются при обычном запуске AppRun.
# Hook допускает отсутствующий необязательный gst-ptp-helper.
source "$hook" || true
export GST_REGISTRY_1_0="$root/registry.bin"
if [[ "$GST_PLUGIN_SYSTEM_PATH_1_0" != "$APPDIR/usr/lib/gstreamer-1.0" ||
      "$GST_PLUGIN_PATH_1_0" != "$APPDIR/usr/lib/gstreamer-1.0" ||
      ! -x "$GST_PLUGIN_SCANNER_1_0" ]]; then
  echo 'AppImage не изолирует свои мультимедийные плагины от системных' >&2
  exit 1
fi
LD_LIBRARY_PATH="$APPDIR/usr/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" "$root/media-probe" "$APPDIR/usr/lib/gstreamer-1.0/"

if [[ -n "${2:-}" ]]; then
  qa=$(realpath "$2")
  native_root="$root/native-package/usr"
  mkdir -p "$native_root/lib/sep-chat" "$native_root/bin"
  mv "$APPDIR" "$native_root/lib/sep-chat/runtime"
  runtime="$native_root/lib/sep-chat/runtime"
  printf 'sep-chat-webkit-webrtc\n' > "$runtime/.sep-chat-call-runtime"
  # Проверяется настоящий Rust-entrypoint. Production-бинарник в тесте не запускается.
  rm -f -- "$runtime/usr/bin/sep-chat"
  install -m755 "$qa" "$runtime/usr/bin/sep-chat"
  install -m755 "$qa" "$native_root/bin/sep-chat"
  unset APPDIR GST_PLUGIN_SYSTEM_PATH_1_0 GST_PLUGIN_PATH_1_0 GST_PLUGIN_SCANNER_1_0
  unset SEP_CHAT_PACKAGED_RUNTIME LD_LIBRARY_PATH
  export GST_REGISTRY_1_0="$root/native-registry.bin"
  export LINUX_CALL_QA_EXPECT_RUNTIME=1
  export LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1
  qa_env=()
  if [[ $(id -u) == 0 ]]; then
    export WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1
    # HOME контейнера CI принадлежит UID runner. Дочерние процессы используют профиль своего UID.
    qa_env=(env -u HOME)
  fi
  "${qa_env[@]}" pulseaudio --start --exit-idle-time=-1
  pulse_socket=$("${qa_env[@]}" env LC_ALL=C pactl info | sed -n 's/^Server String: //p')
  if [[ -z "$pulse_socket" ]]; then
    echo 'Не найден сокет тестового аудиосервера' >&2
    exit 1
  fi
  export PULSE_SERVER="$pulse_socket"
  qa_pulse_module=$("${qa_env[@]}" pactl load-module module-null-sink sink_name=sep_chat_qa rate=48000 channels=2)
  trap '"${qa_env[@]}" pactl unload-module "$qa_pulse_module" > /dev/null 2>&1 || true; rm -rf -- "$root"' EXIT
  "${qa_env[@]}" pactl set-default-sink sep_chat_qa
  export PULSE_SINK=sep_chat_qa
  "${qa_env[@]}" pactl info
  "${qa_env[@]}" pactl list short sinks
  "${qa_env[@]}" xvfb-run -a "$native_root/bin/sep-chat"
fi
