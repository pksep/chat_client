#!/usr/bin/env bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
if [[ -f /etc/apt/sources.list.d/ubuntu.sources ]]; then
  sed -i 's/^Types: deb$/Types: deb deb-src/' /etc/apt/sources.list.d/ubuntu.sources
else
  sed -n 's/^deb /deb-src /p' /etc/apt/sources.list > /etc/apt/sources.list.d/sep-chat-webkit-source.list
fi
apt-get update -qq
apt-get build-dep -y webkit2gtk \
  gstreamer1.0 gst-plugins-base1.0 gst-plugins-good1.0 gst-plugins-bad1.0 gst-libav1.0
apt-get install -y ninja-build lld gcc-12 g++-12 python3-venv libssl-dev libusrsctp-dev
