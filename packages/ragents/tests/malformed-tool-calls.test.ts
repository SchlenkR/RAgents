import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Type } from "typebox";

import { ModelRuntime } from "@ragents/agent";

import { resolveExecution, StaticModelCatalog, type CatalogModel } from "../src/agents/catalog.ts";
import { ToolRegistry } from "../src/agents/plugins.ts";
import { TurnScheduler } from "../src/agents/scheduler.ts";
import { defineRunFunction } from "../src/agents/tools.ts";
import { FixedWorkspaces } from "../src/agents/workspaces.ts";
import { thinkingLevels } from "../src/domain/driver.ts";
import { AgentLoopDriver } from "../src/drivers/agent.ts";
import { allGrants, postTo, setupRun } from "./support.ts";

const MODEL_ID = "acme/tool-caller";
const FAILURE = "The model sent malformed tool calls 3 times in a row. Send another message to try again.";
const NOT_EXECUTED = /^Tool call "record" was not executed: its arguments are not a valid JSON object\./;

type Transport = "OpenAI-compatible" | "OpenRouter request shape";

/** One message of a chat completions request as the fake server received it. */
type SentMessage = { role: string; content?: unknown; tool_call_id?: string; tool_calls?: { id: string }[] };

const chunk = (delta: object, finishReason: string | null = null) => ({
    id: "response", object: "chat.completion.chunk", created: 1, model: MODEL_ID, choices: [{ index: 0, delta, finish_reason: finishReason }],
});

const toolCall = (id: string, args: string, index = 0) =>
    chunk({ role: "assistant", tool_calls: [{ index, id, type: "function", function: { name: "record", arguments: args } }] });

const finished = chunk({}, "tool_calls");

const answer = chunk({ role: "assistant", content: "Done." }, "stop");

/** The error a server streams instead of a finish when it could not parse a tool call of the response. */
const rejection = (code: "invalid_tool_call" | "incomplete_tool_call") => ({
    error: { message: "Model output contains an unrecoverable tool call.", type: "server_error", param: null, code },
});

const stream = (...events: object[]) => new Response(`${events.map((value) => `data: ${JSON.stringify(value)}\n\n`).join("")}data: [DONE]\n\n`, {
    headers: { "content-type": "text/event-stream" },
});

const textOf = (message: SentMessage | undefined) => typeof message?.content === "string"
    ? message.content
    : Array.isArray(message?.content) ? message.content.map((part: { text?: string }) => part.text ?? "").join("") : "";

const sentCallIds = (messages: readonly SentMessage[]) => messages.flatMap((message) => message.tool_calls?.map((call) => call.id) ?? []);

const sentResultIds = (messages: readonly SentMessage[]) => messages.flatMap((message) => message.role === "tool" && message.tool_call_id ? [message.tool_call_id] : []);

