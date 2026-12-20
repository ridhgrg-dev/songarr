#!/bin/sh
# Build a debug-signed sideload APK with the standard Android SDK command-line tools.
set -eu

source_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
output_dir=${1:-"$source_dir/build"}
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
: "${sdk:?Set ANDROID_HOME to your Android SDK installation.}"
build_tools=${ANDROID_BUILD_TOOLS_VERSION:-36.0.0}
platform=${ANDROID_PLATFORM:-android-36}
tool="$sdk/build-tools/$build_tools"
android_jar="$sdk/platforms/$platform/android.jar"

mkdir -p "$output_dir"
output_dir=$(CDPATH= cd -- "$output_dir" && pwd)
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT HUP INT TERM
mkdir -p "$scratch/res/drawable-nodpi" "$scratch/classes" "$scratch/dex"
cp "$source_dir/../../frontend/static/android-chrome-192x192.png" "$scratch/res/drawable-nodpi/songarr.png"

"$tool/aapt2" compile --dir "$scratch/res" -o "$scratch/resources.zip"
"$tool/aapt2" link -I "$android_jar" --manifest "$source_dir/src/main/AndroidManifest.xml" \
    -o "$scratch/unsigned.apk" "$scratch/resources.zip"
javac --release 11 -cp "$android_jar" -d "$scratch/classes" \
    "$source_dir/src/main/java/com/github/ridhgrgdev/songarr/PlayerActivity.java" \
    "$source_dir/src/main/java/com/github/ridhgrgdev/songarr/MediaPlaybackService.java"
jar cf "$scratch/classes.jar" -C "$scratch/classes" .
"$tool/d8" --min-api 26 --lib "$android_jar" --output "$scratch/dex" "$scratch/classes.jar"
jar --update --file "$scratch/unsigned.apk" -C "$scratch/dex" classes.dex
"$tool/zipalign" -f 4 "$scratch/unsigned.apk" "$scratch/aligned.apk"

keystore="$output_dir/songarr-debug.keystore"
if [ ! -f "$keystore" ]; then
    keytool -genkeypair -keystore "$keystore" -storepass android -keypass android -alias androiddebugkey \
        -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Android Debug,O=SongArr,C=US'
fi
"$tool/apksigner" sign --ks "$keystore" --ks-pass pass:android --out "$output_dir/SongArr-debug.apk" "$scratch/aligned.apk"
"$tool/apksigner" verify "$output_dir/SongArr-debug.apk"
printf '%s\n' "$output_dir/SongArr-debug.apk"
