# Run fork: new runs from a built-up run

Status: Idea

## Goal

An operator should be able to use a built-up run as the starting point of further runs: start
options, actors, functions, state, views, and subscriptions. A run fork takes over
this setup without having the coordinator carry it out again.

Prepared workflows as TypeScript packages are already available as script templates; their
current contract is described in `docs/spec/typescript-platform.md`. This concept concerns only
taking over a run that has actually been built up.

## Foundation and missing steps

The engine has `Orchestration.forkRun` for a fork at a command boundary, and the host has
`RunManagement.copy`, which copies an idle run with its conversation, attachments, and documents
(`docs/spec/core.md`, Copying a run on the same server). Its only use is continuing a server run on
a workstation. It refuses a run with actor programs, running scripts, or external agents and leaves
the working files behind, so it cannot reproduce a built-up run. Missing are the sources and builds
of the actor programs, the working files, and an operator interface for a fork that keeps its place.

An implementation must take over journal and storage together and keep all run and actor
references bound in them consistent. Sources and the installed program state belong together; a
source text alone must not become an unverified replacement for an activated program. Native
processes are not cloned. A new run starts its instances from the verified state it took over and
its journaled actor state.

One possible way is to let the responsible plugins copy their data of the run within
`RunManagement.copy`. That would require a new lifecycle step per run. Its exact form should only be
decided with two real data owners: actor programs and working files.

The source run remains a run. A marker should prevent it from being confused with a freshly
started fork. With an exact fork, the setup history belongs to the copy; a new clean history can
instead be built with the existing path through a script template. A second declarative seed
contract is not planned for this.

## Open decisions

- Take over model contexts from the journal, as the existing copy does, or restart with an explicit
  setup summary.
- Take over the working files completely or copy a clearly selected subset.
- Take over sources, builds, and private working files without references to the original run.
- Leave the source run editable or protect it against unintended use.
- Clearly reject schema or capability changes; migrations are not planned.

## Acceptance

Two forks of the same run must work independently. Changes to actor state, views, and files must
change neither the source run nor the other fork. After a restart, both forks must restore their
own state. An incomplete or no longer compatible package state must abort the fork with a
concrete error message.