/** A run whose agent talks to a fake chat completions server that answers each request with the next scripted response. */
const scenario = (t: TestContext, transport: Transport, responses: (() => Response)[]) => {
    const requests: SentMessage[][] = [];
    t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input);
        assert.equal(url.href, "https://models.example.invalid/v1/chat/completions");
        requests.push((JSON.parse(String(init?.body)) as { messages: SentMessage[] }).messages);
        const respond = responses[requests.length - 1];
        assert.ok(respond, `The test scripts no response for request ${requests.length}.`);
        return respond();
    });
    const modelRuntime = ModelRuntime.create();
    modelRuntime.registerProvider("acme", {
        baseUrl: "https://models.example.invalid/v1", apiKey: "test-only", api: "openai-completions",
        models: [{
            id: MODEL_ID, name: "Tool caller", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: 128_000, maxTokens: 1_024, ...(transport === "OpenAI-compatible" ? { sdk: "openai-compatible" as const } : {}),
        }],
    });
    const models: CatalogModel[] = [{ driver: "agent", provider: "acme", model: MODEL_ID, label: `acme/${MODEL_ID}`, thinking: thinkingLevels }];
    const catalog = new StaticModelCatalog(models, [{
        name: "agent", description: "Fake server", driver: "agent", provider: "acme", model: MODEL_ID, turnTimeoutMs: 600_000, isolateWorkspace: false,
    }]);
    const setup = setupRun({ grants: allGrants(), execution: resolveExecution(catalog, { profile: "agent", isolateWorkspace: false }, "worker", models) });
    const recorded: string[] = [];
    const record = defineRunFunction({
        name: "record", label: "Record", description: "Records a text.",
        schema: Type.Object({ text: Type.String() }, { additionalProperties: false }), resultSchema: Type.String(),
        available: () => true, nativeTool: true,
        run: (_scope, _toolCallId, input: { text: string }) => {
            recorded.push(input.text);
            return "Recorded.";
        },
    });
    const directory = mkdtempSync(join(tmpdir(), "ragents-malformed-tool-calls-"));
    const driver = new AgentLoopDriver({ modelRuntime, settings: { retry: { baseDelayMs: 1 } } });
    const registry = new ToolRegistry().register({ name: "malformed-tool-calls", dynamic: true, descriptors: [], tools: () => [record] });
    const scheduler = new TurnScheduler(setup.runtime, setup.journal, {
        drivers: { agent: driver }, catalog, registry, workspaces: new FixedWorkspaces(directory),
    });
    t.after(async () => {
        await scheduler.stop();
        await driver.shutdown().catch(() => undefined);
        setup.journal.close();
        rmSync(directory, { recursive: true, force: true });
    });
    const post = async (commandId: string, content: string) => {
        postTo(setup.runtime, setup.view, setup.agent.id, commandId, content);
        scheduler.start();
        await scheduler.waitForIdle();
    };
    const turns = () => setup.runtime.view(setup.view.id).turns;
    const events = () => setup.runtime.events(setup.view.id);

    return { requests, recorded, post, turns, events };
};

for (const transport of ["OpenAI-compatible", "OpenRouter request shape"] as const) {
    test(`over the ${transport} transport a response the server rejects for a malformed tool call is asked for again, and every call of a completed response runs exactly once`, async (t) => {
        const run = scenario(t, transport, [
            () => stream(toolCall("call-first", '{"text":"first"}'), finished),
            () => stream(toolCall("call-delivered", '{"text":"second"}'), rejection("invalid_tool_call")),
            () => stream(toolCall("call-again", '{"text":"second"}'), finished),
            () => stream(answer),
        ]);
        await run.post("start", "Record two texts.");

        assert.equal(run.requests.length, 4);
        assert.deepEqual(run.recorded, ["first", "second"]);
        const [turn] = run.turns();
        assert.equal(turn?.status, "completed");
        assert.deepEqual(turn?.toolCalls.map((call) => [call.id, call.status]), [["call-first", "completed"], ["call-again", "completed"]]);

        const retry = run.requests[2]!;
        assert.deepEqual(sentCallIds(retry), ["call-first"], "the rejected response does not reach the model again");
        assert.deepEqual(sentResultIds(retry), ["call-first"], "the call that already ran keeps its one result");
        assert.equal(retry.at(-1)?.role, "user");
        assert.equal(textOf(retry.at(-1)), "Your last response was discarded because the arguments of a tool call were not valid JSON. "
            + "None of its tool calls ran. Send them again with complete, valid JSON arguments.");

        const steps = run.events().flatMap((event) => event.type === "model.step.completed" ? [event.payload] : []);
        assert.deepEqual(steps.map((step) => step.stopReason), ["toolUse", "error", "toolUse", "stop"]);
        const diagnostics = steps[1]?.diagnostics as { type: string; details: unknown }[] | undefined;
        assert.deepEqual(diagnostics?.map((diagnostic) => [diagnostic.type, diagnostic.details]), [["malformed-tool-call", { reason: "invalid" }]]);
        const notes = run.events().flatMap((event) => event.type === "model.input.presented" && event.payload.inputId === null ? [event] : []);
        assert.equal(notes.length, 1, "the note is part of the model context in the journal");
        assert.equal(run.events().some((event) => event.type === "runtime.output.recorded"), false, "the chat shows no error");
    });
}

