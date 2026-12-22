# RAgents JSON-RPC API

This reference is generated from the registered contracts. Internal and external clients use the same methods.

The API is JSON-RPC 2.0. A request is an object with jsonrpc, id, method and params; params is always the method's input object. The response contains result or error; error.data names the error's code and status.

Transports:

- HTTP: `POST /rpc` with exactly one message per request. `GET /rpc/stream` delivers the server's notifications and requests as server-sent events; the first event `hello` names the connection id, which further requests send in the header `x-ragents-connection`.
- stdio: the server starts with `--stdio` and exchanges one JSON message per line over stdin and stdout.

Fixed methods of the message layer: rpc.subscribe, rpc.unsubscribe, rpc.event, rpc.cancel and rpc.progress. A subscription names channel and params and receives a subscription id; every message of the channel arrives as rpc.event.

This profile requires no sign-in. Profiles with users use session cookies; without users, ACCESS_TOKEN can protect the existing access.

The shell variable RAGENTS_API_BASE_URL contains the server address. If RAGENTS_API_TOKEN is set, send the header Authorization: Bearer <token> with requests. The token does not belong in output or documents.

```sh
curl -s "$RAGENTS_API_BASE_URL/rpc" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"ragents.agents.list","params":{}}'
```

Ids from results are reused programmatically, not copied by hand.

## Method overview

| Method | Owner | Rights | Access scope |
| --- | --- | --- | --- |
| ragents.actor-programs.action | ragents.actor-programs | runs.read, runs.write | unrestricted |
| ragents.actor-programs.apps | ragents.actor-programs | runs.read | unrestricted |
| ragents.actor-programs.display-add | ragents.actor-programs | runs.read, runs.write | unrestricted |
| ragents.actor-programs.display-remove | ragents.actor-programs | runs.read, runs.write | unrestricted |
| ragents.actor-programs.display-sources | ragents.actor-programs | runs.read | unrestricted |
| ragents.actor-programs.function | ragents.actor-programs | runs.read, runs.write, runs.inspect | unrestricted |
| ragents.actor-programs.function-invocation | ragents.actor-programs | runs.read, runs.inspect | unrestricted |
| ragents.actor-programs.invocation | ragents.actor-programs | runs.read | unrestricted |
| ragents.actor-programs.pause | ragents.actor-programs | runs.read, runs.write | unrestricted |
| ragents.actor-programs.source | ragents.actor-programs | runs.read, runs.inspect | unrestricted |
| ragents.actor-programs.status | ragents.actor-programs | runs.read | unrestricted |
| ragents.actor-programs.trigger | ragents.actor-programs | runs.read, runs.write | unrestricted |
| ragents.agents.list | host | runs.read | unrestricted |
| ragents.api.openrpc | host | runs.read, runs.inspect | unrestricted |
| ragents.api.reference | host | runs.read, runs.inspect | unrestricted |
| ragents.ask.answer | ragents.ask | runs.read, runs.write | unrestricted |
| ragents.chat.actorHistory | host | no fixed rights | unrestricted |
| ragents.chat.capabilities | host | no fixed rights | unrestricted |
| ragents.chat.contextUsage | host | no fixed rights | unrestricted |
| ragents.chat.send | host | no fixed rights | unrestricted |
| ragents.chat.sendToActor | host | no fixed rights | unrestricted |
| ragents.chat.start | host | no fixed rights | unrestricted |
| ragents.documents.files | ragents.documents | runs.read | unrestricted |
| ragents.documents.grant | ragents.documents | runs.read | unrestricted |
| ragents.external.set | host | settings.write | local |
| ragents.global-apps.create | ragents.global-apps | ragents.global-apps.write, runs.write | unrestricted |
| ragents.global-apps.list | ragents.global-apps | ragents.global-apps.read | unrestricted |
| ragents.global-apps.remove | ragents.global-apps | ragents.global-apps.write, runs.write | unrestricted |
| ragents.lsp-fsharp.snapshot | ragents.lsp-fsharp | runs.read, ragents.lsp-fsharp.read | unrestricted |
| ragents.lsp-roslyn.snapshot | ragents.lsp-roslyn | runs.read, ragents.lsp-roslyn.read | unrestricted |
| ragents.lsp-roslyn.solutions | ragents.lsp-roslyn | runs.read, ragents.lsp-roslyn.read | unrestricted |
| ragents.lsp-roslyn.switch | ragents.lsp-roslyn | runs.read, runs.write, ragents.lsp-roslyn.read, ragents.lsp-roslyn.write | unrestricted |
| ragents.lsp-typescript.snapshot | ragents.lsp-typescript | runs.read, ragents.lsp-typescript.read | unrestricted |
| ragents.mcp.connections.close | ragents.mcp | runs.read, runs.write | unrestricted |
| ragents.mcp.servers.set | ragents.mcp | runs.read, runs.write, runs.create | unrestricted |
| ragents.overseer.coordinator | ragents.overseer | ragents.overseer.read | unrestricted |
| ragents.overseer.createRun | ragents.overseer | runs.read, runs.write, runs.create | unrestricted |
| ragents.overseer.listRuns | ragents.overseer | runs.read | unrestricted |
| ragents.overseer.readCatalog | ragents.overseer | runs.read, runs.inspect | unrestricted |
| ragents.overseer.readEvents | ragents.overseer | runs.read, runs.inspect | unrestricted |
| ragents.overseer.readOpenRpc | ragents.overseer | runs.read, runs.inspect | unrestricted |
| ragents.overseer.readReference | ragents.overseer | runs.read, runs.inspect | unrestricted |
| ragents.overseer.readRun | ragents.overseer | runs.read, runs.inspect | unrestricted |
| ragents.overseer.reset | ragents.overseer | ragents.overseer.read, ragents.overseer.write | unrestricted |
| ragents.overseer.sendMessage | ragents.overseer | runs.read, runs.write | unrestricted |
| ragents.overseer.settings.read | ragents.overseer | ragents.overseer.read | unrestricted |
| ragents.overseer.settings.save | ragents.overseer | ragents.overseer.read, ragents.overseer.write, settings.write | unrestricted |
| ragents.overseer.stopRun | ragents.overseer | runs.read, runs.write | unrestricted |
| ragents.plugins.bootstrap | host | no fixed rights | unrestricted |
| ragents.processes.snapshot | ragents.processes | runs.read, ragents.processes.read | unrestricted |
| ragents.processes.stop | ragents.processes | runs.read, runs.write, runs.inspect | unrestricted |
| ragents.processes.tunnel | ragents.processes | runs.read, runs.inspect, ragents.processes.read | unrestricted |
| ragents.product.modelSettings.read | ragents.product | settings.read | unrestricted |
| ragents.product.modelSettings.save | ragents.product | settings.read, settings.write | unrestricted |
| ragents.runs.delete | host | runs.read, runs.delete | unrestricted |
| ragents.runs.enqueueInput | host | no fixed rights | unrestricted |
| ragents.runs.events | host | no fixed rights | unrestricted |
| ragents.runs.export | host | runs.read, runs.inspect | unrestricted |
| ragents.runs.import | host | * | unrestricted |
| ragents.runs.interruptTurn | host | no fixed rights | unrestricted |
| ragents.runs.list | host | runs.read | unrestricted |
| ragents.runs.markViewed | host | runs.read | unrestricted |
| ragents.runs.prepare | host | runs.read, runs.write, runs.create | unrestricted |
| ragents.runs.resolveAction | host | no fixed rights | unrestricted |
| ragents.runs.restartActor | host | no fixed rights | unrestricted |
| ragents.runs.revoke | host | no fixed rights | unrestricted |
| ragents.runs.scriptParameters | host | no fixed rights | unrestricted |
| ragents.runs.scripts | host | no fixed rights | unrestricted |
| ragents.runs.share | host | no fixed rights | unrestricted |
| ragents.runs.sharing | host | no fixed rights | unrestricted |
| ragents.runs.startScript | host | no fixed rights | unrestricted |
| ragents.runs.stop | host | no fixed rights | unrestricted |
| ragents.runs.stopActor | host | no fixed rights | unrestricted |
| ragents.runs.view | host | no fixed rights | unrestricted |
| ragents.settings.read | host | settings.read | unrestricted |
| ragents.settings.skill | host | settings.read | unrestricted |
| ragents.settings.titles.read | host | settings.read | unrestricted |
| ragents.settings.titles.save | host | settings.write | unrestricted |
| ragents.startOptions.list | host | runs.read, runs.create | unrestricted |
| ragents.startOptions.select | host | runs.read, runs.write, runs.create | unrestricted |
| ragents.suggestions.current | ragents.suggestions | no fixed rights | unrestricted |
| ragents.workspace.accessRequest.answer | ragents.workspace | runs.read, runs.write | unrestricted |
| ragents.workspace.accessRequest.availability | ragents.workspace | runs.read, runs.write | unrestricted |
| ragents.workspace.browse.list | ragents.workspace | runs.read, runs.inspect | unrestricted |
| ragents.workspace.browse.preview | ragents.workspace | runs.read, runs.inspect | unrestricted |
| ragents.workspace.clients.contributions | ragents.workspace | runs.write | unrestricted |
| ragents.workspace.clients.list | ragents.workspace | runs.read | unrestricted |
| ragents.workspace.clients.register | ragents.workspace | runs.write | unrestricted |
| ragents.workspace.clients.unregister | ragents.workspace | runs.write | unrestricted |
| ragents.workspace.continueRun | ragents.workspace | runs.read, runs.write, runs.create | unrestricted |
| ragents.workspace.folders.list | ragents.workspace | runs.read | unrestricted |
| ragents.workspace.folders.preview | ragents.workspace | runs.read | unrestricted |

## Channel overview

| Channel | Owner | Rights | Access scope |
| --- | --- | --- | --- |
| ragents.actor-programs.display | ragents.actor-programs | runs.read | unrestricted |
| ragents.chat | host | no fixed rights | unrestricted |
| ragents.documents.changed | ragents.documents | runs.read | unrestricted |
| ragents.global-apps.changed | ragents.global-apps | ragents.global-apps.read | unrestricted |
| ragents.mcp.status | ragents.mcp | runs.read, ragents.mcp.read | unrestricted |
| ragents.processes | ragents.processes | runs.read, ragents.processes.read | unrestricted |
| ragents.run | host | no fixed rights | unrestricted |
| ragents.runs | host | runs.read | unrestricted |
| ragents.workspace.browse | ragents.workspace | runs.read, runs.inspect | unrestricted |

## ragents.actor-programs.action

Start a function of an actor view; the response is the queued call.

Owner: ragents.actor-programs. Rights: runs.read, runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "appId",
    "revision",
    "actionId",
    "requestId",
    "input"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "description": "Identifier of the run"
    },
    "appId": {
      "type": "string",
      "pattern": "^[a-z][a-z0-9_.-]{0,194}$",
      "description": "Identifier of the actor view or the program"
    },
    "revision": {
      "type": "string",
      "pattern": "^[a-f0-9]{64}$",
      "description": "Revision of the active actor package"
    },
    "actionId": {
      "type": "string",
      "pattern": "^[a-zA-Z][a-zA-Z0-9_-]{0,63}$",
      "description": "Identifier of the function"
    },
    "requestId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200,
      "description": "The caller's own identifier; repeated calls return the same call"
    },
    "input": {
      "description": "Input of the function according to its own schema"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "ActorFunctionInvocation"
}
```

## ragents.actor-programs.apps

The actor views of a run with state and calls; the tool list stays empty without runs.inspect.

Owner: ragents.actor-programs. Rights: runs.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "description": "Identifier of the run"
    },
    "actorId": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "apps",
    "tools"
  ],
  "properties": {
    "apps": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": true,
        "x-typescript-type": "ActorViewListing"
      }
    },
    "tools": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": true,
        "x-typescript-type": "ActorLocalTool"
      }
    }
  },
  "additionalProperties": false
}
```

## ragents.actor-programs.display-add

Show an app of another run read-only in this run; showing the same view again returns its display.

