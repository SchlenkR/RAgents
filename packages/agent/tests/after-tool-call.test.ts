import assert from "node:assert/strict";
import test from "node:test";
import { Type } from "typebox";
import { fauxAssistantMessage, fauxToolCall, registerFauxProvider, type Message } from "@ragents/ai";
import { runAgentLoop } from "../src/loop/agent-loop.ts";
import type { AfterToolCallContext, AgentContext, AgentMessage, AgentTool, ToolExecutionMode } from "../src/loop/types.ts";

const echo: AgentTool = {
	name: "echo", label: "Echo", description: "Repeats the text.", parameters: Type.Object({ text: Type.String() }),
	execute: async (_id, args) => ({ content: [{ type: "text", text: (args as { text: string }).text }], details: {} }),
};

const toolResults = (messages: AgentMessage[]) => messages.flatMap((message) => message.role === "toolResult"
	? [{ name: message.toolName, text: message.content.map((part) => part.type === "text" ? part.text : "").join(""), isError: message.isError }]
	: []);

const run = async (toolExecution: ToolExecutionMode) => {
	const faux = registerFauxProvider({ models: [{ id: `after-tool-call-${toolExecution}` }], tokensPerSecond: 100000 });
	try {
		faux.setResponses([
			fauxAssistantMessage([
				fauxToolCall("echo", { text: "hello" }, { id: "known" }),
				fauxToolCall("missing", {}, { id: "unknown" }),
				fauxToolCall("echo", {}, { id: "invalid" }),
			], { stopReason: "toolUse" }),
			fauxAssistantMessage("Done."),
		]);
		const seen: { id: string; args: AfterToolCallContext["args"]; isError: boolean }[] = [];
		const context: AgentContext = { systemPrompt: "Test", messages: [], tools: [echo] };
		const messages = await runAgentLoop(
			[{ role: "user", content: "Go", timestamp: Date.now() }],
			context,
			{
				model: faux.getModel(),
				apiKey: "faux-key",
				toolExecution,
				convertToLlm: (entries) => entries as Message[],
				afterToolCall: async ({ toolCall, args, isError }) => {
					seen.push({ id: toolCall.id, args, isError });
					return toolCall.name === "missing" ? { content: [{ type: "text", text: "Use echo instead." }] } : undefined;
				},
			},
			() => {},
		);
		return { seen, results: toolResults(messages) };
	} finally {
		faux.unregister();
	}
};

for (const mode of ["sequential", "parallel"] as const) {
	test(`afterToolCall sees every tool result in ${mode} execution, also unknown tools and invalid arguments`, async () => {
		const { seen, results } = await run(mode);
		assert.deepEqual(seen.toSorted((a, b) => a.id.localeCompare(b.id)), [
			{ id: "invalid", args: undefined, isError: true },
			{ id: "known", args: { text: "hello" }, isError: false },
			{ id: "unknown", args: undefined, isError: true },
		]);
		assert.deepEqual(results.map(({ name, isError }) => ({ name, isError })), [
			{ name: "echo", isError: false },
			{ name: "missing", isError: true },
			{ name: "echo", isError: true },
		]);
		assert.equal(results[0]?.text, "hello");
		assert.equal(results[1]?.text, "Use echo instead.");
	});
}
