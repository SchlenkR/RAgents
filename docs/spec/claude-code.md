# Claude Code

`packages/ragents-claude` shows the Claude Code that is installed on the user's computer in the
Agents window of VS Code. It is a program of its own, `ragents-claude`, beside `ragents ahp`: it
starts no RAgents host and shows no runs, and nothing in RAgents uses it.

The package has two layers, and the import boundary test keeps them apart:

- `src` drives Claude Code: process, events, permissions, saved sessions, and the relay for editors in
  `src/relay`. It imports nothing from the repository.
- `src/agent-host` connects that to the window. It is the only part that knows `@ragents/ahp`, the
  agent host library that `ragents ahp` uses too, and implements its interface `AgentBackend`.

The command is not published; from the source it starts with `pnpm ragents-claude`.

## Rules

- It starts the user's own, unmodified `claude` as a program. It contains no Agent SDK and no
  copy of Claude Code, and it never passes `--bare`.
- It reads, stores, logs, and forwards no credentials and offers no login. If the user is not logged
  in, the error says to run `claude` in a terminal. The account data in Claude Code's first response
  stays unread, and keys are cut from error texts.

## Sessions

`ClaudeSession.open` finds `claude` on `PATH` or takes the given path, starts it in the folder, and
exchanges JSON lines with it (`-p` with `stream-json` in both directions). One process serves all
turns of a session. `resume` continues an earlier session under its id. Model and permission mode
come from the user's own Claude Code settings until the caller sets them, at the start or later.

`close` interrupts a running turn, ends the input, and waits; after three seconds the process gets
`SIGTERM`, after three more `SIGKILL`. When the calling process exits, it terminates its Claude Code
processes. A signal that kills the caller skips this step, so a program that uses the package handles
`SIGTERM` and `SIGHUP` and calls `close`.

Every start sets `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` unless the environment says otherwise, because
Claude Code offers the to-do tools to newer models only on request.

## In the Agents window

- The list shows the 100 most recently used sessions of a person, from the terminal, an editor, and
  the window, in all folders that still exist. It is read again every 15 seconds.
- Sessions that only a program drove, such as `claude -p` in a script, are left out; Claude Code marks
  them with an `entrypoint` that starts with `sdk-`. A session continued in the terminal or an editor
  is listed. Subagents have no entry of their own.
- Sessions started in the window carry the same mark, so their ids are kept in `sessions.json` of the
  data folder. Without that file they vanish from the list but stay in Claude Code.
- Opening a session only reads its file. `claude` starts with the first prompt and continues it, unless
  the session is open elsewhere, see below.
- Models, permission modes, and slash commands are the ones Claude Code reports; the mode set by the
  user's own settings comes first.
- A permission request offers "Allow", "Allow for this session" if Claude Code suggests rules, and
  "Deny". A plan appears as text with the same decision.
- The task tools appear as the to-do list and `AskUserQuestion` as a form. `ToolSearch` is not shown.
- Images are passed on as images, text as text, and files as their path.
- The terminal of the window is a shell on this computer, see `ragents ahp` in `spec/profiles.md`.
- Deleting a session is refused, because it would also vanish from the terminal.
- Port and token are kept in `endpoint.json` (mode 0600) of `~/.local/share/ragents-claude`. The
  server listens on 127.0.0.1 only. `SIGINT`, `SIGTERM`, and `SIGHUP` close all sessions.

## One process per session

Two Claude Code processes on one session do not know of each other: each continues from the
conversation it loaded, and the file splits into two branches. `ragents-claude` therefore never starts
a second one.

Every running Claude Code keeps a note, `sessions/<pid>.json` under `CLAUDE_CONFIG_DIR` or `~/.claude`,
with its session and its start time. `src/session-holders.ts` reads these notes before each start. A note
counts only while its process runs and began at the noted time, so what a crash leaves behind blocks
nothing. The conversation stays readable while another process has the session. What a prompt does then
depends on that process:

- In a terminal, the window asks in the chat whether to take the session over, and says so if a turn is
  running there, because that turn is cut off and its unfinished message is lost. With "Take over" Claude
  Code in the terminal gets SIGTERM, which it treats like a normal exit: it restores the terminal and prints
  the command that resumes the session. The prompt then continues in the window. The window never ends the
  process by force; if it still runs after 10 seconds, the prompt fails. If a turn has started there since the question, the window asks again.
  "Do not send", a dismissed question, and Cancel leave the terminal alone and drop the prompt.
- Anywhere else, and on Windows, the prompt fails with a message that names the place and the process number.