Owner: ragents.actor-programs. Rights: runs.read, runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "source"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "description": "Identifier of the run"
    },
    "source": {
      "type": "object",
      "required": [
        "runId",
        "view"
      ],
      "properties": {
        "runId": {
          "type": "string",
          "pattern": "^[A-Za-z0-9_-]{1,64}$",
          "description": "Identifier of the run"
        },
        "view": {
          "type": "string",
          "pattern": "^[a-z][a-z0-9_.-]{0,194}$",
          "description": "Identifier of the actor view"
        }
      },
      "additionalProperties": false
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "elementId"
  ],
  "properties": {
    "elementId": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false
}
```

## ragents.actor-programs.display-remove

Remove a display from this run; the app in its own run stays as it is.

Owner: ragents.actor-programs. Rights: runs.read, runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "display"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "description": "Identifier of the run"
    },
    "display": {
      "type": "string",
      "pattern": "^[a-f0-9]{12}$",
      "description": "Identifier of the display in its run"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

## ragents.actor-programs.display-sources

The apps you can show read-only in this run: named apps such as global apps, and the apps of your other runs grouped by run title.

Owner: ragents.actor-programs. Rights: runs.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "description": "Identifier of the run"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "groups"
  ],
  "properties": {
    "groups": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "label",
          "apps"
        ],
        "properties": {
          "label": {
            "type": "string",
            "minLength": 1,
            "maxLength": 300
          },
          "apps": {
            "type": "array",
            "items": {
              "type": "object",
              "required": [
                "title",
                "detail",
                "runId",
                "view",
                "shown"
              ],
              "properties": {
                "title": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 300
                },
                "detail": {
                  "anyOf": [
                    {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 300
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "runId": {
                  "type": "string",
                  "pattern": "^[A-Za-z0-9_-]{1,64}$",
                  "description": "Identifier of the run"
                },
                "view": {
                  "type": "string",
                  "pattern": "^[a-z][a-z0-9_.-]{0,194}$",
                  "description": "Identifier of the actor view"
                },
                "shown": {
                  "type": "boolean",
                  "description": "This run already shows the view"
                }
              },
              "additionalProperties": false
            }
          }
        },
        "additionalProperties": false
      }
    }
  },
  "additionalProperties": false
}
```

## ragents.actor-programs.function

Start a function of an actor independently of its views.

Owner: ragents.actor-programs. Rights: runs.read, runs.write, runs.inspect. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "actorHandle",
    "revision",
    "functionId",
    "requestId",
    "input"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "description": "Identifier of the run"
    },
    "actorHandle": {
      "type": "string",
      "pattern": "^[\\p{L}\\p{N}][\\p{L}\\p{N}._-]*$",
      "description": "Address of the actor without @: room.handle in a room, the handle in the main room or a dotted handle of an older journal"
    },
    "revision": {
      "type": "string",
      "pattern": "^[a-f0-9]{64}$",
      "description": "Revision of the active actor package"
    },
    "functionId": {
      "type": "string",
      "pattern": "^[a-zA-Z][a-zA-Z0-9_-]{0,63}$",
      "description": "Identifier of the function"
    },
    "requestId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200,
      "description": "The caller's own identifier; repeated calls return the same call"
    },
    "input": {
      "description": "Input of the function according to its own schema"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "ActorFunctionInvocation"
}
```

## ragents.actor-programs.function-invocation

Read the state of a call of an actor function.

Owner: ragents.actor-programs. Rights: runs.read, runs.inspect. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "actorHandle",
    "invocationId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "description": "Identifier of the run"
    },
    "actorHandle": {
      "type": "string",
      "pattern": "^[\\p{L}\\p{N}][\\p{L}\\p{N}._-]*$",
      "description": "Address of the actor without @: room.handle in a room, the handle in the main room or a dotted handle of an older journal"
    },
    "invocationId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,100}$",
      "description": "Identifier of the function call"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "ActorFunctionInvocation"
}
```

## ragents.actor-programs.invocation

Read the state of a call of an actor view.

Owner: ragents.actor-programs. Rights: runs.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "appId",
    "invocationId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "description": "Identifier of the run"
    },
    "appId": {
      "type": "string",
      "pattern": "^[a-z][a-z0-9_.-]{0,194}$",
      "description": "Identifier of the actor view or the program"
    },
    "invocationId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,100}$",
      "description": "Identifier of the function call"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "ActorFunctionInvocation"
}
```

## ragents.actor-programs.pause

Pause or resume a program's automatic triggers; resuming also clears a problem that blocks them.

Owner: ragents.actor-programs. Rights: runs.read, runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "actorId",
    "paused"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "description": "Identifier of the run"
    },
    "actorId": {
      "type": "string",
      "minLength": 1
    },
    "paused": {
      "type": "boolean"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "nextRunAt"
  ],
  "properties": {
    "nextRunAt": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "additionalProperties": false
}
```

## ragents.actor-programs.source

Read the source code of an actor program.

Owner: ragents.actor-programs. Rights: runs.read, runs.inspect. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "moduleId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "description": "Identifier of the run"
    },
    "moduleId": {
      "type": "string",
      "pattern": "^[a-z][a-z0-9_.-]{0,194}$",
      "description": "Identifier of the actor view or the program"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "files"
  ],
  "properties": {
    "files": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "path",
          "content"
        ],
        "properties": {
          "path": {
            "type": "string",
            "minLength": 1
          },
          "content": {
            "type": "string"
          }
        },
        "additionalProperties": false
      }
    }
  },
  "additionalProperties": false
}
```

## ragents.actor-programs.status

A program's triggers, permissions, trigger progress, state and recent input log.

Owner: ragents.actor-programs. Rights: runs.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "actorId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "description": "Identifier of the run"
    },
    "actorId": {
      "type": "string",
      "minLength": 1
    },
    "logLimit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "ActorProgramStatus"
}
```

## ragents.actor-programs.trigger

Queue one manual trigger input for an actor's program, also while its triggers are paused.

Owner: ragents.actor-programs. Rights: runs.read, runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "actorId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "description": "Identifier of the run"
    },
    "actorId": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "accepted"
  ],
  "properties": {
    "accepted": {
      "type": "boolean",
      "const": true
    }
  },
  "additionalProperties": false
}
```

## ragents.agents.list

The agent names and client labels declared by this profile and the default for new chats.

Owner: host. Rights: runs.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "defaultAgent",
    "agents"
  ],
  "properties": {
    "defaultAgent": {
      "type": "string"
    },
    "agents": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "name"
        ],
        "properties": {
          "name": {
            "type": "string"
          },
          "label": {
            "type": "string"
          }
        },
        "additionalProperties": false
      }
    }
  },
  "additionalProperties": false
}
```

## ragents.api.openrpc

Read OpenRPC 1.3 for all core and plugin methods and channels registered in this profile.

Owner: host. Rights: runs.read, runs.inspect. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "patternProperties": {
    "^.*$": {}
  }
}
```

## ragents.api.reference

Read the reference of all core and plugin methods and channels registered in this profile, including rights, access scopes, schemas and deadlines.

Owner: host. Rights: runs.read, runs.inspect. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "string"
}
```

## ragents.ask.answer

Answer or dismiss the questions of one pending question action of an agent. Rights: runs.read and runs.write.

Owner: ragents.ask. Rights: runs.read, runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "actionId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Run id"
    },
    "actionId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 80,
      "description": "Id of the question action"
    },
    "answers": {
      "type": "array",
      "items": {
        "anyOf": [
          {
            "type": "object",
            "required": [
              "selected"
            ],
            "properties": {
              "selected": {
                "type": "array",
                "items": {
                  "type": "string"
                },
                "minItems": 1,
                "description": "Labels of the chosen options; exactly one unless the question has multiSelect"
              }
            },
            "additionalProperties": false
          },
          {
            "type": "object",
            "required": [
              "text"
            ],
            "properties": {
              "text": {
                "type": "string",
                "minLength": 1,
                "description": "A free answer instead of an option"
              }
            },
            "additionalProperties": false
          }
        ],
        "description": "The answer to one question: the chosen options or a free answer"
      },
      "description": "One answer per question, in the order of the questions; required unless dismiss is true"
    },
    "dismiss": {
      "type": "boolean",
      "description": "true dismisses all questions of the call without answers; not together with answers"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "null"
}
```

## ragents.chat.actorHistory

The conversation histories of all actors of the run, without runs.inspect without tool details. Right: runs.read.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "ActorConversations"
}
```

## ragents.chat.capabilities

Which attachments an actor's model accepts; the model name appears only with runs.inspect. Right: runs.read.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    },
    "actor": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "ChatAttachmentCapabilities"
}
```

## ragents.chat.contextUsage

The actor's active context token count, whether it is estimated, and the window and compaction threshold of its selected model. Limits apply from the next turn. Null for a runtime without a built-in model context. Right: runs.read.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    },
    "actor": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "anyOf": [
    {
      "type": "object",
      "required": [
        "tokens",
        "contextWindow",
        "compactionThreshold",
        "estimated"
      ],
      "properties": {
        "tokens": {
          "type": "integer",
          "minimum": 0
        },
        "contextWindow": {
          "type": "integer",
          "minimum": 1
        },
        "compactionThreshold": {
          "type": "integer",
          "minimum": 1
        },
        "estimated": {
          "type": "boolean"
        }
      },
      "additionalProperties": false
    },
    {
      "type": "null"
    }
  ]
}
```

## ragents.chat.send

A message to the run's primary actor; starts a new run or cuts into a running one. With entry, it starts the run through this skill template and the start options it fixes. Rights: runs.read and runs.write, for a new run runs.create; for the global chat its rights.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 4500000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    },
    "agent": {
      "type": "string",
      "minLength": 1,
      "description": "Name from ragents.agents.list to use when creating the run"
    },
    "text": {
      "type": "string"
    },
    "attachments": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "name",
          "mediaType",
          "data"
        ],
        "properties": {
          "name": {
            "type": "string",
            "minLength": 1
          },
          "mediaType": {
            "type": "string",
            "minLength": 1
          },
          "data": {
            "type": "string",
            "description": "Content as Base64"
          }
        },
        "additionalProperties": false
      }
    },
    "userLocation": {
      "type": "object",
      "additionalProperties": true,
      "x-typescript-type": "ChatUserLocation"
    },
    "entry": {
      "type": "string",
      "minLength": 1,
      "description": "Id of the skill template through which this message starts the run"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "null"
}
```

## ragents.chat.sendToActor

A message to a specific LLM actor of the run. Rights as for ragents.chat.send.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 4500000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "actorId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    },
    "actorId": {
      "type": "string",
      "minLength": 1
    },
    "text": {
      "type": "string"
    },
    "attachments": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "name",
          "mediaType",
          "data"
        ],
        "properties": {
          "name": {
            "type": "string",
            "minLength": 1
          },
          "mediaType": {
            "type": "string",
            "minLength": 1
          },
          "data": {
            "type": "string",
            "description": "Content as Base64"
          }
        },
        "additionalProperties": false
      }
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "null"
}
```

## ragents.chat.start

Start a run through a script template, without a message. parameters are checked against the template's declared parameters before the start is accepted, so parameters-invalid comes back to the caller; options chooses start options for the new run as ragents.startOptions.select does, and the options the template fixes apply. Returns once the start is accepted; progress and later errors appear in the chat. In a running run it starts an embeddable script like ragents.runs.startScript. Rights: runs.read, runs.write and the template's release, with options also runs.create and the rights of each option.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "entry"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    },
    "agent": {
      "type": "string",
      "minLength": 1,
      "description": "Name from ragents.agents.list to use when creating the run"
    },
    "entry": {
      "type": "string",
      "minLength": 1
    },
    "parameters": {
      "type": "object",
      "patternProperties": {
        "^.*$": {}
      },
      "description": "The run script's parameters by name, as ragents.runs.scriptParameters declares them"
    },
    "options": {
      "type": "object",
      "patternProperties": {
        "^.*$": {}
      },
      "description": "Start options for the new run by option id"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "null"
}
```

## ragents.documents.files

A run's file store as groups and loose files. Right: runs.read.

Owner: ragents.documents. Rights: runs.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Run id"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "groups",
    "loose",
    "truncated"
  ],
  "properties": {
    "groups": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "directory",
          "files"
        ],
        "properties": {
          "directory": {
            "type": "string",
            "minLength": 1
          },
          "files": {
            "type": "array",
            "items": {
              "type": "object",
              "required": [
                "path",
                "size",
                "modifiedAt"
              ],
              "properties": {
                "path": {
                  "type": "string",
                  "minLength": 1
                },
                "size": {
                  "type": "integer",
                  "minimum": 0
                },
                "modifiedAt": {
                  "type": "string",
                  "minLength": 1
                }
              },
              "additionalProperties": false
            }
          }
        },
        "additionalProperties": false
      }
    },
    "loose": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "path",
          "size",
          "modifiedAt"
        ],
        "properties": {
          "path": {
            "type": "string",
            "minLength": 1
          },
          "size": {
            "type": "integer",
            "minimum": 0
          },
          "modifiedAt": {
            "type": "string",
            "minLength": 1
          }
        },
        "additionalProperties": false
      }
    },
    "truncated": {
      "type": "boolean"
    }
  },
  "additionalProperties": false
}
```

## ragents.documents.grant

A short-lived, read-only grant for the files of one root of a run, bound to the caller; the content route accepts it in its path where the page signs in with a token instead of a cookie. Rights: runs.read, for every root but @documents also runs.inspect, for the run's root also access to its workspace.

