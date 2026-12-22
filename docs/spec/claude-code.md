# Claude Code

`packages/ragents-claude` drives the Claude Code that is installed on the user's computer. It is
the process layer of a small program that will show Claude Code in the Agents window of VS Code; the
connection to that window and the command do not exist yet. The package stands alone: it uses no
engine, server, or plugin code, and nothing in RAgents uses it.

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
  `src/permissions.ts`. `bypassPermissions` is missing.
- Effort levels are reported with the models but cannot be set.
- Prompts are text only. Images in a past conversation appear as `[Image]`.
- File changes come from the file tools. What a shell command changes is not reported, and the
  changes of a subagent have no diff.
- On Windows only `claude.exe` is found, not a script that wraps it.
