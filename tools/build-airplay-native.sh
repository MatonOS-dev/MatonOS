#!/usr/bin/env bash
# Cross-build Shairport Sync and its small runtime dependencies for Android x86_64.
set -Eeuo pipefail

die() { echo "ERROR: $*" >&2; exit 1; }
info() { echo "==> $*"; }

DEVICE_DIR=$(dirname "$(dirname "$(readlink -f "$0")")")
TOOLS_DIR=$DEVICE_DIR/tools
. "$TOOLS_DIR/local-env.sh"
NDK=${ANDROID_NDK:-}
API=37
JOBS=${MATON_BUILD_JOBS:-$(nproc)}
OUT=${MATON_AIRPLAY_BUILD:-$MATON_ROOT/out/airplay-native}
APP_DIR=$DEVICE_DIR/audio/airplay-receiver
STAGE=$APP_DIR/app/src/main/jniLibs/x86_64
SRC=$OUT/src
DEST=$OUT/dest

[[ $JOBS =~ ^[1-9][0-9]*$ ]] || die "MATON_BUILD_JOBS must be a positive integer"
[[ -n $NDK ]] || die "set ANDROID_NDK in matonos.local.env"
TOOLCHAIN=$NDK/toolchains/llvm/prebuilt/linux-x86_64
CC=$TOOLCHAIN/bin/x86_64-linux-android$API-clang
CXX=$TOOLCHAIN/bin/x86_64-linux-android$API-clang++
AR=$TOOLCHAIN/bin/llvm-ar
RANLIB=$TOOLCHAIN/bin/llvm-ranlib
STRIP=$TOOLCHAIN/bin/llvm-strip
CMAKE=${MATON_CMAKE:-$MATON_AOSP_ROOT/prebuilts/cmake/linux-x86/bin/cmake}
[[ -x $CC ]] || die "Android NDK API $API toolchain missing: $CC"
[[ -x $CMAKE ]] || die "CMake missing: $CMAKE"
for tool in git make curl sha256sum tar autoreconf autopoint pkg-config; do
  command -v "$tool" >/dev/null || die "missing host tool: $tool"
done

MBEDTLS_TAG=mbedtls-3.6.8
MBEDTLS_COMMIT=82e69999f91126589a28b70dd75b69fbcabe2711
POPT_TAG=popt-1.19-release
POPT_COMMIT=916e61045d268f7e37ade5ec047eb77e8299e6ad
LIBCONFIG_TAG=v1.7.3
LIBCONFIG_COMMIT=525922a6b49ca19235cdf307376e7c9c539d1b93
SHAIRPORT_TAG=4.3.7
SHAIRPORT_COMMIT=0b1c4391ffd398e7b145eb4b98416261380adeea