Owner: ragents.documents. Rights: runs.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "root"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Run id"
    },
    "root": {
      "type": "string",
      "pattern": "^(@[a-z][a-z0-9-]*)?$",
      "description": "The alias of a root of the server, or empty for the run's root"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "grant"
  ],
  "properties": {
    "grant": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false
}
```

## ragents.external.set

Turn external access on or off; only from the local machine. Right: settings.write.

Owner: host. Rights: settings.write. Access scope: local. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "state"
  ],
  "properties": {
    "state": {
      "anyOf": [
        {
          "type": "string",
          "const": "on"
        },
        {
          "type": "string",
          "const": "off"
        }
      ]
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "external"
  ],
  "properties": {
    "external": {
      "type": "boolean"
    }
  }
}
```

## ragents.global-apps.create

Copy an owned actor package into its own room of your global space and activate it there with its triggers and permissions.

Owner: ragents.global-apps. Rights: ragents.global-apps.write, runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 120000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "name",
    "program",
    "sourceRunId"
  ],
  "properties": {
    "name": {
      "type": "string",
      "pattern": "^[a-z][a-z0-9-]{0,63}$",
      "description": "Your chosen app name; it names the app's room and package."
    },
    "program": {
      "type": "string",
      "pattern": "^(?:[a-z][a-z0-9-]{0,63}\\.)?[a-z][a-z0-9-]{0,63}$",
      "description": "Package in your run to copy, relative to your room; its package.json declares triggers and permissions."
    },
    "sourceRunId": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "program"
  ],
  "properties": {
    "program": {
      "type": "string",
      "description": "The app's package as the global coordinator's main room names it."
    }
  },
  "additionalProperties": false
}
```

## ragents.global-apps.list

List your global apps with their trigger progress.

Owner: ragents.global-apps. Rights: ragents.global-apps.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 50
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "apps",
    "errors",
    "hasMore"
  ],
  "properties": {
    "apps": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "name",
          "actorId",
          "program",
          "description",
          "input",
          "triggers",
          "views",
          "paused",
          "status",
          "lastRunAt",
          "nextRunAt",
          "lastResult",
          "problem"
        ],
        "properties": {
          "name": {
            "type": "string",
            "pattern": "^[a-z][a-z0-9-]{0,63}$",
            "description": "Your chosen app name; it names the app's room and package."
          },
          "actorId": {
            "type": "string"
          },
          "program": {
            "type": "string"
          },
          "description": {
            "type": "string"
          },
          "input": {
            "type": "boolean",
            "description": "Whether the app has an onInput handler that triggers reach."
          },
          "triggers": {
            "type": "object",
            "properties": {
              "interval": {
                "type": "object",
                "required": [
                  "everySeconds"
                ],
                "properties": {
                  "everySeconds": {
                    "type": "integer",
                    "minimum": 60,
                    "maximum": 604800
                  }
                },
                "additionalProperties": false
              },
              "daily": {
                "type": "object",
                "required": [
                  "at"
                ],
                "properties": {
                  "at": {
                    "type": "string",
                    "pattern": "^(?:[01][0-9]|2[0-3]):[0-5][0-9]$"
                  },
                  "timeZone": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 128
                  }
                },
                "additionalProperties": false
              },
              "weekly": {
                "type": "object",
                "required": [
                  "at",
                  "days"
                ],
                "properties": {
                  "at": {
                    "type": "string",
                    "pattern": "^(?:[01][0-9]|2[0-3]):[0-5][0-9]$"
                  },
                  "days": {
                    "type": "array",
                    "items": {
                      "anyOf": [
                        {
                          "type": "string",
                          "const": "mon"
                        },
                        {
                          "type": "string",
                          "const": "tue"
                        },
                        {
                          "type": "string",
                          "const": "wed"
                        },
                        {
                          "type": "string",
                          "const": "thu"
                        },
                        {
                          "type": "string",
                          "const": "fri"
                        },
                        {
                          "type": "string",
                          "const": "sat"
                        },
                        {
                          "type": "string",
                          "const": "sun"
                        }
                      ]
                    },
                    "minItems": 1,
                    "maxItems": 7,
                    "uniqueItems": true
                  },
                  "timeZone": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 128
                  }
                },
                "additionalProperties": false
              },
              "fileChange": {
                "type": "object",
                "required": [
                  "folders"
                ],
                "properties": {
                  "folders": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 512
                    },
                    "maxItems": 16,
                    "uniqueItems": true
                  }
                },
                "additionalProperties": false
              },
              "timeoutSeconds": {
                "type": "integer",
                "minimum": 1,
                "maximum": 300
              }
            },
            "additionalProperties": false
          },
          "views": {
            "type": "array",
            "items": {
              "type": "object",
              "required": [
                "id",
                "title",
                "revision"
              ],
              "properties": {
                "id": {
                  "type": "string"
                },
                "title": {
                  "type": "string"
                },
                "revision": {
                  "type": "string"
                }
              },
              "additionalProperties": false
            }
          },
          "paused": {
            "type": "boolean"
          },
          "status": {
            "anyOf": [
              {
                "type": "string",
                "const": "ready"
              },
              {
                "type": "string",
                "const": "queued"
              },
              {
                "type": "string",
                "const": "running"
              },
              {
                "type": "string",
                "const": "paused"
              },
              {
                "type": "string",
                "const": "blocked"
              }
            ]
          },
          "lastRunAt": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "nextRunAt": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "lastResult": {
            "anyOf": [
              {
                "type": "object",
                "required": [
                  "outcome",
                  "at",
                  "summary"
                ],
                "properties": {
                  "outcome": {
                    "anyOf": [
                      {
                        "type": "string",
                        "const": "completed"
                      },
                      {
                        "type": "string",
                        "const": "failed"
                      },
                      {
                        "type": "string",
                        "const": "interrupted"
                      },
                      {
                        "type": "string",
                        "const": "timeout"
                      }
                    ]
                  },
                  "at": {
                    "type": "string"
                  },
                  "summary": {
                    "type": "string"
                  }
                },
                "additionalProperties": false
              },
              {
                "type": "null"
              }
            ]
          },
          "problem": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "additionalProperties": false
      }
    },
    "errors": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "id",
          "name",
          "problem"
        ],
        "properties": {
          "id": {
            "type": "string"
          },
          "name": {
            "type": "string"
          },
          "problem": {
            "type": "string"
          }
        },
        "additionalProperties": false
      }
    },
    "hasMore": {
      "type": "boolean"
    }
  },
  "additionalProperties": false
}
```

## ragents.global-apps.remove

Stop and remove an app, retaining its journal history.

Owner: ragents.global-apps. Rights: ragents.global-apps.write, runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "name"
  ],
  "properties": {
    "name": {
      "type": "string",
      "pattern": "^[a-z][a-z0-9-]{0,63}$",
      "description": "Your chosen app name; it names the app's room and package."
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "removed"
  ],
  "properties": {
    "removed": {
      "type": "boolean",
      "const": true
    }
  },
  "additionalProperties": false
}
```

## ragents.lsp-fsharp.snapshot

State and diagnostics of the language server ragents.lsp-fsharp in a run. Rights: runs.read and ragents.lsp-fsharp.read.

Owner: ragents.lsp-fsharp. Rights: runs.read, ragents.lsp-fsharp.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Identifier of the run"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "LanguageServerSnapshot"
}
```

## ragents.lsp-roslyn.snapshot

State and diagnostics of the language server ragents.lsp-roslyn in a run. Rights: runs.read and ragents.lsp-roslyn.read.

Owner: ragents.lsp-roslyn. Rights: runs.read, ragents.lsp-roslyn.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Identifier of the run"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "LanguageServerSnapshot"
}
```

## ragents.lsp-roslyn.solutions

The solutions in the workspace of a run and which of them ragents.lsp-roslyn has opened. Rights: runs.read and ragents.lsp-roslyn.read.

Owner: ragents.lsp-roslyn. Rights: runs.read, ragents.lsp-roslyn.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Identifier of the run"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "LanguageServerSolutions"
}
```

## ragents.lsp-roslyn.switch

Loads a solution in ragents.lsp-roslyn and ends all other instances of the run; null ends all of them. Does not wait for the load. Rights: runs.read, runs.write, ragents.lsp-roslyn.read and ragents.lsp-roslyn.write.

Owner: ragents.lsp-roslyn. Rights: runs.read, runs.write, ragents.lsp-roslyn.read, ragents.lsp-roslyn.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 905000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "root"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Identifier of the run"
    },
    "root": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 1024,
          "description": "The solution relative to the workspace root"
        },
        {
          "type": "null"
        }
      ],
      "description": "null ends all instances"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "LanguageServerSolutions"
}
```

## ragents.lsp-typescript.snapshot

State and diagnostics of the language server ragents.lsp-typescript in a run. Rights: runs.read and ragents.lsp-typescript.read.

Owner: ragents.lsp-typescript. Rights: runs.read, ragents.lsp-typescript.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Identifier of the run"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "LanguageServerSnapshot"
}
```

## ragents.mcp.connections.close

Close a run's MCP connections while preserving its private server definitions for the next connection.

Owner: ragents.mcp. Rights: runs.read, runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "null"
}
```

## ragents.mcp.servers.set

Replace a run's external MCP servers before its next turn. Definitions stay in private plugin storage, outside the journal and model context. Refused while an actor is running or input is queued.

Owner: ragents.mcp. Rights: runs.read, runs.write, runs.create. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "servers"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64
    },
    "servers": {
      "type": "object",
      "additionalProperties": true,
      "x-typescript-type": "McpServers"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "null"
}
```

## ragents.overseer.coordinator

Read the run ID of your own global coordinator: one per signed-in user, exactly one without sign-in.

