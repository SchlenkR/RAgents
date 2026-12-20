import type { ToolDefinition } from "@ragents/agent";
import { Type } from "typebox";
import {
  describeToolAvailability,
  defineRunFunction,
  type RunFunction,
  type ToolAvailability,
  type ToolDescriptor,
  type ToolExecutionMode,
} from "@ragents/engine";

export type AgentToolDefinition = ToolDefinition<any, any> & { longDescription?: string; nativeTool?: boolean };

export interface AgentToolMetadata {
  readonly name: string;
  readonly label?: string;
  readonly description: string;
  readonly nativeTool?: boolean;
}

export type ToolOutput = { content?: ReadonlyArray<{ type: string; text?: string }> };

type BoundExecute = (
  toolCallId: string,
  params: unknown,
  signal: AbortSignal | undefined,
  onUpdate: unknown,
) => Promise<ToolOutput>;

export const textOf = (result: ToolOutput): string =>
  (result.content ?? [])
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n");

export const agentToolFrom = (
  definition: AgentToolDefinition,
  available: ToolAvailability,
  executionMode?: ToolExecutionMode,
): RunFunction =>
  defineRunFunction({
    name: definition.name,
    label: definition.label ?? definition.name,
    description: definition.description,
    ...(definition.longDescription === undefined ? {} : { longDescription: definition.longDescription }),
    ...(definition.nativeTool === undefined ? {} : { nativeTool: definition.nativeTool }),
    schema: definition.parameters,
    resultSchema: Type.String(),
    available,
    ...(executionMode ? { executionMode } : {}),
    run: async (scope, toolCallId, input) =>
      textOf(await (definition.execute as BoundExecute)(toolCallId, input, scope.signal, undefined)),
  });

export const toolDescriptorFrom = (
  definition: AgentToolMetadata,
  available: ToolAvailability,
  scope: ToolDescriptor["scope"] = "per-turn",
): ToolDescriptor => ({
  name: definition.name,
  ...(definition.label === undefined ? {} : { label: definition.label }),
  description: definition.description,
  scope,
  ...(definition.nativeTool === undefined ? {} : { nativeTool: definition.nativeTool }),
  ...describeToolAvailability(available),
});
