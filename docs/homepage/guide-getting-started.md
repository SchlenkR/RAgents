# Get started

Install RAgents, start a profile, and create your first run.

## Install a standalone release

[GitHub Releases](https://github.com/SchlenkR/RAgents/releases) provides standalone archives for
Windows, macOS, and Linux, each for x64 and ARM64. They include Node.js, npm, the host's installed
dependencies, the finished web interface, plugins, and platform tools. No existing Node.js, npm,
pnpm, or source checkout is needed. Linux builds target glibc systems, not Alpine/musl.

### Install for you or for all users

An installer script installs the archive for this machine. You choose the scope: the current user
(the default) or all users of the machine.

| Scope        | macOS and Linux                                | Windows                                                   |
| ------------ | ---------------------------------------------- | --------------------------------------------------------- |
| Current user | `~/.local`, no administrator access            | `%LOCALAPPDATA%\Programs\RAgents`, user `PATH`            |
| All users    | `/usr/local`, sudo only if it is not writable  | `%ProgramFiles%\RAgents`, machine `PATH`, administrator   |

The versions go to `lib/ragents` (Windows: `versions`) below that folder, the command to `bin`.
On macOS or Linux, for the current user:

```sh
curl -fsSL https://github.com/SchlenkR/RAgents/releases/latest/download/install.sh | sh
```

For all users:

```sh
curl -fsSL https://github.com/SchlenkR/RAgents/releases/latest/download/install.sh | sh -s -- --global
```

The shell installer does not edit your startup files. `~/.local/bin` is often not on the `PATH`,
on macOS by default; the installer then prints the line to add for your shell, for zsh this line
in `~/.zshrc`:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

Open a new terminal afterwards, or run the command by its full path. `/usr/local/bin` is on the
default `PATH` of macOS and common Linux distributions.

On Windows, in PowerShell, for the current user:

```powershell
& ([scriptblock]::Create((irm https://github.com/SchlenkR/RAgents/releases/latest/download/install.ps1)))
```

For all users, in a PowerShell started with "Run as administrator":

```powershell
& ([scriptblock]::Create((irm https://github.com/SchlenkR/RAgents/releases/latest/download/install.ps1))) -Global
```

The Windows installer adds its `bin` folder to the user or machine `PATH`; open a new terminal
afterwards. Without an elevated PowerShell, `-Global` stops with a message instead of installing
for the current user. Use this script block form rather than `irm ... | iex`: only it passes
parameters to the script.

Further options follow `sh -s --` in the shell and the closing parenthesis in PowerShell:

- `--version 0.1.21` or `-Version 0.1.21` installs that release instead of the latest.
- `--prefix /absolute/folder` or `-Prefix C:\Apps\RAgents` installs into another folder. The scope
  still decides about administrator access and, on Windows, which `PATH` changes.
- `-NoPathUpdate` leaves the Windows `PATH` unchanged.
- `--help` or `-Help` lists all options.

Both installers verify the archive against the release's `SHA256SUMS`, check that the command
starts, and prepare the installation completely before they switch the active version, so a
running host never writes into the installation folder. They refuse to replace a `ragents` command
they did not create, for example one from npm. If another `ragents` command comes first on your
`PATH`, or the other scope still holds an installation, the installer warns and prints the command
that removes it; it never removes another installation itself. `ragents --version` shows the
active version.

Alternatively, unpack the matching archive yourself and run `bin/ragents` or `bin/ragents.cmd`
from it. Its first command then writes links into that folder, so the folder must be writable.

### Update and uninstall

Run the install command of your scope again to update. The new release is installed next to the
previous ones, which remain installed; the command switches only after the new version has
passed its checks. To switch back, pass the older version with `--version` or `-Version`. Stop
running hosts before switching versions and restart them afterwards.

To uninstall, add `--uninstall` or `-Uninstall` to the command of your scope, for example:

```sh
curl -fsSL https://github.com/SchlenkR/RAgents/releases/latest/download/install.sh | sh -s -- --uninstall
```

```powershell
& ([scriptblock]::Create((irm https://github.com/SchlenkR/RAgents/releases/latest/download/install.ps1))) -Uninstall
```

This removes the command and every installed version, on Windows also the `PATH` entry. A `PATH`
line you added to a startup file stays. Settings and runs stay in each user's data directory,
`~/.local/share/ragents` or `%LOCALAPPDATA%\ragents`; delete it to remove them as well.

### First start

The included profiles declare OpenRouter in `host.MODEL_PROVIDERS` and read its key through
`apiKey: env("OPENROUTER_API_KEY")`; no `.env` file is loaded. Set it in the shell that starts RAgents or in its startup file, then
start the `core` profile:

```sh
export OPENROUTER_API_KEY=<your-key>
ragents start core
```

In PowerShell, set it with `$env:OPENROUTER_API_KEY = "<your-key>"`. The start provisions the
profile's tools into the user's data directory, for example `~/.local/share/ragents/core`, and
then serves the interface at `http://localhost:4710`. Without the variable, it stops before the
server starts:

```text
MODEL_PROVIDERS[0].apiKey refers with env("OPENROUTER_API_KEY") to an environment variable that is not set in this shell
Provisioning ended with code 1
```

The C# and F# diagnostics of `core` (`ragents.lsp-roslyn` and `ragents.lsp-fsharp`) need the
.NET 10 SDK with `dotnet` on the `PATH`. Without it, the start stops after provisioning:

```text
ragents.lsp-fsharp: missing: dotnet is missing on this machine; install the .NET SDK from https://dotnet.microsoft.com/download and make sure dotnet is on the PATH
ragents.lsp-roslyn: missing: dotnet is missing on this machine; install the .NET SDK from https://dotnet.microsoft.com/download and make sure dotnet is on the PATH
Provisioning ended with code 1
```

Install the SDK and start again, or start an own profile without these two plugins, see
[Custom profiles and plugins](guide-distributed.html#custom-profiles-and-plugins). The
archive includes no model credentials, Chromium, language servers, or development SDKs.
Provisioning fetches Chromium and the language servers; on Linux it installs Chromium's system
libraries with sudo. These requirements are the same for the npm package. `ragents --help` lists
the other commands, and [Configure model access and start](#configure-model-access-and-start)
describes the model settings.

The process sandbox has platform prerequisites too: Linux needs `bubblewrap`, `socat`, and
working user namespaces; the standalone starter exposes its bundled ripgrep automatically.
Windows servers support unrestricted administrator runs; restricted server execution requires
macOS or Linux.
See [Server process sandbox](https://github.com/SchlenkR/RAgents/blob/main/docs/operations.md#server-process-sandbox)
for setup and configuration.

## Install from npm

With Node.js 22.19 or newer, install the command globally:

```sh
npm install -g @schlenkr/ragents
ragents start core
```

Or run it through npx without a global installation:

```sh
npx --yes @schlenkr/ragents start core
```

The first start is the same as for a standalone release, see [First start](#first-start):
`OPENROUTER_API_KEY` must be set, and the C# and F# diagnostics of `core` need the .NET 10 SDK.
Then open `http://localhost:4710`. Other subcommands work the same way, for example
`npx --yes @schlenkr/ragents connect <server-url>`.

For a server used over JSON-RPC or from the command line, run
`npm install -g @schlenkr/ragents-headless` and then `ragents start core`.
Install only one package globally. Both provide `ragents` and use the same profiles
and platform tools. Choose `@schlenkr/ragents` for the browser, VS Code, `ragents connect`,
React views or building a plugin with a web half.

## Install from the repository

The application is built from the repository with Node.js and pnpm. Run these commands from
the repository root:

```sh
pnpm install
pnpm build:agent
pnpm provision core
```

The second command generates type declarations for the agent runtime and is required after a
fresh clone. The third downloads the tools required by the profile's plugins, such as language
servers and the browser, to `<data-directory>/tools/<plugin-id>/`. For each plugin it reports
`ready`, `installed`, or `missing: <reason>`; a missing prerequisite explains what must be done
manually, such as installing `dotnet`. Running it again downloads nothing unnecessarily. The
`core` profile contains the neutral workspace with chat, agents, TypeScript functions, and
mini-apps. Its settings are in `ragents.config.core.ts`. A profile selects plugins, models, and
configuration; it is not a single agent task. `showcase` (`ragents.config.showcase.ts`) is the
same profile plus the included examples. `pnpm provision showcase` installs its tools in its
own data directory.

## Configure model access and start

All ordinary providers and models belong in `host.MODEL_PROVIDERS` in the profile file. The host
has no built-in model catalog and never fetches model metadata. Each provider declares an `id`,
`apiKey: env("NAME")`, its `models`, and its transport settings: an optional `sdk` (`mistral` or
`openai-compatible`), `baseUrl` (up to `/v1`; `mistral` has a default), and optional `compat`.
Without `sdk`, requests use the OpenRouter shape, including reasoning and optional
`compat.openRouterRouting.zdr`. The id `openrouter` is an ordinary configured provider id;
`alias` and `relay` are reserved.

For example, a direct model configuration is:

```typescript
host: {
  MODEL_PROVIDERS: [
    { id: "local", sdk: "openai-compatible", baseUrl: "http://localhost:8000/v1",
      apiKey: env("LOCAL_MODEL_KEY"),
      models: [{ id: "example-model", contextWindow: 131_072, maxTokens: 16_384,
        reasoning: true, input: ["text"], thinkingLevelMap: { xhigh: "xhigh" } }] },
  ],
  TITLE_MODEL: "example-model",
},
"ragents.product": {
  AGENT_PROVIDER: "local",
  DEFAULT_AGENT: "assistant",
  AGENTS: {
    assistant: { prompt: "Answer the user.", tools: null, capabilities: "*", model: "example-model" },
  },
},
```

`AGENT_PROVIDER` selects a configured provider. Each agent's `model` and the `AGENT_MODELS` list then
name model ids from that provider. Without `AGENT_MODELS`, all its configured models are offered;
with it, only the listed models are offered. The default agent provider is `openrouter`.
Each agent uses its own model and catalog limits for compaction. To enable automatic run titles
by default, set `host.TITLE_MODEL` to a unique configured model id or alias that accepts text and
supports reasoning off. Leave the key out to start with automatic titles disabled.

To add a model, add one entry to the provider's `models` in this file. Look up its id, usable
context window, maximum output, supported inputs, reasoning levels, and prices on the provider's
model page or models API, then copy the values by hand. Set `contextWindow`, `maxTokens`,
`reasoning`, `input` (including `text`), and optionally `thinkingLevelMap`, `reasoningReplay`, and
`cost`. `thinkingLevelMap` maps supported levels to wire values; `null` removes a level. `xhigh`
and `max` are available only when declared. Keep the usable context limit within the endpoints
that the profile can reach. `cost` is USD per million tokens, for example
`{ input: 1.4, cacheRead: 0.14, output: 4.4 }`; without it, cost is 0. For a local server with a
prompt prefix cache, `warmPromptCache: true` sends each declared agent's first chat request with
one output token at start, so the first real chat reads its instructions and tool schemas from the
cache; it is off by default and costs one prompt computation per agent at every start. Update
`AGENT_MODELS` when it restricts the selection. Restart after changing the profile. The configuration contract and
transport-specific options are in `docs/spec/profiles.md`.

Provide each key in the shell or service environment named by its provider's `env(...)` reference.
The included `core`, `showcase`, and `developer` profiles declare their own OpenRouter models and
use `apiKey: env("OPENROUTER_API_KEY")`. That environment variable remains valid; the former
`ragents.product.OPENROUTER_API_KEY` profile key must be removed when upgrading. Move the key
reference into the provider entry and explicitly declare every model that the profile uses.
Startup rejects missing referenced variables; no `.env` file is loaded. A profile remains exactly
one file, including all model definitions.

Aliases are optional. `host.MODEL_ALIASES` lists `alias`, `model` as `provider/model`, an optional
default `thinking` level, optional `thinkingLevels` mapping offered levels onto target levels,
and mandatory `compaction` values: `threshold`, `keepRecentTokens`, and `summaryTokens`.
Set `compaction.idleThreshold` for earlier compaction between turns. Enable
`compaction.onInstructionChange` to summarize earlier work when the agent's prompt or tools change.
Set `compaction.maskThreshold` to have agents mask older tool results before any summary.
A target must name a configured model or the configured relay. `AGENT_PROVIDER: "alias"` makes
role model keys name these aliases, and the interface, chat, and journal show their names.

Alternatively, a profile can obtain its models from another RAgents server running the
`ragents.model-relay` plugin, which offers that server's `MODEL_ALIASES` with their thinking levels
and compaction values: set `AGENT_PROVIDER: "relay"`, point `RELAY_URL` to that server, use
`RELAY_TOKEN: env("...")` with a user's personal token there, and use relay aliases for every model
key. Only the relay server can see which model is behind an alias. Its log at
`plugins/ragents.model-relay/relay.log` records the user, alias, target, and token count for each
request.

Then start the neutral profile:

```sh
scripts/start.sh core
```

The script builds the plugins, builds the web application and help if they are missing or
outdated, then starts the server. The interface is
available at `http://localhost:4710`; runtime data is stored in
`~/.local/share/ragents/core`. `PORT` and `DATA_DIR` can override these defaults. Any other profile
value can be overridden for one start through its path, in the environment with
`RAGENTS__PRODUCT__CHAT_THINKING_VISIBLE=0` or on the command line of `ragents start` with
`--set product.CHAT_THINKING_VISIBLE=0`; the rules are in
[profiles.md](../spec/profiles.md#values-from-the-environment).
`scripts/start.sh showcase` starts the same profile with examples on port 4713 and stores data
in `~/.local/share/ragents/showcase`; both can run side by side. Without a user list, sign-in is
disabled. [Users and permissions](guide-access.html) explains how to configure access.
Additional language servers must be installed separately for their diagnostic functions; the
first chat message does not start them.

For a server used through JSON-RPC, run `ragents start core --no-web`. In a checkout,
run `pnpm build:agent` and `pnpm build:plugins`, then `PRODUCT_PROFILE=core pnpm start --no-web`.
This needs no web build. Sign-in, permissions and network settings still apply.
The headless package always starts this way. For the browser or VS Code, start the full host without `--no-web`.

The fixed server port is configured as `host.PORT` in the profile file. If it is occupied,
startup fails. The address stays fixed and a running instance is not terminated. An explicitly
set `PORT` must be between 1 and 65535; 0 is invalid. The final server message displays the URL.
A warning about JavaScript bundle size does not prevent startup.

By default, profiles without `users` listen only on `127.0.0.1`; profiles with sign-in listen on
all interfaces. To select an interface, for example loopback behind a reverse proxy on the same
machine or `0.0.0.0` for an anonymous profile reached by other machines, set `host.BIND_ADDRESS` in the profile file
or `BIND_ADDRESS` in the environment; `ragents start <profile> --bind-address <address>` overrides
both. The value is an IPv4 or IPv6 address without brackets, such as `127.0.0.1` or `::1`, or
`localhost`; `0.0.0.0` and `::` mean all interfaces. Any other value, or an address that does not
belong to the machine, stops the start with a message that names it. The setting is not called
`HOST` because many shells define that variable as the machine name. The final server message and
the address of the remembered host, which `ragents run` and `ragents stop --host` use, name the
bound address. A host bound to an address other than loopback does not answer on `localhost`.

## Restart the server

Stop the server normally, then start the same profile. By default, actors that were working
continue automatically in new turns. The journal preserves completed steps, and agents receive
a restart note asking them to check unfinished work before continuing. Existing queued inputs
keep their order. User stops, failures, timeouts, stopped runs, and deleted runs do not continue
automatically. A stopped run waits for the next human message.
External runtime actors stay interrupted; TypeScript actors re-evaluate from journaled state.

Set `host.RESUME_AFTER_RESTART: false` in the profile, or `RAGENTS__HOST__RESUME_AFTER_RESTART=false`
in the environment, to disable continuation for every run. The default is `true`; environment values
must be exactly `true` or `false`. A run started with "After restart" set to "Stay interrupted"
also remains interrupted. Changing either setting later does not revive a turn already
processed by recovery.

Each interrupted turn is recovered at most once. If its continuation is interrupted again
within 60 seconds of starting, it stays interrupted and shows the guard's reason. For a hard
stop the interval ends when the next startup detects it. A workstation continuation waits up
to the existing 15-minute timeout for the run's workstation and owner, then checks the workspace
there before starting model or tool work. A timeout or inaccessible folder fails visibly.
The host never substitutes a folder on the server.

The journaled interruption and continuation boundaries are in
[core.md](../spec/core.md#continue-after-a-server-restart).

## Connect MCP servers

The neutral profiles include `ragents.mcp` with an empty `MCP_SERVERS` map. In your profile,
paste the entries of an `mcpServers` map into the plugin section:

```ts
"ragents.mcp": {
  MCP_SERVERS: {
    files: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "."] },
    docs: {
      url: "https://mcp.example.com/mcp",
      headers: { Authorization: env("DOCS_MCP_AUTHORIZATION") },
    },
    legacy: { type: "sse", url: "http://localhost:8931/sse" },
  },
},
```

Server names use letters, digits, `_`, and `-`. A local server takes `command`, optional
`args`, `env`, and `cwd`; `cwd` is relative to the run's workspace and must stay below it.
A remote server takes `url` and optional `headers`. Without `type`, commands use stdio and
URLs try Streamable HTTP with compatibility fallback to legacy HTTP+SSE. Set `type: "http"`
or `type: "sse"` to require one remote transport. Unknown fields or incompatible definitions
stop profile startup. An empty or missing map adds no MCP tools.

Use `env("NAME")` for secrets, also inside `env` and `headers`; the loader resolves nested
references and rejects missing variables and plain-text secret keys. Non-secret environment
values and headers may be literal strings. Remote authentication currently uses static
headers. Profiles remain the configuration source; project `.mcp.json` files are not read.

Restart after editing the profile. Connections open when agents first resolve their tools,
on the machine that holds the run's workspace. Commands and packages must be installed there;
`localhost` URLs also reach that machine. Stdio servers follow its process sandbox and receive
its safe process environment plus the configured `env`. Workstations must have the matching
executor contribution from the same plugin build. The run's "MCP servers" tab shows connection
state and errors; agents receive the same causes and the connected servers' instructions.
Stopping or deleting the run closes its connections and local processes.

## Configure external ACP agents

The neutral profiles include `ragents.acp` with an empty `ACP_AGENTS` map. Configure the
adapters you want actors to use, with the same entry shape as an editor's `agent_servers` map.
For a sandboxed server run, provide credentials through nested `env("NAME")` references:

```ts
"ragents.acp": {
  ACP_AGENTS: {
    claude: {
      title: "Claude",
      command: "npx",
      args: ["-y", "@agentclientprotocol/claude-agent-acp"],
      env: { CLAUDE_CODE_OAUTH_TOKEN: env("CLAUDE_CODE_OAUTH_TOKEN") },
    },
    codex: {
      title: "Codex",
      command: "npx",
      args: ["-y", "@agentclientprotocol/codex-acp"],
      env: { CODEX_API_KEY: env("CODEX_API_KEY"), DEFAULT_AUTH_REQUEST: '{"methodId":"api-key"}' },
    },
    gemini: {
      title: "Gemini CLI",
      command: "gemini",
      args: ["--experimental-acp"],
      env: { GEMINI_API_KEY: env("GEMINI_API_KEY") },
    },
  },
},
```

Entries take `command`, optional `title`, `args`, and `env`. Use nested `env("NAME")` references
for credentials. Missing environment variables, invalid entries, and unknown runtime choices
are hard errors. Restart after editing the profile; `claude`, `codex`, and `gemini` above become
`acp.claude`, `acp.codex`, and `acp.gemini`. An empty map starts no adapters and adds no choices.

Install adapters yourself on every machine that will hold a run's workspace; sign in there for
workstation runs. RAgents does not install them or perform interactive sign-in. The npm adapters
can also run through the `npx` commands above; a global install provides these setup commands:

| Adapter | Install                                               | Sign in before use                    |
| ------- | ----------------------------------------------------- | ------------------------------------- |
| Claude  | `npm install -g @agentclientprotocol/claude-agent-acp`  | `claude-agent-acp --cli auth login`     |
| Codex   | `npm install -g @agentclientprotocol/codex-acp`         | `codex-acp cli login`                  |
| Gemini  | `npm install -g @google/gemini-cli`                     | `gemini`, then choose a sign-in method |

Claude accepts `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token` (uses the Claude subscription),
or `ANTHROPIC_API_KEY` for API access. Codex accepts `CODEX_API_KEY` or `OPENAI_API_KEY`;
`DEFAULT_AUTH_REQUEST` above selects its non-interactive API-key method when authentication is
required. Gemini CLI accepts `GEMINI_API_KEY`. Set the chosen secret in the server's environment
and reference it in `ACP_AGENTS.<name>.env`; do not put its value in the profile. See the
[Claude adapter](https://github.com/agentclientprotocol/claude-agent-acp) and
[CLI authentication commands](https://code.claude.com/docs/en/cli-reference#cli-commands),
[Codex adapter CLI forwarding](https://github.com/agentclientprotocol/codex-acp/blob/main/src/index.ts), and
[Gemini authentication](https://geminicli.com/docs/get-started/authentication/) for their setup.
An adapter requiring an interactive authentication method fails with that method's cause;
provide non-interactive credentials for a server run or complete sign-in on the workstation.

Each actor starts its process on the run's workspace machine with that machine's safe process
environment plus its configured `env`. The run's process sandbox also applies to the adapter,
and file and terminal callbacks stay inside its workspace. On the server the sandbox gives the
adapter the run's own `HOME`, so it sees neither the sign-in nor the settings of the server
account. `CLAUDE_CODE_TMPDIR` points Claude Code to the run's writable temporary folder, including
when started from `bash`; Claude Code ignores `TMPDIR`. On a workstation the adapter uses the
developer's own sign-in; omit the server credential entries there when using that sign-in.
ACP actors require `workspace.use` and the shared run workspace; explicit `isolateWorkspace: true`
is rejected. Workstations need the
matching plugin bundle and executor version. Profile and run-scoped MCP servers are passed to
supported transports; unsupported HTTP/SSE transports produce an exclusion notice. A per-server `cwd`
is rejected because ACP cannot express it. The ACP client contract is in
[plugins.md](../spec/plugins.md#external-acp-actors); actor creation is in
[Run external ACP actors](guide-clients.html#run-external-acp-actors).

## Build after changes

Server changes take effect after a restart. There is one web interface for every profile, built
with the host into `apps/web/dist`; plugin interfaces are loaded at runtime from the plugin bundles
of the running profile. `scripts/start.sh` rebuilds outdated plugins before every start and the web
interface only when it is missing or no longer matches its sources, so restarting is enough after
changes. `pnpm build:web` builds it directly. Started any other way from a checkout (`pnpm start`,
`ragents run`, `ragents start`, the VS Code extension), the server refuses outdated built-in
bundles or an outdated interface and names `pnpm build:plugins` or `pnpm build:web`.
The interface check includes shared controls and client files used by the web build.
Stdio without a port and `--no-web` skip the interface check and the host stylesheet build.
Mini-apps use their own frame styles. Reactivate them after changing shared controls.
`pnpm check` runs the project checks, including tests, type checking, and the web build.
`pnpm build:package` creates both npm hosts for machines without a checkout, and
`pnpm release` publishes them together with the extension and standalone archives (see `development.md`). The question mark next to
Settings opens the included help. For separate static hosting, `pnpm generate:homepage` creates
the same website under `docs/homepage/dist`.

## Create your first run

Runs is the standard home in both the browser and VS Code. The Runs entry stays first in the
header. The house opens the home, which a plugin can also provide.
To start work, choose the server's default template or "New chat" beside the run views.
"New chat" opens an empty run where you can write your task. Open "Templates" for other
permitted skills and scripts.
Some templates collect values in a setup dialog first ("Set up"). A skill template then
continues in the preparation chat. There you can discuss the task, give a clear go-ahead such as
"Start", or choose "Create run". Merely confirming a detail does not start
anything. In the browser a new run always works on the server; only VS Code and `ragents run`
bind a run to a workstation. VS Code binds every new run to an open folder of its window unless
the template sets its own workspace.

Plugins can reserve templates for their own views. These unlisted templates do not appear in
Runs, template search or galleries, Settings' template catalog, or run-script pickers.
A plugin view or a caller that knows the template ID can still start it with the usual permissions.

Before starting, "After restart" defaults to "Continue": actors that were working when the
server stopped receive a continuation on its next start. Choose "Stay interrupted" to turn
this off for the run. A profile can disable continuation for all its runs.

The controls below the message stay on one line in the browser and VS Code. In narrow panels,
the agent, model, reasoning level, and access menus use icons. Warnings and errors appear
above the input.

The shield below the message sets what the run may reach: "Strict", "Auto" or "Full access".
The default is "Strict". For workstation folders, a profile can set another default.
When "Strict" is the only option, the chat input omits the shield. Otherwise the owner can
change the level before or during the run. On the server, "Auto" and "Full access" need administrator
access and a server that permits them. On a workstation the owner can choose them with any server permissions, and
that machine confirms locally. A shared user cannot change the level. Only the owner can
operate a run with auto or full access. Run details explain the selected level on its machine and list
approved paths under "Grants".

"Strict" applies one read and write rule to file tools and commands on the run's machine.
It permits reading outside blocked homes, temporary folders, and application data, plus the run's
allowed folders and approved paths. Writing stays within the run's writable folders and write grants.
Server commands use the server process sandbox and network policy. On macOS and Linux workstations,
commands use the workstation OS sandbox, their own home and temporary folder, and an environment
without secrets; network access includes loopback and the local network. On Windows the file tools
apply the same rule and the environment filter remains, but commands have no OS sandbox. The
warning above the input and the run details explain this limit. Inspect process and device
resources through a command; file tools with strict access refuse the host's process resources.

"Auto" works like "Full access", but a small model checks each command, each MCP call and each file
access outside the strict rule before it runs. Reading, building, testing and changing the project
pass. What changes or publishes something shared, deletes files, or reads credentials stops
unless your messages ask for it. A clear request is enough: after "push the branch" the push runs
without another question. A stopped call appears in the bar above the input with everything that changes its effect, such as the folder of
a command or the content of a file. "Allow once" lets the agent repeat exactly this call, and "Deny"
refuses it. A new message closes it and ends an allowance that was not used yet. If the check
cannot answer, the call stops too and the card says "Check unavailable". The check can misjudge a
call and does not read the scripts a command starts, so it does not replace a sandbox. "Auto" appears
only when the server has a model for the check.

"Full access" permits every path available to that machine's account and unrestricted commands.
Workstation commands inherit the environment. VS Code also adds the workstation secrets
saved for the run's server connection. The server keeps its safe environment
allowlist at every level. Returning to "Strict" stops the run's background commands, managed
services, and language servers; language servers start again when needed. The agent receives the
new level before its next model call. Embedded and multi-user servers require server process
protection for everyone ([operations.md](../operations.md#server-process-sandbox)).

For a path outside the current read or write allowance, the agent can use `request_access` with the path, "read" or
"write", and its reason. The request shows the resolved path beside "Read only" or
"Read and write". "Allow" permits that path. For an existing file, choose "Allow file" to
permit just the file or "Allow folder" to permit its containing folder. "Deny" refuses it. Only the run's owner can answer. On the server the owner
also needs permission to choose full access. A folder grant includes its contents; allowing one
file does not allow its neighbours. Write access also permits reading and can target a file that
does not exist yet; read access requires an existing path. Roots, homes, secret locations, the
RAgents data folder, and other runs' files require full access instead of a narrow grant.
For a new directory and its contents, request its existing containing folder. On Linux a
sandboxed command's missing write target is prepared as an empty file before the command starts.

The decision reaches the agent as a new message, and grants survive a server restart. A new
message from you closes that actor's open requests; stopping the run withdraws open requests.
Already reachable paths need no approval. Grants affect file tools and sandboxed commands on the
binding's machine. Windows commands retain the limits described above. A refusal
does not authorize the agent to find another way around it.

A click shows its effect at once: either the run's progress appears, or the chosen entry shows
a spinner and "Starting ..." at the top right while the other entries stay locked until the
run opens or the start fails; a run script in the run header's "Run script" list does the same. While a template starts,
the panel shows its progress in the chat area and reserves the bottom status bar, keeping the
notice in place when the run connects.

Inside the run, the chosen chat agent processes the task. Additional agents and mini-apps appear on
the surface when the workflow creates them. The global coordinator in the header has its own
conversation and can oversee several runs. The journal and "Executions" tab make events and
TypeScript calls traceable.

## Continue after a server restart

An agent that was working when the server stopped continues in a new turn. Its chat shows
"Server restarted. Continuing the interrupted task." It checks unfinished work before continuing,
including missing tool results, partially written files, and processes that ended. Completed
work stays recorded. Queued messages retain their order and reach the continuation through
normal steering.

Your "Stop work", "Stop run", or individual turn interruption does not trigger this recovery.
Failures and turn timeouts do not either. A continuation interrupted again within 60 seconds
of starting stays interrupted, with the reason shown in chat. External runtime actors also stay
interrupted; TypeScript actors re-evaluate their original input from saved state.

For a run on a workstation, continuation waits for the same workstation to reconnect and for
its folder to be accessible. After the existing 15-minute timeout, a failed turn shows the
cause. Reconnect the workstation before sending a new message if the wait has expired.

See [Restart the server](../operations.md#restart-the-server) for the profile setting.

## Use chat and mini-apps

With suggested replies enabled, the empty chat input can show a follow-up you could send after
the chat agent's answer. Press the Up or Down arrow to browse the replies and Tab to insert
one into your draft. Edit it if you like, then press Enter to send. You can also type your own
message. Sending a message or starting a new turn clears the suggestions.

Activated visible mini-apps become available automatically, including those from an embedded setup.
Programs cannot arrange the host interface. Runs saved with removed layout functions or placements
are locked with an explanation; their original files are kept. Start a new run with updated programs.

Wide browser runs start with Chat beside the other windows; narrow ones use one tab group. Drag tabs
onto the docking guides to arrange areas or merge them. Chat and visited apps keep their input
through switches and moves. New apps appear without taking focus. A window that is unavailable
for a while keeps its place and returns to it; the app of a later start of the same run script
takes over the area of the earlier one. Close windows with X. Each window keeps a button in the
header or an entry in the views menu; a pressed button is visible, and clicking another one shows that window. Drag a header button by its grip to
reorder the buttons, or onto the docking guides to place that window. "Empty space" in the
header adds an empty pane that holds a place until you drop a window onto it. "Show app..." beside
it shows a mini-app that lives elsewhere, one of your global apps or an app of another of your runs,
as a read-only window of this run: it always shows the app's current state, runs nothing, and
"Remove" in the window takes it away again. You can also ask the agent to show a global app by its
name. Window buttons keep their names and continue on another row when needed.
Header actions such as "Show app..." use icons.
The menu button at the right end of the header lists the views without a button of their own, such
as Documents and To-do. The pin beside an entry gives it a button in the header. Drag a header
button onto the menu button to put it back, or right-click it and choose "Move to menu". Shift+F10
opens the same choice from the keyboard. Moving a button keeps its panel's open state; "Reset layout" restores the plugin defaults.
Plugins can keep optional windows closed at first and after reset; their header buttons still
open them. Every visible window updates live, including while another window has focus.
In the browser, Files opens beside the chat by default. "Agents" shows or focuses the live actor graph in its own window. Pick an actor to address its
chat, or drag it onto the docking guides to open a separate chat for that actor.

When step details are enabled, click a thinking or tool step to open its popup. Long traces
scroll inside it; the heading and close button stay visible within the available screen space.
By default, chats can show both kinds of steps. To show only tool calls as steps, set
`CHAT_THINKING_VISIBLE: false` in the profile's `ragents.product` section and restart the server.
This applies to live chat and history for everyone, including administrators, in runs, the
global coordinator, and plugin chats. The model keeps its thinking level and the journal keeps
the recorded thinking.

A mini-app can also start on its own: ask the agent for a timer, a daily or weekday time, or a
reaction to file changes in a server folder, and it declares these triggers and the folders or
hosts the app may use in its package. Triggers keep working while the run is closed. A mini-app can
also wait, for a time, your answer in its view, or a changed file, and continue where it stopped,
also after a server restart.

In VS Code, clicking an app opens or focuses its editor tab. VS Code controls where that tab
appears. Questions and news stay in chat. The selector below the input chooses the addressee;
the primary actor is selected by default. "Agents" in the views menu shows the same graph
in the run's tool popout.