const repeatedFailures = {
    "a streamed rejection of a cut-off tool call": {
        respond: () => stream(rejection("incomplete_tool_call")),
        note: /^Your last response was discarded because the arguments of a tool call were cut off\./,
    },
    "a rejected request with the error code in its body": {
        respond: () => Response.json(rejection("invalid_tool_call"), { status: 500 }),
        note: /^Your last response was discarded because the arguments of a tool call were not valid JSON\./,
    },
    "a tool call whose arguments do not parse": {
        respond: () => stream(toolCall("call-broken", '{"text": "cut'), finished),
        note: undefined,
    },
};

for (const [kind, { respond, note }] of Object.entries(repeatedFailures)) {
    test(`three responses in a row with ${kind} end the turn with a short reason, and the next input starts from a clean context`, async (t) => {
        const run = scenario(t, "OpenAI-compatible", [respond, respond, respond, () => stream(answer)]);
        await run.post("start", "Record a text.");

        assert.equal(run.requests.length, 3);
        assert.deepEqual(run.recorded, []);
        const [turn] = run.turns();
        assert.equal(turn?.status, "failed");
        assert.equal(turn?.reason, FAILURE);
        const shown = run.events().flatMap((event) => event.type === "runtime.output.recorded" ? [[event.payload.text, event.payload.isError]] : []);
        assert.deepEqual(shown, [[FAILURE, true]]);
        for (const request of run.requests.slice(1)) {
            if (note)
                assert.match(textOf(request.at(-1)), note);
            else
                assert.equal(request.at(-1)?.role, "tool");
        }

        await run.post("continue", "Try again.");
        assert.equal(run.requests.length, 4);
        assert.deepEqual(run.turns().map((entry) => entry.status), ["failed", "completed"]);
        const next = run.requests[3]!;
        assert.deepEqual(sentResultIds(next), sentCallIds(next), "no result without its call reaches the model");
        assert.equal(sentCallIds(next).length, note ? 0 : 2);
    });
}

for (const transport of ["OpenAI-compatible", "OpenRouter request shape"] as const) {
    test(`over the ${transport} transport a tool call whose arguments do not parse or are no object never runs, and the model gets the error and continues`, async (t) => {
        const run = scenario(t, transport, [
            () => stream(toolCall("call-cut", '{"text": "cut'), toolCall("call-null", "null", 1), finished),
            () => stream(toolCall("call-fixed", '{"text":"fixed"}'), finished),
            () => stream(answer),
        ]);
        await run.post("start", "Record a text.");

        assert.equal(run.requests.length, 3);
        assert.deepEqual(run.recorded, ["fixed"]);
        assert.equal(run.turns()[0]?.status, "completed");
        const calls = run.events().flatMap((event) => event.type === "tool.call.started" || event.type === "tool.call.failed" ? [event] : []);
        assert.deepEqual(calls.map((event) => [event.type, event.payload.toolCallId]), [
            ["tool.call.started", "call-cut"], ["tool.call.failed", "call-cut"], ["tool.call.started", "call-null"], ["tool.call.failed", "call-null"],
            ["tool.call.started", "call-fixed"],
        ]);
        for (const event of calls) {
            if (event.type === "tool.call.started" && event.payload.toolCallId !== "call-fixed")
                assert.deepEqual(event.payload.input, {});
            if (event.type === "tool.call.failed")
                assert.match(event.payload.error, NOT_EXECUTED);
        }
        const step = run.events().find((event) => event.type === "model.step.completed");
        assert.deepEqual(step?.type === "model.step.completed" ? step.payload.content : undefined, [
            { type: "toolCall", id: "call-cut", name: "record", arguments: {}, invalidArguments: '{"text": "cut' },
            { type: "toolCall", id: "call-null", name: "record", arguments: {}, invalidArguments: "null" },
        ]);
        const results = run.requests[1]!.filter((message) => message.role === "tool");
        assert.deepEqual(results.map((message) => message.tool_call_id), ["call-cut", "call-null"]);
        for (const result of results)
            assert.match(textOf(result), NOT_EXECUTED);
    });
}
