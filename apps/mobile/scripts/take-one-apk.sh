#!/usr/bin/env bash
#
# take-one-apk.sh DIR DEST: moves the only APK in DIR to DEST, or fails.
#
# The Android workflow's publish jobs download the build job's artifact into
# DIR and publish exactly one APK from it. Zero APKs, or more than one, means
# the build produced something unexpected, so nothing is published.

set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: $0 DIR DEST" >&2
  exit 2
fi

shopt -s nullglob
apks=("$1"/*.apk)
if [ "${#apks[@]}" -ne 1 ]; then
  echo "::error::Expected one APK in $1, found ${#apks[@]}."
  exit 1
fi
mv "${apks[0]}" "$2"
