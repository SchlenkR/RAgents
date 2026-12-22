import { AhpErrorCodes, JsonRpcErrorCodes } from "@microsoft/agent-host-protocol";

/** An error a client receives with its protocol code. */
export class ProtocolError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) { super(message); }
}

export const invalidParams = (message: string): ProtocolError => new ProtocolError(JsonRpcErrorCodes.InvalidParams, message);
export const notFound = (message: string): ProtocolError => new ProtocolError(AhpErrorCodes.NotFound, message);
export const denied = (message: string): ProtocolError => new ProtocolError(AhpErrorCodes.PermissionDenied, message);

export const messageOf = (cause: unknown): string => cause instanceof Error ? cause.message : String(cause);
