#!/bin/sh
# Build a debug-signed Fire TV / Android TV sideload APK with standard Android SDK tools.
set -eu

source_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
output_dir=${1:-"$source_dir/build"}
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}
: "${sdk:?Set ANDROID_HOME to your Android SDK installation.}"
build_tools=${ANDROID_BUILD_TOOLS_VERSION:-36.0.0}
platform=${ANDROID_PLATFORM:-android-36}
if [ ! -d "$sdk/build-tools/$build_tools" ] && [ -d "$sdk/build-tools" ]; then
    build_tools=$(ls -1 "$sdk/build-tools" | sort -V | tail -n 1)
fi
if [ ! -f "$sdk/platforms/$platform/android.jar" ] && [ -d "$sdk/platforms" ]; then
    platform=$(ls -1 "$sdk/platforms" | sort -V | tail -n 1)
fi
tool="$sdk/build-tools/$build_tools"
android_jar="$sdk/platforms/$platform/android.jar"

mkdir -p "$output_dir"
output_dir=$(CDPATH= cd -- "$output_dir" && pwd)
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT HUP INT TERM
mkdir -p "$scratch/res/drawable-nodpi" "$scratch/classes" "$scratch/dex"

cp "$source_dir/../../frontend/static/android-chrome-192x192.png" "$scratch/res/drawable-nodpi/songarr.png"

# Generate crisp 320x180 landscape Fire TV Leanback banner using ffmpeg + drawtext
FONT="/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
if [ -f "$FONT" ]; then
    ffmpeg -y -v error \
        -f lavfi -i "color=c=#080e1f:s=320x180:d=1" \
        -i "$source_dir/../../frontend/static/android-chrome-192x192.png" \
        -filter_complex "[1:v]scale=104:104[ic];[0:v][ic]overlay=28:(H-h)/2,drawbox=x=6:y=6:w=308:h=168:color=0x38bdf8@0.38:t=2,drawtext=fontfile=${FONT}:text='SongArr':fontcolor=0xf8fafc:fontsize=34:x=148:y=56,drawtext=fontfile=${FONT}:text='FIRE TV MUSIC':fontcolor=0x38bdf8:fontsize=13:x=150:y=102" \
        -frames:v 1 "$scratch/res/drawable-nodpi/tv_banner.png"
else
    ffmpeg -y -v error \
        -f lavfi -i "color=c=#080e1f:s=320x180:d=1" \
        -i "$source_dir/../../frontend/static/android-chrome-192x192.png" \
        -filter_complex "[1:v]scale=116:116[ic];[0:v][ic]overlay=(W-w)/2:(H-h)/2,drawbox=x=6:y=6:w=308:h=168:color=0x38bdf8@0.35:t=2" \
        -frames:v 1 "$scratch/res/drawable-nodpi/tv_banner.png"
fi

"$tool/aapt2" compile --dir "$scratch/res" -o "$scratch/resources.zip"
"$tool/aapt2" link -I "$android_jar" \
    --manifest "$source_dir/src/main/AndroidManifest.xml" \
    -A "$source_dir/src/main/assets" \
    -o "$scratch/unsigned.apk" "$scratch/resources.zip"
javac --release 11 -cp "$android_jar" -d "$scratch/classes" \
    "$source_dir/src/main/java/com/github/ridhgrgdev/songarr/tv/TvPlayerActivity.java"
jar cf "$scratch/classes.jar" -C "$scratch/classes" .
"$tool/d8" --min-api 24 --lib "$android_jar" --output "$scratch/dex" "$scratch/classes.jar"
jar --update --file "$scratch/unsigned.apk" -C "$scratch/dex" classes.dex
"$tool/zipalign" -f 4 "$scratch/unsigned.apk" "$scratch/aligned.apk"

keystore="$output_dir/songarr-firetv-debug.keystore"
if [ ! -f "$keystore" ]; then
    keytool -genkeypair -keystore "$keystore" -storepass android -keypass android -alias androiddebugkey \
        -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Android Debug,O=SongArr,C=US'
fi
"$tool/apksigner" sign --ks "$keystore" --ks-pass pass:android --out "$output_dir/SongArr-FireTV-debug.apk" "$scratch/aligned.apk"
"$tool/apksigner" verify "$output_dir/SongArr-FireTV-debug.apk"
printf '%s\n' "$output_dir/SongArr-FireTV-debug.apk"