Owner: ragents.overseer. Rights: ragents.overseer.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string"
    }
  },
  "additionalProperties": false
}
```

## ragents.overseer.createRun

Create a run with a server-side ID and title. Exactly one start form: message, installed script (id or unique title), or packageDirectory (existing local run script package). input is only allowed with script/packageDirectory. options selects start options such as ragents.startOptions.select, each only with its own rights. sharing shares the run before its start like ragents.runs.share: everyone and individual users, each with read or write. The result waits for preparation, check, test and installation; accepted does not yet confirm a finished model result.

Owner: ragents.overseer. Rights: runs.read, runs.write, runs.create. Access scope: unrestricted. Execution: the server.
Default client deadline: 4500000 ms; callers may override it.

### Input

```json
{
  "anyOf": [
    {
      "type": "object",
      "required": [
        "title",
        "message"
      ],
      "properties": {
        "title": {
          "type": "string",
          "minLength": 1,
          "pattern": "\\S"
        },
        "agent": {
          "type": "string",
          "minLength": 1,
          "pattern": "\\S"
        },
        "options": {
          "type": "object",
          "patternProperties": {
            "^.*$": {}
          }
        },
        "sharing": {
          "type": "object",
          "required": [
            "everyone",
            "users"
          ],
          "properties": {
            "everyone": {
              "anyOf": [
                {
                  "anyOf": [
                    {
                      "type": "string",
                      "const": "read"
                    },
                    {
                      "type": "string",
                      "const": "write"
                    }
                  ]
                },
                {
                  "type": "null"
                }
              ],
              "description": "Access of every user of the profile; null shares with nobody as a whole"
            },
            "users": {
              "type": "array",
              "items": {
                "type": "object",
                "required": [
                  "userId",
                  "access"
                ],
                "properties": {
                  "userId": {
                    "type": "string",
                    "minLength": 1,
                    "pattern": "\\S"
                  },
                  "access": {
                    "anyOf": [
                      {
                        "type": "string",
                        "const": "read"
                      },
                      {
                        "type": "string",
                        "const": "write"
                      }
                    ]
                  }
                },
                "additionalProperties": false
              },
              "description": "Individual users of the profile with their own access; never the caller, who owns the new run"
            }
          },
          "additionalProperties": false,
          "description": "Whom the new run is shared with from its creation on, as ragents.runs.share sets it; only with sign-in"
        },
        "message": {
          "type": "string",
          "minLength": 1,
          "pattern": "\\S"
        }
      },
      "additionalProperties": false
    },
    {
      "type": "object",
      "required": [
        "title",
        "script"
      ],
      "properties": {
        "title": {
          "type": "string",
          "minLength": 1,
          "pattern": "\\S"
        },
        "agent": {
          "type": "string",
          "minLength": 1,
          "pattern": "\\S"
        },
        "options": {
          "type": "object",
          "patternProperties": {
            "^.*$": {}
          }
        },
        "sharing": {
          "type": "object",
          "required": [
            "everyone",
            "users"
          ],
          "properties": {
            "everyone": {
              "anyOf": [
                {
                  "anyOf": [
                    {
                      "type": "string",
                      "const": "read"
                    },
                    {
                      "type": "string",
                      "const": "write"
                    }
                  ]
                },
                {
                  "type": "null"
                }
              ],
              "description": "Access of every user of the profile; null shares with nobody as a whole"
            },
            "users": {
              "type": "array",
              "items": {
                "type": "object",
                "required": [
                  "userId",
                  "access"
                ],
                "properties": {
                  "userId": {
                    "type": "string",
                    "minLength": 1,
                    "pattern": "\\S"
                  },
                  "access": {
                    "anyOf": [
                      {
                        "type": "string",
                        "const": "read"
                      },
                      {
                        "type": "string",
                        "const": "write"
                      }
                    ]
                  }
                },
                "additionalProperties": false
              },
              "description": "Individual users of the profile with their own access; never the caller, who owns the new run"
            }
          },
          "additionalProperties": false,
          "description": "Whom the new run is shared with from its creation on, as ragents.runs.share sets it; only with sign-in"
        },
        "script": {
          "type": "string",
          "minLength": 1,
          "pattern": "\\S"
        },
        "parameters": {
          "type": "object",
          "patternProperties": {
            "^.*$": {}
          },
          "description": "The run script's parameters by name"
        }
      },
      "additionalProperties": false
    },
    {
      "type": "object",
      "required": [
        "title",
        "packageDirectory"
      ],
      "properties": {
        "title": {
          "type": "string",
          "minLength": 1,
          "pattern": "\\S"
        },
        "agent": {
          "type": "string",
          "minLength": 1,
          "pattern": "\\S"
        },
        "options": {
          "type": "object",
          "patternProperties": {
            "^.*$": {}
          }
        },
        "sharing": {
          "type": "object",
          "required": [
            "everyone",
            "users"
          ],
          "properties": {
            "everyone": {
              "anyOf": [
                {
                  "anyOf": [
                    {
                      "type": "string",
                      "const": "read"
                    },
                    {
                      "type": "string",
                      "const": "write"
                    }
                  ]
                },
                {
                  "type": "null"
                }
              ],
              "description": "Access of every user of the profile; null shares with nobody as a whole"
            },
            "users": {
              "type": "array",
              "items": {
                "type": "object",
                "required": [
                  "userId",
                  "access"
                ],
                "properties": {
                  "userId": {
                    "type": "string",
                    "minLength": 1,
                    "pattern": "\\S"
                  },
                  "access": {
                    "anyOf": [
                      {
                        "type": "string",
                        "const": "read"
                      },
                      {
                        "type": "string",
                        "const": "write"
                      }
                    ]
                  }
                },
                "additionalProperties": false
              },
              "description": "Individual users of the profile with their own access; never the caller, who owns the new run"
            }
          },
          "additionalProperties": false,
          "description": "Whom the new run is shared with from its creation on, as ragents.runs.share sets it; only with sign-in"
        },
        "packageDirectory": {
          "type": "string",
          "minLength": 1,
          "description": "Absolute path of a RUN.md/setup.ts/tests.json package on the server. A local shell client inserts its actually existing package path; this is not an upload."
        },
        "parameters": {
          "type": "object",
          "patternProperties": {
            "^.*$": {}
          },
          "description": "The run script's parameters by name"
        }
      },
      "additionalProperties": false
    }
  ]
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "runId",
    "title",
    "reference",
    "accepted"
  ],
  "properties": {
    "runId": {
      "type": "string"
    },
    "title": {
      "type": "string"
    },
    "reference": {
      "type": "string"
    },
    "accepted": {
      "type": "boolean",
      "const": true
    }
  },
  "additionalProperties": false
}
```

## ragents.overseer.listRuns

List the runs the caller sees, with stable references; the global coordinators are not part of this list.

Owner: ragents.overseer. Rights: runs.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "array",
  "items": {
    "type": "object",
    "required": [
      "runId",
      "title",
      "reference",
      "updatedAt"
    ],
    "properties": {
      "runId": {
        "type": "string"
      },
      "title": {
        "type": "string"
      },
      "reference": {
        "type": "string"
      },
      "createdAt": {
        "type": "number"
      },
      "updatedAt": {
        "type": "number"
      },
      "running": {
        "type": "boolean"
      },
      "metadata": {
        "type": "object",
        "patternProperties": {
          "^.*$": {}
        }
      }
    },
    "additionalProperties": false
  }
}
```

## ragents.overseer.readCatalog

Read installed templates and start options with input schemas, default values and selectability. createRun starts messages, installed scripts or local packages via packageDirectory. Skills provide editable tasks for message; name the skill as the work instruction.

Owner: ragents.overseer. Rights: runs.read, runs.inspect. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "entries",
    "options"
  ],
  "properties": {
    "entries": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "id",
          "title",
          "description",
          "action"
        ],
        "properties": {
          "id": {
            "type": "string"
          },
          "title": {
            "type": "string"
          },
          "description": {
            "type": "string"
          },
          "action": {
            "anyOf": [
              {
                "type": "string",
                "const": "skill"
              },
              {
                "type": "string",
                "const": "script"
              }
            ]
          }
        },
        "additionalProperties": true,
        "x-typescript-type": "PublicStartEntry"
      }
    },
    "options": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "id",
          "schema",
          "value",
          "selectable",
          "presentation"
        ],
        "properties": {
          "id": {
            "type": "string"
          },
          "schema": {
            "type": "object",
            "patternProperties": {
              "^.*$": {}
            }
          },
          "value": {},
          "selectable": {
            "type": "boolean"
          },
          "presentation": {}
        },
        "additionalProperties": false
      }
    }
  },
  "additionalProperties": false
}
```

## ragents.overseer.readEvents

Read the complete journal page by page in sequence order. As long as hasMore is true, use nextAfter as after of the next request. type filters an exact event type.

Owner: ragents.overseer. Rights: runs.read, runs.inspect. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "run"
  ],
  "properties": {
    "run": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512,
      "description": "Run ID, unique title or stable reference such as Run 1."
    },
    "after": {
      "type": "integer",
      "minimum": 0,
      "default": 0
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200,
      "default": 50
    },
    "type": {
      "anyOf": [
        {
          "type": "string",
          "const": "run.created"
        },
        {
          "type": "string",
          "const": "run.forked"
        },
        {
          "type": "string",
          "const": "run.primary-actor-selected"
        },
        {
          "type": "string",
          "const": "run.title-changed"
        },
        {
          "type": "string",
          "const": "run.sharing-changed"
        },
        {
          "type": "string",
          "const": "run.stopped"
        },
        {
          "type": "string",
          "const": "run.continued"
        },
        {
          "type": "string",
          "const": "room.opened"
        },
        {
          "type": "string",
          "const": "agent.spawned"
        },
        {
          "type": "string",
          "const": "script.created"
        },
        {
          "type": "string",
          "const": "actor.input.enqueued"
        },
        {
          "type": "string",
          "const": "turn.started"
        },
        {
          "type": "string",
          "const": "turn.input-steered"
        },
        {
          "type": "string",
          "const": "turn.finished"
        },
        {
          "type": "string",
          "const": "turn.interrupted"
        },
        {
          "type": "string",
          "const": "turn.restart-recovered"
        },
        {
          "type": "string",
          "const": "model.input.presented"
        },
        {
          "type": "string",
          "const": "model.step.completed"
        },
        {
          "type": "string",
          "const": "model.tool-result.presented"
        },
        {
          "type": "string",
          "const": "context.compacted"
        },
        {
          "type": "string",
          "const": "context.masked"
        },
        {
          "type": "string",
          "const": "model.output.completed"
        },
        {
          "type": "string",
          "const": "model.output.interrupted"
        },
        {
          "type": "string",
          "const": "model.reasoning.completed"
        },
        {
          "type": "string",
          "const": "runtime.output.recorded"
        },
        {
          "type": "string",
          "const": "tool.call.started"
        },
        {
          "type": "string",
          "const": "tool.call.source"
        },
        {
          "type": "string",
          "const": "tool.call.completed"
        },
        {
          "type": "string",
          "const": "tool.call.failed"
        },
        {
          "type": "string",
          "const": "actor.tools.opened"
        },
        {
          "type": "string",
          "const": "actor.stopped"
        },
        {
          "type": "string",
          "const": "actor.restarted"
        },
        {
          "type": "string",
          "const": "subscription.created"
        },
        {
          "type": "string",
          "const": "subscription.removed"
        },
        {
          "type": "string",
          "const": "subscription.failed"
        },
        {
          "type": "string",
          "const": "plugin.state-replaced"
        },
        {
          "type": "string",
          "const": "plugin.state-patched"
        },
        {
          "type": "string",
          "const": "action.proposed"
        },
        {
          "type": "string",
          "const": "action.resolved"
        },
        {
          "type": "string",
          "const": "artifact.published"
        }
      ]
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "runId",
    "title",
    "reference",
    "events",
    "nextAfter",
    "hasMore"
  ],
  "properties": {
    "runId": {
      "type": "string"
    },
    "title": {
      "type": "string"
    },
    "reference": {
      "type": "string"
    },
    "events": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "eventId",
          "runId",
          "sequence",
          "schemaVersion",
          "occurredAt",
          "actorId",
          "commandId",
          "correlationId",
          "causationId",
          "type",
          "payload"
        ],
        "properties": {
          "eventId": {
            "type": "string"
          },
          "runId": {
            "type": "string"
          },
          "sequence": {
            "type": "integer",
            "minimum": 1
          },
          "schemaVersion": {
            "type": "number",
            "const": 3
          },
          "occurredAt": {
            "type": "string"
          },
          "actorId": {
            "type": "string"
          },
          "commandId": {
            "type": "string"
          },
          "correlationId": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "causationId": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "type": {
            "anyOf": [
              {
                "type": "string",
                "const": "run.created"
              },
              {
                "type": "string",
                "const": "run.forked"
              },
              {
                "type": "string",
                "const": "run.primary-actor-selected"
              },
              {
                "type": "string",
                "const": "run.title-changed"
              },
              {
                "type": "string",
                "const": "run.sharing-changed"
              },
              {
                "type": "string",
                "const": "run.stopped"
              },
              {
                "type": "string",
                "const": "run.continued"
              },
              {
                "type": "string",
                "const": "room.opened"
              },
              {
                "type": "string",
                "const": "agent.spawned"
              },
              {
                "type": "string",
                "const": "script.created"
              },
              {
                "type": "string",
                "const": "actor.input.enqueued"
              },
              {
                "type": "string",
                "const": "turn.started"
              },
              {
                "type": "string",
                "const": "turn.input-steered"
              },
              {
                "type": "string",
                "const": "turn.finished"
              },
              {
                "type": "string",
                "const": "turn.interrupted"
              },
              {
                "type": "string",
                "const": "turn.restart-recovered"
              },
              {
                "type": "string",
                "const": "model.input.presented"
              },
              {
                "type": "string",
                "const": "model.step.completed"
              },
              {
                "type": "string",
                "const": "model.tool-result.presented"
              },
              {
                "type": "string",
                "const": "context.compacted"
              },
              {
                "type": "string",
                "const": "context.masked"
              },
              {
                "type": "string",
                "const": "model.output.completed"
              },
              {
                "type": "string",
                "const": "model.output.interrupted"
              },
              {
                "type": "string",
                "const": "model.reasoning.completed"
              },
              {
                "type": "string",
                "const": "runtime.output.recorded"
              },
              {
                "type": "string",
                "const": "tool.call.started"
              },
              {
                "type": "string",
                "const": "tool.call.source"
              },
              {
                "type": "string",
                "const": "tool.call.completed"
              },
              {
                "type": "string",
                "const": "tool.call.failed"
              },
              {
                "type": "string",
                "const": "actor.tools.opened"
              },
              {
                "type": "string",
                "const": "actor.stopped"
              },
              {
                "type": "string",
                "const": "actor.restarted"
              },
              {
                "type": "string",
                "const": "subscription.created"
              },
              {
                "type": "string",
                "const": "subscription.removed"
              },
              {
                "type": "string",
                "const": "subscription.failed"
              },
              {
                "type": "string",
                "const": "plugin.state-replaced"
              },
              {
                "type": "string",
                "const": "plugin.state-patched"
              },
              {
                "type": "string",
                "const": "action.proposed"
              },
              {
                "type": "string",
                "const": "action.resolved"
              },
              {
                "type": "string",
                "const": "artifact.published"
              }
            ]
          },
          "payload": {
            "type": "object",
            "properties": {},
            "additionalProperties": true,
            "x-typescript-type": "EventPayloads[EventType]",
            "x-source": "packages/ragents/src/domain/events.ts",
            "description": "Unabridged domain value EventPayloads[EventType]; nested fields are deliberately an open JSON schema here."
          }
        },
        "additionalProperties": false
      }
    },
    "nextAfter": {
      "type": "integer",
      "minimum": 0
    },
    "hasMore": {
      "type": "boolean"
    }
  },
  "additionalProperties": false
}
```

