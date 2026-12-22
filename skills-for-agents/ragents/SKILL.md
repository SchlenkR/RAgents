---
name: ragents
description: Start RAgents locally and have it program a project - bring up the host, bind a run to a project folder, send tasks, read the journal, and call plugin APIs.
---

# Commissioning RAgents as a programmer

RAgents is a workshop for AI agents. `ragents run` starts the host on this machine,
binds a run to a project folder, and lets the profile's chosen agent work in it: reading,
writing, bash, diagnostics via Roslyn (C#), FSAC (F#), and the TypeScript language server.
For each language, `<language>_open` opens one instance per root; several roots stay open side by
side, for example two solutions, and `<language>_close` shuts one of them down again.

## Prerequisites

- Node 22 and the package `@schlenkr/ragents` (`npm install -g @schlenkr/ragents`) or a
  checkout of the repository; there the same commands are called `pnpm ragents ...`.
- `dotnet` (.NET 10 SDK) for diagnostics of C# and F#; without it, only TypeScript remains.
- Model access: either `OPENROUTER_API_KEY` in the shell, or `ragents connect <server-url>`
  against a RAgents server that provides the models.
- Once per machine: `ragents provision developer` fetches language servers and tools into
  `~/.local/share/ragents/developer/tools/`. A second call downloads nothing more.

The `developer` profile runs without sign-in on loopback port 4715, with data under
`~/.local/share/ragents/developer`. `PORT` and `DATA_DIR` override both. Any profile value can
be given for one host start: `ragents run ... --set lsp-roslyn.ROSLYN_SOLUTION_PREFERRED=src/Main.sln`
(repeatable, `host.<KEY>` for the host section), or in the environment as
`RAGENTS__LSP_ROSLYN__ROSLYN_SOLUTION_PREFERRED=src/Main.sln`. `--set` wins over the environment, and a name
that matches no plugin or key stops the start with the nearest valid one. Secrets go only into the
environment. `run --set` fails without creating a run while a host is running; stop it with
`ragents stop --host` only if no other run needs it, then repeat the command.

An application that carries RAgents sets `RAGENTS_HOME=<absolute path>` for all its RAgents commands.
Its data, tools and running hosts then lie in that folder and stay out of the user's VS Code and
`ragents hosts`; with the same variable, `ragents hosts`, `send` and `journal` address them.

## Commands

```sh
ragents run /path/to/project "Fix the type error in src/broken.ts and run typescript_diagnostics"
ragents send 7f3c1e64-... "Read README.md and name the password"
ragents journal 7f3c1e64-... --tools
ragents stop 7f3c1e64-...        # stop all run work; actors stay active and the next send continues it
ragents stop 7f3c1e64-... --turn # interrupt only the running turn of the primary actor, the run stays active
ragents stop --host              # shut down the remembered host
ragents script 7f3c1e64-... demo.review --parameters '{"topic":"Release notes"}'  # start a run script inside the running run (ragents script <run> lists them)
ragents share 7f3c1e64-... bob:write     # replace whom the run is shared with (ragents share <run> prints it)
ragents call --list                   # available server methods and their one-line descriptions
ragents call ragents.runs.list        # call a method with default params {}
ragents call acme.demo.inspect '{"name":"demo"}' --raw
ragents --help                   # the usage, like ragents help
```

`call <method> [json-params]` sends one request to the running host and prints the JSON result,
pretty by default; `--raw` prints one line. Params must be a JSON object and default to `{}`.
With `-`, read them from stdin, for example
`printf '%s' '{"name":"demo"}' | ragents call acme.demo.inspect - --raw`.
`call --list` uses the core reference (`ragents.api.openrpc`) and requires `runs.read` and
`runs.inspect`; a direct call uses the method's own rights and scope. The readable reference is
`ragents call ragents.api.reference`. Errors go to stderr with exit code 1. The command neither
starts a host nor creates a run; its request deadline is 30 seconds. Host selection matches the
other commands: `--profile` or `RAGENTS_PROFILE`, the profile's remembered `host.json`, otherwise
`RAGENTS_URL`, otherwise `PORT`/`host.PORT` and the bind address. `RAGENTS_TOKEN` is sent as bearer.

`run` starts the host if nothing answers at its address, creates the run with the absolute
folder as an existing folder on the server (the server runs on the same machine), sends the task,
and blocks until the turn is over. `--profile <profile|path>` selects a different profile,
`--agent <name>` chooses a declared agent (list them with `ragents call ragents.agents.list`), and
`--entry <template>` additionally starts the run via a skill or script template, and
`--parameters <json>` passes a script template's declared parameters as a JSON object; the host
refuses missing, unknown, or wrongly typed parameters before it creates the run and names them.
Use `--access isolated` or `--access full` to choose a level. Server folders default to isolated.
For workstation folders the profile can default to full access.
A server workspace requires administrator access and a server that permits full access.
A workstation workspace requires the run's owner and local confirmation: confirm in VS Code,
or start the headless workstation with `--allow-full-access`. Without confirmation, switch back
to Isolated or obtain local confirmation before retrying. Isolated workstation commands remove
secrets from their inherited environment but currently run without an OS sandbox; file tools
remain limited to the run's folders.
`--workstation <id>` instead binds the folder on the workspace signed in to the host
with this id (`pnpm workspace-client <server-url> <folder> --id <id>`); `<folder>` is
then its path there. If no such workspace is signed in, `run` aborts with a cause.
The folder is optional: `ragents run "<task>" --entry <template>` selects no binding; then
the profile's default or the template's fixed binding applies. A single value is always the
task. If the template fixes the binding, a named folder is an error with a cause;
`--workstation`, on the other hand, always needs a folder.
`send` continues working in the same run and waits the same way. Both follow the turn via the server,
like the web app and VS Code; this also works when `RAGENTS_URL` points to a server on another machine.
`journal` reads the history from the profile's data folder, with `RAGENTS_URL` from the server
(there with the right `runs.inspect`); `--tools` shows the tool calls instead of the conversation.

An ACP editor can instead start `ragents acp [--profile <profile|path>] [--data-dir <folder>]`;
in a checkout its stdio launcher must use `pnpm --silent ragents acp` to suppress pnpm's banner.
It uses stable Agent Client Protocol v1 over stdio, so stdout contains only protocol messages
and logs go to stderr. The editor supplies the project folder, prompts, and optional run-scoped
MCP servers; the same run appears in the browser and VS Code. Editor setup is in
`docs/usage.md`, section Connect an editor over ACP.

For the Agents window of VS Code, `ragents ahp [--profile <profile|path>] [--data-dir <folder>]
[--port <n>]` keeps running and prints one JSON line with `url` and `token` on stdout. Setup is in
`docs/usage.md`, section Show RAgents in the Agents window of VS Code.

## Reading output and exit code

stdout shows the tool calls with name and duration, as far as the server shows them to your user
(right `runs.inspect`), and the model's answer; stderr shows the command's messages
(host start, run id, reason for cancellation). `journal --tools` reads the tools' inputs:

```
> read
< read 0.4s ok
> bash
< bash 12.1s ok
The type error came from greet(42); now it says greet("42").
run: 7f3c1e64-9a2b-4d11-8c30-1f5e9a77c001
```

The last line is always `run: <id>` - use it with `send`, `journal`, and `stop`.
If the agent needs a decision, the turn ends with one line per question
`? [<header>] <question> Options: "<label>" (<description>), ...`, the last one followed by
`- answer with: ragents send <id> "<answer>"`; answer all of them with that one `send`, as text
that names your choice for every question.
`--json` returns the same steps as JSON instead of the lines, one per line (`tool`, `tool-end`,
`question`, `output`, finally `turn`).
Exit code: `0` the turn is finished, `2` it was cancelled, `1` it failed or the
connection to the host is gone; then the command names the cause instead of waiting, and the turn may
keep running on the server; `journal` shows its state. An exit code `0` means that the turn ended cleanly, not that the
task itself is fulfilled; you check that yourself from the result in the project folder.

## A custom profile

`--profile` takes a name next to the host **or** the path to your own
`ragents.config.<profile>.ts` anywhere; `RAGENTS_PROFILE` sets the same for all
commands. If the profile requires sign-in (`users`), `RAGENTS_TOKEN` holds the user's personal
token that the profile names as `token: env("...")`:

```sh
export RAGENTS_TOKEN="$MY_RAGENTS_TOKEN"
ragents run <folder> "Implement work item 1234" --profile <path>/ragents.config.custom.ts --entry custom.tickets.implement-task
ragents stop --host --profile <path>/ragents.config.custom.ts
```

If the profile creates its workspace itself (no `ragents.workspace`), `<folder>` stays
unbound; the command says so on stderr and the run runs anyway.

With sign-in, a run can be shared with other users of the profile: `run --share <user>[:read|:write]`
(repeatable, `read` by default) and `--share-all <read|write>` share the new run before the task
goes out, `ragents share <run> [<user>[:read|:write]...] [--all <read|write>] [--none]` prints or
replaces the sharing later. `read` lets the user watch, `write` lets them work in the run as far as
their own rights go; a refused share aborts `run` before anything is sent.

An ad hoc profile is a copy: put `ragents.config.developer.ts` next to the template, rename it to
`ragents.config.<name>.ts`, and change `PORT`, `PRODUCT_PROFILE`, `PRODUCT_ID`,
`PLUGINS`, and the models in it. Then `ragents provision <name>` and
`ragents run <folder> "..." --profile <name>`. The vocabulary of the profile file - sections,
`env(...)`, `provisioned(...)`, `anonymousUser`, `users` - is in `docs/spec/profiles.md`.

## What you do not do

- Do not write secrets into a profile file; a key appears there as `env("NAME")` and
  its value in the shell. The profile file rejects plaintext secrets at startup.
- Do not shut down the host with `pkill`, `killall`, or a process pattern. `ragents stop --host`
  takes the PID from `<data folder>/host.json` and thus hits exactly the remembered process - even
  for a host from `ragents start`, which writes the same file.
- Do not start a second host on the same port; an occupied port is a hard startup error.
- Do not restructure the project folder yourself in parallel while a turn is running.
