import { ServerClient } from "@ragents/rpc-client/server-client";
import type { LocalHostView } from "../../web/src/panel/contract";
import { RunStore } from "./store";

/** A session with a local host outside ragents.connections. It never registers this window as a workstation there. */
export class LocalHostSession {
  readonly client: ServerClient;
  readonly store: RunStore;

  /** onLost runs each time the host stops answering. */
  constructor(readonly host: Pick<LocalHostView, "key" | "origin">, access: { url: string; token: string | undefined }, onLost: () => void) {
    this.client = new ServerClient(access.url, access.token);
    this.store = new RunStore(this.client);
    let lost = false;
    this.store.onChange(() => {
      const { kind } = this.store.status;
      if (kind === "connecting") return;
      if (kind === "unreachable" && !lost) onLost();
      lost = kind === "unreachable";
    });
    void this.store.start();
  }

  dispose(): void {
    this.store.dispose();
  }
}