## ragents.overseer.readOpenRpc

Read OpenRPC 1.3 directly from the same contracts.

Owner: ragents.overseer. Rights: runs.read, runs.inspect. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "patternProperties": {
    "^.*$": {}
  }
}
```

## ragents.overseer.readReference

Read a readable reference of all registered methods and channels directly from their contracts.

Owner: ragents.overseer. Rights: runs.read, runs.inspect. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "string"
}
```

## ragents.overseer.readRun

Read the current unabridged RunView; nested domain values are documented as open JSON objects.

Owner: ragents.overseer. Rights: runs.read, runs.inspect. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "run"
  ],
  "properties": {
    "run": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512,
      "description": "Run ID, unique title or stable reference such as Run 1."
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "id",
    "revision",
    "title",
    "ownerId",
    "agent",
    "primaryActorId",
    "stoppedPrimaryActorId",
    "stopped",
    "createdAt",
    "forkedFrom",
    "rooms",
    "actors",
    "inputs",
    "turns",
    "subscriptions",
    "pluginStates",
    "actions",
    "artifacts"
  ],
  "properties": {
    "id": {
      "type": "string"
    },
    "revision": {
      "type": "integer"
    },
    "title": {
      "type": "string"
    },
    "ownerId": {
      "type": "string"
    },
    "agent": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "primaryActorId": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "stoppedPrimaryActorId": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "stopped": {
      "anyOf": [
        {
          "type": "object",
          "properties": {},
          "additionalProperties": true,
          "x-typescript-type": "RunStopped",
          "x-source": "packages/ragents/src/domain/model.ts",
          "description": "Unabridged domain value RunStopped; nested fields are deliberately an open JSON schema here."
        },
        {
          "type": "null"
        }
      ]
    },
    "createdAt": {
      "type": "string"
    },
    "forkedFrom": {
      "anyOf": [
        {
          "type": "object",
          "required": [
            "runId",
            "sequence"
          ],
          "properties": {
            "runId": {
              "type": "string"
            },
            "sequence": {
              "type": "integer"
            }
          },
          "additionalProperties": false
        },
        {
          "type": "null"
        }
      ]
    },
    "rooms": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {},
        "additionalProperties": true,
        "x-typescript-type": "Room",
        "x-source": "packages/ragents/src/domain/model.ts",
        "description": "Unabridged domain value Room; nested fields are deliberately an open JSON schema here."
      }
    },
    "actors": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {},
        "additionalProperties": true,
        "x-typescript-type": "Actor",
        "x-source": "packages/ragents/src/domain/model.ts",
        "description": "Unabridged domain value Actor; nested fields are deliberately an open JSON schema here."
      }
    },
    "inputs": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {},
        "additionalProperties": true,
        "x-typescript-type": "ActorInput",
        "x-source": "packages/ragents/src/domain/model.ts",
        "description": "Unabridged domain value ActorInput; nested fields are deliberately an open JSON schema here."
      }
    },
    "turns": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {},
        "additionalProperties": true,
        "x-typescript-type": "Turn",
        "x-source": "packages/ragents/src/domain/model.ts",
        "description": "Unabridged domain value Turn; nested fields are deliberately an open JSON schema here."
      }
    },
    "subscriptions": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {},
        "additionalProperties": true,
        "x-typescript-type": "EventSubscription",
        "x-source": "packages/ragents/src/domain/model.ts",
        "description": "Unabridged domain value EventSubscription; nested fields are deliberately an open JSON schema here."
      }
    },
    "pluginStates": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {},
        "additionalProperties": true,
        "x-typescript-type": "PluginState",
        "x-source": "packages/ragents/src/domain/model.ts",
        "description": "Unabridged domain value PluginState; nested fields are deliberately an open JSON schema here."
      }
    },
    "actions": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {},
        "additionalProperties": true,
        "x-typescript-type": "Action",
        "x-source": "packages/ragents/src/domain/model.ts",
        "description": "Unabridged domain value Action; nested fields are deliberately an open JSON schema here."
      }
    },
    "artifacts": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {},
        "additionalProperties": true,
        "x-typescript-type": "Artifact",
        "x-source": "packages/ragents/src/domain/model.ts",
        "description": "Unabridged domain value Artifact; nested fields are deliberately an open JSON schema here."
      }
    }
  },
  "additionalProperties": false
}
```

## ragents.overseer.reset

Reset the conversation of your own global coordinator including its model context; the model selection, other users' coordinators and all runs are kept.

Owner: ragents.overseer. Rights: ragents.overseer.read, ragents.overseer.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "confirm"
  ],
  "properties": {
    "confirm": {
      "type": "boolean",
      "const": true,
      "description": "The conversation reset must be confirmed explicitly."
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "null"
}
```

## ragents.overseer.sendMessage

Enqueue a chat message for the primary LLM actor; TypeScript as primary is rejected with actor-chat-unsupported. The result only confirms the enqueueing, neither processing nor completion. A running turn is not replaced by it.

Owner: ragents.overseer. Rights: runs.read, runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 4500000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "run",
    "message"
  ],
  "properties": {
    "run": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512,
      "description": "Run ID, unique title or stable reference such as Run 1."
    },
    "message": {
      "type": "string",
      "minLength": 1,
      "pattern": "\\S"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "runId",
    "title",
    "reference",
    "accepted"
  ],
  "properties": {
    "runId": {
      "type": "string"
    },
    "title": {
      "type": "string"
    },
    "reference": {
      "type": "string"
    },
    "accepted": {
      "type": "boolean",
      "const": true
    }
  },
  "additionalProperties": false
}
```

## ragents.overseer.settings.read

Read the global coordinator's model selection with the available model catalog.

Owner: ragents.overseer. Rights: ragents.overseer.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "provider",
    "model",
    "thinking",
    "models"
  ],
  "properties": {
    "provider": {
      "type": "string"
    },
    "model": {
      "type": "string"
    },
    "thinking": {
      "type": "string"
    },
    "models": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "id",
          "provider",
          "label",
          "thinking"
        ],
        "properties": {
          "id": {
            "type": "string"
          },
          "provider": {
            "type": "string"
          },
          "label": {
            "type": "string"
          },
          "thinking": {
            "type": "array",
            "items": {
              "type": "string"
            }
          }
        },
        "additionalProperties": false
      }
    }
  },
  "additionalProperties": false
}
```

## ragents.overseer.settings.save

Set the global coordinator's model selection; it applies from the next answer on.

Owner: ragents.overseer. Rights: ragents.overseer.read, ragents.overseer.write, settings.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "provider",
    "model",
    "thinking"
  ],
  "properties": {
    "provider": {
      "type": "string",
      "minLength": 1,
      "pattern": "\\S"
    },
    "model": {
      "type": "string",
      "minLength": 1,
      "pattern": "\\S"
    },
    "thinking": {
      "type": "string",
      "minLength": 1,
      "pattern": "\\S"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "provider",
    "model",
    "thinking",
    "models"
  ],
  "properties": {
    "provider": {
      "type": "string"
    },
    "model": {
      "type": "string"
    },
    "thinking": {
      "type": "string"
    },
    "models": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "id",
          "provider",
          "label",
          "thinking"
        ],
        "properties": {
          "id": {
            "type": "string"
          },
          "provider": {
            "type": "string"
          },
          "label": {
            "type": "string"
          },
          "thinking": {
            "type": "array",
            "items": {
              "type": "string"
            }
          }
        },
        "additionalProperties": false
      }
    }
  },
  "additionalProperties": false
}
```

## ragents.overseer.stopRun

Stop the run through its normal stop boundary and wait for the cleanup; the conversation is kept.

Owner: ragents.overseer. Rights: runs.read, runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "run"
  ],
  "properties": {
    "run": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512,
      "description": "Run ID, unique title or stable reference such as Run 1."
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "runId",
    "title",
    "reference",
    "stopped"
  ],
  "properties": {
    "runId": {
      "type": "string"
    },
    "title": {
      "type": "string"
    },
    "reference": {
      "type": "string"
    },
    "stopped": {
      "type": "boolean",
      "const": true
    }
  },
  "additionalProperties": false
}
```

## ragents.plugins.bootstrap

Product, active plugins with web configuration, released templates, the server's RAgents version for the UI and the number of its interface to the VS Code extension. Without a web interface headless is true and extensionApi is zero. Optional workstationSecrets lists the name, label, description and optional HTTPS url of each secret requested by plugins. Values stay out of the response.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "HostBootstrap"
}
```

## ragents.processes.snapshot

The observed processes of a run with their open ports. Rights: runs.read and ragents.processes.read.

Owner: ragents.processes. Rights: runs.read, ragents.processes.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Run id"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "RunProcessSnapshot"
}
```

## ragents.processes.stop

End a process of the run. Rights: runs.read, runs.write and runs.inspect.

Owner: ragents.processes. Rights: runs.read, runs.write, runs.inspect. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "processId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Run id"
    },
    "processId": {
      "type": "string",
      "pattern": "^[1-9][0-9]*-[a-f0-9]{64}$",
      "description": "Process id from the snapshot"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "null"
}
```

## ragents.processes.tunnel

Open a byte stream to a port of the run's own processes on the machine the run works on: that machine connects to the port and dials back, and the result names the path with query on this server where the caller opens its WebSocket leg, once and within 15 seconds. With connect false it only checks that a process of the run listens on the port. Rights: runs.read, runs.inspect and ragents.processes.read.

Owner: ragents.processes. Rights: runs.read, runs.inspect, ragents.processes.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "port",
    "connect"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Run id"
    },
    "port": {
      "type": "integer",
      "minimum": 1,
      "maximum": 65535,
      "description": "Port from the process snapshot"
    },
    "connect": {
      "type": "boolean",
      "description": "false only checks the port"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "anyOf": [
    {
      "type": "object",
      "required": [
        "path"
      ],
      "properties": {
        "path": {
          "type": "string",
          "pattern": "^/",
          "description": "Path with query on this server where the caller opens its WebSocket leg"
        }
      },
      "additionalProperties": false
    },
    {
      "type": "null"
    }
  ]
}
```

## ragents.product.modelSettings.read

The model defaults of the declared agents with the available model catalog. Right: settings.read.

Owner: ragents.product. Rights: settings.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "ProductModelSettings"
}
```

## ragents.product.modelSettings.save

Save the model defaults of the declared agents. Rights: settings.read and settings.write.

Owner: ragents.product. Rights: settings.read, settings.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "value"
  ],
  "properties": {
    "value": {
      "type": "object",
      "additionalProperties": true,
      "x-typescript-type": "ProductModelDraft"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "ProductModelSettings"
}
```

## ragents.runs.delete

Delete a run with its data; a user who sees the run only through a share never deletes it (run-delete-denied). Rights: runs.read and runs.delete.

Owner: host. Rights: runs.read, runs.delete. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "null"
}
```

## ragents.runs.enqueueInput

Put a message into the queue of an actor.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "commandId",
    "actorId",
    "content"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "ID of the run"
    },
    "commandId": {
      "type": "string",
      "minLength": 1
    },
    "correlationId": {
      "type": "string",
      "minLength": 1
    },
    "causationId": {
      "type": "string",
      "minLength": 1
    },
    "actorId": {
      "type": "string",
      "minLength": 1
    },
    "content": {
      "type": "string",
      "minLength": 1
    },
    "artifactIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "RunView"
}
```

## ragents.runs.events

Read all journal events of a run in sequence order.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "ID of the run"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "array",
  "items": {
    "type": "object",
    "additionalProperties": true,
    "x-typescript-type": "JournalEvent"
  }
}
```

## ragents.runs.export

Fetch a stopped run as an archive: journal, payloads, model contexts and its plugin stores. Rights: runs.read and runs.inspect.

Owner: host. Rights: runs.read, runs.inspect. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "RunTransferExport"
}
```

## ragents.runs.import

Accept a run archive, replay its journal and open the run stopped. Requires administrator access (*).

