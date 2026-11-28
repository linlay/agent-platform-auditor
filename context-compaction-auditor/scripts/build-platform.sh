#!/bin/sh
set -eu

project_dir=$(pwd -P)
platform_source=${PLATFORM_SOURCE:-../../agent-platform}
platform_source=$(cd "$platform_source" && pwd -P)
mkdir -p "$project_dir/bin/platform-go-cache"
output=$(mktemp "$project_dir/bin/.agent-platform.XXXXXX")
trap 'rm -f "$output"' EXIT HUP INT TERM

(
  cd "$platform_source"
  : "${GOCACHE:=$project_dir/bin/platform-go-cache}"
  export GOCACHE
  go build -buildvcs=true -mod=readonly -o "$output" ./cmd/agent-platform
)
chmod 700 "$output"
mv -f "$output" "$project_dir/bin/agent-platform"
