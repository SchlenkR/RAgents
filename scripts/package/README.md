# @schlenkr/ragents

RAgents is a web workshop for AI agents. Each chat starts with an agent declared in its profile.
Agents can start workers and equip actors with TypeScript functions and their own views. Everything that happens goes into an
append-only journal, and the state of a run is always rebuilt by replaying that journal.

This package is the RAgents host - server, engine, plugins and the scripts behind the subcommands -
so the host runs without a source checkout. Installing it gives you the command `ragents`, and
`browser-control` to operate a browser from the command line without a host.

## Install

```sh
npm install -g @schlenkr/ragents
```

This package includes the web interface and is used by the VS Code extension.
For an API-only server, install `@schlenkr/ragents-headless` instead.
Install only one globally because both provide the same commands.

## Commands

- `call <method> [json-params|-] [--raw] [--profile <profile|path>]` - send one JSON-RPC request
  to the running host and print its result as pretty JSON, or one line with `--raw`. Params
  default to `{}`; `-` reads a JSON object from stdin. Errors go to stderr with exit code 1.
  `call --list` lists server methods with their descriptions through the core OpenRPC reference
  (requires `runs.read` and `runs.inspect`). Host and token selection match `run`; no host is started.

  ```sh
  ragents call --list
  ragents call ragents.runs.list --raw
  ```

- `acp [--profile <profile|path>] [--data-dir <folder>]` - serve stable Agent Client Protocol v1
  over stdio for an editor such as Zed. Each editor chat uses a run bound to its project folder,
  with streamed replies, tool progress, plans, and history. Logs go to stderr. Profile, host,
  and token selection match `run`; `RAGENTS_URL` can connect to a remote host with this machine
  registered as the run's workstation.

  ```sh
  ragents acp --profile developer
  ```

- `ahp [--profile <profile|path>] [--data-dir <folder>] [--port <n>]` - serve the Agent Host
  Protocol on 127.0.0.1 for the Agents window of VS Code. Prints one JSON line with the address and
  the connection token for the setting `chat.remoteAgentHosts`; both stay the same across starts.
  `RAGENTS_AHP_TOKEN` sets the token. Profile, host, and server selection match `acp`.

  ```sh
  ragents ahp --profile developer
  ```

- `connect <server-url>` - fetch the client profile of a RAgents server together with the plugin
  bundles it names and start the local server with it; the models come over the server's relay.
  The local host needs the same host API as the server; nothing is built or installed.

  ```sh
  RAGENTS_TOKEN=<token> ragents connect https://ragents.example.com
  ```

- `start <profile|path> [--no-web]` - start a profile shipped with the package (`core`, `developer`,
  `showcase`), your own `ragents.config.<name>.ts` anywhere on disk, or a revision that `connect`
  already fetched, without asking the server. The web interface comes finished with the package,
  the same for every profile. Add `--no-web` to use the HTTP API without serving the interface.

  ```sh
  ragents start developer
  ragents start ~/projects/mine/ragents.config.mine.ts
  ```

- `provision [<profile>|--workspace]` - fetch the tools the plugins of that profile need, such as
  the language servers; a second call downloads nothing.

  ```sh
  ragents provision developer
  ```

- `workspace-client <server-url> [folder ...]` - register this machine and its folders as a
  workspace for a server, so a run on that server works in these folders. Includes the same
  ripgrep and Windows Bash as the VS Code extension. `RAGENTS_USER` and `RAGENTS_PASSWORD` in
  the environment enable session renewal; `RAGENTS_TOKEN` supplies an existing or personal token.
  Terminal or parent closure stops it and its children. Use `--detached` explicitly for nohup
  or a service manager; SIGINT/SIGTERM still stop it.

  ```sh
  ragents workspace-client https://ragents.example.com ~/projects/demo
  ```

- `plugin build <folder...>` - build your own plugin sources into bundles, with type checks
  against the host API; the result goes to `./dist/plugins/<id>`, and a profile names that folder.
  `--out <folder>` changes the target, `--watch` rebuilds on every change.

  ```sh
  ragents plugin build ./acme.tickets
  ```

- `run <folder> "<task>" [--agent <name>]` - start the host if none answers, bind a new run to the folder
  and wait until the turn is finished. Use `--agent` to choose an agent from `ragents.agents.list`,
  or omit it for the profile default. The last line is always `run: <id>`. A host started by
  `run` serves the web interface by default. It also reuses a host started with `--no-web`.

  ```sh
  ragents run ~/projects/demo "Fix the type error in src/broken.ts"
  ```

- `send <run> "<text>"` - continue in the same run and wait the same way.

  ```sh
  ragents send 7f3c1e64-9a2b-4d11-8c30-1f5e9a77c001 "Now add a test for it"
  ```

- `journal <run> [--tools]` - read the history of a run without a server; `--tools` shows the tool
  calls instead of the conversation.

  ```sh
  ragents journal 7f3c1e64-9a2b-4d11-8c30-1f5e9a77c001 --tools
  ```

- `stop <run>` - end all running turns, a running start, processes, and other external work.
  Actors stay active, incoming inputs wait, and the next `send` continues the run. `--turn`
  ends only the running turn of the primary actor; `stop --host` stops the remembered host process.

  ```sh
  ragents stop 7f3c1e64-9a2b-4d11-8c30-1f5e9a77c001
  ```

- `--version` or `-v` - print the installed version.

`browser-control <name> <command>` is a program of its own. It opens a browser under a name you choose,
keeps it open between the commands, clicks and drags like a person, writes pictures of what happened,
and saves a captioned video. It needs neither a host nor a model.

```sh
browser-control install
browser-control demo open http://localhost:3000
browser-control demo act wheel --at 500,400 --amount 2 --caption "The chart zooms in."
browser-control demo video zoom.mp4
browser-control demo close
```

## Requirements

- Node 22 (>= 22.19.0). No git, no pnpm, no source checkout; the package carries its finished web
  interface, the same for every profile, and loads the web halves of plugins from their bundles.
- `dotnet` (.NET 10 SDK) for the C# diagnostics through Roslyn and the F# diagnostics through FSAC;
  without it TypeScript diagnostics still work.
- Model access: providers and models declared in the profile's `host.MODEL_PROVIDERS`, with keys
  from their `apiKey: env("NAME")` references, or `ragents connect <server-url>` against a server
  that relays the models. The included profiles reference `OPENROUTER_API_KEY`.

## Documentation

The specification, the usage and operations guides, the profile and plugin reference and the
homepage live in the repository: https://github.com/SchlenkR/RAgents

## License

Licensed under the PolyForm Shield License 1.0.0: use, including commercial use, is permitted;
offering it as a competing product or service is not. See LICENSE.
