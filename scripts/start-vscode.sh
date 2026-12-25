#!/usr/bin/env bash
set -euo pipefail

# Starts a separate VS Code instance with the RAgents extension from apps/vscode against a running server.
# Usage: scripts/start-vscode.sh [<profile>|<path to ragents.config.<profile>.ts>|<url>]   (default: core); a profile also starts the server if it is not running.

root="$(cd "$(dirname "$0")/.." && pwd)"
target="${1:-core}"

profile=""
case "$target" in
    http://*|https://*) url="$target"; connection_name="$target" ;;
    */*|*.ts) config_file="$(cd "$(dirname "$target")" && pwd)/$(basename "$target")"; profile="$config_file"; connection_name="$(basename "$config_file" .ts)"; connection_name="${connection_name#ragents.config.}" ;;
    *) profile="$target"; connection_name="$target"; config_file="$root/ragents.config.$target.ts" ;;
esac
if [ -n "$profile" ]; then
    if [ ! -f "$config_file" ]; then
        echo "Configuration missing: $config_file" >&2
        exit 1
    fi
    port="$(cd "$root/apps/server" && node --import tsx --input-type=module -e '
import "./src/host-resolution.ts";
import { pathToFileURL } from "node:url";
import { launchValue } from "./src/configuration-variables.ts";
const { config } = await import(pathToFileURL(process.argv[1]).href);
console.log(Number(launchValue("PORT") || config.host.PORT));
' "$config_file")"
    url="http://localhost:$port"
fi

code_binary="${VSCODE_EXECUTABLE:-/Applications/Visual Studio Code.app/Contents/MacOS/Code}"
if [ ! -x "$code_binary" ]; then
    echo "VS Code not found: $code_binary (set VSCODE_EXECUTABLE)" >&2
    exit 1
fi

# Own user folder so that layout and sign-in of the test instance are kept; short because VS Code creates a Unix socket in it.
user_dir="${RAGENTS_VSCODE_USER_DIR:-${RAGENTS_HOME:-$HOME/.local/share/ragents}/vscode}"
mkdir -p "$user_dir/User" "$user_dir/extensions"

# Server and instance must not inherit variables of the surrounding VS Code (task terminal, extension host), otherwise they attach to the caller.
inherited=()
while IFS= read -r name; do inherited+=("-u" "$name"); done < <(env | sed -n -e 's/^\(VSCODE_[A-Z_]*\)=.*/\1/p' -e 's/^\(ELECTRON_[A-Z_]*\)=.*/\1/p')

# Starts a process in its own session and as a non-session leader: it cannot grab a terminal and survives the end of the caller (such as the VS Code task).
detached() {
    local log="$1"
    shift
    perl -MPOSIX -e 'POSIX::setsid() != -1 or die "setsid: $!"; my $pid = fork(); defined $pid or die "fork: $!"; exit 0 if $pid; exec @ARGV or die "exec: $!"' -- \
        env "${inherited[@]}" "$@" > "$log" 2>&1 < /dev/null
}

server_log="$user_dir/server.log"
if curl -fsS -m 2 "$url/health" > /dev/null 2>&1; then
    echo "== Server running at $url"
elif [ -n "$profile" ]; then
    echo "== Starting server $profile (log: $server_log)"
    detached "$server_log" bash "$root/scripts/start.sh" "$profile"
    for _ in $(seq 1 240); do
        curl -fsS -m 2 "$url/health" > /dev/null 2>&1 && break
        sleep 0.5
    done
    if ! curl -fsS -m 2 "$url/health" > /dev/null 2>&1; then
        echo "The server at $url does not respond after two minutes; end of $server_log:" >&2
        tail -20 "$server_log" >&2
        exit 1
    fi
    echo "== Server ready at $url"
else
    echo "Note: no server responds at $url; the extension connects as soon as it runs." >&2
fi

# A running test instance is replaced so that script and task always show the fresh build and the new server address.
if pgrep -f -- "--user-data-dir=$user_dir" > /dev/null; then
    echo "== Stopping the running test instance"
    pkill -f -- "--user-data-dir=$user_dir" || true
    for _ in $(seq 1 20); do
        pgrep -f -- "--user-data-dir=$user_dir" > /dev/null || break
        sleep 0.5
    done
    if pgrep -f -- "--user-data-dir=$user_dir" > /dev/null; then pkill -9 -f -- "--user-data-dir=$user_dir" || true; sleep 1; fi
fi

echo "== Building extension"
(cd "$root" && pnpm --filter ragents-vscode build)

settings="$user_dir/User/settings.json" url="$url" name="$connection_name" node --input-type=module -e '
import { readFileSync, writeFileSync } from "node:fs";
const file = process.env.settings;
let current = {};
try { current = JSON.parse(readFileSync(file, "utf8")); } catch {}
const next = {
    "workbench.startupEditor": "none",
    "security.workspace.trust.enabled": false,
    "update.mode": "none",
    "telemetry.telemetryLevel": "off",
    "extensions.autoUpdate": false,
    ...current,
    "ragents.connections": [{ name: process.env.name, url: process.env.url }],
};
writeFileSync(file, JSON.stringify(next, null, 2) + "\n");
'

echo "== VS Code test instance against $url (user folder: $user_dir)"
echo "   Open the RAgents icon in the activity bar; the RAgents panel is in the secondary side bar."
detached "$user_dir/start.log" "$code_binary" \
    --extensionDevelopmentPath="$root/apps/vscode" \
    --user-data-dir="$user_dir" \
    --extensions-dir="$user_dir/extensions" \
    --disable-workspace-trust --skip-welcome --skip-release-notes \
    "$root"
echo "   Output of the instance: $user_dir/start.log"