Owner: host. Rights: *. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "archive"
  ],
  "properties": {
    "archive": {
      "type": "string",
      "minLength": 1,
      "description": "The export's tar.gz as Base64"
    },
    "workspacePath": {
      "type": "string",
      "minLength": 1,
      "description": "Replacement folder on this server for a run with binding path"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "RunTransferImport"
}
```

## ragents.runs.interruptTurn

Interrupt the running turn of an actor; the actor stays active and accepts the next input. Without a running turn nothing happens.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "commandId",
    "actorId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "ID of the run"
    },
    "commandId": {
      "type": "string",
      "minLength": 1
    },
    "correlationId": {
      "type": "string",
      "minLength": 1
    },
    "causationId": {
      "type": "string",
      "minLength": 1
    },
    "actorId": {
      "type": "string",
      "minLength": 1
    },
    "reason": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "RunView"
}
```

## ragents.runs.list

All runs of the profile the caller sees, its own and those shared with it, with its starting agent (null for a script-only start), title, times, state (stopped, running, waiting, idle, ended), pending actions, the caller's own seenRevision, whether the caller operates it (operable), its sharing for the caller (canShare and shared for whoever may change it, sharing with recipient labels only for the signed-in owner, sharedAccess for whoever sees it only through a share), metadata and its list lines. Right: runs.read.

Owner: host. Rights: runs.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "array",
  "items": {
    "type": "object",
    "additionalProperties": true,
    "x-typescript-type": "ListedSession"
  }
}
```

## ragents.runs.markViewed

Record that the caller has viewed a run up to this revision; ragents.runs.list reports it back to the same user as seenRevision, on every device and host, and to nobody else. Only a higher revision counts. Right: runs.read.

Owner: host. Rights: runs.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "revision"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    },
    "revision": {
      "type": "integer",
      "minimum": 0,
      "description": "The viewed journal revision of the run"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "null"
}
```

## ragents.runs.prepare

Prepare a new run's task in a separate conversation using its selected model. Rights: runs.read, runs.write, runs.create.

Owner: host. Rights: runs.read, runs.write, runs.create. Access scope: unrestricted. Execution: the server.
Default client deadline: 125000 ms; callers may override it.

### Input

```json
{
  "allOf": [
    {
      "type": "object",
      "required": [
        "runId"
      ],
      "properties": {
        "runId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "description": "Id of the run"
        }
      }
    },
    {
      "type": "object",
      "additionalProperties": true,
      "x-typescript-type": "RunPreparationRequest"
    }
  ]
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "RunPreparationResponse"
}
```

## ragents.runs.resolveAction

Answer or dismiss a pending action.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "commandId",
    "actionId",
    "decision"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "ID of the run"
    },
    "commandId": {
      "type": "string",
      "minLength": 1
    },
    "correlationId": {
      "type": "string",
      "minLength": 1
    },
    "causationId": {
      "type": "string",
      "minLength": 1
    },
    "actionId": {
      "type": "string",
      "minLength": 1
    },
    "decision": {
      "anyOf": [
        {
          "type": "string",
          "const": "approved"
        },
        {
          "type": "string",
          "const": "dismissed"
        }
      ]
    },
    "result": {
      "x-typescript-type": "JsonValue"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "RunView"
}
```

## ragents.runs.restartActor

Restart a stopped actor.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "commandId",
    "actorId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "ID of the run"
    },
    "commandId": {
      "type": "string",
      "minLength": 1
    },
    "correlationId": {
      "type": "string",
      "minLength": 1
    },
    "causationId": {
      "type": "string",
      "minLength": 1
    },
    "actorId": {
      "type": "string",
      "minLength": 1
    },
    "reason": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "RunView"
}
```

## ragents.runs.revoke

Revoke a run's sharing with everyone, one individual user, or all recipients. Applies to the current journal state and keeps other shares; removing an individual share does not remove access granted to everyone. Result and rights as for ragents.runs.sharing.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "target"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    },
    "target": {
      "anyOf": [
        {
          "type": "object",
          "required": [
            "kind"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "const": "all"
            }
          },
          "additionalProperties": false
        },
        {
          "type": "object",
          "required": [
            "kind"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "const": "everyone"
            }
          },
          "additionalProperties": false
        },
        {
          "type": "object",
          "required": [
            "kind",
            "userId"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "const": "user"
            },
            "userId": {
              "type": "string",
              "minLength": 1
            }
          },
          "additionalProperties": false
        }
      ]
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "sharing",
    "users"
  ],
  "properties": {
    "sharing": {
      "type": "object",
      "required": [
        "everyone",
        "users"
      ],
      "properties": {
        "everyone": {
          "anyOf": [
            {
              "anyOf": [
                {
                  "type": "string",
                  "const": "read"
                },
                {
                  "type": "string",
                  "const": "write"
                }
              ],
              "description": "read sees the run and operates nothing; write also operates it as far as the user's own rights go"
            },
            {
              "type": "null"
            }
          ]
        },
        "users": {
          "type": "array",
          "items": {
            "type": "object",
            "required": [
              "userId",
              "label",
              "access"
            ],
            "properties": {
              "userId": {
                "type": "string"
              },
              "label": {
                "type": "string",
                "description": "Display name; the id for a user the profile no longer has"
              },
              "access": {
                "anyOf": [
                  {
                    "type": "string",
                    "const": "read"
                  },
                  {
                    "type": "string",
                    "const": "write"
                  }
                ],
                "description": "read sees the run and operates nothing; write also operates it as far as the user's own rights go"
              }
            },
            "additionalProperties": false
          }
        }
      },
      "additionalProperties": false
    },
    "users": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "id",
          "label"
        ],
        "properties": {
          "id": {
            "type": "string"
          },
          "label": {
            "type": "string"
          }
        },
        "additionalProperties": false
      },
      "description": "The users of the profile the run can be shared with, without its owner"
    }
  },
  "additionalProperties": false
}
```

## ragents.runs.scriptParameters

The parameters a script template declares, as a closed JSON Schema object: each property a string (format model for a model name), a number, an integer, a boolean or a choice of strings, required ones under required. Rights: runs.read, runs.write and the template's release.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "entry"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    },
    "entry": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "ScriptParameters"
}
```

## ragents.runs.scripts

The run scripts the caller may start with their declared parameters, and for a running run whether each can start there now: available, otherwise reason (not embeddable, a fixed start option differs from the run's). Rights: runs.read, runs.write.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "array",
  "items": {
    "type": "object",
    "required": [
      "id",
      "title",
      "description",
      "parameters",
      "available"
    ],
    "properties": {
      "id": {
        "type": "string"
      },
      "title": {
        "type": "string"
      },
      "description": {
        "type": "string"
      },
      "parameters": {
        "type": "object",
        "additionalProperties": true,
        "x-typescript-type": "ScriptParameters"
      },
      "available": {
        "type": "boolean"
      },
      "reason": {
        "type": "string"
      }
    },
    "additionalProperties": false
  }
}
```

## ragents.runs.share

Replace whom a run is shared with: every user of the profile (everyone) and individual users, each with read (sees the run, operates nothing) or write (operates it as far as the user's own rights go); a user gets the higher of both. Before the start the choice waits for the run's creation by the caller, afterwards it is written to the journal; an unchanged sharing writes nothing. A user unknown to the profile (share-user-unknown), the owner (share-owner) and a user named twice (share-user-duplicate) are refused. Result as ragents.runs.sharing. Rights as for ragents.runs.sharing.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "sharing"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    },
    "sharing": {
      "type": "object",
      "required": [
        "everyone",
        "users"
      ],
      "properties": {
        "everyone": {
          "anyOf": [
            {
              "anyOf": [
                {
                  "type": "string",
                  "const": "read"
                },
                {
                  "type": "string",
                  "const": "write"
                }
              ],
              "description": "read sees the run and operates nothing; write also operates it as far as the user's own rights go"
            },
            {
              "type": "null"
            }
          ],
          "description": "Access of every user of the profile; null for none"
        },
        "users": {
          "type": "array",
          "items": {
            "type": "object",
            "required": [
              "userId",
              "access"
            ],
            "properties": {
              "userId": {
                "type": "string",
                "minLength": 1,
                "description": "Id of a user of the profile, never the run's owner"
              },
              "access": {
                "anyOf": [
                  {
                    "type": "string",
                    "const": "read"
                  },
                  {
                    "type": "string",
                    "const": "write"
                  }
                ],
                "description": "read sees the run and operates nothing; write also operates it as far as the user's own rights go"
              }
            },
            "additionalProperties": false
          },
          "description": "Individual users with their own access; a user gets the higher of everyone's and their own"
        }
      },
      "additionalProperties": false
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "sharing",
    "users"
  ],
  "properties": {
    "sharing": {
      "type": "object",
      "required": [
        "everyone",
        "users"
      ],
      "properties": {
        "everyone": {
          "anyOf": [
            {
              "anyOf": [
                {
                  "type": "string",
                  "const": "read"
                },
                {
                  "type": "string",
                  "const": "write"
                }
              ],
              "description": "read sees the run and operates nothing; write also operates it as far as the user's own rights go"
            },
            {
              "type": "null"
            }
          ]
        },
        "users": {
          "type": "array",
          "items": {
            "type": "object",
            "required": [
              "userId",
              "label",
              "access"
            ],
            "properties": {
              "userId": {
                "type": "string"
              },
              "label": {
                "type": "string",
                "description": "Display name; the id for a user the profile no longer has"
              },
              "access": {
                "anyOf": [
                  {
                    "type": "string",
                    "const": "read"
                  },
                  {
                    "type": "string",
                    "const": "write"
                  }
                ],
                "description": "read sees the run and operates nothing; write also operates it as far as the user's own rights go"
              }
            },
            "additionalProperties": false
          }
        }
      },
      "additionalProperties": false
    },
    "users": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "id",
          "label"
        ],
        "properties": {
          "id": {
            "type": "string"
          },
          "label": {
            "type": "string"
          }
        },
        "additionalProperties": false
      },
      "description": "The users of the profile the run can be shared with, without its owner"
    }
  },
  "additionalProperties": false
}
```

## ragents.runs.sharing

Whom a run is shared with, each with its access, and the users of the profile it can be shared with. Before the start, the caller's own choice for the run it is about to create. Only with sign-in (sharing-unavailable), not for a global coordinator or a run without an owner (run-not-shareable). Rights: runs.read and runs.write, and the caller must own the run or have runs.read.all (run-sharing-denied).

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "sharing",
    "users"
  ],
  "properties": {
    "sharing": {
      "type": "object",
      "required": [
        "everyone",
        "users"
      ],
      "properties": {
        "everyone": {
          "anyOf": [
            {
              "anyOf": [
                {
                  "type": "string",
                  "const": "read"
                },
                {
                  "type": "string",
                  "const": "write"
                }
              ],
              "description": "read sees the run and operates nothing; write also operates it as far as the user's own rights go"
            },
            {
              "type": "null"
            }
          ]
        },
        "users": {
          "type": "array",
          "items": {
            "type": "object",
            "required": [
              "userId",
              "label",
              "access"
            ],
            "properties": {
              "userId": {
                "type": "string"
              },
              "label": {
                "type": "string",
                "description": "Display name; the id for a user the profile no longer has"
              },
              "access": {
                "anyOf": [
                  {
                    "type": "string",
                    "const": "read"
                  },
                  {
                    "type": "string",
                    "const": "write"
                  }
                ],
                "description": "read sees the run and operates nothing; write also operates it as far as the user's own rights go"
              }
            },
            "additionalProperties": false
          }
        }
      },
      "additionalProperties": false
    },
    "users": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "id",
          "label"
        ],
        "properties": {
          "id": {
            "type": "string"
          },
          "label": {
            "type": "string"
          }
        },
        "additionalProperties": false
      },
      "description": "The users of the profile the run can be shared with, without its owner"
    }
  },
  "additionalProperties": false
}
```

## ragents.runs.startScript

Start a run script and wait until its actor has the start input; errors come back to the caller instead of the chat. A new run starts as with ragents.chat.start. In a running run only a script whose RUN.md sets embeddable: true starts, its fixed start options must match the run's, it takes no start options, and the primary actor stays. Every start opens a new room named after the script with its own actors. Result: the script actor, its address (room.handle), and which start of its package this was. Rights: runs.read, runs.write and the template's release.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 4500000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "entry"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    },
    "agent": {
      "type": "string",
      "minLength": 1,
      "description": "Name from ragents.agents.list to use when creating the run"
    },
    "entry": {
      "type": "string",
      "minLength": 1
    },
    "parameters": {
      "type": "object",
      "patternProperties": {
        "^.*$": {}
      },
      "description": "The run script's parameters by name, as ragents.runs.scriptParameters declares them"
    },
    "options": {
      "type": "object",
      "patternProperties": {
        "^.*$": {}
      },
      "description": "Start options for the new run by option id"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "actorId",
    "handle",
    "count"
  ],
  "properties": {
    "actorId": {
      "type": "string"
    },
    "handle": {
      "type": "string"
    },
    "count": {
      "type": "integer",
      "minimum": 1
    }
  },
  "additionalProperties": false
}
```

## ragents.runs.stop

Stop all work in the run: interrupt every running turn, abort starts and external work, and keep all actors active. Later inputs wait; the owner's next message continues the run.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "commandId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "ID of the run"
    },
    "commandId": {
      "type": "string",
      "minLength": 1
    },
    "correlationId": {
      "type": "string",
      "minLength": 1
    },
    "causationId": {
      "type": "string",
      "minLength": 1
    },
    "reason": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "RunView"
}
```

## ragents.runs.stopActor

Stop an actor together with its delegated children.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "commandId",
    "actorId",
    "reason"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "ID of the run"
    },
    "commandId": {
      "type": "string",
      "minLength": 1
    },
    "correlationId": {
      "type": "string",
      "minLength": 1
    },
    "causationId": {
      "type": "string",
      "minLength": 1
    },
    "actorId": {
      "type": "string",
      "minLength": 1
    },
    "reason": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "RunView"
}
```

