export interface DiagnosticErrorInfo {
	name?: string;
	message: string;
	stack?: string;
	code?: string | number;
}

export interface AssistantMessageDiagnostic {
	type: string;
	timestamp: number;
	error?: DiagnosticErrorInfo;
	details?: Record<string, unknown>;
}

/** A tool call a server rejected: its arguments were no valid JSON or were cut off; the tool is named when it is known. */
export interface MalformedToolCall {
	reason: "invalid" | "incomplete";
	toolName?: string;
}

const MALFORMED_TOOL_CALL = "malformed-tool-call";

export function malformedToolCallDiagnostic(call: MalformedToolCall, error: DiagnosticErrorInfo): AssistantMessageDiagnostic {
	return { type: MALFORMED_TOOL_CALL, timestamp: Date.now(), error, details: { ...call } };
}

/** The malformed tool call for which a server ended the response with an error. */
export function malformedToolCallOf(message: { diagnostics?: AssistantMessageDiagnostic[] }): MalformedToolCall | undefined {
	return message.diagnostics?.find((diagnostic) => diagnostic.type === MALFORMED_TOOL_CALL)?.details as MalformedToolCall | undefined;
}
