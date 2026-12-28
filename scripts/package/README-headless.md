# @schlenkr/ragents-headless

Run the RAgents host over JSON-RPC or from the command line. This package contains the engine,
server plugins and tools without the web interface.

```sh
npm install -g @schlenkr/ragents-headless
ragents start core
```

Use `ragents call --list` to inspect the running host and `ragents help` for all commands.
Supply the provider credentials required by your profile before starting a run.
Server plugins and TypeScript actor backends work here. For a web interface, VS Code,
`ragents connect`, plugin web builds or React views, install `@schlenkr/ragents` instead.
`browser-control help` lists the commands of the browser program, which needs no host.
Install only one globally because both provide `ragents` and `browser-control`.

See the [operations guide](https://github.com/SchlenkR/RAgents/blob/main/docs/operations.md)
for profiles, sign-in and remote access.