## ragents.runs.view

Read the run view, optionally the state after a journal sequence; null for a run that has not started yet.

Owner: host. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "ID of the run"
    },
    "at": {
      "type": "integer",
      "minimum": 0
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "anyOf": [
    {
      "type": "object",
      "additionalProperties": true,
      "x-typescript-type": "RunView"
    },
    {
      "type": "null"
    }
  ]
}
```

## ragents.settings.read

Models, plugins, tools, skills and runtime information of the profile. Right: settings.read; only locally or with access.

Owner: host. Rights: settings.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "SettingsResponse"
}
```

## ragents.settings.skill

Read the files of a registered skill; null if it is not registered. Right: settings.read.

Owner: host. Rights: settings.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "id"
  ],
  "properties": {
    "id": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "anyOf": [
    {
      "type": "object",
      "additionalProperties": true,
      "x-typescript-type": "SettingsSkillDetail"
    },
    {
      "type": "null"
    }
  ]
}
```

## ragents.settings.titles.read

Read the model for automatic titles and the choices. Right: settings.read.

Owner: host. Rights: settings.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "TitleModelSettings"
}
```

## ragents.settings.titles.save

Set the model for automatic titles or turn their generation off. Right: settings.write.

Owner: host. Rights: settings.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "value"
  ],
  "properties": {
    "value": {}
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "TitleModelSettings"
}
```

## ragents.startOptions.list

The start options of a run with value and presentation, only those whose own rights the caller has; the model choice, for example, requires runs.inspect. After the start, all except the changeable ones are locked. Rights: runs.read, runs.create.

Owner: host. Rights: runs.read, runs.create. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    },
    "entry": {
      "type": "string",
      "minLength": 1,
      "description": "Skill template whose fixed options inform the defaults and presentation before start"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "array",
  "items": {
    "type": "object",
    "additionalProperties": true,
    "x-typescript-type": "StartOptionState"
  }
}
```

## ragents.startOptions.select

Choose a start option before the start, a changeable one such as the model choice also afterwards, taking effect from the next turn; if a right of the option itself is missing, the choice fails with access-denied. Rights: runs.read, runs.write, runs.create.

Owner: host. Rights: runs.read, runs.write, runs.create. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "optionId",
    "value"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    },
    "optionId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "value": {}
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "StartOptionState"
}
```

## ragents.suggestions.current

Read the suggested replies for the latest finished turn. Refresh on the ragents.run channel. Rights as for reading the run.

Owner: ragents.suggestions. Rights: no fixed rights. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Run id"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "suggestions"
  ],
  "properties": {
    "suggestions": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 120,
        "description": "One short sentence in the user's own voice and language, ready to send"
      },
      "maxItems": 4
    }
  },
  "additionalProperties": false
}
```

## ragents.workspace.accessRequest.answer

Answer an access request or a stopped call: allow the path or the call, allow the containing folder of a requested file, or deny. Only the run's owner may answer; on the server the answer requires permission to choose full access.

Owner: ragents.workspace. Rights: runs.read, runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "actionId",
    "decision"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64
    },
    "actionId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 80
    },
    "decision": {
      "anyOf": [
        {
          "type": "string",
          "const": "allow"
        },
        {
          "type": "string",
          "const": "allow-folder"
        },
        {
          "type": "string",
          "const": "deny"
        }
      ]
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "null"
}
```

## ragents.workspace.accessRequest.availability

Whether the caller may answer access requests and stopped calls of this run, with the reason when unavailable.

Owner: ragents.workspace. Rights: runs.read, runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "disabledReason"
  ],
  "properties": {
    "disabledReason": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "additionalProperties": false
}
```

## ragents.workspace.browse.list

List a directory in the workspace or in the file store of a run.

Owner: ragents.workspace. Rights: runs.read, runs.inspect. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "root",
    "path"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "ID of the run"
    },
    "root": {
      "anyOf": [
        {
          "type": "string",
          "const": "workspace"
        },
        {
          "type": "string",
          "const": "files"
        }
      ]
    },
    "path": {
      "type": "string",
      "description": "Path below the root; empty is the root itself"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "BrowseListing"
}
```

## ragents.workspace.browse.preview

Preview a file as text; files that are too large or binary state the reason instead.

Owner: ragents.workspace. Rights: runs.read, runs.inspect. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "root",
    "path"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "ID of the run"
    },
    "root": {
      "anyOf": [
        {
          "type": "string",
          "const": "workspace"
        },
        {
          "type": "string",
          "const": "files"
        }
      ]
    },
    "path": {
      "type": "string",
      "description": "Path below the root; empty is the root itself"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "BrowsePreview"
}
```

## ragents.workspace.clients.contributions

The plugins' contributions to the executor that a workstation loads before sign-in and reports back with it. A workstation with a different executor version fails on its version; other fields do not matter.

Owner: ragents.workspace. Rights: runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "label",
    "executor"
  ],
  "properties": {
    "label": {
      "type": "string",
      "minLength": 1,
      "maxLength": 120
    },
    "executor": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Version of the executor that the workstation brings"
    }
  }
}
```

### Result

```json
{
  "type": "array",
  "items": {
    "type": "object",
    "required": [
      "plugin",
      "revision"
    ],
    "properties": {
      "plugin": {
        "type": "string",
        "pattern": "^[a-z0-9]+(?:[.-][a-z0-9]+)*$",
        "maxLength": 128,
        "description": "ID of the plugin"
      },
      "revision": {
        "type": "string",
        "pattern": "^[0-9a-f]{64}$",
        "description": "SHA-256 of the contribution file"
      }
    },
    "additionalProperties": false
  },
  "maxItems": 64,
  "description": "The plugins' contributions to the executor, in the order of the server's plugin list"
}
```

## ragents.workspace.clients.list

The caller's signed-in workstations; other users' workstations do not appear even with runs.read.all.

Owner: ragents.workspace. Rights: runs.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "array",
  "items": {
    "type": "object",
    "required": [
      "id",
      "label",
      "hostname",
      "platform",
      "folders",
      "runsDirectory",
      "ripgrep"
    ],
    "properties": {
      "id": {
        "type": "string"
      },
      "label": {
        "type": "string",
        "minLength": 1,
        "maxLength": 120
      },
      "hostname": {
        "type": "string",
        "minLength": 1
      },
      "platform": {
        "type": "string",
        "minLength": 1
      },
      "folders": {
        "type": "array",
        "items": {
          "type": "string",
          "minLength": 1
        },
        "maxItems": 32
      },
      "runsDirectory": {
        "type": "string",
        "minLength": 1,
        "description": "Absolute folder under which the workstation creates the new folders per run"
      },
      "ripgrep": {
        "type": "boolean",
        "description": "Whether the workstation's bash finds rg"
      }
    },
    "additionalProperties": false
  }
}
```

## ragents.workspace.clients.register

Sign in a workstation or renew its folders; the connection of this request becomes its return path and needs an event stream. The server observes the named background commands of its runs on this workstation again. A workstation with a different executor version fails on its version before the rest of the shape matters.

Owner: ragents.workspace. Rights: runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "anyOf": [
    {
      "type": "object",
      "required": [
        "id",
        "label",
        "hostname",
        "platform",
        "folders",
        "runsDirectory",
        "ripgrep",
        "executor",
        "contributions",
        "backgroundTasks",
        "confirmedRuns"
      ],
      "properties": {
        "id": {
          "type": "string",
          "pattern": "^[A-Za-z0-9_-]{8,64}$",
          "description": "Stable ID of the workstation"
        },
        "label": {
          "type": "string",
          "minLength": 1,
          "maxLength": 120
        },
        "hostname": {
          "type": "string",
          "minLength": 1
        },
        "platform": {
          "type": "string",
          "minLength": 1
        },
        "folders": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1
          },
          "maxItems": 32
        },
        "runsDirectory": {
          "type": "string",
          "minLength": 1,
          "description": "Absolute folder under which the workstation creates the new folders per run"
        },
        "ripgrep": {
          "type": "boolean",
          "description": "Whether the workstation's bash finds rg"
        },
        "executor": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "description": "Version of the executor that the workstation brings"
        },
        "contributions": {
          "type": "array",
          "items": {
            "type": "object",
            "required": [
              "plugin",
              "revision"
            ],
            "properties": {
              "plugin": {
                "type": "string",
                "pattern": "^[a-z0-9]+(?:[.-][a-z0-9]+)*$",
                "maxLength": 128,
                "description": "ID of the plugin"
              },
              "revision": {
                "type": "string",
                "pattern": "^[0-9a-f]{64}$",
                "description": "SHA-256 of the contribution file"
              }
            },
            "additionalProperties": false
          },
          "maxItems": 64,
          "description": "The plugins' contributions to the executor, in the order of the server's plugin list"
        },
        "backgroundTasks": {
          "type": "array",
          "items": {
            "type": "object",
            "required": [
              "runId",
              "taskId",
              "startedBy"
            ],
            "properties": {
              "runId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 64,
                "description": "ID of the run"
              },
              "taskId": {
                "type": "string",
                "pattern": "^b[0-9a-f]{6}$",
                "description": "ID of the background command, as bash returned it"
              },
              "startedBy": {
                "type": "string",
                "minLength": 1,
                "maxLength": 200,
                "description": "The actor the server named when it started the command"
              }
            },
            "additionalProperties": false
          },
          "maxItems": 1024,
          "description": "The background commands of bash whose end no server has learned yet; the server observes those of runs bound to the workstation again, such as after its restart, and stops those of runs it does not have"
        },
        "confirmedRuns": {
          "type": "array",
          "items": {
            "type": "string",
            "pattern": "^[A-Za-z0-9_-]{1,64}$"
          },
          "maxItems": 10000
        }
      },
      "additionalProperties": false
    },
    {
      "type": "object",
      "required": [
        "label",
        "executor"
      ],
      "properties": {
        "label": {
          "type": "string",
          "minLength": 1,
          "maxLength": 120
        },
        "executor": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "description": "Version of the executor that the workstation brings"
        }
      },
      "description": "Sign-in with a different executor version in any shape; the server rejects it with workspace-executor-version"
    }
  ]
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "id",
    "label",
    "hostname",
    "platform",
    "folders",
    "runsDirectory",
    "ripgrep"
  ],
  "properties": {
    "id": {
      "type": "string"
    },
    "label": {
      "type": "string",
      "minLength": 1,
      "maxLength": 120
    },
    "hostname": {
      "type": "string",
      "minLength": 1
    },
    "platform": {
      "type": "string",
      "minLength": 1
    },
    "folders": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "maxItems": 32
    },
    "runsDirectory": {
      "type": "string",
      "minLength": 1,
      "description": "Absolute folder under which the workstation creates the new folders per run"
    },
    "ripgrep": {
      "type": "boolean",
      "description": "Whether the workstation's bash finds rg"
    }
  },
  "additionalProperties": false
}
```

## ragents.workspace.clients.unregister

Sign out one of your own workstations; open tasks fail.

Owner: ragents.workspace. Rights: runs.write. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "id"
  ],
  "properties": {
    "id": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{8,64}$",
      "description": "Stable ID of the workstation"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "null"
}
```

## ragents.workspace.continueRun

Copy an idle run from its new folder on the server into a folder of one of the owner's workstations. The copy has the whole history and the access of a new run there and starts no turn; the original stays unchanged. Only the run's owner may do it, and repeating the command returns the same copy.

Owner: ragents.workspace. Rights: runs.read, runs.write, runs.create. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "commandId",
    "client",
    "path"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "ID of the run on the server"
    },
    "commandId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200,
      "description": "ID of this request; repeating it creates no second copy"
    },
    "client": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{8,64}$",
      "description": "Stable ID of the workstation"
    },
    "path": {
      "type": "string",
      "minLength": 1,
      "description": "Absolute path of a folder the workstation offers"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "description": "ID of the copy"
    }
  },
  "additionalProperties": false
}
```

## ragents.workspace.folders.list

List a directory in a read-only server folder that a plugin adds to a run; the folder can require a further right.

Owner: ragents.workspace. Rights: runs.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "folder",
    "path"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "ID of the run"
    },
    "folder": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128,
      "description": "ID of the folder, as the run's workspace metadata lists it"
    },
    "path": {
      "type": "string",
      "description": "Path below the root; empty is the root itself"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "FolderListing"
}
```

## ragents.workspace.folders.preview

