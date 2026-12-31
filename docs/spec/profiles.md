# Profiles and configuration

## Profiles

The repository ships three neutral profiles: `core` is the workshop with 23 plugins and
without examples, `showcase` is the same profile plus the example plugin `ragents.reference`, and
`developer` is the programming profile for working on your own machine (workspace, documents,
browser, orchestration, Roslyn with the solution loaded at run start, FSAC, and TypeScript,
without sign-in through `anonymousUser`, models through OpenRouter with `OPENROUTER_API_KEY`). Templates for your own profiles are `core` (real
profile) and `developer` (ad-hoc profile); there is no separate example file.

| Profile | Port | Sign-in | Examples from `ragents.reference` |
| --- | --- | --- | --- |
| `core` | 4710 | off without a user list, `ACCESS_TOKEN` possible | no |
| `showcase` | 4713 | like `core` | yes, 27 skills and 8 run scripts |
| `developer` | 4715 | `anonymousUser` with all permissions | no |

The server port is under `host.PORT` in the profile file: `core` uses 4710, `showcase` 4713,
`developer` 4715. An explicitly set `PORT` overrides this default. Integers
from 1 to 65535 are allowed; `PORT=0` is not a start mode. `scripts/start.sh` checks the fixed port
before the start. The server checks it again after loading the configuration, before it
initializes plugins. A port in use is a clear start error; neither is another address chosen nor
is a running instance terminated. The start message names the fixed URL and storage location.

`host.BIND_ADDRESS` names the interface the server listens on. Without it, a profile without
`users` listens on `127.0.0.1`, including profiles with `anonymousUser` or `ACCESS_TOKEN`;
a profile with sign-in keeps listening on all interfaces. Set `host.BIND_ADDRESS: "0.0.0.0"`
or `"::"` explicitly to expose an anonymous profile to other machines. An explicitly set
`BIND_ADDRESS` overrides the profile, and
`--bind-address` of the server, of `ragents start`, and of `ragents connect` overrides both. The value
is an IPv4 or IPv6 address without brackets, port, or zone, or `localhost`, which the system
resolves to one loopback address; `0.0.0.0` and `::` stay all interfaces. Any other value, an
empty one included, is a hard start error that names the value (`apps/server/src/bind-address.ts`).
The key is not called `HOST` because shells such as zsh and tcsh define `HOST` as the machine
name. With an address, the port check of the server and of `scripts/start.sh` tries that address
only, and an address the machine does not have is a start error. The start message, the address
that `ragents run`, the remembered `host.json`, and the dev mode's `API_TARGET` use, and
`RAGENTS_API_BASE_URL` for the host's own tools name the interface actually bound; only all
interfaces are reached as `localhost`, for the host's own tools as `127.0.0.1`.

`host.ALLOWED_ORIGINS` is an optional array of exact HTTP or HTTPS origins, default `[]`.
The environment variable `ALLOWED_ORIGINS` overrides it as a JSON array or comma-separated list.
For example, `ALLOWED_ORIGINS: ["https://portal.example"]` permits that browser origin through
the host's origin check. Paths, credentials, queries, fragments, wildcards, and `null` are
invalid settings. This check applies to RPC POSTs, RPC streams, all state-changing HTTP methods
and WebSocket upgrades, independently of sign-in or bearer tokens. A present foreign Origin
receives HTTP 403 with `origin-denied` before authentication or dispatch. Without Origin, native
clients stay allowed unless `Sec-Fetch-Site` identifies a cross-site browser request. An explicitly
allowed Origin takes precedence over that fetch metadata. Browser CORS rules still apply.

The own origin uses the request's Host and HTTP/TLS scheme. A reverse proxy must preserve Host
and set `X-Forwarded-Proto` to `http` or `https` to identify its external scheme. The VS Code
extension, workstation clients, package CLI and model-relay clients use Node requests without
Origin. The VS Code server iframe calls from the server origin; sandboxed mini-apps use their
MessageChannel bridge to that parent rather than direct HTTP. Vite's proxy preserves the browser
Host. These clients need no additional allowed origins.

