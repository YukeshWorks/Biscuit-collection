#!/usr/bin/env bash
# Builds build/BISCUIT-Poster.apk. Needs Node, a JDK, Gradle 8, ANDROID_HOME, and a signing key:
#   KEYSTORE=/path/to/key.jks KEYSTORE_PASS=... ./build.sh
# Keep the same key: Android only installs an update signed with the key of the installed app.
set -euo pipefail
cd "$(dirname "$0")"
: "${KEYSTORE:?set KEYSTORE}" "${KEYSTORE_PASS:?set KEYSTORE_PASS}"
[ -f build/model/vision.onnx ] || { echo "Make build/model first: see model/make.py"; exit 1; }
rm -f build/model/full.onnx # only needed while making the small one
mkdir -p build/web
node bundle.mjs build/web/index.html
gradle --no-daemon -q ":app:assembleRelease" "$@"
cp app/build/outputs/apk/release/app-release.apk build/BISCUIT-Poster.apk
ls -l build/BISCUIT-Poster.apk
