#!/usr/bin/env bash
# Builds BISCUIT-Poster.apk with the plain Android SDK tools (no Gradle).
# Needs: ANDROID_HOME with platforms;android-35 and build-tools;35.0.0, a JDK, and a signing key:
#   KEYSTORE=/path/to/key.jks KEYSTORE_PASS=... ./build.sh
# Keep the same key: Android only installs an update signed with the key of the installed app.
set -euo pipefail
cd "$(dirname "$0")"
BT="$ANDROID_HOME/build-tools/35.0.0"; JAR="$ANDROID_HOME/platforms/android-35/android.jar"
: "${KEYSTORE:?set KEYSTORE}" "${KEYSTORE_PASS:?set KEYSTORE_PASS}"; export KEYSTORE_PASS
rm -rf build; mkdir -p build/classes build/dex build/assets
node bundle.mjs build/assets/index.html
"$BT/aapt2" compile --dir app/res -o build/res.zip
"$BT/aapt2" link -o build/app.apk -I "$JAR" --manifest app/AndroidManifest.xml -A build/assets \
  --min-sdk-version 26 --target-sdk-version 35 --version-code "${VERSION_CODE:-1}" --version-name "${VERSION_NAME:-1.0}" build/res.zip
javac -nowarn --release 11 -cp "$JAR" -d build/classes $(find app/java -name '*.java')
"$BT/d8" --release --min-api 26 --lib "$JAR" --output build/dex $(find build/classes -name '*.class')
(cd build/dex && zip -q ../app.apk classes.dex)
"$BT/zipalign" -f 4 build/app.apk build/aligned.apk
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-pass env:KEYSTORE_PASS --out build/BISCUIT-Poster.apk build/aligned.apk
"$BT/apksigner" verify build/BISCUIT-Poster.apk && ls -l build/BISCUIT-Poster.apk