`host.RESUME_AFTER_RESTART` is a boolean, default `true`. Its variable
`RAGENTS__HOST__RESUME_AFTER_RESTART` accepts only `true` and `false`. Setting it to `false` prevents automatic continuation of turns interrupted
by a server stop for every run in the profile. The existing run start option
`ragents.resume-after-restart` accepts `"on"` or `"off"`, default `"on"`; its interface label is
"After restart", with "Continue" and "Stay interrupted" choices. A run cannot override a
profile-level `false`. Startup records the disabled outcome once for each affected turn rather
than reviving it if the setting changes later. The recovery boundary and crash-loop guard are
in [core.md](core.md#continue-after-a-server-restart).

With `--dev`, the backend port stays the same. Vite always uses the backend port plus 1000, so
5710 for `core`, with `strictPort`; `API_TARGET` points to the configured backend. Both ports are
checked beforehand and must differ. A standalone `pnpm dev:web` uses port 5710 and
`http://localhost:4710` as proxy target, also with `strictPort`.

Plugins are found at RUNTIME, not wired in at compile time, and only as finished bundles. An
identifier in the profile is a built-in bundle under `bundles/<id>/` (built with
`pnpm build:plugins` from `plugins/<id>/`), a path is a bundle folder anywhere; the folder name IS
the plugin ID, the entry point is `ragents-bundle.json` (`profile/plugin-discovery.ts`, manifest in
`profile/bundle-manifest.ts`, roots from `plugin-support/plugins-root.ts`). Only what the profile
names is loaded, namely through `await import()` of `server/index.js`. A source folder instead of a
bundle, a missing bundle, and a bundle with a different format or a different host API are hard
errors that name the command to build; details in the section Bundle, build tool, and host API in
[plugins.md](plugins.md).

`PRODUCT_PROFILE` (`core`, `showcase`, `developer`; no default, missing or unknown is a hard start
error) selects the profile file `ragents.config.<profile>.ts` (product descriptor + plugin list of
plain string IDs); the optional variable `PLUGINS` (comma-separated plugin IDs) overrides the plugin
list of the profile file; the product descriptor stays that of the profile file. An unknown plugin
ID, a missing `requires`, and a violated order abort the start hard - checked BEFORE any plugin is
built (`profile/compose.ts`).

In the web there is no plugin list at build time: the host's web is the same for every profile,
`ragents.plugins.bootstrap` names the addresses of its web half for each active plugin, and the web
loads them through `import(url)` from the server (`apps/web/src/PluginActivation.ts`,
`plugin-bootstrap.ts`). A web half that does not load or reports a different identifier stays a
hard error.

The values themselves come from ONE TypeScript configuration PER PROFILE
(`ragents.config.<profile>.ts`, sections per plugin ID plus `host`; loaded by
`apps/server/src/config-file.ts`, selected solely through `PRODUCT_PROFILE`): it is loaded before
any other module and materialized in `process.env` under the variable name of its path (section
Values from the environment), only for keys that are not yet set there - set variables therefore win
per key, and server configuration consumers (`declaredEnvironment(section, descriptors)`, `config.ts`)
read from the environment. Model-code child processes receive a separate
allowlisted environment, not this configuration map. Service secrets are
in the file as `env("ENV_NAME")` references. The separate `users` export also allows passwords in
plain text on explicit request.

Besides `config`, `users`, and `anonymousUser`, a profile file can have a fourth export
`defaultStartEntry`: the identifier of the template that a new run takes without a selection.

```ts
export const defaultStartEntry = "ragents.reference.word-game";
```

The value is a string in the form of a template identifier (`config-file.ts`,
`resolveDefaultStartEntry`); it is not materialized in the environment. When sealing the
`PluginHost` (`profile/compose.ts` passes it on as `defaultStartEntry`), the start checks that a
plugin of the profile has registered exactly this template; otherwise it aborts with the list of
registered templates. `ragents.plugins.bootstrap` delivers it as `defaultStartEntry` only to users
for whom the template is allowed (`publicProfile`); without that, the field is missing and the
other templates remain. The default is the primary button or first tile in Runs in both hosts
and the first row of the selected server's `RAgents: New run` picker in VS Code
([usage.md](../usage.md), section Run panel and VS Code extension). `core`, `showcase`, and
`developer` set no default.

Validation is against the ONE truth of the declared descriptors, now in two stages. The COMPILER
already checks: `apps/server/src/config-definition.ts` derives the type `RAgentsConfig` from
`hostConfigDescriptors` and the descriptors of the plugins (pure type imports, not present at
runtime), so that an unknown section, an unknown key, and a secret in plain text break the build.
What remains at START: a missing reference and the check
of every plugin section after composition against the configuration declarations registered in the
`PluginHost`; sections of known but inactive plugins are ignored with a notice. Lists are real
arrays in the file and travel through the server environment as JSON - `process.env` is a string
map used by trusted server configuration, not inherited by model-code child processes.
Plugin sections accept structured JSON: primitives, null, objects, and arrays of objects.
Nested `env("NAME")` references are resolved while loading the profile; missing variables and
plain-text keys ending in `_KEY`, `_TOKEN`, `_SECRET`, `_PASSWORD`, or `_PAT` fail at any depth.
The plugin validates the shape of its own structured value at startup, including unknown fields.
`MODEL_ALIASES` and `MODEL_PROVIDERS` retain their dedicated host validation and also travel as JSON.

The server records every `env("NAME")` reference, including nested values and user credentials,
and its resolved value. Its shared child-process allowlist excludes those names and values,
configuration destinations containing references or declared secrets, and provider credentials
even if a name would otherwise be allowed. No `RAGENTS__` variable reaches such a process,
whatever its key, and the value of one whose key is declared as a secret or ends like one is
excluded under any other name as well. Literal operational settings such as paths, locale,
and toolchain settings may remain if allowlisted. This applies to snippets, actor backends and tests, workspace commands, Bash,
background processes, language servers, and executor contributions on the server. Workstations
use their own machine environment.

The section is a namespace: two plugins can declare the same key with different values, and each
reads its own.

### Values from the environment

An environment variable overrides one value of the profile file by its path, for example the key
`ROSLYN_SOLUTION_PREFERRED` of the plugin `ragents.lsp-roslyn` for one start:

```sh
RAGENTS__LSP_ROSLYN__ROSLYN_SOLUTION_PREFERRED=src/Main.sln ragents start developer
```

The name is `RAGENTS__<PLUGIN>__<KEY>`. `<PLUGIN>` is the plugin ID in upper case, with `_` for every
character that is neither a letter nor a digit; built-in plugins drop the leading `ragents.`. The
plugin `acme.tickets` has `RAGENTS__ACME_TICKETS__<KEY>`, the section `host` has
`RAGENTS__HOST__<KEY>`. `<KEY>` is the key as the profile spells it. Lists and objects are JSON.
`apps/server/src/configuration-variables.ts` owns these names.

At startup every `RAGENTS__` variable must match a known plugin and one of its declared keys:

- A name without a known plugin or with an undeclared key aborts the start. The message names the
  nearest valid spelling and what is known.
- A variable of a known but inactive plugin is ignored with a notice, like its section in the file.
- Two known plugin IDs with the same `<PLUGIN>` abort the start, because no variable could tell them apart.
- The bare name of a declared key overrides nothing. If the environment sets it, the start aborts
  and names the variable to use instead. The names a profile file reads itself are exempt, so
  `RELAY_TOKEN: env("RELAY_TOKEN")` stays valid.

Launchers, containers, and the VS Code extension set some host values before a profile is known.
Only these keys of the section `host` also keep their bare name: `PORT`, `BIND_ADDRESS`,
`ALLOWED_ORIGINS`, `DATA_DIR`, `PLUGINS`, `PRODUCT_PROFILE`, `PRODUCT_ID`, `PRODUCT_TITLE`,
`RAGENTS_HOST_TARBALL`, and `ACCESS_TOKEN`. If both names are set, the path wins, and
the command line wins over both. Variables that belong to no profile key are no
configuration values and keep their names, among them `PRODUCT_PROFILE_FILE`, `RAGENTS_URL`,
`RAGENTS_TOKEN`, `RAGENTS_PROFILE`, and `RAGENTS_HOST_KIND`.

The VS Code extension also starts hosts older than host API 26, because a server that distributes a
profile decides the version. Those read only bare names, so the extension reads the host API number of the
host it is about to start and passes `PROCESS_SANDBOX`, `RAGENTS_BASH`, and `RAGENTS_RG` under the name
that host understands (`apps/vscode/src/host-settings.ts`). If the number cannot be determined, the
host does not start. A user's own value may have either name, and the path wins if both are set: `PROCESS_SANDBOX` replaces
the extension's default `off`, `RAGENTS_BASH` and `RAGENTS_RG` apply where the extension bundles no such
tool. The extension translates no other variable. An older host ignores any other `RAGENTS__` variable
without a message.

A workstation has no profile and no such check. Its tools read `RAGENTS__LSP_ROSLYN__ROSLYN_LANGUAGE_SERVER`,
`RAGENTS__LSP_FSHARP__FSHARP_LANGUAGE_SERVER`, `RAGENTS__BROWSER__BROWSER_EXECUTABLE_PATH`,
`RAGENTS__BROWSER__BROWSER_CHROMIUM_SANDBOX`, and `RAGENTS__BROWSER__BROWSER_INSECURE_HOSTS` from the environment
of that machine. `browser-control` belongs to no profile and keeps the names without a plugin.

### Values from the command line

Every command that can start a host takes the same values as `--set <plugin>.<KEY>=<value>`: `ragents start`,
`run`, `connect`, `acp`, and `ahp`, and the server itself (`apps/server/src/main.ts`).

```sh
ragents start developer --set lsp-roslyn.ROSLYN_SOLUTION_PREFERRED=src/Main.sln --set host.PORT=4725
```

The option is repeatable. The key is the part after the last dot before the first `=`, because a plugin
ID can contain dots (`acme.tickets.LABEL`); built-in plugins may drop the leading `ragents.`, and
`host.<KEY>` names the host section. Everything after the first `=` is the value, an empty one included.

The command line wins over the environment, which wins over the profile file. `parseSetting` and
`applySettings` (`apps/server/src/configuration-variables.ts`) put each value in the place of the
`RAGENTS__` variable with the same path, so resolution, checks, and errors are the same; an error
names the `--set` spelling.

- The same path twice, or a path that `--port`, `--bind-address`, or `--data-dir` of the same command
  also names, is an error. These switches stay as short forms, `--port 0` included, which `host.PORT` does not accept.
- A secret is refused, because every process list shows the command line; the message names the
  variable to use. A key that ends like a secret is refused before anything starts, any other key that
  the plugin declares as a secret when the host checks its configuration.
- The values take effect only when a host starts. If `ragents run`, `ragents acp`, or `ragents ahp` finds a running
  host, it fails before it creates a run and names the command that stops the host. `connect --no-start`
  refuses the option.

### The core profile

The `core` profile (product ID `ragents`) is the neutral RAgents variant. It boots without any
product-specific plugin with one workspace per run, chosen as a start option (machine: server or
connected workstation; folder: new per run or existing), and is thus at the same time the living
removal test: chat, agents, surface, TypeScript actors, documents, and questions work without
a domain plugin. The neutral counterparts `ragents.product` (declared agents, models, prompts) and
`ragents.workspace` (working directory per run + sandbox tools from `plugin-support`) provide the
mandatory contracts `ProductRuntime` and `WorkspaceRuntime`. A profile with its own kind of
workspace does not replace `ragents.workspace` but contributes it through `workspaceResolverToken`
(section Ownership per facet in `plugins.md`); the workspace thus still has exactly one owner.

The `ragents.workspace` section accepts these optional settings.

- `PROCESS_SANDBOX` and `PROCESS_SANDBOX_NETWORK` control the
  [server process sandbox](../operations.md#server-process-sandbox).
- `WORKSTATION_ACCESS_DEFAULT` sets the initial access for new runs bound to a workstation
  folder. It accepts `"strict"` (default), `"auto"` or `"full"`. Any other value, or `"auto"`
  without `AUTO_ACCESS_MODEL`, stops server startup.
- `AUTO_ACCESS_MODEL` names the model that checks the calls of runs with Auto access, as an alias
  from `MODEL_ALIASES` or as `"<provider>/<model>"` with a provider from `MODEL_PROVIDERS`. Without
  it nobody can choose that level ([operations.md](../operations.md#auto-access)).
- `AUTO_ACCESS_LIMITS` sets the two probabilities at which the check stops a call, by default
  `{ consequential: 0.2, requested: 0.9 }`.
- `AUTO_ACCESS_ENVIRONMENT` is a list of sentences that tell the check what is shared or live.
- `RAGENTS_BASH` and `RAGENTS_RG` select Bash and ripgrep on the server.
- `RAGENTS_BASH_TIMEOUT_SECONDS` sets the default timeout for Bash calls.

None of the three profiles enables `ragents.project-context`. Add it after `ragents.workspace`
in a trusted profile to read instructions, rules and memory on the folder's machine. Its optional
section uses the [project context settings](plugins.md#project-context), all prefixed with
`PROJECT_CONTEXT_`. Paths with `~/` travel unchanged to the executor.

Plugin list of `core` in order: `ragents.orchestration`, `ragents.workspace`, `ragents.compaction`, `ragents.product`,
`ragents.overseer`, `ragents.activity`, `ragents.processes`, `ragents.documents`,
`ragents.browser`, `ragents.mcp`, `ragents.ask`, `ragents.suggestions`, `ragents.acp`, `ragents.todo`, `ragents.watch`,
`ragents.actor-programs`, `ragents.global-apps`, `ragents.lsp-roslyn`, `ragents.lsp-fsharp`, `ragents.lsp-typescript`,
`ragents.model-relay`, `ragents.profile-distribution`.

The `showcase` profile (product ID `ragents-showcase`, port 4713) is the same setup plus
`ragents.reference` after `ragents.global-apps`; sign-in, models, and language servers match
`core`. This keeps `core` the template for a real profile, while the bundled examples stay in the
repository as teaching material and are available with `./start.sh showcase`. The internally
generated reference and the built-in help are generated from `showcase`
(`scripts/homepage/homepage-catalog.ts` reads its plugin list), so that they keep showing the
examples.

The `developer` profile (product ID `ragents-developer`, port 4715) is the smaller selection for
working on a project: `ragents.orchestration`, `ragents.workspace`, `ragents.compaction`, `ragents.product`,
`ragents.documents`, `ragents.browser`, `ragents.mcp`, `ragents.ask`, `ragents.acp`, `ragents.todo`, `ragents.watch`,
`ragents.actor-programs`, `ragents.overseer`, `ragents.global-apps`, `ragents.activity`, `ragents.processes`, `ragents.lsp-roslyn`,
`ragents.lsp-fsharp`, `ragents.lsp-typescript`. `ROSLYN_SOLUTION_ON_START` is `on`, so C# diagnostics start with the run
(one solution loads directly, several are offered as a question). It has no `users` but an
`anonymousUser` with all permissions, because it runs on your own machine, and gets its models
through OpenRouter from `OPENROUTER_API_KEY`. It is the default profile of the agent subcommands
(`ragents run`, section Control RAgents as an agent in [usage.md](../usage.md)) and the template
for an ad-hoc profile: copy the file, rename it, change port, product descriptor, plugins, and
models.

`ragents.overseer` adds the global coordinator in the header of the interface. The plugin is also
included in the example profile. Its run and the run references stay in the respective profile
data directory; access does not span separately started profiles. A local profile file must list
the plugin explicitly.

The global coordinator has its own model and reasoning selection, stored in the respective profile
data directory. Set `GLOBAL_AGENT` in `ragents.overseer` to choose a declared agent for this chat,
or omit it to use `DEFAULT_AGENT`. Its definition supplies the preamble, optional suffix,
capabilities, initial model and reasoning level. Its tool list intersects the global chat plugin's
management tools. The plugin renders its global instructions for the resulting tools. Changes to
the saved global model selection apply from the next turn without a restart and change neither the start options nor the models of other runs. The allowed
selection comes from the configured model catalog and is checked against the model capabilities.
If the profile no longer offers the stored model or thinking level, the server still starts: the
settings show the stored selection with a notice, and every turn of the global coordinator fails
with an error naming it until another selection is saved. A damaged file still aborts the start.

A profile for a single chat agent can list just `ragents.workspace` and
`ragents.product` in `host.PLUGINS`. Add `ragents.orchestration` to equip agents with
actor, event, artifact, model discovery and run management functions and their instructions.
Other plugins declare their own prerequisites. Journaled grants still limit each actor's
use of the functions installed in the profile.

### Model tools and system prompt

The `ragents.product` section names its default chat agent in `DEFAULT_AGENT` and declares
each agent under its own name in `AGENTS`. A client can choose any declared agent for a new
chat. The definition supplies the model, initial instructions, available tools and run
capabilities. Its optional `label` is the display name for clients. Definition names use
lowercase, NFC-normalized actor handles. A name starts with a letter or digit and may also
contain dashes and underscores. If the run owner already holds that handle, the agent receives
the next free suffix, such as `assistant-1`. The run still records the definition name
`assistant`.

When a run has no recorded starting agent, its primary model actor uses `DEFAULT_AGENT`
if it has no declaration of its own. The definition limits the actor's tools and grants.
The chat keeps its journaled instructions and uses the run's model and thinking selection,
with the model settings from spawn as the default. Other actors keep their own settings.

```ts
"ragents.product": {
  DEFAULT_AGENT: "assistant",
  AGENTS: {
    assistant: {
      label: "Assistant",
      promptPath: "plugin:ragents.product/preamble.hbs",
      tools: null,
      model: "example-model",
      thinking: "high",
      capabilities: "*",
    },
    reviewer: {
      label: "Reviewer",
      prompt: "Review the supplied text for clarity.",
      tools: [],
      model: "example-model",
      thinking: "low",
      capabilities: [],
    },
  },
},
```

Supply one of `prompt` (text) and `promptPath` (a template file). An optional
`suffixPath` replaces the general closing sections, including workspace and output
guidance, with the contents of another template. Relative paths resolve from the
profile file. The `plugin:<id>/<path>` form selects a file in a plugin bundle.
The `available` Handlebars helper tests the functions of the actor receiving the prompt.

`tools: null` selects the dynamic set, a list selects exactly those names, and `[]`
gives the agent no tools. Declared agents with an empty list still receive their prompt and
initial contributions independent of tools. An explicitly spawned worker with an empty list
receives its own instructions only. Grants and each function's availability still apply. `capabilities` lists the engine capabilities the agent may receive, or `"*"`
for all. For example, delegating a task uses `agent.spawn` to create the worker and
`actor.input` to send it work. A spawned agent can inherit only grants the caller can
delegate. The host checks definition fields, tool and capability names, prompt files, model
and thinking selections, and references to definitions at startup.

A definition applies in every turn, not only at spawn. An actor spawned from it, as a chat agent
or with `agent_spawn` and `agent:<name>`, offers the current `tools` of the definition in each
request, so after a profile change and restart existing runs use the new selection and reject a
call of a removed tool as unknown. The selection recorded at spawn counts as no choice of its own:
no path records a narrower selection next to a definition, because `agent_spawn` with a definition
requires `tools: null`. A narrower selection from the host, such as the global coordinator's, is
cut with the current definition in the same way. Grants only narrow: a capability removed from
`capabilities` is withheld from existing actors, one added later reaches only actors spawned
afterwards, because grants are journaled rights.

In `ragents.product`, `CHAT_STEPS_MODE_PRIMARY` controls the initial detail level of the primary
chat. The other agents use `CHAT_STEPS_MODE_AGENTS`.

`CHAT_THINKING_VISIBLE` defaults to `true`. Set `CHAT_THINKING_VISIBLE: false` in the same section
to show only tool calls as steps. The server omits thinking events from `ragents.chat` during
replay and live delivery and thinking messages from `ragents.chat.actorHistory` for every actor.
This applies to run, global coordinator, and plugin chats at every detail level, including for
administrators. Tool visibility, turn status, model settings, journal, and model context stay
unchanged. `RAGENTS__PRODUCT__CHAT_THINKING_VISIBLE` accepts `0` or `1`.

To offer follow-up replies, include `ragents.suggestions` in `host.PLUGINS` and include
`suggest_replies` in the chat agent's tools or use the dynamic set. Its optional
`SUGGESTIONS_MAX_COUNT` is an integer from 1 to 4, default 4.

### Model providers

The model provider is `AGENT_PROVIDER` in `ragents.product`, default `openrouter`. Every
ordinary provider and its models come from `host.MODEL_PROVIDERS`; the host has no built-in
providers or model catalog and never fetches model metadata. `openrouter` is an ordinary provider
id that a profile can declare. Only `alias` and `relay` are reserved for their respective runtime
providers. Each configured provider gets its key exclusively from its `apiKey: env("NAME")`
reference; `ragents.product` has no `OPENROUTER_API_KEY` key.

With a configured provider id, each agent's `model` and `AGENT_MODELS` name that provider's model ids directly. Aliases are optional. Without
`AGENT_MODELS`, the selection offers exactly the configured models of that provider; otherwise
it offers only the listed ids. A missing agent provider is a start error naming the provider key
and asking to declare the provider in `MODEL_PROVIDERS` or set the key. An unknown role model is a
start error naming its key, provider, and the configured model ids. Every role default must also
belong to the offered selection. Each agent compacts with its own model and that model's compaction
limits. The optional host setting `TITLE_MODEL` selects a model for automatic titles.

With `AGENT_PROVIDER: "relay"`, catalog and model access come from another
RAgents server: `RELAY_URL` names its address, `RELAY_TOKEN` (secret, `env(...)`) the personal
token of a user there. At start, the product plugin fetches `GET /relay/v1/models` and registers
the provider `relay` through a profile contribution (`providers` in `ProfileContribution`) in the
server's one model runtime, before the title model, preparation, or engine look up a model.
Each agent's `model` and the list in `AGENT_MODELS` then name aliases of the relay.
`TITLE_MODEL` can also name a relay alias. The agent model selection shows them as `relay/<alias>`. Each alias comes with the thinking levels it offers on the
server, including what goes to the target for each level, and with its compaction values; the
client offers the same levels, sends the same as the server for a chosen level, and compacts with
the same values. The relay does not pass on the default thinking level of an alias. An unreachable
relay, a rejected sign-in, an empty catalog, or an alias without valid compaction values are start
errors with address and cause. A model call rejected at runtime also names the relay address before
the status and text of the response.

A profile can offer its models under its own names: `MODEL_ALIASES` in the `host` section is a list
of objects (`plugin-support/model-aliases.ts`, type `ProfileModelAlias` in
`config-definition.ts`):

```typescript
MODEL_ALIASES: [
  { alias: "team-standard", model: "local/example-model", thinking: "medium",
    compaction: { threshold: 100_000, idleThreshold: 80_000, keepRecentTokens: 16_000, summaryTokens: 8_000,
      onInstructionChange: true } },
  { alias: "team-strong", model: "example-mistral/zai-glm-5-3", thinking: "medium",
    thinkingLevels: { off: "low", low: "low", medium: "high", high: "high" },
    compaction: { threshold: 400_000, keepRecentTokens: 32_000, summaryTokens: 16_000 } },
],
```

`model` names the target as `provider/model`, a model of a provider from `MODEL_PROVIDERS` (below)
or the relay provider when configured;
`thinking` is optionally the default thinking level, one of the levels the alias offers.
`thinkingLevels` optionally maps the offered levels to levels of the target: the alias offers
exactly its keys, in the selection, in the catalog, and through the relay, and a chosen level goes
out as the target level it points to. In the example, GLM 5.3 cannot turn reasoning off and has no
`medium`; `off` therefore sends `effort: "low"`, `medium` sends `high`. This way a profile can give
all aliases the same levels, whatever model is behind them; if the target lacks a level, it usually
points to the next higher one it has. The profile defines the mapping; the host only checks that
the target has every level named. Only `off` may point to `off`, because a target without its own
value for `off` gets `enabled: false` instead of a level for it. Without `thinkingLevels`, the
alias offers the levels of its target. `compaction` is mandatory and applies to the model under
this alias. `threshold` sets the regular compaction limit in tokens, `keepRecentTokens` the
budget for recent context kept verbatim, and `summaryTokens` the summary budget. Optional
`idleThreshold` enables compaction between turns when the context exceeds that many tokens.
It must be a positive integer strictly below `threshold`. Independently, the optional boolean
`onInstructionChange` requires the agent to summarize prior context before the next reply when
its lasting instructions or visible tool definitions change. Optional `maskThreshold` lets the
agent mask older tool results above that many tokens, before any summary: the model sees them as
one-line references it restores with `context_recall`. It must be a positive integer below
`threshold` and above `keepRecentTokens`, and it needs a plugin that masks, `ragents.compaction`
in the bundled profiles; a host whose models set it without one refuses to start. All three
options default to off.
See [Retries and compaction](core.md#retries-and-compaction).

An alias can set a smaller usable context
than the configured model's window, for example when an upstream routes requests to endpoints
with different limits. The start aborts with alias and cause if `compaction` is missing, a token count is not a
positive integer, `keepRecentTokens + summaryTokens` is not below `threshold`, `maskThreshold` is
not between `keepRecentTokens` and `threshold`,
`threshold + summaryTokens` is not below the target's context window, or `summaryTokens` is above
its output limit. A threshold that leaves less room than the largest reasoning/output reserve of
the alias's offered levels also aborts startup, with the alias, reserve and maximum valid threshold.
Mapped target efforts determine the reserve, including a mapped `off` level; runtime checks use
the level selected for the next request. The allowance is defined in
[core.md](core.md#retries-and-compaction). Likewise startup rejects an unknown key, a duplicate alias, a target outside the catalog, for
`thinkingLevels` without a level, with an unknown level, with a level other than `off` pointing to
`off`, or with a target level the target does not have, and for a default thinking level the alias
does not offer (`thinkingLevelsProblem` in `packages/agent`, `validatedAliasModel`). In the
environment, the list is stored as JSON. The same list applies to the server's own runs and to
`ragents.model-relay`. For its own runs, the server registers the aliases under the provider
`alias` in the one model runtime (`ModelRuntime.registerAliases`): an alias carries the catalog
data of its target, the levels it offers, and its own compaction values under its own name
(`aliasedModel`); a request goes with the real model and the mapped level to its provider, and
every response, every intermediate state, and every error message comes back with the alias and
provider `alias`; earlier responses of the alias count as the target's own, so that reasoning
signatures are preserved across turns. With `AGENT_PROVIDER: "alias"`, each
agent's `model` and the list in `AGENT_MODELS` name aliases; without `AGENT_MODELS`, all aliases are
available. The interface and model catalog show an alias without provider (`modelLabel`), the
journal stores the alias and `alias`. An agent definition without `thinking` takes the thinking level of the alias, otherwise
`high` (`roleThinkingLevel`); if someone switches to another alias in the chat, that alias's
thinking level applies, and back on the initial model, the chat agent's. If the target of an
alias changes, existing runs continue under the same name with the new target.

An alias or a model definition in `MODEL_PROVIDERS.models` can explicitly set
`reasoningReplay: "current-turn"` for a model that ignores prior-turn reasoning. Without it, or
with `"all"`, the runtime returns all reasoning complete and unmodified. The option keeps the
entire current RAgents turn, including steering, tools and transient notes, and changes only
outgoing context; the journal stays unchanged. Do not enable it for Gemini, DeepSeek tool use,
preserved GLM thinking, or other models that require earlier reasoning. Alias settings override
their target's setting and travel through the relay catalog. Unknown values abort startup.

`MODEL_PROVIDERS` in the `host` section declares all ordinary providers, including OpenRouter,
a self-hosted server, or a vendor API
(`plugin-support/model-providers.ts`, type `ProfileModelProvider` in `config-definition.ts`):

```typescript
MODEL_PROVIDERS: [
  { id: "example-mistral", sdk: "mistral", apiKey: env("EXAMPLE_MISTRAL_KEY"),
    models: [{ id: "zai-glm-5-3", contextWindow: 1_048_576, maxTokens: 131_072, reasoning: true,
      input: ["text"], thinkingLevelMap: { minimal: null, medium: null, low: "low", high: "high", max: "max" },
      cost: { input: 1.4, cacheRead: 0.14, output: 4.4 } }] },
  { id: "local", sdk: "openai-compatible", baseUrl: "http://localhost:8000/v1", apiKey: env("EXAMPLE_API_KEY"),
    compat: { thinkingFormat: "qwen-chat-template" },
    models: [{ id: "example-model", contextWindow: 131_072, maxTokens: 16_384, reasoning: true,
      input: ["text"], thinkingLevelMap: { xhigh: "xhigh" } }] },
],
MODEL_ALIASES: [
  { alias: "team-mistral", model: "example-mistral/zai-glm-5-3", thinking: "low",
    thinkingLevels: { off: "low", low: "low", high: "high", max: "max" },
    compaction: { threshold: 400_000, keepRecentTokens: 32_000, summaryTokens: 16_000 } },
  { alias: "team-local", model: "local/example-model", thinking: "medium",
    thinkingLevels: { off: "off", low: "low", medium: "medium", xhigh: "xhigh" },
    compaction: { threshold: 100_000, keepRecentTokens: 16_000, summaryTokens: 8_000 } },
],
```

`id` is the provider name used directly by `AGENT_PROVIDER`, or as the
prefix in an alias target `provider/model`. It must not be `alias` or `relay`.
`sdk` names the AI SDK provider package that serves the provider's models, from a fixed registry in
`packages/ai` (`MODEL_SDKS`, `createChatModel`): `mistral` uses `@ai-sdk/mistral`,
`openai-compatible` uses `@ai-sdk/openai-compatible`; any other value is a start error that lists
the supported ones. `baseUrl` is the address up to `/v1` without a trailing slash; `mistral` uses
`https://api.mistral.ai/v1` when it names none, every other provider needs one. `apiKey` is only
allowed as `env("NAME")`, and the start aborts if the variable is not set. A model names `id` as the
server knows it, `contextWindow`, `maxTokens`, `reasoning`, `input` (with `text`) and optionally
`thinkingLevelMap`, what the server receives per level: `null` removes a level, `xhigh` and `max`
exist only when named, and any other level goes out under its own name. `cost` optionally prices the
model in USD per million tokens: `input` and `output`, optionally `cacheRead` and `cacheWrite`, all
non-negative numbers. Without `cost` the model costs 0, and a cache rate left out counts those
tokens at 0; nothing is estimated. Every response carries the input, output, cache read, cache
write, and reasoning tokens the provider reports, and their cost at these rates (`calculateCost`).

`warmPromptCache: true` on a model warms the server's prompt prefix cache at host start; it is
off by default. After the scheduler starts, the host sends, one agent after the other, for each
declared agent whose model (directly, through an alias, or through a relay alias whose catalog
entry carries `warmPromptCache: true`) sets it the first request of a new chat
with that agent, limited to one output token and without retries. The request is built by the
code of a real turn (scheduler, prompt contributions, tool resolution, model selection, agent
runtime) in a run that exists only in memory; nothing is journaled, no tool or hook runs, and the
start never waits for it. A turn that runs or starts stops the warm-up: the open request is
aborted and the remaining agents are skipped, so a real request always comes first. Each agent
logs one line with duration and prompt tokens; a failure is a warning, and the next agent
follows. There is no in-process reload of the profile or plugins; a changed profile takes effect
and is warmed with the next start.

```typescript
models: [{ id: "example-model", contextWindow: 131_072, maxTokens: 16_384, reasoning: true,
  input: ["text"], warmPromptCache: true }],
```

The option helps only a server that keeps a prefix cache across requests, such as a local server
with prefix caching. It costs one prompt computation per agent at every start, the prompt tokens
of a billed request on a hosted API whose cache expires after the provider's retention time, and
on a server that loads models on demand it loads the model. It is set per model, not per profile,
because the cache and its cost belong to the server that runs the model and a profile mixes local
and hosted models. The warmed prefix matches the first real request of a new chat up to the first
run-specific part: system prompt (including per-run contributions as a new run renders them),
tool schemas in the same order and serialization, model, and thinking settings agree; the
working directory description at the end of the system prompt of an agent with workspace tools, a
model chosen in the chat, and the user message differ. A worker spawned with `agent_spawn` gets
the worker contract instead of the chat contract, and the global coordinator's conversation its
own prompt; they share the prefix only up to that point. A provider that keys its cache by
session (`prompt_cache_key`) does not reach the warmed prefix.

Per `sdk`, a request carries only what the package and the provider accept:

- `mistral`: the level, after the alias's mapping and the model's `thinkingLevelMap`, goes out as
  `reasoning_effort`. The transport writes it into the request body, because `@ai-sdk/mistral`
  accepts its option only as `high` or `none` and only for the models on its own list. `off` sends
  the value of `thinkingLevelMap.off`; without one the request carries no `reasoning_effort`, and the
  provider's default applies. With cache retention other than `none`, a request with a session id
  carries it as `prompt_cache_key`. Earlier thinking goes back as thinking content of the assistant
  message. `compat` is not allowed.
- `openai-compatible`: by default the level goes out as `reasoning_effort` (the package's option
  `reasoningEffort`), `off` as for `mistral`, and the stream asks for usage. Earlier thinking goes
  back as `reasoning_content`. `compat` optionally knows `requiresReasoningContentOnAssistantMessages`
  (every assistant message carries `reasoning_content`, empty without thinking).
  With `thinkingFormat: "qwen-chat-template"`, `chat_template_kwargs.enable_thinking` switches
  thinking (false for `off`) alongside `preserve_thinking`, and the level goes out verbatim as
  `reasoning_effort`. With `thinkingFormat: "model-suffix"`, the model id selects the server's
  reasoning profile.
- Without `sdk`, an entry keeps the route over the OpenRouter provider: the request has OpenRouter's
  shape (`reasoning: { effort }`, for `off` without its own value `enabled: false`), and `compat`
  supports `requiresReasoningContentOnAssistantMessages` and `qwen-chat-template`, which also
  drops the `reasoning` field.
  Only here `compat` also knows `openRouterRouting: { zdr: true }`, which goes out as OpenRouter's
  `provider` field and restricts every request to zero data retention endpoints; with an `sdk` it is
  a start error.

For a server that enforces reasoning depth by model name, declare the base model once.

```typescript
MODEL_PROVIDERS: [
  { id: "local", sdk: "openai-compatible", baseUrl: "http://127.0.0.1:8000/v1", apiKey: env("EXAMPLE_API_KEY"),
    compat: { thinkingFormat: "model-suffix" },
    models: [{ id: "main", contextWindow: 131_072, maxTokens: 16_384, reasoning: true, input: ["text"] }] },
],
TITLE_MODEL: "main",
```

The model picker offers `main` with `off`, `low`, `medium`, and `high` by default. Only the request
uses `main:off`, `main:low`, `main:medium`, or `main:high`. It carries no `reasoning_effort` or
other reasoning setting. Automatic titles use `main:off`. The suffix follows the alias's
`thinkingLevels` and the model's `thinkingLevelMap`, including through the relay. A model with
`reasoning: false` keeps its plain id.

The `sdk` routes send none of OpenRouter's fields (`reasoning`, `usage`, `provider`, `plugins`,
cache marks) and no `x-session-id` header. An unknown key, a missing or invalid value, and a
duplicate provider or model are start errors. The server registers the providers in the one model
runtime before the aliases; the relay offers aliases on them like any other and names their `sdk`
in its catalog ([plugins.md](plugins.md), Model relay).

On the route without `sdk`, custom endpoints support OpenAI-compatible responses that send `null`
for optional message and delta fields: `content`, `reasoning`, `reasoning_content`,
`reasoning_text`, `reasoning_details`, `tool_calls`, `refusal`, `audio`, `function_call`, `images`,
and `annotations`, plus `role` in a delta and `arguments` in a tool's `function` object.
The transport treats these nulls as absent in SSE events and JSON responses before SDK validation.
Tool calls in deltas and JSON messages may omit `type` or send it as null; a present `function`
object identifies the type. Tool arguments remain intact across chunks. Incoming `reasoning_content`
remains thinking, including with `qwen-chat-template`; JSON messages map it to reasoning when that
field is absent. Other required fields, non-null invalid values, and malformed JSON still fail
validation or parsing.
Responses from the real OpenRouter endpoint are unchanged. With `sdk: "openai-compatible"`, the
package's own schemas accept these nulls and missing tool types, and thinking comes from
`reasoning_content`, `reasoning`, or thinking content parts.

The preparation chat, product model catalog, and coordinator settings take the thinking levels
from the capabilities of the respective provider model configured in `MODEL_PROVIDERS`, for an
alias from the levels it offers, or, for the relay, from its alias catalog. There is no blanket
list per product. `AGENT_MODEL_REASONING` can explicitly restrict this selection; unknown models as
well as invalid or duplicate levels are configuration errors. The server additionally checks the
entire offered catalog against the model runtime actually loaded and validates all profile
defaults before use. When the model changes in the preparation chat, the configured preferred
thinking level is used if it is available, otherwise the first offered level; the selection is
visible before sending. Explicitly passed invalid values are rejected.

Journal replay does not require a stored model selection to remain configured. If a profile
removes its provider or model, the affected actor's next turn fails with an error naming both;
server startup, replay, and other runs remain available. An unchanged or no longer offered
chat agent model keeps its recorded provider; changing the profile's provider does not rebind
that stored selection. No journal migration is performed.

On a start through chat or setup, the human run participant receives the display name of the user
signed in on the server, and the run remembers the same user as its owner. Without sign-in, the
product defaults use "User", and the run stays without an owner. An existing run keeps its
original participant and owner; a login change does not rewrite the journal. The run owner does
not imply the owner of the machine or repository. The general permissions and a template list
limit an operator's access; neutral components contain no product or user queries. If
`MODEL_SELECTABLE` is active, free starts and technical selection still stay bound to the
respective user permissions. Without any source - neither plugin folder nor `SYSTEM_PROMPTS_DIR` -
the catalog stays empty, without an error; the keys act process-wide and must not break another
product plugin on import. The checkbox "Also pass on to the agents" decides whether the chosen
text is only in the starting agent's prompt or additionally in the system prompt of created agents.
Plain LLMs with `tools: []` stay excluded and receive exclusively their own prompt. Selection and
scope freeze with the first message into the journal state `ragents.system-prompt`.

The start menu offers the profile files of the repository. `./start.sh core` uses port 4710 and
`~/.local/share/ragents/core` by default, `./start.sh showcase` port 4713 and
`~/.local/share/ragents/showcase`, `./start.sh developer` port 4715 and
`~/.local/share/ragents/developer`. Both npm packages include all three profiles.
`ragents start <profile|path>` takes a profile name of the host, the path of your own
`ragents.config.<profile>.ts` anywhere, or, if neither applies, a version of fetched profiles from
the cache.

Before every start, `scripts/start.sh` rebuilds the outdated built-in plugins (`pnpm
build:plugins`, current ones stay untouched), with `--dev` additionally continuously with `pnpm
build:plugins --watch`; `tsx watch` restarts the server as soon as a server file of a bundle
changes. Plugins outside the host are built by their own repo. The web exists once for all
profiles under `apps/web/dist/`, built with the host (`pnpm build:web`); `scripts/start.sh` builds
it only if it is missing or no longer matches its sources, and with `--dev` not at all, because
the Vite dev server then delivers the interface. The package ships it ready-made. The server itself
builds nothing. In a checkout, stale built-in bundles stop startup. With the interface
enabled, a missing or stale web build also stops startup. The source check includes
the shared controls and RPC modules that Vite used. The error names the command
to run, `pnpm build:plugins` or `pnpm build:web` (section Bundle, build
tool, and host API in [plugins.md](plugins.md)). This also applies to `pnpm start`, `ragents run`,
`ragents start`, and the VS Code extension with a checkout as host. A server-delivered profile also
takes the web of its host (section Server-delivered profiles).

The server (`pnpm start <arguments>`, `apps/server/src/main.ts`) listens on the profile or
environment port by default. `--port N` overrides it, and `--set` gives any other value (section Values
from the command line). An occupied port stops startup.
`--port 0` listens on a free port only on `127.0.0.1` (unless `BIND_ADDRESS` or
`--bind-address <address>` names an interface), generates an access token per process without
configured users and without `ACCESS_TOKEN`, and writes the announcement
`{"ragents":{"url","token","pid"}}` for the caller. `--stdio` speaks JSON-RPC over stdin and
stdout and ends the server when input ends. In either case console output goes to stderr
from profile loading onwards.

`--stdio` alone sets `RAGENTS_NO_HTTP=1`, which also disables the web interface. With HTTP,
including `--stdio --port 0`, the full host serves the interface by default. Both the server and
`ragents start` accept `--no-web` (`RAGENTS_NO_WEB=1`) for HTTP without the interface.
The profile, plugin checks and access rules stay the same. A host started by `ragents run`
keeps the package's HTTP default. Installed hosts read `ragents.headless` next to
`ragents.hostVersion` in `package.json`. Only `@schlenkr/ragents-headless` sets it to true,
which disables the interface on every start. Missing or outdated pages still stop a
normal HTTP start of the full host.

`ragents connect` needs the full local package or a checkout with the web build. Both
it and the VS Code extension check `ragents.plugins.bootstrap` before adopting a
remote profile. If the server has no interface they explain how to start a full server.

The server binds its port before it builds its plugins and runs, and answers requests only
afterwards; so every address it assigns during setup, such as `RAGENTS_API_BASE_URL` of the global
coordinator, names the port and interface actually bound, even with `--port 0`. Without HTTP (only
`--stdio`), it does not set this variable. If the caller names itself in `RAGENTS_PARENT_PID`, the
host watches this process every five seconds (`apps/server/src/parent-watch.ts`) and shuts down in
an orderly way as soon as it no longer exists; the writer lock of the journal is released regularly
as with SIGTERM. A set value that is not a positive integer aborts the start; without the variable
there is no watcher.

An application that carries RAgents gives it a home of its own: `RAGENTS_HOME=<absolute path>`
replaces the ragents data root for every command and process started with it (`ownHome` and
`ragentsDataRoot` in `packages/workspace-executor/src/tools.ts`). Profile data, provisioned tools,
fetched profiles, workstation data and the host registry all lie below it, so the application's hosts
and the user's own ones do not find each other: not in VS Code, not in `ragents hosts`, not through the
hosts tool of an agent. The same variable makes `ragents hosts`, `send` and `journal` address the
application's hosts. A relative or empty value stops the start, on Windows also a path without a drive
or network share. So does a `DATA_DIR` that leads back into the user's data root (`dataDirectoryFor`).
With an own home, `run`, `send`, `call` and ACP refuse a host at the profile's address that is not
registered in it, unless `RAGENTS_URL` names it. The project context plugin reads
personal instructions and memory from `<RAGENTS_HOME>/.claude` instead of `~/.claude`, so the user's
own settings do not reach the application's agents. The machine that reads the files decides, so a
workstation follows its own variable, not the server's. Sandboxes and path grants protect the own home
and the user's data root alike (`protectedDataRoots`). With an own home a run gets no server folder that
overlaps one of the two, neither at its start nor by import. Host packages of a command line workstation lie in the own home too; Playwright's
browsers stay in the shared download cache. The home may lie inside a Git or package project,
because the application owns both; the application keeps it out of version control.

`RAGENTS_HOST_KIND=embedded` is the smaller switch: the host uses the user's data root but does not
register for local discovery, and its data directory may lie inside a project. In both cases the host
stays in the user's real `HOME`: sandboxes protect the home the host reports, so redirecting `HOME`
instead would expose the real one.

VS Code scopes each local child to a profile and workspace. Its data folder is
`<profile directory>/workspaces/<name>-<hash>`. The name comes from the folder or saved
workspace file, and the hash is the first 16 hex digits of SHA-256 of its absolute path.
Windows without a folder or workspace file share `workspaces/no-folder`. The extension passes
this directory as `DATA_DIR` and the shared profile directory as `RAGENTS_PROFILE_DATA_DIR`.
Provisioning, provisioned references and executor contributions use the shared tools folder.
Profile preferences and reusable plugin caches stay shared. Hosts cache preferences in memory,
so changes in another window may require a reload.

The exclusive `.vscode-start.lock` covers the check, startup and publication of
`vscode-host.json` in the workspace data folder. Start, provisioning, profile download and build
locks use the [journal owner rules](core.md). The record contains the loopback address, token,
PID and package version. A second window verifies the PID against health and joins only the
same version. Local windows use a stable workstation ID derived from the workspace data
path. A joined window reuses the owner's registration and never signs it out or stops that
process. It monitors the PID and health. On exit, a mismatched PID or three missed health
probes, it drops the old session and competes to start the next child. A different live
version requires closing or updating its window.

Hosts reachable over loopback register in `<ragents data root>/hosts/<pid>.json` once ready.
The record holds PID, URL, optional loopback access token, profile, data directory, startup
folders, package version, kind and start time. Private files are published by atomic rename.
Discovery accepts regular private files owned by the current user, validates literal loopback
addresses and refuses redirects. On Windows, discovery uses Windows PowerShell to check
owner SIDs and ACLs for the registry files. Dead PIDs and failed or mismatched health probes retire the
record. A probe that times out does not: the host is busy, stays visible as "Not responding" and keeps
its record. A successful probe permits only `ragents.runs.list` for discovery. If the list is denied or
unreadable, the host stays visible without runs and with a short `runError`. The optional `runningTurns`
count in each run list row counts running non-human actors. Discovery totals these counts across visible
runs. A caller can receive each host as soon as it answered. Addresses, data directories and tokens
stay in the extension. Personal
sign-in credentials are never registered.
A stdio-only process or one bound exclusively to an external interface has no loopback endpoint.

The shared data path resolution applies to the start script and to a direct server start:
`DATA_DIR` in the environment overrides `host.DATA_DIR` of the profile; without both,
`<ragents data root>/<profile>` applies. The root is `RAGENTS_HOME` when set, otherwise
`~/.local/share/ragents`, on Windows `%LOCALAPPDATA%\ragents`. Before build and server initialization, the start
checks the physically resolved, already existing directories up to the file system root. A data
directory inside a Git or package project (`.git`, `pnpm-workspace.yaml`, or `package.json`) is
rejected with a cause, except with `RAGENTS_HOME` or for an embedded host. Symlinks do not bypass this check. Explicit external paths remain allowed.
Below the data folder is `tools/<plugin-id>/`: the tools that `pnpm provision` fetches for the
plugins of this profile (section Provisioning per plugin in [plugins.md](plugins.md)).

Changing the storage location is a deliberate operation with the server stopped. It covers the
entire profile data. The server moves no data and does not rewrite frozen journal paths.

Instead of a text, a configuration value can be `provisioned("<plugin-id>", "<path>")`: when the
profile file is loaded, it becomes `<data folder>/tools/<plugin-id>/<path>`. This is how `core`,
`showcase`, and `developer` name their language servers without hard-coding a machine path.
The `RAGENTS__` variable of the key overrides such a value too.

`host.PLUGINS` names plugins by identifier or by path to a bundle; relative paths are relative to
the profile file and become absolute when loaded. The profile file lives in the repo root or
anywhere: `PRODUCT_PROFILE_FILE` then names the path, `PRODUCT_PROFILE` stays the name, and the
file name must be `ragents.config.<profile>.ts`; data directory, messages, and sections keep using
the name. `scripts/start.sh <profile>` or `scripts/start.sh <path>` sets both, in the package
`ragents start <profile>` or `ragents start <path>`; without an argument, the script lists the
profiles in the repo and also accepts a path. The dev mode uses the backend port plus 1000 for
Vite. An external profile file imports `@ragents/host/config-definition.js`.

### Server-delivered profiles

A profile can also come from another RAgents server. Its plugin `ragents.profile-distribution`
packs the client profile file and the bundles it names by path into an archive at start (section
Profile distribution in [plugins.md](plugins.md)). Agent declarations use the same structure as
in a local profile. The archive preserves the profile source, including nested `env(...)` and
`provisioned(...)` references, which provisioning and startup resolve on the client.
`ragents connect <server-url>` fetches it with
the personal token from `RAGENTS_TOKEN` (`scripts/remote/connect.ts`, plain Node, no Bash, in the
checkout `pnpm connect`): description through `ragents.profile.describe`, reconciliation with the
host, archive under `GET /profile/<version>.tar.gz`, check of SHA-256 and size, storage under
`~/.local/share/ragents/remote/<host>/<profile>/profiles/<version>/` with a `package.json`
(`type: "module"`), because the profile file is ESM. Then `connect` starts the server with
`PRODUCT_PROFILE_FILE` pointing to the file in the cache and `DATA_DIR` to
`~/.local/share/ragents/remote/<host>/<profile>/data/`. From there on, it is an ordinary local
start by path: engine, journal, tools, language servers, browser, and Git run on the developer's
machine, the web comes ready-made from its host, nothing is built or installed, and nothing is
loaded later at runtime.

The reconciliation before fetching requires two things of the local host (checkout or package
`@schlenkr/ragents`; the extension checks the host it will start). First, the same host API as the
server (`hostApi` of the description against `host-api.json` of the local host,
`readHostApiVersion`): the bundles in the archive are built against it, and the web of the local
host loads their web halves only through the registry of the same host API. Second, a built-in
bundle for every plugin that the client profile names by identifier, because these come from the
local host. The same commit as on the server is not required: bundles and web fit together through
the host API, not through a shared build, and a developer needs no new package for a newer server
version without a new host API. If something differs, `connect` aborts before downloading and does
not switch by itself: in the package with `npm install -g @schlenkr/ragents@<packageVersion>`, in
the checkout with `git checkout <hostVersion>` together with `pnpm build:plugins` and
`pnpm build:web`, for a missing bundle in the checkout first with `pnpm build:plugins`. After
unpacking, `connect` checks the `revision` of every bundle in the archive before it takes the version
into the cache. The start performs the remaining checks as for every profile: manifest, `format`
and `api` of every bundle, the used names of the host API (`hostNames`) against `host-api.json` of
the local host, `uses` against plugin list and `requires`, the keys per plugin against its
declarations. The client profile file names bundled bundles relative to itself; the server rejects
an absolute or `~/` path already when packing.

A new version lands in a new folder; old versions stay until `connect --clean` removes them;
`--no-start` ends after fetching, `--port <n>` and `--bind-address <address>` pass through to the
server. Between fetching and starting, `connect` runs the provisioning for the fetched profile; a
gap that cannot be closed aborts the start with its instruction. Both steps run as `node --import
tsx <script>` in the host's `apps/server` folder, that is, without pnpm. `connect` records the most
recently fetched version as `current.json` next to the cache (server, profile, version, profile
file, data folder); `ragents start <profile>` starts exactly that again without asking the server.
No entry and several servers with the same profile name are errors with the respective list. Such a
profile usually gets its models through the server's relay (`AGENT_PROVIDER: "relay"`, above in the
section Profiles). The client profile names personal values such as the relay token as `env(...)`;
they come from the developer's environment.

## ACP editor agent

`ragents acp` implements stable Agent Client Protocol v1 with `AgentSideConnection` and
`ndJsonStream` from `@agentclientprotocol/sdk`. The checkout command is `pnpm ragents acp`, with
`--silent` before `ragents` when a stdio client launches pnpm to suppress its script banner;
the package includes the same entry point under `scripts/acp/`; what it shares with `ragents ahp`
(host connection, folder binding, message limits, skill commands) is in `scripts/editor/`. stdin and stdout carry only
newline-delimited protocol messages; diagnostics go to stderr. This adapter calls the ordinary
HTTP messaging layer and introduces no separate engine runtime. Usage and an editor settings
example are in [usage.md](../usage.md#connect-an-editor-over-acp).

The shared host helper under `scripts/agent/host.ts` also serves `ragents run`: profile name or
path through `--profile`, otherwise `RAGENTS_PROFILE` or `developer`; data through `--data-dir`,
`DATA_DIR`, or the profile default; address through the profile's `host.json`, `RAGENTS_URL`, or
`host.PORT` with `host.BIND_ADDRESS`. A local host is found or started with the existing startup path. An explicit server
on another machine is used as it is; missing hosts and rejected authentication are errors.
`RAGENTS_TOKEN` travels only as a bearer header. The adapter advertises no interactive sign-in
method; a host requiring a missing token reports how to provide it.
`initialize` validates the host before returning capabilities; a sign-in refusal becomes the
ACP `auth_required` error. A different protocol version receives the supported version 1 and
does not enable session methods.

`session/new` reserves a run identifier and selects its workspace start option for the absolute
`cwd`. On this machine the folder is bound on the server; for an explicit remote server the ACP
process registers a workstation offering that folder, with a stable machine-and-folder
identifier. Each folder has its own RPC stream and executor, so adding a session cannot replace
another folder's workstation registration. The first `session/prompt` creates the run through
`ragents.chat.send`, with the same ownership and permission checks as other clients. The ACP
session identifier is the run identifier and never enters model text. Editor-supplied MCP
definitions are stored before the first turn through the guarded `ragents.mcp.servers.set`
plugin method
([plugins.md](plugins.md#mcp-client)); `session/load` replaces them only while the run is idle.

Prompt text and resource links form the message text. Embedded text resources become fenced
blocks naming their URI, limited to 16,384 characters with a truncation note; aggregate prompt
text over 65,536 characters is rejected. Images and embedded binary resources use the existing
chat attachment validation and limits. The `ragents.chat` channel supplies the primary actor's
text, visible reasoning, tool starts and results, and plugin events. The
adapter sends message and thought chunks, tool calls and updates with status, kind, file
locations, edit/write diffs when their input text fits the 16,384-character limit, and result
text bounded to that same limit with a truncation note. `ragents.todo` state becomes an
ACP plan. An `ask_user` action uses stable form elicitation when declared by the client;
otherwise its questions and options are agent text, answered by the next prompt. A completed
turn returns `end_turn`; `session/cancel` interrupts only the primary actor and returns
`cancelled` from its pending prompt. Broken streams and failed turns return a protocol error.

`initialize` advertises loading, listing, image and embedded-context prompts, and HTTP/SSE MCP
servers when the profile includes `ragents.mcp`. `session/load` replays the channel's stored
history, including user message chunks and attachments downloaded with the host's authentication,
then ends at `replay-end`. `session/list` filters visible runs by their bound `cwd`.
The changeable `ragents.model` start option supplies the stable session configuration choices;
`session/set_config_option` applies a selection through the existing start-option method.
The adapter preserves the server's user access and exposes only its visible history and models.
Profiles with at most 20 skills send `available_commands_update` for those templates; command
names are their existing identifiers. A matching slash prompt expands the template prompt plus
optional task details after the command, activates its skill through `preparedRunInput`, and
passes `entry` to `ragents.chat.send`, matching web startup. Larger skill catalogs send no commands.
Closing the ACP connection cancels active prompts, closes each remote session's MCP connections
through `ragents.mcp.connections.close`, and unregisters its workstations. The host, runs, and
private MCP definitions remain available for a later connection.

## Agent host for VS Code

`ragents ahp` serves the Agent Host Protocol (AHP) over WebSocket, so the Agents window of VS Code
shows the runs as sessions of an agent. It has two parts with one direction of dependency:

- `packages/ragents-ahp` (`@ragents/ahp`) is a generic agent host: WebSocket server, token and
  origin check, handshake, subscriptions, session and chat state, order and replay of actions,
  changes and files. It uses the types and reducers of `@microsoft/agent-host-protocol` and imports
  nothing from the rest of the repository; `import-boundary.test.ts` checks this.
- `scripts/ahp` implements its interface `AgentBackend` (`src/backend.ts`) with the ordinary RPC
  contracts of a RAgents host, and holds the command. It contains no protocol messages.

A backend lists, creates, opens and deletes sessions, names models, approval modes and the commands
of a folder, and reports each open session as events: messages, text, reasoning, tool calls,
approvals, questions, the to-do list and the end of a turn. `reset` to `ready` replaces the whole
conversation, on opening and after a lost connection.

**Address and token.** The server binds 127.0.0.1 only. The upgrade request needs the token as the
query parameter `tkn` (compared in constant time, otherwise 401) and either no `Origin` or
`vscode-file://vscode-app` (otherwise 403). `RAGENTS_AHP_TOKEN` supplies the token; without it the
first start generates one. Port and generated token are stored in `ahp/endpoint.json` of the
profile's data folder with file mode 0600. The first start takes a free port and later ones reuse
it; an occupied port is an error. When the server listens, stdout carries one JSON line with `url`
and `token`; logs go to stderr. SIGINT and SIGTERM end the process.

**Sessions.** The session identifier is the run identifier. The list holds the runs the server
returns to this user whose workspace is bound to a folder on this machine; with a remote server
these are the runs of workstations with this host name. It is read again on every notice of the
`ragents.runs` channel. `createSession` only reserves an identifier: the run and its workspace
binding come with the first prompt, so a draft that VS Code creates and drops leaves nothing.
Reading a session sets the run's viewed revision and never changes the modification time.

**Turns.** A question, an access request and a stopped call end a turn of the engine, and the
answer starts the next one. The host shows this as one turn that waits for input; the answer itself
is not repeated as a message. Turns that start elsewhere, trigger inputs and messages waiting in the
engine appear live. A prompt during a turn is either sent at once and marked as taken when the
engine reports it as steered, or held by the host until the turn ends.

**History.** Subscribing to a chat returns its last page of completed turns: at most 20 turns and
200 parts, but always one whole turn. `fetchTurns` publishes the page before it. All subscribers of
a chat share the loaded range; it returns to the last page when nobody shows the chat any more. If
the history is replaced from a turn before the loaded range, the host first publishes the page that
ends with the last kept turn. The host itself always holds the whole conversation.

| In RAgents | In AHP |
| --- | --- |
| run state running, waiting, idle | session status in progress, input needed, idle |
| text, visible reasoning | markdown and reasoning parts with deltas |
| tool call and result | tool call part; command calls as terminal-style input and output text |
| `ask_user`, access request, stopped call | input request with single choice, multiple choice or text questions |
| another open action | notice that names the run in RAgents as the place to decide |
| `ragents.todo` | one tool call part per turn whose content is replaced |
| model start option | model of the message |
| skill templates | completions for `/` |
| failed turn, lost connection | error of the turn; while disconnected also the activity line of the chat |

**Rights.** The adapter has no access of its own: every call carries `RAGENTS_TOKEN`, and it shows
only what the chat channel and the run view send to this user. Without `runs.inspect` there is no
reasoning and no tool detail to pass on. A refused model list leaves the model choice out.

**Changes.** The host compares the session folder with Git trees that it writes into its own object
store under `ahp/` of the data folder, also for folders without a repository; the user's repository
and index stay untouched. It offers the changes since the session started, or since the first opening
here, and in a repository the changes since the last commit. A folder watch refreshes them.

**Files.** `resourceRead` and the writing methods accept only paths whose real location is inside
the folder of a listed session; listing and metadata work machine-wide, because VS Code's folder
picker needs them. Attachments of past messages and earlier file states have their own read-only
addresses.

**Terminals.** `createTerminal` starts the user's login shell through `node-pty` in the given folder,
with the user's rights. Output is collected for 8 milliseconds per message, the state keeps the last
one to two million characters, and nothing goes into the buffer for reconnects: a client that missed output gets
the state. A terminal that no client shows for five minutes ends. Commands of the agent are not
terminals of this kind.

**Clients.** Several clients share one state. Every action has a sequence number; a client that
reconnects receives the missed actions from a bounded buffer, or new snapshots. An offer in
`subscribe` that the host does not know, such as flow control, is left unanswered, which the
protocol defines as ordinary delivery; an error would stop the client. Unsupported actions are
echoed with a rejection reason, and unknown methods get the JSON-RPC error for them.

## Editable model defaults

Under Settings, Models, the active product lists its declared agents. The core profile declares
`coordinator`, `relay`, and `standard`. Model and thinking level are editable for each. Provider, available models, and deliberately restricted thinking levels still come
from the profile file and the checked model catalog; the interface is not a configuration editor.

Each declared agent supplies its own `model` and optional `thinking` in `AGENTS`.
The model catalog limits the allowed levels. The model settings store a separate choice for each
named definition.

The product's roles also supply `turnTimeoutMs`, the maximum time without turn progress in
milliseconds (`null` or zero for no limit). Core's `coordinator`, `relay`, and `standard` roles use
3,600,000 ms (60 minutes). Progress restarts the timer as described in
[core.md](core.md#scheduler-and-turns); model defaults do not edit this limit.

The defaults are stored under `${DATA_DIR}/plugins/<product-plugin>/model-settings.json`. Each
product plugin owns its own store and its own methods `ragents.product.modelSettings.read` and
`.save`. Reading requires `settings.read`, saving additionally `settings.write`. A save transmits
every declared agent. Missing, duplicate, or unknown agent names, models not offered, and disallowed thinking
levels are rejected before writing. The file is replaced atomically.

If the file is missing, invalid configured defaults abort the start. A stored file is checked for
exact fields, duplicate names and unknown names. When a profile adds an agent, its definition
supplies the model and thinking defaults until settings are saved again. Damaged files abort the start with
the cause. A stored model or thinking level that is no longer offered keeps the server starting
and remains visible in settings and start options. Using that default for a new chat or a worker
fails with the agent name, stored value, source file, and Settings, Models as the place to fix it.
Each affected role has a notice; all affected roles must have an offered model and level before
saving the complete draft. An explicit valid start or spawn selection remains authoritative;
existing actors keep their frozen execution. New actors and defaults of runs not yet started use
saved changes without a server restart. The model relay serves configured aliases independently
of these role defaults.

The global coordinator still has its own immediately effective model selection and its own store.
Its initial selection is stored at the first initialization only if it validates. A stale inherited
agent default stays in memory, fails when used, and is derived again from its definition at
the next start. Once stored, changes to the product defaults do not switch it, even after a restart;
conversely, its own selection changes no defaults for new runs or agents.

## Model for automatic titles

Title generation is a host service with its own model selection under Settings, Models, Titles. It
offers text models supporting reasoning `off` from all configured providers, including relay
models and profile aliases. Title execution uses `off`. Some models still think with `off`, so the
call allows 2,048 output tokens and 30 seconds. The selection is independent of the agent roles and
`AGENT_MODELS`.

`host.TITLE_MODEL` sets the default by model id or alias. The name must identify exactly one
configured model across providers. If several providers offer the same id, give the desired
model a unique name in `MODEL_ALIASES` and use that name. An unknown, ambiguous, or unsuitable
default is a startup error. With the key omitted or empty, automatic titles start disabled.
The bundled files for core and showcase use `google/gemma-4-26b-a4b-it` (Gemma 4 A4B). Gemma 4 A4B, Qwen 3.8 Flash, and
GPT-5.4 nano are at the top of the suitable model selection; further matching models stay
selectable. Stored settings in `${DATA_DIR}/title-settings.json` take precedence. The file contains `selection` with provider and model
or `null` to disable. A stored selection whose model is no longer suitable or configured loads
without blocking startup. Settings show it with a notice and offer another model or turning titles
off. Generation with it leaves the run's title unchanged and reports a warning naming the stored
model, `title-settings.json`, and Settings, Models, Titles. Other runs and settings stay available.
Damaged JSON, wrong shapes, and extra fields still abort startup. Saves reject unavailable models
and invalid request contents, replace the file atomically, and apply the selection only after a
successful write.

`ragents.settings.titles.read` returns selection and available catalog with `settings.read`.
`ragents.settings.titles.save` additionally requires `settings.write` and stores exclusively the
selection. Changes apply from the next title generation. Titles already generated or explicitly set
are preserved; models and thinking levels of agents or the global coordinator do not change.

<!-- guide:access -->
## Sign-in and permissions

User permissions control a person's access to the application. An actor's function selection
and technical grants control execution inside a run. Profiles provide plugins; user permissions
do not create additional plugins or functions.

A profile can export `users` as `readonly ProfileUser[]`. Each user has an ID, label, password,
and exact permission strings. Passwords can be non-empty values or `env(...)` references. When
the export is absent, the profile runs without sign-in. An empty list, duplicate IDs, invalid
permissions, or missing required password variables prevent startup.

```ts
import { env, type ProfileUser } from "./apps/server/src/config-definition.js";

export const users = [{
  id: "reader",
  label: "Read-only access",
  password: env("RAGENTS_READER_PASSWORD"),
  rights: ["runs.read", "ragents.overseer.read"],
}] as const satisfies readonly ProfileUser[];
```

Password sign-ins survive server restarts. By default a session expires after 30 days
without use. Set `LOGIN_SESSION_DAYS: 7` in the profile's `host` section for a week.
Fractional days are allowed, for example `0.5` for twelve hours. Signing out ends the
current session. Changing a user's password or removing the user ends all their sessions
when the server restarts.

A user can also have a personal token through `token: env("RAGENTS_TOKEN")`. It acts as a bearer
token with the same identity and permissions as that user, but has no session expiry. It is
intended for clients without a sign-in dialog. The server stores only its SHA-256 hash. Removing
the token from the profile and restarting the server revokes it.

Permission names are exact strings; `*` grants all permissions. Without `users` or
`anonymousUser`, access is unrestricted. An optional `anonymousUser` applies the same permissions
and allowed templates without a password. It cannot be combined with `users`. With sign-in
enabled and no valid session, all permissions are denied.
<!-- /guide:access -->

### Sign-in and tokens in detail

The `ProfileUser` contract is in `config-definition.ts`. An existing `users` export turns sign-in
on. The user list is loaded separately from the plugin configuration and does not appear in public
environment descriptors. If a password is in the file as `env(...)`, an existing `env` import line
is extended, not added a second time. The internal
[developer reference](../homepage/developer.md) names the current permissions for runs, settings,
and the global coordinator directly from the executable contracts.

A personal token is in the file only as a reference to the server environment, never in plain
text; it has 16 to 512 printable ASCII characters without `$` and `!`. It applies as
`Authorization: Bearer` and, for GET requests, as the query parameter `access`, without a cookie;
it is intended, for example, for a local RAgents server that gets models and profile from this
server. The server compares in constant time; the same token for two users is a start error. If
the named environment variable is not set or empty, the user has no personal token and keeps
signing in with their password; that is not a start error. Signing out does not revoke a personal
token.

The binding permission names and their meanings are in `packages/ragents/src/access.ts` and in the
contributing plugins. `AccessContext.can`, `hasRight`, and `accessMode` use the same check. An
`anonymousUser` limits access even without sign-in. The public snapshot contains only the sign-in
mode and users with identifier, display name, and permissions. The developer reference generates
names, host route mapping, and contracts from this code and contains checked examples for readers,
operators, and a custom plugin.

The sign-in form leaves the submitted user ID and password in place until the signed-in
page replaces it so browser password managers can save and autofill the credentials.
The profile-specific cookie is HttpOnly and SameSite=Lax. An authenticated access check
or request to a protected path renews the session and refreshes the cookie when used.
`host.LOGIN_SESSION_DAYS` sets the idle timeout in days, with a minimum of one second.
Only a token's SHA-256 digest goes into the session file under
`${DATA_DIR}/login-sessions/<cookie-name>.json` (mode `0600`). Each record binds the
digest, user ID and times to the user's password with a signature derived using scrypt.
On restart the server checks the signature, applies the shorter of the saved and current
expiry limits and takes permissions from the current profile.

Signing out or reaching the idle timeout closes open HTTP responses including event streams.
Agent runs already started are not stopped
automatically by this. When the session is lost, the browser returns to sign-in as soon as a
request to a protected path (`/api`, `/rpc` including the event stream `/rpc/stream`, `/files`)
responds with 401 (`observeAccessExpiry`). User changes take effect with the next server start.
Sign-in applies per browser, not per tab: a new sign-in in a second tab replaces the cookie for all
tabs, and their requests from then on run under the new user. A tab therefore reloads the
signed-in user on every focus and applies a change immediately. Two users at the same time need
two browsers or a private window. Prompts, skills, and tests name no real user; the owner of a run
comes solely from the sign-in. Clients without cookie storage (the VS Code extension and its
iframes) read the session token from the `Set-Cookie` header of the sign-in response and send it
as `Authorization: Bearer`; for GET requests that cannot set a header (event stream, mini-app
frames), it also applies as the query parameter `access` (`ACCESS_TOKEN_QUERY` in
`packages/ragents/src/access.ts`). A bearer header takes precedence over cookie and query
parameter; signing out with a bearer revokes the session the same way. The addresses a document
names, its images, and its downloads can send none of these; for them a delivery route may accept a
short-lived grant in its path that stands for the access of whoever asked for it (`accessFromAddress`, `plugins.md`, Rights in
server and web contributions), which applies before sign-in and `ACCESS_TOKEN`; signing out does not
revoke such a grant.

The older `ACCESS_TOKEN` access applies only if the profile defines no users. With configured
users, sign-in replaces this access; the old token does not bypass it. It accepts the token as
bearer, cookie, or query parameter `access`; only a page navigation with the parameter is
redirected to the token-free address after the cookie is set, iframes and API requests continue
directly. The built web under `/assets/`, the files of the web halves under `/plugins/<id>/web/`
without their source maps, and the stylesheet `/ragents.css` are open, so that an iframe without a
cookie can load its scripts; every data route, every source map, and everything else under
`/plugins/` requires the token.

<!-- guide:access -->
## Run ownership

A run belongs to the user who created it. Users normally see and operate only their own runs and
the runs shared with them; `runs.read.all` adds visibility across owners. Ownership is recorded
once in the journal and is never rewritten. Runs created without authentication have no owner and
are visible only with `runs.read.all` when authentication is later enabled.

With sign-in, the owner can share a run with every user of the profile, with individual users, or
both, each share with its own access. `read` shows the run with its chat, apps, and journal as far
as the user's own permissions allow, and its workspace unless only its owner may reach it, but
operates nothing: no messages, app actions, answers, run scripts, restarts, or stops
(`run-read-only`, status 403). `write` lets the user see and operate the run as `runs.read.all`
would, still only within their own permissions. A user gets the higher of the share for everyone
and their own. Only the owner and users with `runs.read.all` change whom a run is shared with, and
a share never permits deleting the run. The browser and VS Code offer this as the "Share run"
dropdown from the run list and the run header, with the same sharing content in both contexts
([Share runs](../homepage/guide-clients.html#share-runs)).

The server enforces ownership on lists, methods, event channels, and file routes before opening a
run. An inaccessible run responds like a missing one. Each signed-in user has a global coordinator
of their own, reachable by nobody else, not even with `runs.read.all`; its tools act with that
user's access and rights, and runs it creates belong to that user. Without sign-in there is exactly
one coordinator. A start option can additionally mark a run
as `ownerOnly`, as the workspace binding does for tools running on the owner's machine. Other
users with visibility may still read its journal and, unless it is shared with them for reading,
stop it, but only its owner can send messages,
answer actions, restart actors, or invoke operations requiring `runs.write`. Its workspace is the
owner's alone even for reading: the workspace files in the Files tab, the Processes view, and
language-server state are refused to everyone else, including `runs.read.all`
(`run-workspace-owner-only`). The run list asks nothing from such a
workspace on their behalf, and web and VS Code hide what needs it; the Files tab then shows only
the server's document store and the folders of plugins.

Only a signed-in user of a profile with `users` can register a workstation over the network. A
server without users (open, `ACCESS_TOKEN`, or `anonymousUser`) has one owner for every client, so it
accepts a workstation only over a loopback connection and otherwise refuses with
`workspace-client-login-required`. The VS Code extension then does not register and shows the reason
on the server.

`runs.write` permits messages and app actions in existing owned runs. Free-form runs,
preparation chats, and start options additionally require `runs.create`. Without it, a user can
start only explicitly allowed run scripts. Importing a run archive requires administrator access
(`*`); individually granted run permissions do not authorize imports. `runs.inspect` protects models,
journals, source code, tools, and general technical views. Language-server views use their own plugin read permission.
`runs.trace` grants access to thinking and tool details in chat. Without either `runs.trace` or
`runs.inspect`, the server sends only empty progress markers for these steps. `runs.steps` adds the
label of each tool, such as "Read file" or "Run command", and still no arguments, results or thinking text.
With `CHAT_THINKING_VISIBLE: false` in `ragents.product`, the server omits thinking steps
entirely, even for administrators.

Server workspaces default to "Strict" for every owner. A profile can set "Auto" or "Full access" as
the default for workstation folders. Only the owner can change the access level in the
composer. The composer hides this control when "Strict" is the only choice.
For a workspace on the server, auto and full access require `*`
and are forbidden by `ragents.workspace.PROCESS_SANDBOX: "on"`. For a workstation workspace,
the owner can choose them with any server permissions, but that machine must confirm locally.
A run with auto or full access is `ownerOnly`; sharing never permits changing its access.
Only administrators can bind an existing server folder; other users work in a new folder
per run or on their own workstation.
<!-- /guide:access -->

### Ownership in detail

Ownership applies to every way of creating a run, including `ragents.overseer.createRun`: the
owner is the calling user, and for a call from the tools of a global coordinator, its user. The
role with `*` has `runs.read.all` automatically. `run.created` carries, besides the human
participant, its `owner.userId`; the server state of the run carries it as `ownerUserId`; the run
view for clients does not name it. A run from the time before this rule also has no owner; a run
without an owner falls to no operator.
With `anonymousUser`, the owner is the anonymous user itself; its stored identifier resolves to the
anonymous user's permissions, so `*` makes it the administrator of its runs.

This is enforced solely on the server, not in the interface, for the contributions of the plugins
just as for those of the host: the message layer checks every input with `runId` and every address
with the segment `runs/<id>`, the global coordinator resolves its run references only through the
caller's runs, and the interface context of a message must not name a foreign run either. A foreign
run responds with `run-not-found` (status 404); a guessed identifier therefore does not reveal that
the run exists. An identifier under which no run exists yet stays free: it belongs to whoever
creates the run under it. A profile without sign-in (`anonymousUser` or entirely without a user
list) has exactly one access and sees everything. Every user has their own global coordinator
(`core.md`, Global coordinator); its identifier is reachable only by that user, not with
`runs.read.all`, not even while no run exists under it yet, and the coordinator keeps the
permissions of its plugin. An imported run keeps the owner from its journal; if it comes from a
server without sign-in, it is a run without an owner after the import.

A plugin declares `ownerOnly` with a start option; in core, the binding to a workstation does so,
because the tools of such a run run on the owner's machine and with the owner's credentials.
Everyone who sees such a run may read and stop it, including with `runs.read.all`, except with a
share for reading. Operating it
includes messages, templates, inputs to individual actors, restarting an actor, answers to pending
actions, and every contribution of a plugin whose contract requires `runs.write`. Any other access
gets `run-owner-only` (status 403) for these; it sees the run, and disguising it as nonexistent
would be wrong here. Such a run without an owner can be operated only without sign-in, because
there is exactly one access there, to which the restriction does not apply. The core knows only
this state, no tool and no workstation. The tools of a global coordinator act as its user; they
therefore see and operate a foreign run of this kind just as little as that user does.

### Sharing in detail

`ragents.runs.share` replaces the whole sharing of a run: `everyone` (`read`, `write`, or `null`)
and `users`, each with `userId` and `access`. `ragents.runs.sharing` reads it. Both return
`{ sharing: { everyone, users: [{ userId, label, access }] }, users: [{ id, label }] }`, where
`users` lists the users of the profile the run can be shared with, without its owner. Both need
`runs.read` and `runs.write`, and the caller must own the run or have `runs.read.all`
(`run-sharing-denied`, status 403, for a user who sees the run through a share). A profile without
sign-in (no `users`, also with `anonymousUser`) has no sharing (`sharing-unavailable`, status
409), and neither a global coordinator nor a run without an owner can be shared
(`run-not-shareable`, status 409). A user the profile does not have (`share-user-unknown`, which
names the users to share with), the owner (`share-owner`), and a user named twice
(`share-user-duplicate`) are refused with status 400. A user the profile no longer has keeps their
entry until the next change and may stay in a replacement; their label is then their identifier.

`ragents.runs.revoke` accepts `runId` and a target: `{ kind: "all" }`, `{ kind: "everyone" }`,
or `{ kind: "user", userId }`. It has the same sharing rights and returns the same result.
It removes only that target from the current server state, preserving concurrent changes to
other recipients. Repeating an already applied revocation makes no journal change. Removing
an individual grant does not remove access inherited from Everyone.

Sharing a run that only its owner operates is allowed; it gives sharees no operating and no
workspace.

Before the start, an identifier without a run belongs to whoever creates the run, so every
signed-in caller may choose a sharing for it. The server keeps the choice per user in memory, like
the start options, and the run takes over only the choice of the user who creates it: it is
written as `run.sharing-changed` in the same record as `run.created`, and only if it shares with
anyone. After the start, a change is a `run.sharing-changed` of the run's human owner actor with
`changedBy` naming the signed-in user who made it, also an administrator; an unchanged sharing
writes nothing. The journal check requires a signed-in owner and refuses the owner as a user and a
user named twice; the users stand sorted by identifier. The server state of the run carries the
sharing as `sharing`, starting with nobody; the run view for clients does not name it, like the
owner. `ragents.overseer.createRun` takes `sharing` in the same shape and applies it before the
start; `ragents run --share` and `ragents share` use the same methods (`docs/usage.md`). An
imported run keeps its sharing from the journal.

A shared run is visible in lists, methods, channels, and file routes like an own one; an unshared
foreign run stays as unknown as before. Operating paths refuse a read share with `run-read-only`
before the run is touched: every message-layer contribution whose contract requires `runs.write`,
the run rights `write`, `write-inspect`, and `stop` (messages, inputs to actors, restarts, answers,
run scripts, stopping a run, interrupting a turn, stopping an actor or a process), stopping through
`ragents.overseer.stopRun`, and every request on a delivery route of the run with a method other
than GET, HEAD, or OPTIONS. A write share operates as far as the user's own permissions go; a run
that only its owner operates stays the owner's (`run-owner-only`, `run-workspace-owner-only`), but
a write share may still stop it like `runs.read.all`. `runs.read.all` is never lowered by a share.
Deleting refuses a user who sees the run only through a share with `run-delete-denied` (status
403), even with `runs.delete`.

`ragents.runs.list` tells each caller `operable` (false in a run shared with it for reading and in
someone else's run that only its owner operates), `canShare` and `shared` for whoever may change
the sharing, and `sharedAccess` for whoever sees the run only through a share. For the signed-in
owner of an actively shared run it also includes `sharing: { everyone, users: [{ userId, label,
access }] }`, even with read-only permissions. Administrators inspecting a foreign run and
sharees receive no such recipient summary. Every change of a sharing reaches the listeners
of `ragents.runs`, so a new sharee sees the run without reloading and
a former one loses it. The dispatcher also ends every channel of a run, of the host and of
plugins, as soon as its caller no longer sees the run after a sharing change; the client learns it
from the run list and from `run-not-found` on its next request.

### Permissions in detail

Without `runs.create`, `ragents.chat.start` and `ragents.runs.startScript` start only a run script
from `user.startEntries`;
arbitrary texts, other template identifiers, and technical start parameters are blocked. For these
users, the catalog contains only the allowed scripts. The selection applies to new starts; existing
own runs stay accessible. `runs.delete` allows deleting runs together with their stored data
(`ragents.runs.delete`).

`runs.inspect` protects models, journal, sources, tools, and general technical insight; tabs and
reading methods check the same permission. Without `runs.inspect`, technical tabs, inspectors, and
program sources are missing, the surface shows mini-apps and LLM conversations, and TypeScript
control actors stay hidden. The server then redacts models, prompts, grants, tool outputs, and
technical start states in the run and chat snapshots (`access-projection.ts`). It shows plugin
states and the chat events for them as the plugin defines with its access projection
([plugins.md](plugins.md), PluginHost registrations): the actor programs, for example, leave
only name, actor, and views of a program and only the time of the last change of its calls, and
their chat events are dropped. The stored value of a start option including its chat event is
visible only to whoever has its `rights`, so model and system prompt only with `runs.inspect`. All
other states stay unchanged. Start options require `runs.create` (choosing them `runs.write`); each
option additionally names its own permissions (`rights`). Model selection and system prompt
selection require `runs.inspect`, because their display shows models, providers, and prompt texts;
the folder binding `ragents.workspace.binding` requires nothing additional. Without such a
permission, the option is missing from `ragents.startOptions.list`, and choosing it fails with
`access-denied`; at start, its default value or the value of the template applies. The same
permissions apply to the model selection in the chat input of a running run, which is the same
call; without them, the selection is missing there. Domain states and mini-app actions stay
available, including the result query of running app actions. Language server views use their own
`<pluginId>.read`; this allows diagnostics to be shared independently of model and tool details.
Switching a solution in the tab additionally requires `runs.write` and `<pluginId>.write`, because
it stops and starts language servers of the run.

`runs.trace` reveals the visible thinking and tool steps of the chat with their content without the rest
of the technical insight and lets the user choose their level of detail. Without this permission
(and without `runs.inspect`), the chat stream and actor history contain only empty status markers
with start and completion information for reasoning and tool phases; the server removes names,
arguments, source, results, and reasoning texts. This keeps the current working phase visible
without revealing technical details. With `CHAT_THINKING_VISIBLE: false`, only tool markers remain.

`runs.steps` lies between the two: the markers of tool phases carry the label of the tool, or its name
when it has none, and everything else stays removed on the server. The chat can then list the steps (`grouped` and `compact`), but no step
opens and the user does not choose the level of detail. A configured `full` becomes `grouped`.

Settings and the global coordinator keep their own permissions. The changeable start option
`ragents.workspace.access` stores `"strict"`, `"auto"` or `"full"`. Unless the owner or a template
chooses a level, a new run uses `ragents.workspace.WORKSTATION_ACCESS_DEFAULT` for a
workstation binding and `"strict"` for a server binding. The setting defaults to `"strict"`
and leaves existing runs unchanged. Stored values of the removed sandbox option are ignored.
Only the run's owner can change the level, including while it is strict and shared.
`accept` enforces this and validates
auto and full access against the current binding; `describe` reports why they are unavailable. A server
binding requires the owner's `*` and `ragents.workspace.PROCESS_SANDBOX` other than `"on"`;
`"auto"` and `"off"` permit an explicit choice. A workstation binding requires ownership,
independently of server permissions, and the workstation's local confirmation; server-side work
of such a run stays strict. A changed binding must still permit the stored level when the run
starts. A run with auto or full access is `ownerOnly`.
Server execution with auto or full access can read the server account's files, other users' runs, environment and
memory through other processes, and the network, despite a clean child environment. Embedded and
multi-user deployments require `"on"` ([operations.md](../operations.md#server-process-sandbox)). Neither sharing nor a
message from an administrator widens a run's access
([plugins.md](plugins.md), Server process sandbox). The global coordinator has its own
read and write permissions; changes to its model selection additionally require the permission to
write settings. Its workspace receives a local token for its user's access, exclusively for the
message layer and help from this machine; the server resolves it on every call to the current state of
that user. It thus has exactly that user's permissions, no more, also for settings and its own
conversation reset; sign-in is not reachable through it, and the token does not go to the browser.
Without users but with `anonymousUser`, the token stands for the anonymous access.

<!-- guide:access -->
## Function selection and actor grants

An engine capability is a technical permission such as `workspace.use`. A grant assigns it to
an actor for the run or a workspace path and records whether the actor may use or delegate it.
User permissions such as `runs.write` instead control access to application routes.

The `tools` value on spawn selects the actor's function API: `[]` for a plain LLM, a list of
names for selected functions plus automatic TypeScript tools, or `null` for the dynamic full set.
`exactTools: true` requires an explicit array and adds no TypeScript tools; names explicitly
included remain eligible. A spawn from a named definition uses that definition's current tool selection in every turn. Delegable engine capabilities are inherited as grants and can be reduced
with `withoutCapabilities`. Prompt instructions describe a role but grant no technical access.
Actor programs also declare required functions under `capabilities`; this limits calls but does
not supply missing grants. The [runtime guide](../homepage/guide-runtime.html#equipping-subagents)
shows selections for conversation and coding agents.
<!-- /guide:access -->

### Grants in detail

A workspace boundary covers the given path and its subdirectories. When delegable grants are
inherited, this scope is preserved; a new actor therefore does not automatically get its own
narrower directory. Selecting `read` does not replace a missing grant for `workspace.use`. Even a
successfully type-checked snippet stays bound to its call identity; overview, lookup, and execution
use the set allowed for this actor.

## Open limits

- `ragents ahp`: Git compares at most 50,000 files of a folder, untracked files up to 5 MB, and stops
  after 30 seconds. An earlier change of a run that started elsewhere is only visible against the
  last commit. The list shows no error state for a run that is not open here. A user without
  administrator rights cannot bind a new run to a folder of the server machine.
- Users are maintained in the profile file; there is neither OAuth nor user management or password
  change in the interface.
- User permissions apply to the entire profile, not per run or agent tool. A share widens only
  which runs a user sees and operates, never their permissions.
- A share names user identifiers. A user removed from the profile keeps their entries in the
  journal until the next change, and a new user with the same identifier would get them. A channel
  ended by a taken-back share sends no message of its own.
- With users, the global coordinator has no host shell. A nonadministrator's TypeScript
  snippets receive the process sandbox and cannot read foreign journals or the server home;
  administrator code remains unrestricted unless the server forces protection. Unrestricted
  code runs as the server account and can reach that account's files, other runs, process
  environment and memory, and network. Through the server API,
  the coordinator still reaches exactly its user's permissions.
- When switching, the coordinators' model selection checks the attachments of all coordinator
  conversations, including those of a former shared user or a removed user.
- Provisioning fetches only what the bundles of a profile export as `provision`; prerequisites
  such as `dotnet` or a separate Chrome remain the developer's business and abort the start with
  their instruction. For Windows, see `plugins.md`, Open limits.
- Models of a relay carry cost 0, because the price would reveal the real model; token counts stay
  correct.
- `MODEL_PROVIDERS` supports only `qwen-chat-template` and `model-suffix` for `thinkingFormat`.
  `model-suffix` requires `sdk: "openai-compatible"`.
- The sdk registry knows only `mistral` and `openai-compatible`; another provider package needs an
  entry there. On the `mistral` route the transport sends the mapped `reasoning_effort` without
  checking it against the model, so a value the model does not know fails at the request with the
  provider's error, not at the start.
