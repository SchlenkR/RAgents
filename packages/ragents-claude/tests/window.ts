import path from "node:path";
import type { TestContext } from "node:test";
import { startAgentHost } from "@ragents/ahp";
import { chatUri, partText as textOf, TestClient, until } from "../../ragents-ahp/tests/client.ts";
import { ClaudeBackend } from "../src/agent-host/backend.ts";
import { setup, type Fake, type Scenario } from "./setup.ts";

const TOKEN = "test-connection-token";

export const partText = (parts: readonly Parameters<typeof textOf>[0][]): string => parts.map(textOf).join("\n");

/** The Agents window with ragents-claude behind it. */
export const start = async (t: TestContext, scenario: Scenario = {}, prepare?: (fake: Fake) => void) => {
  // Hooks run in the order of their registration; the host has to end before setup removes its folder.
  const stops: (() => Promise<void>)[] = [];
  t.after(async () => { for (const stop of stops) await stop(); });
  const fake = setup(t, scenario);
  prepare?.(fake);
  const dataDirectory = path.join(path.dirname(fake.folder), "data");
  const backend = await ClaudeBackend.start({ homeFolder: fake.folder, dataDirectory, environment: fake.environment });
  const host = await startAgentHost({ backend, dataDirectory, port: 0, token: TOKEN });
  const client = await TestClient.connect(host.url, TOKEN);
  stops.push(() => client.close(), () => host.close(), () => backend.close());
  return { fake, client, backend, dataDirectory };
};

export const prompt = async (client: TestClient, id: string, turnId: string, text: string): Promise<void> => {
  await client.subscribe(chatUri(id));
  client.dispatch(chatUri(id), { type: "chat/turnStarted", turnId, startedAt: new Date().toISOString(), message: { text, origin: { kind: "user" } } } as never);
};

export const turnCount = (client: TestClient, id: string, count: number) => until(() => client.chat(id).turns.length === count, `${count} finished turns`);