inputs_hash=$({
  sha256sum "$0" "$APP_DIR"/patches/*.patch "$APP_DIR"/native/*.c "$APP_DIR"/native/*.h
  printf '%s\n' "$NDK $API $MBEDTLS_TAG $MBEDTLS_COMMIT $POPT_TAG $POPT_COMMIT $LIBCONFIG_TAG $LIBCONFIG_COMMIT $SHAIRPORT_TAG $SHAIRPORT_COMMIT"
} | sha256sum | cut -d' ' -f1)
if [[ -f $OUT/.inputs && $(<"$OUT/.inputs") == "$inputs_hash" &&
      -x $STAGE/libshairport.so && -s $STAGE/libconfig.so ]]; then
  info "AirPlay native inputs unchanged; keeping $STAGE"
  exit 0
fi

mkdir -p "$SRC" "$DEST"

fetch_git() {
  local name=$1 url=$2 commit=$3 dir=$SRC/$1
  if [[ ! -d $dir/.git ]]; then git clone --filter=blob:none --no-checkout "$url" "$dir"; fi
  git -C "$dir" remote set-url origin "$url"
  git -C "$dir" fetch --depth=1 origin "$commit"
  git -C "$dir" checkout --detach FETCH_HEAD
  git -C "$dir" reset --hard "$commit"
  git -C "$dir" clean -fdx
  [[ $(git -C "$dir" rev-parse HEAD) == "$commit" ]] || die "$name source revision mismatch"
}

fetch_git mbedtls https://github.com/Mbed-TLS/mbedtls.git "$MBEDTLS_COMMIT"
git -C "$SRC/mbedtls" submodule sync --recursive
git -C "$SRC/mbedtls" submodule update --init --recursive --depth=1
fetch_git popt https://github.com/rpm-software-management/popt.git "$POPT_COMMIT"
fetch_git libconfig https://github.com/hyperrealm/libconfig.git "$LIBCONFIG_COMMIT"
fetch_git shairport-sync https://github.com/mikebrady/shairport-sync.git "$SHAIRPORT_COMMIT"

for patch in "$APP_DIR"/patches/*.patch; do
  if git -C "$SRC/shairport-sync" apply --check "$patch" 2>/dev/null; then
    git -C "$SRC/shairport-sync" apply "$patch"
  elif ! git -C "$SRC/shairport-sync" apply --reverse --check "$patch" 2>/dev/null; then
    die "AirPlay patch does not apply cleanly: $patch"
  fi
done

PREFIX=$OUT/sysroot
mkdir -p "$PREFIX"
export CC CXX AR RANLIB STRIP
export CFLAGS="-O2 -fPIC -march=x86-64-v2"
export CXXFLAGS="$CFLAGS"
export LDFLAGS="-Wl,-z,relro -Wl,-z,now"

info "Building static mbedTLS $MBEDTLS_TAG"
"$CMAKE" -S "$SRC/mbedtls" -B "$OUT/mbedtls-build" \
  -DCMAKE_SYSTEM_NAME=Android -DCMAKE_ANDROID_NDK="$NDK" \
  -DCMAKE_ANDROID_ARCH_ABI=x86_64 -DCMAKE_ANDROID_API="$API" \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$PREFIX" \
  -DENABLE_PROGRAMS=OFF -DENABLE_TESTING=OFF \
  -DUSE_SHARED_MBEDTLS_LIBRARY=OFF -DUSE_STATIC_MBEDTLS_LIBRARY=ON \
  -DMBEDTLS_FATAL_WARNINGS=OFF
"$CMAKE" --build "$OUT/mbedtls-build" --parallel "$JOBS"
"$CMAKE" --install "$OUT/mbedtls-build"

info "Building static popt $POPT_TAG"
mkdir -p "$OUT/popt-build"
autoreconf -fi "$SRC/popt"
(
  cd "$OUT/popt-build"
  "$SRC/popt/configure" --host=x86_64-linux-android --prefix="$PREFIX" \
    --disable-shared --enable-static
)
make -C "$OUT/popt-build" -j"$JOBS"
make -C "$OUT/popt-build" install

info "Building shared libconfig $LIBCONFIG_TAG"
mkdir -p "$OUT/libconfig-build"
autoreconf -fi "$SRC/libconfig"
(
  cd "$OUT/libconfig-build"
  LDFLAGS="$LDFLAGS -Wl,-soname,libconfig.so" \
    "$SRC/libconfig/configure" --host=x86_64-linux-android --prefix="$PREFIX" \
      --enable-shared --disable-static --disable-examples --disable-tests \
      --disable-doc --disable-cxx
)
make -C "$OUT/libconfig-build" -j"$JOBS"
make -C "$OUT/libconfig-build" install

export CPPFLAGS="-I$PREFIX/include"
export CFLAGS="$CFLAGS -I$PREFIX/include"
export LDFLAGS="$LDFLAGS -L$PREFIX/lib"
export LIBS="-L$PREFIX/lib -lpopt -lconfig -lmbedtls -lmbedx509 -lmbedcrypto"
export PKG_CONFIG_LIBDIR="$PREFIX/lib/pkgconfig"
export PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig"

info "Building Shairport Sync $SHAIRPORT_TAG (AirPlay 1, stdout, mbedTLS)"
mkdir -p "$OUT/shairport-build"
autoreconf -fi "$SRC/shairport-sync"
cancel_header=$APP_DIR/native/android-pthread-cancel.h
cancel_source=$APP_DIR/native/android-pthread-cancel.c
cancel_object=$OUT/android-pthread-cancel.o
"$CC" -O2 -fPIC -std=gnu11 -c "$cancel_source" -o "$cancel_object"
cancel_wrap_flags="-Wl,--wrap=pthread_create -Wl,--wrap=read -Wl,--wrap=recv -Wl,--wrap=recvfrom -Wl,--wrap=select -Wl,--wrap=poll -Wl,--wrap=accept -Wl,--wrap=accept4 -Wl,--wrap=nanosleep -Wl,--wrap=usleep -Wl,--wrap=pthread_cond_wait -Wl,--wrap=pthread_cond_timedwait"
(
  cd "$OUT/shairport-build"
  "$SRC/shairport-sync/configure" --host=x86_64-linux-android \
    --prefix=/ --with-stdout --with-ssl=mbedtls --with-pkg-config=no \
    --without-avahi --without-tinysvcmdns --without-metadata \
    --without-alsa --without-pa --without-pw --without-soxr \
    --without-dbus-interface --without-mqtt-client --without-libdaemon
)
make -C "$OUT/shairport-build" -j"$JOBS" \
  CPPFLAGS="$CPPFLAGS -include $cancel_header" \
  LDFLAGS="$LDFLAGS -static-libstdc++ $cancel_object $cancel_wrap_flags"

binary=$OUT/shairport-build/shairport-sync
config_library=$PREFIX/lib/libconfig.so
[[ -x $binary ]] || die "Shairport Sync executable was not built: $binary"
[[ -s $config_library ]] || die "shared libconfig output missing: $config_library"
mkdir -p "$OUT/stage/x86_64"
cp "$binary" "$OUT/stage/x86_64/libshairport.so"
cp "$config_library" "$OUT/stage/x86_64/libconfig.so"
"$STRIP" --strip-unneeded "$OUT/stage/x86_64/libshairport.so" "$OUT/stage/x86_64/libconfig.so"
chmod 0755 "$OUT/stage/x86_64/libshairport.so" "$OUT/stage/x86_64/libconfig.so"
elf_header=$("$TOOLCHAIN/bin/llvm-readelf" -h "$OUT/stage/x86_64/libshairport.so")
[[ $elf_header =~ Machine:.*X86-64 ]] || die "Shairport output is not x86_64"
[[ $elf_header =~ Type:.*DYN ]] || die "Shairport output is not PIE"

mkdir -p "$STAGE"
cp "$OUT/stage/x86_64/libshairport.so" "$STAGE/libshairport.so"
cp "$OUT/stage/x86_64/libconfig.so" "$STAGE/libconfig.so"
printf '%s\n' "$inputs_hash" > "$OUT/.inputs"
info "Staged x86_64 AirPlay native libraries in $STAGE"
