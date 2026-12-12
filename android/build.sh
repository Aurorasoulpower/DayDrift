#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C TZ=UTC

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
project=$PWD
sdk="$project/../_local/android-sdk"
signing="$project/../_local/daydrift-android-signing"
input=web/index.html
unsigned=false
while (( $# )); do
    case "$1" in
        --legacy) input=../index.html ;;
        --unsigned) unsigned=true ;;
        *) echo "Usage: $0 [--legacy] [--unsigned]" >&2; exit 2 ;;
    esac
    shift
done
[[ -s "$input" ]] || { echo "Missing HTML: $input" >&2; exit 1; }

platform=
# Prefer the base platform, with support for Google's extracted extension SDK.
for candidate in "$sdk/platforms/android-35" "$sdk/android-35" \
        "$sdk"/platforms/android-35-ext* "$sdk"/android-35-ext*; do
    if [[ -f "$candidate/android.jar" ]]; then
        platform=$candidate
        break
    fi
done
build_tools=
for candidate in "$sdk/build-tools/35.0.0" "$sdk/android-15" "$sdk"/build-tools/35.*; do
    if [[ -x "$candidate/aapt2" && -x "$candidate/d8" && -x "$candidate/zipalign" \
            && -x "$candidate/apksigner" ]]; then
        build_tools=$candidate
        break
    fi
done
[[ -n "$platform" && -n "$build_tools" ]] || {
    echo "Expected SDK API 35 and Build Tools 35 in $sdk" >&2
    exit 1
}
if [[ -n ${JAVA_HOME:-} ]]; then
    export PATH="$JAVA_HOME/bin:$PATH"
fi

mkdir -p build
work=$(mktemp -d "$project/build/.build.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/assets" "$work/classes" "$work/dex"
cp -- "$input" "$work/assets/index.html"
touch -t 200901010000.00 "$work/assets/index.html"
main="$project/app/src/main"
aapt2="$build_tools/aapt2"

"$aapt2" compile --dir "$main/res" -o "$work/resources.zip"
"$aapt2" link -I "$platform/android.jar" --manifest "$main/AndroidManifest.xml" \
    -A "$work/assets" --java "$work" -o "$work/resources.apk" "$work/resources.zip"
mapfile -d '' sources < <(find "$main/java" "$work/com" -name '*.java' -print0 | sort -z)
javac --release 8 -encoding UTF-8 -classpath "$platform/android.jar" \
    -d "$work/classes" "${sources[@]}"
mapfile -d '' classes < <(find "$work/classes" -name '*.class' -print0 | sort -z)
"$build_tools/d8" --release --min-api 26 --lib "$platform/android.jar" \
    --output "$work/dex" "${classes[@]}"
touch -t 200901010000.00 "$work/dex/classes.dex"
(
    cd "$work/dex"
    zip -q -X "$work/resources.apk" classes.dex
)
"$build_tools/zipalign" -f 4 "$work/resources.apk" "$work/daydrift-unsigned.apk"
"$build_tools/zipalign" -c 4 "$work/daydrift-unsigned.apk"
cmp "$work/assets/index.html" <(unzip -p "$work/daydrift-unsigned.apk" assets/index.html)
unzip -tq "$work/daydrift-unsigned.apk"
"$aapt2" dump badging "$work/daydrift-unsigned.apk" | sed -n \
    '/^package:/p; /^sdkVersion:/p; /^targetSdkVersion:/p; /^launchable-activity:/p'
permissions=$("$aapt2" dump permissions "$work/daydrift-unsigned.apk")
if [[ "$permissions" == *uses-permission* ]]; then
    echo "$permissions" >&2
    exit 1
fi
if "$unsigned"; then
    mv -f -- "$work/daydrift-unsigned.apk" build/daydrift-unsigned.apk
    echo "Unsigned verification artifact: $project/build/daydrift-unsigned.apk"
    exit 0
fi

umask 077
key="$signing/daydrift-test.p12"
pass="$signing/store-password"
if [[ ! -s "$key" || ! -s "$pass" ]]; then
    [[ -w "$project/../_local" ]] || {
        echo "Signing requires write access to $project/../_local on first build." >&2
        exit 1
    }
    (
        flock -x 9
        if [[ ! -e "$signing" ]]; then
            key_work=$(mktemp -d "$project/../_local/.daydrift-key.XXXXXXXX")
            trap 'rm -rf -- "$key_work"' EXIT
            openssl rand -hex 32 > "$key_work/store-password"
            keytool -genkeypair -storetype PKCS12 -keystore "$key_work/daydrift-test.p12" \
                -storepass:file "$key_work/store-password" -alias daydrift-test \
                -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Daydrift Internal Test"
            mv -T -- "$key_work" "$signing"
        fi
    ) 9>"$project/../_local/.daydrift-signing.lock"
fi
[[ -s "$key" && -s "$pass" ]] || { echo "Incomplete signing pair in $signing" >&2; exit 1; }
"$build_tools/apksigner" sign --ks "$key" --ks-type PKCS12 --ks-key-alias daydrift-test \
    --ks-pass "file:$pass" --v1-signing-enabled false --v2-signing-enabled true \
    --v3-signing-enabled true --v4-signing-enabled false \
    --out "$work/daydrift.apk" "$work/daydrift-unsigned.apk"
"$build_tools/zipalign" -c 4 "$work/daydrift.apk"
"$build_tools/apksigner" verify --verbose --print-certs "$work/daydrift.apk"
mv -f -- "$work/daydrift-unsigned.apk" build/daydrift-unsigned.apk
mv -f -- "$work/daydrift.apk" build/daydrift.apk
echo "Internal APK: $project/build/daydrift.apk"
