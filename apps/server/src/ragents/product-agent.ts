import type { CapabilityName, PromptRenderContext } from "@ragents/engine";

export interface ProductAgent {
  name: string;
  label?: string;
  tools: readonly string[] | null;
  capabilities: readonly CapabilityName[];
  prompt: (context: PromptRenderContext) => string | Promise<string>;
  suffix?: (context: PromptRenderContext) => string | Promise<string>;
}
