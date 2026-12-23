#!/usr/bin/env bash
# Compiles libdivecomputer to WebAssembly with the Emscripten version pinned in
# .emscripten-version, which is installed into .emsdk on the first run.
#
# The sources are compiled directly, because the autotools build fails on the
# POSIX serial driver.
set -euo pipefail
cd "$(dirname "$0")/.."

emscripten_version=$(<.emscripten-version)
source_dir=libdivecomputer
build_dir=build
output_dir=src/wasm

if [[ ! -f $source_dir/configure.ac ]]; then
  git submodule update --init "$source_dir"
fi

# The marker is written last, so an interrupted installation is started again.
if [[ $(cat .emsdk/installed-version 2>/dev/null) != "$emscripten_version" ]]; then
  rm -rf .emsdk
  git -c advice.detachedHead=false clone --quiet --depth 1 \
    --branch "$emscripten_version" https://github.com/emscripten-core/emsdk .emsdk
  .emsdk/emsdk install "$emscripten_version"
  .emsdk/emsdk activate "$emscripten_version"
  echo "$emscripten_version" >.emsdk/installed-version
fi
emcc=.emsdk/upstream/emscripten/emcc

rm -rf "$build_dir"
mkdir -p "$build_dir/include/libdivecomputer" "$build_dir/objects"

# The version headers that configure and make would generate.
version_part() {
  sed -n "s/^m4_define(\[dc_version_$1\],\[\(.*\)\])$/\1/p" "$source_dir/configure.ac"
}
major=$(version_part major)
minor=$(version_part minor)
micro=$(version_part micro)
suffix=$(version_part suffix)
sed -e "s/@DC_VERSION@/$major.$minor.$micro${suffix:+-$suffix}/" \
  -e "s/@DC_VERSION_MAJOR@/$major/" \
  -e "s/@DC_VERSION_MINOR@/$minor/" \
  -e "s/@DC_VERSION_MICRO@/$micro/" \
  "$source_dir/include/libdivecomputer/version.h.in" \
  >"$build_dir/include/libdivecomputer/version.h"
echo "#define DC_VERSION_REVISION \"$(git -C "$source_dir" rev-parse HEAD)\"" \
  >"$build_dir/include/revision.h"

compile_flags=(
  -Os
  -DHAVE_CONFIG_H
  ${suffix:+-DHAVE_VERSION_SUFFIX}
  -Iwasm
  "-I$build_dir/include"
  "-I$source_dir/include"
)
# Emscripten's limits.h also defines PAGESIZE, so some files warn about redefining
# it. That is harmless as long as libdivecomputer's own definition comes last.
find "$source_dir/src" -name '*.c' ! -name 'serial_posix.c' ! -name 'serial_win32.c' \
  -exec basename {} .c \; |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I{} \
    "$emcc" "${compile_flags[@]}" -c "$source_dir/src/{}.c" -o "$build_dir/objects/{}.o"

exported_functions=(
  _dc_descriptor_iterator_new
  _dc_iterator_next
  _dc_descriptor_get_vendor
  _dc_descriptor_get_product
  _dc_descriptor_get_transports
)
runtime_methods=(
  UTF8ToString
  getValue
  stackAlloc
)
join_with_commas() {
  local IFS=,
  echo "$*"
}

# The .wasm file stays separate from the JavaScript (ADR 0003). The types of the
# exports are in src/wasm/libdivecomputer.d.ts.
"$emcc" "$build_dir"/objects/*.o -Os \
  -sSTRICT \
  -sMODULARIZE \
  -sEXPORT_ES6 \
  -sENVIRONMENT=web \
  -sSINGLE_FILE=0 \
  -sEXPORTED_FUNCTIONS="$(join_with_commas "${exported_functions[@]}")" \
  -sEXPORTED_RUNTIME_METHODS="$(join_with_commas "${runtime_methods[@]}")" \
  -o "$output_dir/libdivecomputer.js"
