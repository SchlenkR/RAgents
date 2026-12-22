# Distributed work

Run the host locally or remotely, keep tools beside the project, and move runs between servers.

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

For an npx invocation without a global install, see [Install from npm](guide-getting-started.html#install-from-npm).

Node.js 22.19 or newer is required, without Git, pnpm, or a source build. The subcommands are:

- `ragents run <folder> "<task>"`, `send`, `journal`, and `stop` let an agent work on a project.
- `ragents acp` serves stable Agent Client Protocol v1 over stdio for editors; see
  [Connect an editor over ACP](guide-clients.html#connect-an-editor-over-acp).
- `ragents ahp [--port <n>]` serves the Agent Host Protocol on 127.0.0.1 for the Agents window of
  VS Code; see [Show RAgents in the Agents window of VS Code](guide-clients.html#show-ragents-in-the-agents-window-of-vs-code).
- `ragents connect <server-url>` fetches a client profile with its plugin bundles, provisions
  tools, and starts a server. It supports `--port <n>`, `--bind-address <address>`, `--clean`,
  `--no-start`, and `--set`, like `pnpm connect`.
- `ragents start <profile|path> [--no-web] [--set <plugin>.<KEY>=<value>]` starts an included profile (`core`, `developer`, or `showcase`),
  a custom `ragents.config.<profile>.ts` anywhere on disk, or a previously fetched version.
- `ragents provision [<profile>|--workspace]` installs only the required tools.
- `ragents workspace-client <server-url> [folders ...]` registers this machine as a workspace.
- `ragents call <method> [json-params|-] [--raw]` calls a running host; `call --list` lists its
  methods. Host selection and authentication match the agent commands; see [usage](../usage.md#control-ragents-as-an-agent).
- `ragents plugin build <folder...>` builds plugin sources into bundles, with type checks; see
  [Build and ship a plugin](guide-plugins.html).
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
`ragents.product`, then restart the host. See [Model tools and system prompt](../spec/profiles.md#model-tools-and-system-prompt).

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
server's version as described under Run panel and VS Code extension in [usage.md](../usage.md).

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
[development.md](../development.md#building-and-publishing-the-package).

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
reach public web domains by default. Rules and limits are in [plugins.md](../spec/plugins.md) under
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
[usage.md](../usage.md#create-your-first-run).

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
[plugins.md](../spec/plugins.md#workspace-sandbox-tools-and-processes).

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
in [plugins.md](../spec/plugins.md) under "Outbound TCP targets". Named-instance resolution runs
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
run's sandbox service (`commands.run.publishPorts`, [plugin spec](../spec/plugins.md#workspace-sandbox-tools-and-processes)).
On Linux this bridges the command's private network namespace to the server's `127.0.0.1` on
exactly those ports; an occupied port is an error. The bridge lasts until the command ends or
is stopped, including run stop and deletion. No extra Linux dependency is needed beyond the
sandbox prerequisites. On macOS and workstations the transport needs no bridge. Browser origins
and outbound domain permissions still need their separate configuration; neither can publish
a listener from another network namespace.