Once the other process has ended, the next prompt reads the file again if it has changed, and continues.

## Sessions shared with an editor

An editor whose Claude Code extension can start a wrapper shares its process instead. For VS Code that is
the setting `claudeCode.claudeProcessWrapper` with the path of `claude-relay`, which `ragents-claude`
writes into its data folder at every start. The relay (`src/relay/main.ts`) starts the `claude` that the
editor names and passes all lines on unchanged. For a session with JSON lines in both directions it also
listens on `relay/<pid of claude>.sock` in the data folder; every other call is only passed through.

- When the window opens such a session, or its relay appears later, it joins. It gets the messages of the
  newest turn and the open requests, reads what is older from the file, and then sees everything live.
- The window can send messages, interrupt, choose model and permission mode, and answer questions and
  permission requests. The relay refuses other requests. The first answer to a request counts; the dialog
  on the other side closes.
- The model of the editor stays until another one is chosen in the window. A permission mode that the window
  does not offer, such as `bypassPermissions`, applies while the editor runs; afterwards the user's own
  settings decide again.
- An editor that continues a session asks for it on `relay/window.sock`. If the window's own Claude Code is
  idle, it ends and the window joins the editor's. During a turn, an open request, or a background task
  the relay ends with a message, which the editor shows. If `ragents-claude` does not run or does not answer
  within 15 seconds, the editor starts normally.
- When the editor closes the session, the window continues it with its own process at the next prompt. A
  message that Claude Code had not taken by then fails with the request to send it again.
- Without Node.js or the source of the relay, `claude-relay` says so on stderr and starts `claude` alone.

The folder of the sockets is open to its owner only (mode 0700), and they need no token: any program of the
same user can start `claude` or read its files anyway. Account data in the first response goes to the
editor only. Two `ragents-claude` on the same data folder are refused.

## Events

A session reports typed events (`src/events.ts` is the binding list): title, turn start and end with
usage or error, the user's messages, streamed text and thinking, tool calls with input and result,
file changes, the to-do list, questions, permission requests, and subagents. A turn that Claude Code
starts by itself, such as after a background subagent, is a turn like any other. Messages and lines
that the package does not know are skipped. A request it does not know gets an error as its answer, so
that Claude Code does not wait.

A question or permission request stays open until it is answered, or until Claude Code withdraws it
because the turn was cancelled. A permission request carries the rules that Claude Code suggests;
`forSession` limits them to the session, otherwise they go where Claude Code would save them.

## Earlier sessions

Claude Code has no command that lists sessions or returns a conversation. `src/stored-sessions.ts` is
the only place that reads its files, `projects/<folder>/<id>.jsonl` under `CLAUDE_CONFIG_DIR` or
`~/.claude`. It only reads, line by line, and skips records it does not know.

- `listSessions` returns the sessions of one folder with title, start, and last message. The title is
  the one the user or Claude Code gave, otherwise the first line of the first prompt.
- A running session looks for a saved title at the end of each turn.
- `readConversation` returns the conversation as the events of a live session. What the user took back
  by rewinding stays out.

## Open limits

- The file format is internal to Claude Code and can change with any version. The list then becomes
  incomplete or empty. A new session then only lacks the generated title; `resume` fails if the file is
  not found.
- A past conversation has no permission requests, no usage, and nothing that happened inside
  subagents.
- Claude Code does not always generate a title and does not report one to a running session. The first
  prompt then stays the title, or is replaced at the end of a turn once a title is saved.
- Claude Code reports only its current permission mode, so the list of modes is fixed in
  `src/permissions.ts`. `bypassPermissions` is missing, and so is `dontAsk`: VS Code hides the whole
  choice if it does not know one of the modes.
- Effort levels are reported with the models but cannot be set.
- Images in a past conversation appear as `[Image]`.
- A session in a terminal is not shared; the window can only take it over. The other way
  round nothing stops a terminal or an editor without the relay from opening a session while a turn runs in
  the window.
- The notes about running processes are internal to Claude Code. If a version stops writing them, a session
  that is open elsewhere is no longer recognized.
- A turn that began before the window joined appears without what was streamed of an unfinished message;
  the message appears when it is complete.
- Sessions are not shared with editors on Windows.
- After `/clear` the conversation goes on in the same session of the window; after a restart of
  `ragents-claude` its new part is a session of its own.
- File changes come from the file tools. What a shell command changes is not reported, and the
  changes of a subagent have no diff.
- On Windows only `claude.exe` is found, not a script that wraps it.