Preview a file of such a folder as text; files that are too large or binary state the reason instead.

Owner: ragents.workspace. Rights: runs.read. Access scope: unrestricted. Execution: the server.
Default client deadline: 30000 ms; callers may override it.

### Input

```json
{
  "type": "object",
  "required": [
    "runId",
    "folder",
    "path"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "ID of the run"
    },
    "folder": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128,
      "description": "ID of the folder, as the run's workspace metadata lists it"
    },
    "path": {
      "type": "string",
      "description": "Path below the root; empty is the root itself"
    }
  },
  "additionalProperties": false
}
```

### Result

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "FolderPreview"
}
```

## Channel ragents.actor-programs.display

The current state of a display's app after every change, checked against your access to the app's run.

Owner: ragents.actor-programs. Rights: runs.read. Access scope: unrestricted.

### Parameter

```json
{
  "type": "object",
  "required": [
    "runId",
    "display"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "pattern": "^[A-Za-z0-9_-]{1,64}$",
      "description": "Identifier of the run"
    },
    "display": {
      "type": "string",
      "pattern": "^[a-f0-9]{12}$",
      "description": "Identifier of the display in its run"
    }
  },
  "additionalProperties": false
}
```

### Message

```json
{
  "anyOf": [
    {
      "type": "object",
      "required": [
        "status",
        "title",
        "from",
        "runId",
        "app"
      ],
      "properties": {
        "status": {
          "type": "string",
          "const": "ready"
        },
        "title": {
          "type": "string",
          "minLength": 1,
          "maxLength": 300
        },
        "from": {
          "type": "string",
          "minLength": 1,
          "maxLength": 300
        },
        "runId": {
          "type": "string",
          "pattern": "^[A-Za-z0-9_-]{1,64}$",
          "description": "Identifier of the run"
        },
        "app": {
          "type": "object",
          "additionalProperties": true,
          "x-typescript-type": "ActorViewListing"
        }
      },
      "additionalProperties": false
    },
    {
      "type": "object",
      "required": [
        "status",
        "title",
        "from",
        "message"
      ],
      "properties": {
        "status": {
          "type": "string",
          "const": "denied"
        },
        "title": {
          "type": "string",
          "minLength": 1,
          "maxLength": 300
        },
        "from": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 300
            },
            {
              "type": "null"
            }
          ]
        },
        "message": {
          "type": "string",
          "minLength": 1
        }
      },
      "additionalProperties": false
    },
    {
      "type": "object",
      "required": [
        "status",
        "title",
        "from",
        "message"
      ],
      "properties": {
        "status": {
          "type": "string",
          "const": "removed"
        },
        "title": {
          "type": "string",
          "minLength": 1,
          "maxLength": 300
        },
        "from": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 300
            },
            {
              "type": "null"
            }
          ]
        },
        "message": {
          "type": "string",
          "minLength": 1
        }
      },
      "additionalProperties": false
    },
    {
      "type": "object",
      "required": [
        "status",
        "title",
        "from",
        "message"
      ],
      "properties": {
        "status": {
          "type": "string",
          "const": "failed"
        },
        "title": {
          "type": "string",
          "minLength": 1,
          "maxLength": 300
        },
        "from": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 300
            },
            {
              "type": "null"
            }
          ]
        },
        "message": {
          "type": "string",
          "minLength": 1
        }
      },
      "additionalProperties": false
    }
  ]
}
```

## Channel ragents.chat

The primary actor's chat history, first stored events and then live updates. Rights as for reading the run; it ends as soon as the caller no longer sees the run because a share was taken back.

Owner: host. Rights: no fixed rights. Access scope: unrestricted.

### Parameter

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    }
  },
  "additionalProperties": false
}
```

### Message

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "ChatEvent"
}
```

## Channel ragents.documents.changed

Reports changes in a run's document store. Right: runs.read.

Owner: ragents.documents. Rights: runs.read. Access scope: unrestricted.

### Parameter

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64
    }
  },
  "additionalProperties": false
}
```

### Message

```json
{
  "anyOf": [
    {
      "type": "object",
      "required": [
        "changed"
      ],
      "properties": {
        "changed": {
          "type": "boolean",
          "const": true
        }
      },
      "additionalProperties": false
    },
    {
      "type": "object",
      "required": [
        "error"
      ],
      "properties": {
        "error": {
          "type": "string",
          "minLength": 1
        }
      },
      "additionalProperties": false
    }
  ]
}
```

## Channel ragents.global-apps.changed

Your current global apps after every change and reconnect.

Owner: ragents.global-apps. Rights: ragents.global-apps.read. Access scope: unrestricted.

### Parameter

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Message

```json
{
  "type": "object",
  "required": [
    "runId",
    "revision",
    "apps",
    "errors",
    "problem"
  ],
  "properties": {
    "runId": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "revision": {
      "type": "integer"
    },
    "apps": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "name",
          "actorId",
          "program",
          "description",
          "input",
          "triggers",
          "views",
          "paused",
          "status",
          "lastRunAt",
          "nextRunAt",
          "lastResult",
          "problem"
        ],
        "properties": {
          "name": {
            "type": "string",
            "pattern": "^[a-z][a-z0-9-]{0,63}$",
            "description": "Your chosen app name; it names the app's room and package."
          },
          "actorId": {
            "type": "string"
          },
          "program": {
            "type": "string"
          },
          "description": {
            "type": "string"
          },
          "input": {
            "type": "boolean",
            "description": "Whether the app has an onInput handler that triggers reach."
          },
          "triggers": {
            "type": "object",
            "properties": {
              "interval": {
                "type": "object",
                "required": [
                  "everySeconds"
                ],
                "properties": {
                  "everySeconds": {
                    "type": "integer",
                    "minimum": 60,
                    "maximum": 604800
                  }
                },
                "additionalProperties": false
              },
              "daily": {
                "type": "object",
                "required": [
                  "at"
                ],
                "properties": {
                  "at": {
                    "type": "string",
                    "pattern": "^(?:[01][0-9]|2[0-3]):[0-5][0-9]$"
                  },
                  "timeZone": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 128
                  }
                },
                "additionalProperties": false
              },
              "weekly": {
                "type": "object",
                "required": [
                  "at",
                  "days"
                ],
                "properties": {
                  "at": {
                    "type": "string",
                    "pattern": "^(?:[01][0-9]|2[0-3]):[0-5][0-9]$"
                  },
                  "days": {
                    "type": "array",
                    "items": {
                      "anyOf": [
                        {
                          "type": "string",
                          "const": "mon"
                        },
                        {
                          "type": "string",
                          "const": "tue"
                        },
                        {
                          "type": "string",
                          "const": "wed"
                        },
                        {
                          "type": "string",
                          "const": "thu"
                        },
                        {
                          "type": "string",
                          "const": "fri"
                        },
                        {
                          "type": "string",
                          "const": "sat"
                        },
                        {
                          "type": "string",
                          "const": "sun"
                        }
                      ]
                    },
                    "minItems": 1,
                    "maxItems": 7,
                    "uniqueItems": true
                  },
                  "timeZone": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 128
                  }
                },
                "additionalProperties": false
              },
              "fileChange": {
                "type": "object",
                "required": [
                  "folders"
                ],
                "properties": {
                  "folders": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 512
                    },
                    "maxItems": 16,
                    "uniqueItems": true
                  }
                },
                "additionalProperties": false
              },
              "timeoutSeconds": {
                "type": "integer",
                "minimum": 1,
                "maximum": 300
              }
            },
            "additionalProperties": false
          },
          "views": {
            "type": "array",
            "items": {
              "type": "object",
              "required": [
                "id",
                "title",
                "revision"
              ],
              "properties": {
                "id": {
                  "type": "string"
                },
                "title": {
                  "type": "string"
                },
                "revision": {
                  "type": "string"
                }
              },
              "additionalProperties": false
            }
          },
          "paused": {
            "type": "boolean"
          },
          "status": {
            "anyOf": [
              {
                "type": "string",
                "const": "ready"
              },
              {
                "type": "string",
                "const": "queued"
              },
              {
                "type": "string",
                "const": "running"
              },
              {
                "type": "string",
                "const": "paused"
              },
              {
                "type": "string",
                "const": "blocked"
              }
            ]
          },
          "lastRunAt": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "nextRunAt": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "lastResult": {
            "anyOf": [
              {
                "type": "object",
                "required": [
                  "outcome",
                  "at",
                  "summary"
                ],
                "properties": {
                  "outcome": {
                    "anyOf": [
                      {
                        "type": "string",
                        "const": "completed"
                      },
                      {
                        "type": "string",
                        "const": "failed"
                      },
                      {
                        "type": "string",
                        "const": "interrupted"
                      },
                      {
                        "type": "string",
                        "const": "timeout"
                      }
                    ]
                  },
                  "at": {
                    "type": "string"
                  },
                  "summary": {
                    "type": "string"
                  }
                },
                "additionalProperties": false
              },
              {
                "type": "null"
              }
            ]
          },
          "problem": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "additionalProperties": false
      }
    },
    "errors": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "id",
          "name",
          "problem"
        ],
        "properties": {
          "id": {
            "type": "string"
          },
          "name": {
            "type": "string"
          },
          "problem": {
            "type": "string"
          }
        },
        "additionalProperties": false
      }
    },
    "problem": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "additionalProperties": false
}
```

## Channel ragents.mcp.status

Connection state of a run's MCP servers, without their definitions or credentials.

Owner: ragents.mcp. Rights: runs.read, ragents.mcp.read. Access scope: unrestricted.

### Parameter

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1
    }
  },
  "additionalProperties": false
}
```

### Message

```json
{
  "type": "object",
  "required": [
    "servers"
  ],
  "properties": {
    "servers": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "name",
          "transport",
          "state",
          "toolCount"
        ],
        "properties": {
          "name": {
            "type": "string"
          },
          "transport": {
            "anyOf": [
              {
                "type": "string",
                "const": "stdio"
              },
              {
                "type": "string",
                "const": "http"
              },
              {
                "type": "string",
                "const": "sse"
              }
            ]
          },
          "protocolVersion": {
            "type": "string"
          },
          "state": {
            "anyOf": [
              {
                "type": "string",
                "const": "connecting"
              },
              {
                "type": "string",
                "const": "connected"
              },
              {
                "type": "string",
                "const": "failed"
              },
              {
                "type": "string",
                "const": "closed"
              }
            ]
          },
          "error": {
            "type": "string"
          },
          "toolCount": {
            "type": "integer",
            "minimum": 0
          }
        },
        "additionalProperties": false
      }
    }
  },
  "additionalProperties": false
}
```

## Channel ragents.processes

The live state of a run's process monitoring. Rights: runs.read and ragents.processes.read.

Owner: ragents.processes. Rights: runs.read, ragents.processes.read. Access scope: unrestricted.

### Parameter

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Run id"
    }
  },
  "additionalProperties": false
}
```

### Message

```json
{
  "type": "object",
  "additionalProperties": true,
  "x-typescript-type": "RunProcessMessage"
}
```

## Channel ragents.run

Reports every new journal event of a run; first ready, then run. Rights as for reading the run; it ends as soon as the caller no longer sees the run because a share was taken back.

Owner: host. Rights: no fixed rights. Access scope: unrestricted.

### Parameter

```json
{
  "type": "object",
  "required": [
    "runId"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "Id of the run"
    }
  },
  "additionalProperties": false
}
```

### Message

```json
{
  "type": "object",
  "required": [
    "kind"
  ],
  "properties": {
    "kind": {
      "anyOf": [
        {
          "type": "string",
          "const": "ready"
        },
        {
          "type": "string",
          "const": "run"
        }
      ]
    }
  }
}
```

## Channel ragents.runs

Reports every change of the run list, also when a run is shared with the caller or no longer, a changed read marker only to its user. Right: runs.read.

Owner: host. Rights: runs.read. Access scope: unrestricted.

### Parameter

```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### Message

```json
{
  "type": "object",
  "required": [
    "type"
  ],
  "properties": {
    "type": {
      "type": "string",
      "const": "changed"
    }
  }
}
```

## Channel ragents.workspace.browse

Reports every change below the observed root of a run.

Owner: ragents.workspace. Rights: runs.read, runs.inspect. Access scope: unrestricted.

### Parameter

```json
{
  "type": "object",
  "required": [
    "runId",
    "root"
  ],
  "properties": {
    "runId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "description": "ID of the run"
    },
    "root": {
      "anyOf": [
        {
          "type": "string",
          "const": "workspace"
        },
        {
          "type": "string",
          "const": "files"
        }
      ]
    }
  },
  "additionalProperties": false
}
```

### Message

```json
{
  "type": "object",
  "required": [
    "changed"
  ],
  "properties": {
    "changed": {
      "type": "boolean",
      "const": true
    }
  },
  "additionalProperties": false
}
```
