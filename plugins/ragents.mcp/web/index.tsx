import { useEffect, useState } from "react";
import { Circle, CircleCheck, CircleMinus, CircleX, Plug } from "lucide-react";
import type { Static } from "typebox";
import type { WebPlugin, WorkspaceTabContext } from "@ragents/web/PluginRegistry";
import { cn } from "@ragents/web/ui";
import { rpc } from "@ragents/web/rpc";
import { MCP_PLUGIN_ID, mcpContracts } from "../contract";

const stateMarks = {
  connecting: { Icon: Circle, color: "text-active" },
  connected: { Icon: CircleCheck, color: "text-success" },
  failed: { Icon: CircleX, color: "text-destructive" },
  closed: { Icon: CircleMinus, color: "text-muted-foreground" },
};

function McpServersPanel({ active, session }: WorkspaceTabContext) {
  const runId = session.session.id;
  const [status, setStatus] = useState<Static<typeof mcpContracts.status.message> & { runId?: string; error?: string }>({ servers: [] });
  const current = status.runId === runId ? status : undefined;
  useEffect(() => {
    if (!active) return;
    return rpc.subscribe(mcpContracts.status, { runId }, (value) => setStatus({ ...value, runId }),
      (error) => setStatus((previous) => ({ servers: previous.runId === runId ? previous.servers : [], runId, error })));
  }, [active, runId]);
  return <section className="@container flex h-full flex-col gap-3 overflow-auto p-2 wrap-anywhere" aria-label="MCP servers">
    {current?.error && <p role="alert" className="text-base text-destructive">{current.error}</p>}
    {!current && <p className="text-base text-muted-foreground">Loading MCP server status...</p>}
    {current?.servers.length === 0 && <p className="text-base text-muted-foreground">No MCP servers configured for this run.</p>}
    <div className="grid gap-1 @max-[460px]:entry-list @max-[460px]:gap-0">
      {current?.servers.map((server) => {
        const { Icon, color } = stateMarks[server.state];
        return <div key={server.name}>
          <div className="grid min-h-7 grid-cols-[16px_minmax(0,1fr)_138px_64px_90px] items-center gap-x-2 gap-y-0.5 @max-[460px]:grid-cols-[16px_minmax(0,1fr)_auto]">
            <Icon aria-hidden className={color} size={14} />
            <strong>{server.name}</strong>
            <span className="text-muted-foreground @max-[460px]:col-start-2">{server.transport} {server.protocolVersion}</span>
            <span className="text-right text-muted-foreground tabular-nums">{server.toolCount} {server.toolCount === 1 ? "tool" : "tools"}</span>
            <span className={cn("text-right @max-[460px]:col-start-3 @max-[460px]:row-start-1", server.state === "failed" && "text-destructive")}>{server.state}</span>
          </div>
          {server.error && <p className="pl-6 text-destructive">{server.error}</p>}
        </div>;
      })}
    </div>
  </section>;
}

export const webPlugin: WebPlugin = {
  id: MCP_PLUGIN_ID,
  workspaceTabs: [{ id: "ragents.mcp.servers", label: "MCP servers", order: 125, readRight: "ragents.mcp.read", requiresWorkspace: true, Icon: Plug, Panel: McpServersPanel }],
};
