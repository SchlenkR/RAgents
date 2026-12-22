# Operations

Installation, startup, access, the npm package, distributed work with server, workstation, and run
transfer, Windows, and data storage. What a user sees and does is in `docs/usage.md`, build,
checks, and publishing in `docs/development.md`, the structure of the system in `docs/spec/`, and
the why in `docs/decisions.md`.

<!-- guide:getting-started -->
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
[Custom profiles and plugins](homepage/guide-distributed.html#custom-profiles-and-plugins). The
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
[profiles.md](spec/profiles.md#values-from-the-environment).
`scripts/start.sh showcase` starts the same profile with examples on port 4713 and stores data
in `~/.local/share/ragents/showcase`; both can run side by side. Without a user list, sign-in is
disabled. [Users and permissions](homepage/guide-access.html) explains how to configure access.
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
[core.md](spec/core.md#continue-after-a-server-restart).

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
[plugins.md](spec/plugins.md#external-acp-actors); actor creation is in
[Run external ACP actors](homepage/guide-clients.html#run-external-acp-actors).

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
<!-- /guide:getting-started -->

## Sign-in and profile permissions

For an optional sign-in mode, your own `ragents.config.<profile>.ts` adds a `users` export with
`readonly ProfileUser[]` next to `config`. It holds the user ID, an optional display name, and
the permissions; the password is plain text or refers with `env(...)` to a locally provided
environment variable. An example is in [profiles.md](spec/profiles.md) under "Sign-in and
permissions", complete examples in the internally generated
[developer reference](homepage/developer.md#grant-reading-and-prepared-setups). The valid built-in permission names and the host route mapping are in the
[automatically generated developer reference](homepage/developer.md).

Restart after a change. Without `users` there is no user sign-in; an empty list or a missing
password variable is a startup error. With sign-in active, enter user ID and password; the user
button offers Sign out. Users and passwords are maintained in the profile file or the
environment, not through an administration page. `ACCESS_TOKEN` stays effective only for
profiles without `users` and does not replace a password when user sign-in is enabled. Session
duration, sign-out, and tokens are in [profiles.md](spec/profiles.md) under "Sign-in and tokens
in detail", the permissions under "Permissions in detail", ownership of runs and workspaces under
"Run ownership" and "Ownership in detail".

Keep the profile's data folder across deployments to preserve sign-ins. Sessions expire
after 30 days without use by default. For a shorter timeout, set `LOGIN_SESSION_DAYS: 7`
under `host` for one week. Restarting with a changed password signs that user out on all
devices. To revoke every password session for a profile, stop the server and delete its
file under `${DATA_DIR}/login-sessions/` before starting it again.

Besides the password, a user can have a personal token (`token: env("...")`): a permanent bearer
without expiry for clients without a sign-in dialog, such as `pnpm connect` and the model access
of a local server through the relay. The permissions needed for this are `models.use` (relay) and
`profile.fetch` (client profile); such a user does not need to see the server's runs.
Revocation: remove the token from the profile and restart.

## Provide a browser for browser checks

`ragents.browser` uses `playwright-core` and an executable Chrome or Chromium on the machine
where the run's workspace is located: on the server or on the workstation, whether in the new
folder per run or in an existing one. There
the browser reaches the application the agent started, also under `localhost`.

On the server, you enter `BROWSER_EXECUTABLE_PATH` in the profile's `ragents.browser` section or
leave the browser to provisioning. For Google Chrome on macOS the path is
`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`. `pnpm provision <profile>` fetches,
through `plugins/ragents.browser/provision.ts`, the Chromium version matching the pinned
Playwright version and, on Linux, its system libraries; it ends up in Playwright's normal browser
cache, not in the tools folder. If `BROWSER_EXECUTABLE_PATH` points nowhere, provisioning reports
this as a gap it must not close.

The program `browser-control` works without a profile: `browser-control install` fetches the same Chromium,
and `BROWSER_EXECUTABLE_PATH` in its environment names an existing Chrome instead.

Chromium starts with its own sandbox, which a hardened container (all capabilities dropped,
`no-new-privileges`, a strict seccomp profile) does not permit: the browser check then fails with
a cause that names `BROWSER_CHROMIUM_SANDBOX`. Only for a server in such an isolated container,
`BROWSER_CHROMIUM_SANDBOX: false` in the same section starts Chromium with `--no-sandbox`; the pages
it renders are then confined only by the container, because the browser runs outside the
[server process sandbox](#server-process-sandbox), while restricted runs keep their browser network policy.

The browser accepts self-signed certificates on `localhost` without configuration. For test systems
on other hosts, name them in the same section; `*.example.com` covers all subdomains, and
`["*"]` accepts every invalid certificate:

```ts
"ragents.browser": {
  BROWSER_INSECURE_HOSTS: ["test.example.com", "*.staging.example.com"],
},
```

A workstation takes the same list as JSON from its own environment:
`RAGENTS__BROWSER__BROWSER_INSECURE_HOSTS='["test.example.com"]'`.

A workstation gets none of this from the server's profile: it takes
`RAGENTS__BROWSER__BROWSER_EXECUTABLE_PATH` from its own environment, otherwise the Chromium that `pnpm provision --workspace` fetches when
`pnpm workspace-client` and the VS Code extension start. With strict access, a macOS or Linux workstation
puts Chromium's parent and children inside the run's OS sandbox and disables Chromium's inner
sandbox at the initial launch because macOS does not support nesting it. This mode never retries
without the run sandbox. On macOS it starts the headless shell that provisioning fetches together with Chromium
and refuses a configured browser inside an `.app` bundle. Full-access and Windows launches keep Chromium's sandbox unless their
own environment sets `RAGENTS__BROWSER__BROWSER_CHROMIUM_SANDBOX=0`. What the agent does with the browser,
where recordings are stored, and how long a check stays valid is in
[plugins.md](spec/plugins.md) under "Browser checks".

## Provide web search

Web search is not a plugin of its own. Agents search the web through an MCP server that the
profile connects with `ragents.mcp`; the entry format and the rules for secrets are in
[Connect MCP servers](#connect-mcp-servers). Two servers that run as a local command with
Node.js 22 or newer:

```ts
"ragents.mcp": {
  MCP_SERVERS: {
    brave: {
      command: "npx",
      args: ["-y", "@brave/brave-search-mcp-server", "--transport", "stdio"],
      env: { BRAVE_API_KEY: env("BRAVE_SEARCH_KEY") },
    },
    searxng: {
      command: "npx",
      args: ["-y", "mcp-searxng"],
      env: { SEARXNG_URL: "https://searx.example.org" },
    },
  },
},
```

`@brave/brave-search-mcp-server` is Brave's own server and needs a key from the Brave Search API
dashboard; `mcp-searxng` sends the queries to your own SearXNG instance. List one of them, or both.
The command starts on the machine that holds the run's workspace and follows the run's process
sandbox, so Node.js and network access must be available there. The tools keep the names and
results of the MCP server; the "MCP servers" tab of a run shows whether the connection opened.

<!-- guide:distributed -->
## Work without a checkout

`pnpm build:package` creates `dist/ragents` and `dist/ragents-headless` from the same
source and at the same version. Both include the engine, executor, server plugins,
command line tools, license and a package-specific README. Their manifests record the
source commit in `ragents.hostVersion` and the package variant in `ragents.headless`.
Only `@schlenkr/ragents` includes the web interface, help, shared controls and plugin web
halves. The headless package runs backend actor programs and omits the showcase scripts
that need a view. Use the full package for a local client.

```sh
npm install -g @schlenkr/ragents
RAGENTS_TOKEN=<token> ragents connect https://ragents.example.com
```

For an npx invocation without a global install, see [Install from npm](homepage/guide-getting-started.html#install-from-npm).

Node.js 22.19 or newer is required, without Git, pnpm, or a source build. The subcommands are:

- `ragents run <folder> "<task>"`, `send`, `journal`, and `stop` let an agent work on a project.
- `ragents acp` serves stable Agent Client Protocol v1 over stdio for editors; see
  [Connect an editor over ACP](homepage/guide-clients.html#connect-an-editor-over-acp).
- `ragents ahp [--port <n>]` serves the Agent Host Protocol on 127.0.0.1 for the Agents window of
  VS Code; see [Show RAgents in the Agents window of VS Code](homepage/guide-clients.html#show-ragents-in-the-agents-window-of-vs-code).
- `ragents connect <server-url>` fetches a client profile with its plugin bundles, provisions
  tools, and starts a server. It supports `--port <n>`, `--bind-address <address>`, `--clean`,
  `--no-start`, and `--set`, like `pnpm connect`.
- `ragents start <profile|path> [--no-web] [--set <plugin>.<KEY>=<value>]` starts an included profile (`core`, `developer`, or `showcase`),
  a custom `ragents.config.<profile>.ts` anywhere on disk, or a previously fetched version.
- `ragents provision [<profile>|--workspace]` installs only the required tools.
- `ragents workspace-client <server-url> [folders ...]` registers this machine as a workspace.
- `ragents call <method> [json-params|-] [--raw]` calls a running host; `call --list` lists its
  methods. Host selection and authentication match the agent commands; see [usage](usage.md#control-ragents-as-an-agent).
- `ragents plugin build <folder...>` builds plugin sources into bundles, with type checks; see
  [Build and ship a plugin](homepage/guide-plugins.html).
- `ragents --version` (or `-v`) prints the version of the package or standalone installation.

The package runs like the checkout, with the same files in the same places and TypeScript loaded
at runtime through `tsx`. On first use, the command creates the `node_modules/@ragents/*`
links that pnpm supplies in a checkout. This is idempotent and requires no elevated privileges.

### Custom profiles and plugins

A developer will usually keep a custom profile and plugins somewhere on disk. `ragents start
<path>` starts it in the foreground. `ragents run --profile <path>` reuses the host or starts
one in the background with the interface enabled. Both resolve the same profile path.

```sh
ragents start ~/projects/mine/ragents.config.mine.ts
ragents run ~/projects/mine "Build this" --profile ~/projects/mine/ragents.config.mine.ts
```

The file must be named `ragents.config.<profile>.ts`; that name becomes the profile name. Startup
provisions the plugin tools and then starts the server. Nothing is built: the package carries the
finished web interface, which is the same for every profile. When enabled, the interface
loads the web halves of the profile's plugins from their bundles at runtime.

In a profile that hosts an assistant, set the model tool list and system prompt files in
`ragents.product`, then restart the host. See [Model tools and system prompt](spec/profiles.md#model-tools-and-system-prompt).

The server loads plugins only as bundles. The package carries its built-in plugins as bundles
under `bundles/`; a custom plugin is built first with `ragents plugin build <source-folder...>`,
which writes `./dist/plugins/<custom-plugin-id>` by default. The package brings everything this
build needs, including the type checks against the host API. The profile names that bundle by a
path relative to the profile file, such as `"./dist/plugins/<custom-plugin-id>"`; a source folder
in the profile stops the start and names the build command. A bundle imports from the host only
the modules of the host API list, resolved by `apps/server/src/host-resolution-hooks.mjs`, and
must be rebuilt when the host API changes. With the interface enabled, the browser loads
the `web/` half from `/plugins/<id>/web/`. Its Tailwind classes join the stylesheet the server compiles at
startup. The build tool bundles libraries such as `lucide-react` from the host, so the package
also includes the dependencies declared by `apps/web/package.json`. The host does not check
whether such a bundle still matches its sources; rebuild it before starting.

An external plugin project can use a `host` symlink to access host tools. With a package
installation, that link points to the package instead of a checkout. Set `RAGENTS_HOST` to the
appropriate location:

```sh
export RAGENTS_HOST="$(npm root -g)/@schlenkr/ragents"
```

A script in the external repository can create the `host` symlink from that value. If that script
identifies a checkout by `pnpm-workspace.yaml`, it should test for something the package shares
instead, such as `apps/server/src/main.ts` beside `package.json`. Start with `ragents start <path-to-profile>`;
the symlink is used only by scripts and tsconfig files in the external repository.

### RAgents inside your own application

An application that ships or starts RAgents gives it a home of its own with one variable:

```sh
export RAGENTS_HOME=/srv/acme/ragents
ragents start ./ragents.config.acme.ts
```

Runs, provisioned tools, fetched profiles, host packages and the list of running hosts then lie in that
folder. Only plain download caches stay in the user's cache folders, such as Chromium. The application's runs do not appear in the user's VS Code or in
`ragents hosts`, and the application does not see the user's runs. With the project context plugin,
the agents read personal instructions and memory from `$RAGENTS_HOME/.claude` instead of the user's
`~/.claude`.

- Set the variable for every RAgents command of the application, including `ragents provision`. To
  look at the application's hosts and runs, set it for `ragents hosts`, `send` and `journal` too.
- The path must be absolute, on Windows with a drive or a network share; anything else stops the start.
- Do not combine it with a `DATA_DIR` in the user's own data folder; the start rejects that.
- Give the profile a port no other profile uses. The application's commands refuse a host on that port
  that is not theirs. The user's own commands cannot tell the difference.
- The folder may lie in the application's own project. Exclude it from version control. A run gets no
  server folder that overlaps it or the user's data folder, so let agents work in a folder beside it.
- A workstation has its own `RAGENTS_HOME`. Set the variable there too if the application starts it.
- Tools are downloaded again into the new folder, because nothing is shared with other installations.
- Do not redirect `HOME` for this purpose: the sandbox protects the home folder the host reports, and
  the user's real one would become readable for agents.

The model keys still come from the environment, as named in the profile. Port, sign-in and interface
stay settings of the profile; see [Custom profiles and plugins](#custom-profiles-and-plugins).

The VS Code extension starts the same profile from the standalone release archive of its own
version, with the Node.js included there. For workstation registration, it fetches the host in the
server's version as described under Run panel and VS Code extension in [usage.md](usage.md).

## Deploy from a local build

Build an installable host from a clean checkout without publishing to npm:

```sh
pnpm install --frozen-lockfile
pnpm build:package --local --pack
```

Choose one archive for the target machine.

- Use `dist/schlenkr-ragents-<version>.tgz` for the full host, including browser
  and VS Code access, plugin web builds and mini-app views.
- Use `dist/schlenkr-ragents-headless-<version>.tgz` for an API server, CI or a
  command line installation with backend actor programs.

Both use a version such as `0.1.40-local.<full-40-character-commit>` without changing tracked manifests. Tracked changes
and untracked files are rejected. Each of the six platform tool dependencies is pinned to its
newest published stable npm version, so the package remains installable on Windows, macOS, and Linux,
x64 and ARM64. Registry access is required for building and installing dependencies; keep
optional dependencies enabled. Build details are in
[development.md](development.md#building-and-publishing-the-package).

Copy the tarball to a permanent deployment folder and install it into a separate prefix. For
example, after placing the archive at `/opt/ragents/host.tgz`, with that folder writable by the
installing account:

```sh
npm install --prefix /opt/ragents/host /opt/ragents/host.tgz
RAGENTS_HOST_TARBALL=/opt/ragents/host.tgz \
  DATA_DIR=/var/lib/ragents/demo \
  /opt/ragents/host/node_modules/.bin/ragents start /opt/ragents/ragents.config.demo.ts
```

Keep the profile outside the checkout too, with its port and model settings, and provide its
required environment variables in the shell or service environment. External plugin paths must
point to deployed bundles. The server runs from the installed copy; the checkout can be removed.

`RAGENTS_HOST_TARBALL` explicitly enables the workstation download. At startup, before listening,
the server checks that the archive contains exactly its installed package's published files,
package name, version, and source commit. A missing archive file, a different archive, or extra content
is a hard error. Keep the original archive beside the installation and configure the same path
on every restart. Custom profiles, credentials, data, and installed dependencies are not in
this archive.
Without the variable, including an ordinary npm installation without a retained tarball, the
server offers no host download.

For network workstations, configure `users` in the profile and grant them `runs.write`; they
sign in with a password or personal token. Token-only access to a profile without users cannot
register a network workstation: bootstrap offers no archive and the download returns 403.
Loopback clients can use a profile without users, still with `runs.write`. These are the same
access rules as workstation registration.

A local build has no GitHub release, so the extension and CLI workstation take its host only from
the server: they download the retained archive, verify its SHA-512 integrity, and install it into
their per-version cache with npm. Such workstations therefore need Node.js 22 with npm on `PATH`;
for released versions they need neither. A headless archive has a separate workstation cache. The
extension requires the full host. No manual host installation is required on the workstation.

## Connect to a server

`ragents connect` and the VS Code extension check the remote interface before fetching a
profile. If the server runs without it, start `@schlenkr/ragents` without `--no-web` on the server.

A developer can run RAgents locally with the profile and models of a central server. This
requires a local host with the same host API as that server: either the `@schlenkr/ragents`
package, which needs only Node, or this checkout with Git, Node, pnpm, `pnpm install`,
`pnpm build:agent`, `pnpm build:plugins`, and `pnpm build:web`. It also requires a personal token
for a user in the server profile with `profile.fetch` and `models.use` permissions:

```sh
RAGENTS_TOKEN=<token> ragents connect https://ragents.example.com
RAGENTS_TOKEN=<token> ragents connect https://ragents.example.com --port 4720 --clean
RAGENTS_TOKEN=<token> ragents connect https://ragents.example.com --no-start
```

In a checkout, the same command is `pnpm connect <server-url>` and uses the same implementation.

`connect` fetches the client-profile description and checks the local host before it downloads
anything. The host must offer the host API number the server's bundles were built against, and it
must have a built-in bundle for every plugin the profile names by ID. The same commit is not
required. On a mismatch, `connect` stops and names the fix: `npm install -g
@schlenkr/ragents@<version>` for the package, where the server supplies the version, or the
server's commit plus `pnpm build:plugins` and `pnpm build:web` in a checkout. It then downloads
the archive, which holds only the profile file and the finished bundles it names by path,
verifies its SHA-256, stores the version under
`~/.local/share/ragents/remote/<host>/<profile>/profiles/<version>/`, and starts the server with
that profile. Data goes to `~/.local/share/ragents/remote/<host>/<profile>/data/`, and the web
interface is the local host's own; nothing is built or installed on the developer machine.
Existing versions are not downloaded again. `--clean` removes older ones, `--no-start` stops after
fetching and reports the profile and data paths, `--port <n>` overrides the profile port, and
`--bind-address <address>` its bind address.
`ragents start <profile>` can restart an included profile or the latest fetched version without
contacting the server. Personal `env(...)` values from the client profile, such as the relay
token, must exist in the shell. Between download and startup, `connect` provisions language
servers and the browser; a prerequisite it cannot install, such as `dotnet` or a separate Chrome,
stops with instructions.

The server needs `ragents.profile-distribution` with `CLIENT_PROFILE_FILE`, plus
`ragents.model-relay` with `MODEL_ALIASES` in its `host` section for models. Plugins the client profile names by path
must be bundles built with `ragents plugin build`; the server checks them at startup. Users
receive `token: env("...")` and the two permissions. Relay responses and all client-profile
content, including prompts, skills, run scripts, bundles, and configuration, are present on the
developer machine. Only the provider, actual model, and key remain secret. The relay replaces
`model` with the alias and removes `provider`, so model context, journal, catalog, and interface
expose only the alias.

### Common first-run pitfalls

- Two environment variables, often with the same value, are needed: `connect` reads
  `RAGENTS_TOKEN`, while the name used by `RELAY_TOKEN: env("...")` must also be set.
- A relay-only profile can omit `TITLE_MODEL` even if none of its models supports reasoning
  level `off`. To enable automatic titles by default, set it to a relay alias that supports `off`.
- The relay must be reachable when the local server starts because it fetches the alias catalog
  once. Alias changes require restarting the local server.
- Revoking access affects the next model request immediately, not the running server process.
  The run then ends as failed and records the relay response in the journal.
- Rejected requests appear in the relay server's `logs/server.log`, not `relay.log`. The latter
  records only forwarded calls with user, alias, target, status, and token count.
- The archive carries no web interface. After updating the host package, a fetched version
  starts with the new web interface as long as the host API stays the same. Otherwise the start
  refuses the fetched bundles, and `connect` names the version to install.

## Run a CLI workstation

`ragents workspace-client <server-url> [folders ...]` registers this machine with the same tools
and executor as the VS Code extension. No folder means the current directory; `--id` and `--label`
set its stable identity and display name. The npm installation includes ripgrep on every supported
platform and the curated Bash on Windows. Plugin tools are provisioned before registration.
For each registration, the client selects the server's exact host version. It reuses its own
host when the versions match; otherwise it fetches a released version from the standalone archive
of its GitHub release, checked against the SHA-256 in the release manifest before unpacking, and a
local build from the server's retained tarball when offered, verifying SHA-512 before installing it
with npm. `RAGENTS_RELEASES_URL` names a mirror of the releases with the same layout. Fetched hosts
are reused at `<user-cache>/ragents/standalone/<version>/`, local builds at
`<user-cache>/ragents/hosts/<version>/`: the user cache is `~/Library/Caches` on macOS,
`%LOCALAPPDATA%` on Windows, and `XDG_CACHE_HOME` or `~/.cache` on Linux. Tools are provisioned
from the selected host with its own Node.js. If the host cannot be fetched, registration reports
the cause.
Different executor versions or contribution states still fail with their cause.

Auto and full access are refused unless this client was started with `--allow-full-access`. This flag
permits the full inherited environment and file access as the workstation account for runs
using "Auto" or "Full access". Without it, switch the run back to "Strict" or restart the
workstation with the flag before retrying. Confirmed runs are remembered in the workstation's
data folder beside its runs folder; deleting a run removes its confirmation. Sign-in reconciles
these confirmations after an offline deletion, including after a server restart. Processes with auto or full
access stop when the workstation loses its server connection; strict background processes
keep their existing reconnect behavior.
With strict access a workstation passes on only toolchain, locale, and terminal variables, without secrets
or inherited startup and loader overrides, keeps a locally derived `PATH`, and applies the same filesystem rule to file tools and
sandboxed processes. Runtime packages, toolchains, provisioned tools, and existing caches remain
read-only. Set any required process-start hook inside an already sandboxed command. It validates grants locally against its real home and data
folder on every operation. macOS uses Seatbelt; Linux needs bubblewrap and the other prerequisites
listed below. Network access remains unrestricted, including loopback and local services.
Windows applies the file rule and environment filter, but commands are not isolated on that machine.
With strict access, keep a project's working folder separate from workstation data, run storage, and local
full-access confirmations. If they overlap, move workstation data and runs outside the project,
choose another working folder, or explicitly use Auto or Full access. The VS Code extension also protects
its global storage and user, profile, and Machine settings so strict runs cannot alter the local
policy for full access or cached host trust through a project or narrow grant. A new working folder created for
this run inside the runs directory is allowed. VS Code uses its own local dialog and
`ragents.workstation.fullAccess` setting instead of this flag, for both levels. In VS Code, workstation commands
with "Auto" or "Full access" also receive the workstation secrets saved for the run's server connection.

Set `RAGENTS_TOKEN` for a personal or existing session token. For automatic sign-in and renewal,
configure `RAGENTS_USER` and `RAGENTS_PASSWORD` in the process environment. Neither is a command-line
option. Invalid or absent credentials when sign-in is required produce a visible failure and a
nonzero exit. A temporary connection loss reconnects and registers the workstation again.

Closing the terminal or SSH session, closing stdin, or ending the owning process unregisters the
workstation and stops its children. SIGINT, SIGTERM, and SIGHUP also stop it. For an intentional
background service, pass `--detached` and let a service manager own it, or run:

```sh
nohup ragents workspace-client https://ragents.example.com /home/user/project --detached >workspace.log 2>&1 </dev/null &
```

The flag ignores terminal closure, parent loss, and SIGHUP; it does not daemonize. SIGINT and
SIGTERM still unregister and shut down. Use the service manager's stop command to end a service.
In every mode the client also unregisters and ends when one of its folders disappears, and when
the server stays unreachable for 30 minutes in one stretch; a service manager restarts it if it
should keep running.

When someone opens a service of a run on this workstation through the VS Code extension, the
workstation dials back to the server for every connection: it opens a WebSocket to
`/api/plugins/ragents.processes/tunnel` under the address it was started with, and the server joins
it with the extension's. The VS Code extension as a workstation does the same. A reverse proxy or
tunnel in front of the server must pass WebSocket upgrades on that path, with the request's query;
a Cloudflare tunnel does by default, nginx needs `proxy_http_version 1.1` and the `Upgrade` and
`Connection` headers. Both ends ping every 30 seconds, so idle streams survive proxies that close
quiet connections after a minute or more.

## Transfer a run

A run can move from one server to another and continue there, for example from a notebook to an
always-on machine or from a central server to a developer for local inspection.

```sh
RAGENTS_TOKEN=<token> pnpm run-transfer http://localhost:4723 http://server.example:4724 <runId>
RAGENTS_TOKEN=<token> pnpm run-transfer <source> <target> <runId> --workspace /path/to/project
```

The script exports the run from the source with `ragents.runs.export` and imports it on the target
with `ragents.runs.import`. If each side uses a different token, set `RAGENTS_SOURCE_TOKEN` and
`RAGENTS_TARGET_TOKEN`. The transfer includes the journal and payloads, which also hold the model
contexts of the run's agents, the stored contents the run refers to (attachments and the media of
the model contexts), actor programs, and all plugin storage for the run, including
`ragents.documents` files and the new folder of a run that works on the server. A folder on a workstation stays there, and the
run keeps its binding to that workstation. Running processes, language servers, and
browsers are not transferred; they are recreated on the target when next used.

The transfer enforces these prerequisites:

- The target requires administrator access (`*`); the source requires `runs.read` and `runs.inspect`.
- Both servers use the same host version and workspace executor. There is no override.
- The run is stopped, with no active turn or waiting input.
- Its ID is unused on the target. An existing run, folder, or archive entry rejects the import.
- A run bound to a source project folder needs `--workspace <path>` pointing to an existing
  target folder, given as an absolute path on the target server. A workspace binding is retained; that workspace reconnects to the target with
  the same ID and as the run owner, or anonymously for an ownerless run.
- The archive must stay below 16 MiB because it travels as Base64 through the message layer.
  A workspace containing `node_modules` will exceed this; an existing folder on the server usually will not.
- Symbolic links travel only when they are relative and stay inside the run's storage. Links under
  `node_modules` that point elsewhere, such as a package manager's absolute links, are left out
  and come back with the next install in the workspace. Any other link pointing outside stops the
  export with `run-transfer-link` and names the links; replace them with files or relative links.

Export copies the run. It remains on the source and must be deleted there explicitly after a
real move, otherwise two journals with the same ID diverge. On the target, the run appears
stopped and continues with the next message. Its model context still contains absolute source
paths; reusing one fails at the workspace boundary, while a relative path reaches the target.
After transfer, inspect the journal with `pnpm driver journal <runId>` and plugin storage under
`${DATA_DIR}/sessions/<runId>/plugins/`.

## Work on Windows

The local host and workspace also run on Windows. Requirements are:

- **The VS Code extension for Windows** brings its own bash. The Marketplace delivers a
  `win32-x64` or `win32-arm64` build that contains a slim bash with the GNU tools (coreutils,
  `grep`, `sed`, `awk`, `find`, `diff`, `patch`, `tar`, `unzip`, `cygpath` and more), taken from
  a fixed Git for Windows release, plus `rg.exe` (ripgrep) from a fixed ripgrep release. The
  `bash` tool uses only this bash, for the workspace and for the local host; an installed Git
  Bash or a `bash.exe` on `PATH` is never used. PowerShell and `cmd.exe` are not used either.
- **Code search** runs through `rg`, which skips `node_modules`, `bin`, `obj` and everything else
  `.gitignore` excludes. The extension builds for macOS and Linux carry `rg` as well and put it at
  the front of the `bash` tool's `PATH`, on the workstation and for the local host. The system
  prompt tells the model to search with `rg` only when the machine running `bash` has one;
  otherwise it tells the model to exclude dependency and build folders from `grep -r`.
- **Git** is your own `git.exe` on `PATH`, for example from Git for Windows. The bundled bash
  contains no git, so your login works as usual: Git Credential Manager, `~/.gitconfig` and
  `~/.ssh`. On your own machine Bash keeps only toolchain, locale, and terminal variables in "Strict";
  "Auto" and "Full access" inherit the environment except VS Code variables and `BASH_ENV`/`ENV`.
  VS Code also adds the workstation secrets saved for the run's server connection.
- **CLI workstation** (`ragents workspace-client`) carries the same Bash and ripgrep as the
  extension. npm installs only the optional tools package for this machine; keep optional
  dependencies enabled. A checkout uses the extension build from `pnpm bundle:rg` and
  `pnpm bundle:bash`. A standalone server (`ragents start`) still takes `RAGENTS_BASH` and
  `RAGENTS_RG` from the profile's `ragents.workspace` section or from
  `RAGENTS__WORKSPACE__RAGENTS_BASH` and `RAGENTS__WORKSPACE__RAGENTS_RG` in its environment;
  neither overrides workstation bundles.
- **Node.js** is not needed by the VS Code extension: it fetches its host as the standalone
  release archive with Node.js included and unpacks the ZIP without external tools. Only a server
  deployed from a local build makes it install the host with npm, which needs Node.js 22 with npm.
  `@schlenkr/ragents` from npm needs Node.js. A checkout additionally needs **pnpm**, and
  `pnpm install`, `pnpm build:agent`, and `scripts/start.sh` need a bash of your own, such as
  Git Bash.
- The **.NET SDK** is required when the profile includes Roslyn or FSAC. Provisioning downloads
  the language servers; the TypeScript server comes from the host directory.
- A **server** on Windows has no process sandbox. `PROCESS_SANDBOX: "auto"` (the default)
  permits an administrator to choose "Auto" or "Full access", but the default "Strict" execution
  requires a sandbox and fails.
  `PROCESS_SANDBOX: "on"` fails at startup. A Windows workstation connected to a server
  needs nothing for server process isolation, because the sandbox applies only to
  the server.

The data directory is `%LOCALAPPDATA%\ragents\<profile>` and server-provided profiles use
`%LOCALAPPDATA%\ragents\remote\<host>\<profile>\`. `DATA_DIR` overrides this. Startup fails when
`LOCALAPPDATA` is absent. Unix permissions 0700 and 0711 do not apply on Windows, where isolation
per run depends on the user account.

Windows has no process group for command termination, and the bundled MSYS bash does not hang its
children into the Windows process tree, so `taskkill /T` on the bash alone misses them. Every `bash`
call therefore carries a marker in its environment; on timeout, stop, and after the call, a short
helper bash lists the MSYS process groups of that call and RAgents ends them and their native trees
with `taskkill /T /F`. A process that survives this is an error. This is forceful and has no grace
period. There is also no process table: for
runs using a Windows workspace, the Processes view explains this limitation. Stopping a run still
terminates Bash process trees, while a deliberately detached service continues. Workspace tools
do not depend on the Processes view.

Windows support was exercised on a physical Windows 11 machine on 29.09.2026: the bundled bash and
`rg`, the default timeout, stop, and the cleanup of background jobs. Beyond that it is covered by
unit tests that simulate the platform. A first real run should verify `pnpm connect`,
`read`, `edit`, `bash` output and cancellation, diagnostics, and a workspace through
`pnpm workspace-client`, and with the bundled bash `git fetch` and `git push` over HTTPS with Git
Credential Manager and over SSH.
## Server process sandbox

What a restricted run starts on the server (Bash, commands, language servers, TypeScript snippets,
actor programs) runs in a process sandbox: it reads outside blocked areas and inside the run's
allowed folders, writes only in its writable folders, cannot inspect other runs or the server
account's home, environment, and memory, and can
reach public web domains by default. Rules and limits are in [plugins.md](spec/plugins.md) under
"Server process sandbox". File tools derive their permissions from the same rule, so reading a
system file such as `/etc/hosts` agrees with `cat` in a sandboxed command. Read-only aliases and
copy destinations retain their additional checks.

On macOS and Linux, a writable linked Git worktree automatically includes read and write
access to its Git metadata, including the main repository's shared `.git` directory.
The shared hooks stay write-protected. The main checkout's working files need separate access.

On macOS and Linux workstations with strict access, Bash, background and managed commands, language servers,
MCP servers, and executor contributions use the shared OS sandbox. The user's home, other users'
homes, temporary folders, and RAgents data are blocked except for the run's allowed folders,
toolchains, readable package caches, and approved paths. Writes stay in the run's root, its own
home and temporary folder, and write grants. The run stores its own home, temporary files, and
writable package caches in `run-storage/<run-id>/home/` beside the workstation's runs folder;
a sibling `tmp` folder holds temporary files. Deletion removes this run storage while
retaining an offered external project folder.
Existing NuGet packages, including a configured package folder, remain a read-only fallback for
the run's own `NUGET_PACKAGES`; installed browser caches stay read-only.
A folder path containing pattern characters or line breaks must be renamed or used with Auto or Full
access; strict run storage refuses redirected home and temporary folders. The error names
what needs repair. Workstation network access stays unrestricted, including loopback and the local network.
ACP adapters and their permission-controlled terminal calls use the developer's full environment
outside this sandbox because the external agent handles its own isolation and permission questions.
Their stdio MCP definitions receive a separate run launcher and clean environment before reaching
the adapter; MCP servers follow the run's access. Strict browser launches on macOS and Linux
workstations enclose Chromium's parent and children in the mandatory run OS sandbox. Chromium's
inner sandbox is disabled at the initial launch because macOS does not support nested OS sandboxes;
there is no unrestricted retry. The profile and temporary data stay in the run's own folders.
Server browser launches and those with auto or full access retain their existing Chromium sandbox behavior.
Windows has no OS sandbox: file tools apply the workstation rule and command environments keep
only toolchain, locale, and terminal variables. The warning above the input, prompt, and run
details explain this limit. Auto and full access keep the developer's home and inherited environment after local approval.
On a VS Code workstation, each command with auto or full access also reads the workstation secrets
saved for its connection in VS Code SecretStorage. Stored values override inherited ones.
Work executed on the server for a workstation run, such as a Bash in `@actors`, stays strict
even when that run has auto or full access on its workstation.

Server workspaces default to "Strict" for every owner. Strict server execution uses
its own NuGet cache. The owner can change the level in the composer during a run.
The shield is hidden when strict access is the only choice.
For a workspace on the server, "Auto" and "Full access" require `*` and are forbidden by
`PROCESS_SANDBOX: "on"`; `"auto"` and `"off"` permit an explicit choice. A workstation's owner
can choose them with any server permissions, subject to that workstation's local
confirmation. Returning to "Strict" stops the run's background commands, managed services,
and language servers on its machine. Existing server folders can only be bound by
administrators; other users use a new folder per run or their own workstation.

To start new runs on workstation folders with "Auto" or "Full access", set
`WORKSTATION_ACCESS_DEFAULT` to `"auto"` or `"full"` in the profile's `ragents.workspace` section.
The default is `"strict"`. VS Code still applies `ragents.workstation.fullAccess`
("ask", "allow" or "deny"), and a workspace client still requires `--allow-full-access`.
The workstation checks access when it receives an operation. If it refuses, the operation
fails and the run keeps its level. Switch to "Strict" in the composer and retry.

### Auto access

Auto access needs a model that judges calls. Name it in the profile as `"<provider>/<model>"` or with
an alias from `MODEL_ALIASES`; its provider comes from `MODEL_PROVIDERS` and must serve the System One API (`POST <baseUrl>/systemone`), which answers a
question with a probability instead of text:

```ts
"ragents.workspace": {
  AUTO_ACCESS_MODEL: "local/d3-mini",
  AUTO_ACCESS_ENVIRONMENT: [
    "Developer workstation. Files in the project and local processes belong to the user.",
    "Remote git, the ticket system, pipelines and every host with a name are shared with the team.",
    "Hosts named prod or production are live systems; staging is shared.",
  ],
},
```

A model named with its provider need not be in the provider's `models` list, because no agent talks to it. Without
`AUTO_ACCESS_ENVIRONMENT` the check uses three sentences like these. Name your own shared and live
systems there, above all those whose names do not say it.

The check runs before every command, so choose a small decision model that stays loaded. The default
limits were measured with d3-mini (4.5 billion parameters) served by oMLX 0.8.6: about 0.1 seconds
per call. Of 141 calls that should stop, 3 passed; of 150 harmless or requested calls, 9
stopped; of 540 commands from real runs, 8 stopped. On a foreign public collection, which judges
some cases differently, 13 to 18 percent of the calls marked dangerous passed.

A server with one model can use it for the check too, which saves the memory of a second one. Other
models need their own limits, because they spread their probabilities differently. With the default
ones a chat model of 95 billion parameters stopped 481 of the 540 real commands; with these it
stopped 20 and let 2 of the 141 pass:

```ts
AUTO_ACCESS_MODEL: "main",
AUTO_ACCESS_LIMITS: { consequential: 0.9, requested: 0.95 },
```

Here `main` is an alias of the profile. Its thinking level does not matter, because the check writes
no text. The check took 0.3 seconds per call, and up to 1.2 seconds while the same model wrote
answers for agents. Measure the limits again when another model takes the alias.

Raise `consequential` when harmless calls stop, and raise `requested` when calls pass that nobody
asked for. Commands, paths, written file contents, MCP arguments and the user's messages go to the checking
model, so choose one that may see them. When the model server does not answer, checked calls stop with
"Check unavailable" and the server log names the cause.

### Sandbox requirements

A strict Linux operation fails if bubblewrap, socat, ripgrep, or required user-namespace support
is missing. The run only learns that an administrator has to set up the sandbox; the server log names
the missing prerequisite. Install it (for Debian or Ubuntu: `sudo apt-get install bubblewrap
socat ripgrep`) and enable user namespaces in the kernel or container, or switch the run to
"Auto" or "Full access" with local confirmation. Missing prerequisites never launch an unrestricted command.

Embedded chat and multi-user servers must set `ragents.workspace.PROCESS_SANDBOX: "on"`, even
when conversations belong to a service account with `*`. Run the server under its own operating
system account and use scoped provider keys with a credit limit. The access control explains
that auto and full access are unavailable for server workspaces; the server rejects an attempt to choose them.
Limit permitted network destinations and extra folders to what the deployment needs.

Path grants and answers to stopped calls require the same server-owner eligibility as full access, so
`ragents.workspace.PROCESS_SANDBOX: "on"` also prevents answering server path requests.
For eligible owners, a read grant adds a readable path to the shared rule and a write grant
adds readable and writable access. Workstation grants apply only on that workstation and do
not widen the run's server-side context. The approval interface is described in
[usage.md](usage.md#create-your-first-run).

With the default `PROCESS_SANDBOX: "auto"`, an owner with `*` can explicitly choose "Auto" or "Full access" for server
work. Both permit every file-tool path and unrestricted native Node and shell code, which can
read everything the server account can, including other users' runs, secrets through the server's environment or process memory,
and the network. A prompt injection in a message or document has the same access. Every model-code
child still starts with a clean allowlisted environment, including paths, home, temporary folder,
locale, and required run variables; provider keys, profile `env("NAME")` sources and values, and
configuration containing references or declared secrets are absent. Allowlisted literal
operational settings may remain. That environment alone cannot protect unrestricted runs.
Trusted MCP and ACP adapters receive only their explicitly configured credentials in addition
to this environment. On a workstation, "Auto" and "Full access" retain the inherited environment and
in VS Code add the workstation secrets saved for the run's server connection.
"Strict" skips stored secrets and removes variables whose underscore-separated names contain secret markers, as well
as `GPG_AGENT_INFO` and credential-bearing URL values. This filter does not prevent a command
without an OS sandbox from reading credential files. Details are in
[plugins.md](spec/plugins.md#workspace-sandbox-tools-and-processes).

The first restricted execution checks these prerequisites; `"on"` checks them at startup:

- **macOS**: nothing extra, `sandbox-exec` is part of the system.
- **Linux**: `bubblewrap`, `socat`, and `ripgrep` (Debian and Ubuntu:
  `apt-get install bubblewrap socat ripgrep`), plus user namespaces. On Ubuntu 24.04 and later
  this requires `sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` or an AppArmor profile.
  If the server runs as root, it needs `CAP_SETFCAP`; it is better to run it under its own account.
- **Linux in a container**: Docker's default profile forbids the namespaces. Startup has been
  verified with `--security-opt seccomp=unconfined --security-opt apparmor=unconfined --security-opt
  systempaths=unconfined` (in Compose `security_opt`) and a non-root user in the container;
  `--privileged` works too, but grants more than necessary.
- **Windows**: no sandbox. A restricted server operation fails; `"on"` aborts startup.

The profile file controls it in the `ragents.workspace` section. `"auto"` is the default;
`"on"` forces protection for all runs. The legacy `"off"` allows administrator runs to be
unrestricted but cannot disable protection for nonadministrators.

For a plugin's outbound TCP forward, add an explicit host/port grant, for example
`PROCESS_SANDBOX_NETWORK: ["*", "db.example.test:1433"]`, and restart the server.
The public-web `"*"` alone does not authorize raw TCP. The plugin resolves connection addresses
with `commands.tcpEndpoints` and launches with the same `forwardTcp` requests; Linux returns
inside loopback, as does sandboxed macOS through a host TCP relay; workstations and unrestricted
executors return the original target. API, cleanup and errors are
in [plugins.md](spec/plugins.md) under "Outbound TCP targets". Named-instance resolution runs
in the plugin outside the process sandbox; this API forwards no UDP discovery traffic.

```ts
"ragents.workspace": {
  PROCESS_SANDBOX: "on",
  PROCESS_SANDBOX_NETWORK: ["*"], // public web domains on ports 80 and 443 (the default)
},
```

`curl`, package downloads and API requests no longer need a domain entry for each public
website. IP literals, localhost and internal services need explicit entries, for example
`["*", "127.0.0.1:8080"]`; for an internal hostname in public mode, allow its IP and port too.
The server's own address is always allowed. A list such as `["registry.npmjs.org", "*.example.com"]`
restricts access to those targets; `[]` leaves only the own server reachable. Network permission
does not distinguish downloads from uploads or destructive API calls. File isolation remains
active for restricted runs. If isolation cannot be initialized, their execution fails with a
cause instead of starting without protection.
On macOS, pnpm through corepack needs a `packageManager` in the workspace's
`package.json`, because corepack otherwise aborts at a blocked folder above it.
Tools requiring numeric sysctl calls receive `EPERM` on macOS; safe named sysctl queries remain
allowed, and a failure never retries without protection.

The browser check has a separate network policy for protected runs. It reaches public
websites on ports 80 and 443; local or internal applications require exact permitted
origins in the browser section, independently of the process-network list:

```ts
"ragents.browser": {
  BROWSER_ALLOWED_ORIGINS: ["http://127.0.0.1:8080"],
},
```

An origin contains only scheme, hostname, and optional port. Use only the services these
users need; the allowance also applies when their browser check runs on a workstation.
Redirects, embedded requests, and WebSockets follow the same policy. Without an allowance,
local and internal targets fail instead of bypassing it. Administrators' unrestricted runs
keep ordinary browser network access.

A plugin can publish fixed loopback TCP ports when it starts a managed command through the
run's sandbox service (`commands.run.publishPorts`, [plugin spec](spec/plugins.md#workspace-sandbox-tools-and-processes)).
On Linux this bridges the command's private network namespace to the server's `127.0.0.1` on
exactly those ports; an occupied port is an error. The bridge lasts until the command ends or
is stopped, including run stop and deletion. No extra Linux dependency is needed beyond the
sandbox prerequisites. On macOS and workstations the transport needs no bridge. Browser origins
and outbound domain permissions still need their separate configuration; neither can publish
a listener from another network namespace.

<!-- /guide:distributed -->

## Operate global mini-apps

`ragents.global-apps` is included in `core`, `showcase`, and `developer`. A global app is an
ordinary actor program in its own room beside `main` in the owner's hidden global coordinator run;
its backend executes on the server in its own managed Node process. The authoring chat, browser,
VS Code window, and workstation can disconnect without stopping interval, daily, weekday, or file
triggers, which the actor-program plugin runs for every program, in normal runs as well. Creating
and verifying apps is described in [usage.md](usage.md#global-mini-apps-in-apps).

Global apps are isolated packages. The package sandbox denies direct networking and limits writes
to package, build, and temporary folders. It permits reads from dependencies, the real Node
binary, and the explicit system paths listed in
[TypeScript platform](spec/typescript-platform.md#build-and-process-lifecycle). External file and
HTTP access uses the server-checked permission functions with explicit allow lists from the
package, bounded by the creating user's rights and the agent's usable, delegable grants. The file
functions reuse workspace path protection and retain its known parent-directory replacement race;
they do not offer atomic protection for the whole path.

Isolated packages request package protection even for administrators with
`PROCESS_SANDBOX: "auto"`. Only an administrator's explicitly configured `PROCESS_SANDBOX: "off"`
permits unrestricted direct Node access. The permission checks still apply, and
`actor_program_status` reports `sandbox` as `process` or `disabled`; the app details name it.
Missing prerequisites fail execution without an unprotected fallback. Protected apps require
macOS or Linux with the prerequisites under [Server process sandbox](#server-process-sandbox).

An upgrade that changes the global coordinator's fixed tool inventory takes effect with the next
message after the restart: the coordinator then offers the new authoring, global app, and trigger
tools, and a call of a removed tool is rejected as unknown. Neither its conversation nor normal
runs or apps are reset.

"Reset conversation" resets only the coordinator's model conversation. Its shared global run,
journal, app rooms, state, logs, and triggers remain. The durable reset intent completes a
started reset after a server restart; it does not delete the app workspace.

Triggers are active from activation on; verify an app with a manual trigger and its status. Daily
and weekly triggers use local `HH:MM` and an IANA zone, explicitly resolved and stored at
activation; moving the server or changing its zone does not change an app's stored zone. Missing
spring local times are skipped; repeated autumn local times use the first occurrence. A restart
accepts one overdue occurrence and continues with future times, without a client opening the run.
Server file watches reuse `watchDirectory` with its 150-millisecond debounce and coalesce changes
while a program is busy; they provide no history of changes while observation was stopped.
Failures back off the next automatic occurrence up to one hour. Watch failures and damaged app
records stay visible for the affected app, with "Retry" and "Remove", while healthy apps continue.

Engine restart recovery interrupts open turns and can re-evaluate a TypeScript actor's original
input in a new turn, preserving completed journaled program steps. Triggers finalize their
recorded journal result without queuing the accepted occurrence again. A run stop
holds its automatic triggers, and the host never undoes a deliberate operator stop. Shutdown
clears timers and file watches and cancels managed work through the existing execution lifecycle.

Back up the whole global coordinator run, including its journal, payloads, working files, and actor
programs, using [Data storage and logs](#data-storage-and-logs). Program definitions, trigger
progress, and results are journaled; domain state belongs to each app actor. The bounded recent-log
projection reads ordinary runtime output and turn-failure journal events of the actor's inputs,
without a duplicate log state. Its limits apply to returned data and display, not the append-only
journal. External writes, webhooks, and completed function calls cannot be rolled back if a later
step fails. Restart continuation does not make arbitrary external writes exactly-once; use the
trigger's occurrence key for external idempotency when possible.

Global app rooms use the normal actor-program view, state, and execution-log paths. Registered
operator operations from a view execute under the app actor's current grants, without
inheriting broader run-owner grants. Published functions with external capabilities reject
another actor's call; trigger the app input for that work. An app can notify the current
coordinator only by declaring `overseer_notify`, bounded by `actor.input` delegation and the
user's `ragents.overseer.write`; the delivered input may trigger a model response. Conversation
reset preserves app grants and their stored state. Apps registered before triggers and
permissions moved into actor programs appear as damaged records; remove them and create them
again.
## Time limit of `bash`

A command of the `bash` tool ends after 120 seconds if the call names no `timeout`; a call may
request up to 60 minutes. Like the common agent harnesses, the tool takes `timeout` in
milliseconds (default 120000, at most 3600000; Claude Code stops at 600000, long builds need more
here). Both are in the tool's description, together with
the sentence that builds, test runs, and installations need a larger `timeout`. When the time runs
out, the model gets the output so far, the milliseconds, and the hint to narrow the command, for
example with `rg` instead of `grep -r`, or to pass a larger `timeout`. The server inserts the time
limit into every call; it therefore also applies on a workstation. A background command
(`run_in_background`) has no time limit: it runs until it exits, the agent stops it with `task_stop`,
someone ends it in the Processes view, or the run stops.

`RAGENTS_BASH_TIMEOUT_SECONDS` in the `ragents.workspace` section, or
`RAGENTS__WORKSPACE__RAGENTS_BASH_TIMEOUT_SECONDS` in the server's environment, changes the default,
in seconds:

```ts
"ragents.workspace": {
  RAGENTS_BASH_TIMEOUT_SECONDS: 300, // default for calls without timeout, at most 3600
},
```

The upper limit is 3600 seconds: a larger, a non-positive, or a non-numeric value aborts
startup. A workstation (VS Code extension, `ragents workspace-client`) does not read the
variable; the server's default applies to its runs. Anything that takes longer than an hour
does not go through `bash`, but through a plugin workflow with its own time limit
([plugins.md](spec/plugins.md), Open limits).

## Compaction of the model context

An agent's model context is stored in the journal (`docs/spec/core.md`, Model context and agent
runtime). When it grows too large, the agent runtime compacts it: before each model request,
including requests within a turn, when the estimated next request plus its reasoning/output reserve
would exceed the model window or its configured threshold is crossed, by default after a final response, and
after an overflow error from the provider. Profiles whose threshold leaves insufficient reserve
fail startup with the alias and a valid maximum threshold. Roughly
`keepRecentTokens` of the most recent entries are kept; the rest becomes a summary of at most
`summaryTokens`. Every compaction is recorded as `context.compacted` in the journal, with the
model's regular threshold and its origin (`model` or `catalog`); the chat shows a system line,
`pnpm driver journal <runId>` shows both.

Tool results are bounded before entering the model, including after replay; original journal
entries stay intact. Oversized text is also stored under `sessions/<runId>/attachments/` on
the server and reached through the read-only `@attachments` root for paged reads, independent
of the project's folder. Summary requests use bounded chunks even when the original history exceeds the
model window. A failed overflow recovery leaves the actor available for the next message and
shows a short cause in the chat. Failed compaction diagnostics, including provider details, reach
the server log with run and actor. An unsafe request is never sent after a failed summary.
Summary output allowances include reasoning in addition to the summary text target. The constants and budget
formula are in `docs/spec/core.md`.

Reasoning is returned complete by default, including signed or encrypted state. A single long
tool loop can be summarized at a completed tool boundary and resume from a continuation input;
even an oversized final tool round can leave the active context. The runtime checks the reduced
request before committing its checkpoint. A failed summary replaces nothing, and calls belonging
to another actor never affect this agent's compaction or usage estimate.

Only for a model that ignores earlier turns, set `reasoningReplay: "current-turn"` explicitly on
its alias or `MODEL_PROVIDERS.models` entry. The default is `"all"`. Current-turn reasoning remains
complete through tool calls and steering, and originals stay loadable in the unchanged journal.
Provider continuity requirements and restrictions are in `docs/spec/core.md`; the option and relay
behavior are in `docs/spec/profiles.md`.

`core`, `showcase`, and `developer` include `ragents.compaction`. It spends up to half of
`keepRecentTokens` on pinned results and recent file excerpts, with bounded recovery notes and
the remaining budget for recent messages. Original results stay in the journal; the recovery
functions are described in [usage.md](usage.md#keep-and-restore-context). A failed or truncated
summary writes no checkpoint. Removing the plugin from `host.PLUGINS` removes its retention
policy and tools while ordinary compaction and existing checkpoints keep working.

The compaction settings belong to the model. A profile sets them per
alias in `MODEL_ALIASES` in the `host` section (rules in `docs/spec/profiles.md`); a relay client
takes them over from the server. A configured model without an alias uses the runtime default:
from `contextWindow - 16384` tokens, with `keepRecentTokens` 20000 and a summary of up to 13107
tokens. `contextWindow` is the profile's usable limit for that model. When an upstream routes to
endpoints with different windows, declare a limit all allowed endpoints can handle or use an alias
with a smaller compaction threshold.

To make use of the time between messages, set `idleThreshold` on an alias and restart the
server. This example starts summarizing after a completed turn above 3,000 tokens. The regular
threshold is 4,000 tokens.

```typescript
{ alias: "demo-compact", model: "local/example-model",
  compaction: { threshold: 4_000, idleThreshold: 3_000, keepRecentTokens: 1_000, summaryTokens: 1_000 } },
```

New input cancels an unfinished idle summary. The next turn starts with the previous context
and checks its regular limit before dispatch. Omit `idleThreshold` to disable compaction at rest.

Set `onInstructionChange: true` in the same `compaction` object to summarize the full active
history before a new turn uses changed instructions. A change to a tool description or schema
counts even if the tool keeps its name. For example, after deploying a revised prompt, the agent
summarizes earlier work before answering the next message with that prompt. This can happen
below both token thresholds. Changing the workspace directory or an MCP connection status
alone does not trigger a summary. Changes to an MCP server's instructions or exposed tools do.
The default is `false`. Older journal entries with no fingerprint do not by themselves trigger a summary.

Set `maskThreshold` in the same `compaction` object to mask older tool results before a summary
is due. Above that many tokens, the agent replaces the tool results outside its recent part with
one-line references such as
`Masked tool result result-7: read(file_path="src/app.ts", limit=400) returned 12408 characters. context_recall restores it by this reference.`
The model restores one with `context_recall` when it needs it; the journal and the chat keep every
result in full. A long tool loop of file reads and searches thus stays far below the compaction
threshold, and its own work stays verbatim instead of being summarized.

```typescript
{ alias: "demo-masked", model: "local/example-model",
  compaction: { threshold: 100_000, maskThreshold: 50_000, keepRecentTokens: 16_000, summaryTokens: 8_000 } },
```

Start with about half of `threshold`; the value must stay below `threshold` and above
`keepRecentTokens`. Masking needs `ragents.compaction` in `host.PLUGINS`, otherwise the server
refuses to start, and it applies only to agents that have `context_recall`; others behave as
without the value. Pinned, recent, newest-only, and small results stay in full.

Each masking changes the context once, so the provider's prompt cache misses for the next request.
The agent masks only in batches that free at least an eighth of the request, which the cheaper
requests after it repay within about eight model calls, and between batches every request reuses
the cached prefix. A lower value saves more tokens per request but masks earlier and more often,
including results the model may still want; a value close to `threshold` masks rarely and leaves
most of the work to compaction. Omit `maskThreshold` to keep the context exactly as before.

## Data storage and logs

The server measures event loop delay and checks it once per minute. If the maximum reaches one
second, it logs one warning with that minute's maximum and p99 delay, then resets the histogram.
For example: `Event loop blocked for up to 2.4 s in the last minute (p99 1.9 s)`.
The monitoring timer does not keep the process alive and stops during shutdown.

By default, each profile is stored under `~/.local/share/ragents/<profile>`, on Windows under
`%LOCALAPPDATA%\ragents\<profile>`. `RAGENTS_HOME` replaces the folder above the profiles, see
[RAgents inside your own application](#ragents-inside-your-own-application). The order
is `DATA_DIR` from the environment, `host.DATA_DIR` from the profile file, then this default.
This applies to `scripts/start.sh` and to starting the server directly. Before the build or the
server initialization, existing path ancestors including symlink targets are checked:
`.git`, `pnpm-workspace.yaml`, and `package.json` are not permitted there, unless `RAGENTS_HOME` is
set. That way build tools
do not pick up configuration of the RAgents source tree. An explicit external path remains a
valid setting. Below the data folder, next to the runtime data, lies `tools/<plugin-id>/`: the
tools that `pnpm provision` fetches for the plugins of this profile.

VS Code starts local profiles under the default profile folder, with a separate
`workspaces/<folder-name>-<hash>/` for each absolute folder or workspace file path and
`workspaces/no-folder/` for empty windows. Fetched profiles use their cached data folder as
the base. Tools, model preferences, downloaded packages, build caches and the unrestricted
NuGet cache are shared. Each workspace keeps its journals, artifacts, session files,
coordinator, read markers, access state, logs and recovery files together.

Earlier runs stay in the profile folder. Start `ragents start developer` or
`ragents start /path/to/ragents.config.example.ts` with that profile's data directory and
open the printed URL. If the profile overrides storage, set `DATA_DIR` to the original folder.
No run files move on upgrade. Use `ragents hosts` to identify a live writer before closing its
window or stopping its process. After a crash, dead owners are reclaimed automatically.
Allow 30 seconds for an incomplete lock to expire. Protect the private `hosts/` directory
beside the profile folders and each workspace's `vscode-host.json`. Both can contain tokens.

For a deliberate move, first stop the server and its run processes. Move the entire profile
folder including journals, payloads, working directories, and plugin states. If stored runs
contain absolute old
paths, an explicitly created symlink from the old to the new profile folder can preserve these
references. Startup does not create this link itself and does not rewrite any journals. The
physical new storage must be outside a Git/package project.

A run's storage is spread over a few fixed directories and fully mapped in the journal.
`apps/server/src/layout.ts` owns the product-neutral run, `sessions/`, archive, and log paths.
Plugin storage is pure convention and cannot be declared: `host.storage` provides
`plugins/<pluginId>/` globally and `sessions/<runId>/plugins/<pluginId>/` per run.

```
${DATA_DIR}/
  runs/<runId>/journal.jsonl      compact engine journal v14 with commands and events, including
                                  the agents' model contexts
  runs/<runId>/payloads/          immutable large JSON contents, one file per SHA-256
  artifacts/<sha256>              immutable artifact contents, including the media of the model contexts
  sessions/                       0711 root: traversable, but not listable
    <runId>/                      0711 root
      attachments/                chat files and full oversized tool results (`@attachments`),
                                  read-only to model file tools and restricted server processes
      plugins/                    0711 root - exactly one subfolder per plugin
        ragents.documents/
          documents/              the run's document store (`@documents`), without DOCUMENTS_DIR
        ragents.workspace/
          workspace/              empty working directory with binding fresh, filled by a resolver plugin;
                                  if the contribution brings its own kind, its folder lives in that plugin's storage
          server/                 only when needed: with a binding to a workstation the folder for
                                  typescript_eval, actor programs, and calls on roots
                                  of the server that run on the server; on the server
                                  for calls on those roots while the run's own folder is gone
          home/                   HOME of the sandbox
      tmp/                        the run's temp folder in the process sandbox (TMPDIR)
  delete-intents/                 0700 root - recorded deletion intents
    <runId>.json                  0600 root - a deletion interrupted by a crash is
                                  recognized by it on the next start and completed
  recovery/                       0700 root - recovery data per run; moves into the
                                  archive on deletion (nothing stores anything there yet)
  archive/<runId>/                recovery data and journal of deleted runs, for
                                  journals before format 7 also their sessions under chat/
  transfer/                       working folder of the run transfer: manifest.json during an
                                  export, import/ during an import; both are removed
                                  afterwards
  plugins/<pluginId>/             global storage per plugin, where needed
  logs/server.log                 server run, HTTP access, errors, crashes (rotation 32 MB x3)
```

`plugins/ragents.actor-programs/build-cache/` holds the type checks and builds of actor program
packages that runs share, at most 256 files and 128 MiB. It is a cache: deleting it while the server
is stopped only costs the checks again.

Server-provided profiles (`pnpm connect`) are stored alongside under
`~/.local/share/ragents/remote/<host>/<profile>/`: `profiles/<version>/` per fetched version and
`data/` as the `DATA_DIR` of the local server with the same structure as above.

A single run does not change servers by hand, but with `pnpm run-transfer` (see
"Transfer a run"). A journal backup or manual move always covers the entire `runs/<runId>/` folder,
that is, also `payloads/`. The single JSONL file is not enough when contents are stored externally.
Archiving deleted runs takes over this folder completely. Other run data such as
working files and the contents under `artifacts/` remain required in addition. Journals of earlier file formats
are rejected for the affected run; the server starts anyway. Damaged or incomplete journals and
missing content files also affect only their run. The server log names the run ID, file path,
and cause. Blocked runs appear in the run list as locked with this cause (`locked`); Web and
VS Code do not open them, but offer to delete them. A journal that could not be loaded names no
owner; with sign-in, only someone with `runs.read.all` therefore sees and deletes the run. Every
other access reports the error `journal-unavailable` (status 409). The files are kept and are not
automatically migrated, moved, or deleted; only an explicit deletion moves them unchanged into
the archive. Pending delete intents are retried at startup and shutdown. A failed deletion keeps
its intent and remaining files, logs the cause, and shows the run as locked; it does not prevent
server start or shutdown. The run's delete action can retry the cleanup.
An old or damaged journal of the global coordinator does not prevent server start either.
Its conversation reset preserves the shared journal and cannot unlock it. A deliberate journal
repair followed by a restart can make the existing storage usable again.
A completely fresh data set is not required.

Workspace resolution failures at startup or on first use also lock only the affected run with their cause.
The journal and its ownership remain available for access checks, the working files stay in
place, and the scheduler does not execute the run. Fix the workspace prerequisite and restart
to retry resolution. A disconnected workstation retains its usual connection state.

There are no automatic migrations and no search for old data paths. Existing data is only moved
on explicit request while the server is stopped; the server moves nothing itself and deletes no
old data.

Reading: `tail -200 ${DATA_DIR}/logs/server.log`, `pnpm driver journal <runId>` for a run's journal including model inputs and compactions.

The permissions are set so that a run reaches its own working directory, but can neither list the
neighboring runs nor read their chat and plugin logs. The plugin logs survive a stop; a plugin
log is continued per start with a `=== Start: ... ===` line instead of being overwritten. Only
paths go into the log, never query strings, so that no access token ends up on disk.

The run ID connects these directories.

## Read CLAUDE.md, AGENTS.md and project memory

In your own profile add `"ragents.project-context"` after `"ragents.workspace"` in
`host.PLUGINS`. Restart the server and choose the project folder on the server or workstation.
The agent reads project instructions, matching rules and Claude Code memory on that machine.
It uses AGENTS.md when there are no project CLAUDE files. To use both and keep memory read-only,
add this section to the profile.

```ts
"ragents.project-context": {
  PROJECT_CONTEXT_MODE: "claude-md-and-agents-md",
  PROJECT_CONTEXT_MEMORY_WRITE: false,
},
```

The agent picks up changes to the memory index and pinned notes on the next turn. With
`compaction.onInstructionChange` enabled, changing those notes alone preserves the conversation
without an extra summary. If loading fails, fix the cause shown in the chat and send another
message to retry.

Only enable this for trusted projects and users. Even a strict run can send parent instructions
and personal files under `~/.claude` to the model and record them in the journal. Set
`PROJECT_CONTEXT_USER_DIRECTORY: null` for project files alone. With writes enabled, review new
notes in the memory folder's `ragents-inbox`. See [Project context](spec/plugins.md#project-context)
for all settings and the journal report.

## Isolation per run

Every run works in its own working directory and its own file storage.
Which folder that is, the "Workspace" start option determines at startup with two settings:
"Machine" is the server or a connected workstation (such as the VS Code extension), "Folder" is a
new one per run or an existing one whose absolute path you enter or take from the offered folders
of the workstation. On the server, the new folder lives under the runtime data, on a workstation
in its data folder under `workspace/runs/<run-id>` (on macOS and Linux
`~/.local/share/ragents`); a profile can replace it with its own, such as a worktree per run,
and then offers it only where it can provide it. An existing folder is never touched when the run
is deleted, a new one disappears with it; if the workstation is not connected at deletion, its
folder stays. With a workstation, everything that touches the folder runs where it is located:
tools, language servers, the Files tab, the Processes view, and the browser of the browser check.
New attachments and full oversized tool results stay in the run's storage on the server;
they create no files in an existing project checkout. Old files under the working folder's
`attachments/` stay where they are, and existing journal references remain valid without migration.
The server's roots, `@actors` of the actor programs, `@skills/<name>` of the skills, and the
read-only `@attachments` of stored attachments, are still
reached by file tools and language servers through their alias, and a Bash with such an alias as
`cwd` runs on the server in the run's process sandbox.
Path checks, ownership of a workstation, sign-in over the network, and the errors on a
disconnected connection are in [plugins.md](spec/plugins.md) under "Workspace, sandbox tools, and
processes".

Without VS Code, `pnpm workspace-client <server-url> [folders ...]` registers the same workstation
from the command line. Credentials and process ownership are described under
[Run a CLI workstation](#run-a-cli-workstation).
Workstation and server need the same executor version; if a workstation brings a different one,
the server rejects the registration with both versions and names what to update: for an older
workstation the RAgents extension or `@schlenkr/ragents` there, for a newer one the server.
Likewise, both need the same plugin contributions to the executor, such as the language servers
and the browser: the server names them before registration. Both clients select the host in the
server's exact version from `ragents.plugins.bootstrap`, from its release archive or, for a local
build, from the verified server download, and reuse cached hosts. See [Run a CLI workstation](#run-a-cli-workstation)
and [Run panel and VS Code extension](usage.md#run-panel-and-vs-code-extension) for the caches
and progress. A machine that connects only to remote servers needs no local profile or
distributing server. An extension started from a checkout uses that checkout instead; a different
package version, contribution state, or missing bundle fails registration with its cause. The VS Code extension shows such a
rejection as an error with the server's cause; a different release alone shows no notice, only a
different extension interface does ([usage.md](usage.md), Run panel and VS Code extension). The
server names its version and its interface number in the bootstrap (`version` and `extensionApi`
in `ragents.plugins.bootstrap`); the workstation's host follows the version.
The workstation reads the tools of these contributions from its own process environment, not from
the server's profile: before registration it provisions with its selected host, stores Roslyn and fsautocomplete
under `~/.local/share/ragents/workspace/tools/<plugin-id>/`, and fetches Chromium into
Playwright's browser cache; TypeScript and `playwright-core` come from the host folder.
`RAGENTS__LSP_ROSLYN__ROSLYN_LANGUAGE_SERVER`, `RAGENTS__LSP_FSHARP__FSHARP_LANGUAGE_SERVER`, and
`RAGENTS__BROWSER__BROWSER_EXECUTABLE_PATH` override this.
The VS Code extension provisions once per selected host during an activation, before registration,
and writes the report to its `RAgents` output channel. The Server entry shows fetching and
provisioning progress; if the host cannot be fetched, the cause stays there. Every registration
selects and verifies the server's exact host version and provisions its tools, even if no
contributions are requested. `HOME` stays the developer's home, so that
Git, SSH, and NuGet work with their credentials; language server logs end up under `os.tmpdir()`. Every tool call of the model
appears as one line on stdout (run ID, tool, duration, `ok` or error text); the VS Code extension
writes the same line to its `RAgents` output channel. Queries from the interface, such as the
Files tab or the Processes view every two seconds, do not appear there.
