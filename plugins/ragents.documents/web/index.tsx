import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ToolInfo } from "@schlenkr/quassel/events";
import {
  DocumentPanel,
  DocumentToolCall,
  documentMessagesFrom,
  documentsFrom as documentsFromMessages,
  formatFromName,
  formatOf,
  type RunDocument as Document,
  type DocumentSection,
} from "./DocumentViewer";
import { rpc } from "@ragents/web/rpc";
import { fetchRunFiles } from "./api";
import { documentGrants, useRunGrantsSettled } from "./grants";
import { documentLibrary, type DocumentLibrary } from "./library";
import { documentBaseOf, documentUrlResolver } from "./links";
import { DOCUMENTS_ALIAS, contentPathOf, documentsContracts, type RunFileEntry, type RunFilesListing } from "../contract";
import { actorAddress, runArtifactContentUrl, runViewFrom, type RunView } from "@ragents/web/run-view";
import { accessTokenInstalled } from "@ragents/web/access-token";
import { Alert, Badge } from "@ragents/web/ui";
import {
  pluginRoutePrefixFrom,
  type RunUrlResolver,
  type SessionContext,
  type SessionProviderProps,
  type ToolPresenterContext,
  type WebPlugin,
  type WebPluginDescriptor,
  type WorkspaceTabContext,
} from "@ragents/web/PluginRegistry";

export const DOCUMENTS_PLUGIN_ID = "ragents.documents";
export const DOCUMENTS_TAB_ID = "ragents.documents.library";

/** A shown file, named like read names it; a call of a former contract without file_path shows nothing. */
type ShownFile = { title: string; path: string; format?: string };

const shownFileFrom = (tool: ToolInfo): ShownFile | undefined => {
  if (tool.name !== "show_document") return undefined;
  try {
    const args = JSON.parse(tool.arguments) as { title?: unknown; file_path?: unknown; content?: unknown; format?: unknown };
    if (typeof args.title !== "string" || typeof args.content === "string") return undefined;
    const format = typeof args.format === "string" ? { format: args.format } : {};
    return typeof args.file_path === "string" ? { title: args.title, path: args.file_path, ...format } : undefined;
  } catch {
    return undefined;
  }
};

const pathDocumentFrom = (tool: ToolInfo, routePrefix: string, runId: string): Document | undefined => {
  const shown = shownFileFrom(tool);
  if (!shown) return undefined;
  const format = shown.format === "markdown" || shown.format === "text" || shown.format === "html"
    ? shown.format
    : formatFromName(shown.path);
  return {
    id: tool.id,
    title: shown.title,
    format,
    contentUrl: contentPathOf(routePrefix, runId, shown.path),
    base: documentBaseOf(routePrefix, runId, shown.path),
  };
};

/** Text the model wrote has no folder of its own; its relative addresses resolve against the run's root. */
const contentDocumentsFrom = (messages: SessionContext["messages"], routePrefix: string, runId: string): Document[] =>
  documentsFromMessages(messages).map((document) => ({ ...document, base: documentBaseOf(routePrefix, runId) }));

const chatDocumentFrom = (tool: ToolInfo, routePrefix: string, runId: string): Document | undefined =>
  contentDocumentsFrom([{
    key: tool.id,
    role: "tool",
    text: tool.name,
    tool,
  }], routePrefix, runId)[0] ?? pathDocumentFrom(tool, routePrefix, runId);

interface RunFilesState {
  listing: RunFilesListing | undefined;
  error: string | undefined;
}

const RunFilesContext = createContext<RunFilesState | undefined>(undefined);

const useRunFilesContext = (): RunFilesState => {
  const state = useContext(RunFilesContext);
  if (!state) throw new Error("Documents plugin is not active");
  return state;
};

const useRunFiles = (session: SessionContext): RunFilesState => {
  const [listing, setListing] = useState<RunFilesListing>();
  const [error, setError] = useState<string>();
  const [watchError, setWatchError] = useState<string>();
  const runId = session.session.id;

  useEffect(() => {
    let alive = true;
    let loading = false;
    let queued = false;
    const controller = new AbortController();
    const load = () => {
      if (loading) { queued = true; return; }
      loading = true;
      void fetchRunFiles(runId, controller.signal)
        .then((value) => {
          if (!alive) return;
          setListing(value);
          setError(undefined);
        })
        .catch((cause: unknown) => alive && setError(cause instanceof Error ? cause.message : String(cause)))
        .finally(() => {
          loading = false;
          if (alive && queued) {
            queued = false;
            loadVisible();
          }
        });
    };
    const loadVisible = () => { if (document.visibilityState !== "hidden") load(); };
    loadVisible();
    document.addEventListener("visibilitychange", loadVisible);
    const unsubscribe = rpc.subscribe(documentsContracts.changed, { runId }, (message) => {
      if ("error" in message) setWatchError(message.error);
      else {
        setWatchError(undefined);
        loadVisible();
      }
    }, setWatchError);
    const connected = rpc.onConnected(loadVisible);
    return () => {
      alive = false;
      controller.abort();
      unsubscribe();
      connected();
      document.removeEventListener("visibilitychange", loadVisible);
    };
  }, [runId]);

  return useMemo(() => ({ listing, error: watchError ?? error }), [listing, error, watchError]);
};

function DocumentsSessionProvider({ children, session }: SessionProviderProps) {
  const state = useRunFiles(session);
  const settled = useRunGrantsSettled(session.session.id);
  return <RunFilesContext.Provider value={state}>{settled ? children : null}</RunFilesContext.Provider>;
}

const resultsFrom = (runId: string, view: RunView | undefined): { current: Document[]; superseded: Document[] } => {
  if (!view) return { current: [], superseded: [] };
  const handles = new Map(view.actors.map((actor) => [actor.id, actorAddress(actor)]));
  const replaced = new Set(view.artifacts.map((artifact) => artifact.previousVersionId));
  const documents = view.artifacts.map((artifact): Document => {
    const handle = handles.get(artifact.createdBy);
    return {
      id: artifact.id,
      title: artifact.title,
      format: formatOf(artifact.mediaType),
      contentUrl: runArtifactContentUrl(runId, artifact.id),
      createdAt: artifact.createdAt,
      size: artifact.size,
      ...(handle ? { meta: `@${handle}` } : {}),
    };
  });
  return {
    current: documents.filter((document) => !replaced.has(document.id)),
    superseded: documents.filter((document) => replaced.has(document.id)),
  };
};

export const libraryFrom = (
  routePrefix: string,
  session: Pick<SessionContext, "messages" | "actorConversations" | "runView" | "session">,
  listing: RunFilesListing | undefined,
): DocumentLibrary & { truncated: boolean } => {
  const runId = session.session.id;
  const results = resultsFrom(runId, runViewFrom(session.runView));
  const fileDocument = (directory: string | undefined, entry: RunFileEntry): Document => {
    const relative = directory ? `${directory}/${entry.path}` : entry.path;
    const reference = `${DOCUMENTS_ALIAS}/${relative}`;
    return {
      id: `file:${relative}`,
      title: entry.path,
      format: formatFromName(entry.path),
      contentUrl: contentPathOf(routePrefix, runId, reference),
      version: `${entry.modifiedAt}:${entry.size}`,
      base: documentBaseOf(routePrefix, runId, reference),
      createdAt: entry.modifiedAt,
      size: entry.size,
    };
  };

  const shown = documentMessagesFrom(session.messages, session.actorConversations).flatMap(({ tool }) => {
    const document = tool && chatDocumentFrom(tool, routePrefix, runId);
    return document ? [{ document, failed: tool.isError === true }] : [];
  });

  const sections: DocumentSection[] = [
    ...(listing?.groups ?? []).map((group) => ({
      id: `store/${group.directory}`,
      label: group.directory,
      kind: "store" as const,
      documents: group.files.map((entry) => fileDocument(group.directory, entry)),
    })),
    ...(listing && listing.loose.length > 0
      ? [{
          id: "store",
          label: "Store",
          kind: "store" as const,
          documents: listing.loose.map((entry) => fileDocument(undefined, entry)),
        }]
      : []),
    { id: "results", label: "Results", kind: "results", documents: results.current },
    { id: "chat", label: "Shown in chat", kind: "chat", documents: shown.filter(({ failed }) => !failed).map(({ document }) => document) },
  ];
  const withheld = [...results.superseded, ...shown.filter(({ failed }) => failed).map(({ document }) => document)];
  return { ...documentLibrary(sections, withheld), truncated: listing?.truncated ?? false };
};

const contribution = (routePrefix: string) => {
  function DocumentsPanelContribution({ navigation, selection, session }: WorkspaceTabContext) {
    const { listing, error } = useRunFilesContext();
    const { sections, truncated, unlisted } = useMemo(
      () => libraryFrom(routePrefix, session, listing),
      // eslint-disable-next-line react-hooks/exhaustive-deps -- session is rebuilt per render; only these parts matter
      [session.messages, session.actorConversations, session.runView, session.session.id, listing],
    );
    return (
      <>
        {error && (
          <Alert className="shrink-0 rounded-none border-x-0 border-t-0 border-b-border-soft bg-destructive/8 px-3 py-2 text-sm" variant="destructive">
            {error}
          </Alert>
        )}
        <DocumentPanel
          activeId={typeof selection === "string" ? selection : undefined}
          sections={sections}
          truncated={truncated}
          unlisted={unlisted}
          onSelect={(id) => navigation.openTab(DOCUMENTS_TAB_ID, id ?? null)}
        />
      </>
    );
  }

  function DocumentsBadge({ session }: WorkspaceTabContext) {
    const { listing } = useRunFilesContext();
    const { sections } = useMemo(
      () => libraryFrom(routePrefix, session, listing),
      // eslint-disable-next-line react-hooks/exhaustive-deps -- session is rebuilt per render; only these parts matter
      [session.messages, session.actorConversations, session.runView, session.session.id, listing],
    );
    const count = sections.reduce((sum, section) => sum + section.documents.length, 0);
    return count > 0 ? <Badge className="tabular-nums" variant="secondary">{count}</Badge> : null;
  }

  return { DocumentsPanelContribution, DocumentsBadge };
};

function DocumentInline({ navigation, session, tool, routePrefix }: ToolPresenterContext & { routePrefix: string }) {
  const document = chatDocumentFrom(tool, routePrefix, session.session.id);
  if (!document) return null;
  const status = tool.isError ? "error" : tool.result === undefined ? "running" : "ready";
  return (
    <DocumentToolCall
      active={navigation.activeTabId === DOCUMENTS_TAB_ID && navigation.selectionFor(DOCUMENTS_TAB_ID) === document.id}
      document={document}
      onOpen={() => navigation.openTab(DOCUMENTS_TAB_ID, document.id)}
      status={status}
    />
  );
}

function IconDocument() {
  return (
    <svg aria-hidden fill="none" height="15" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" viewBox="0 0 24 24" width="15">
      <path d="M6 3h8l4 4v14H6zM14 3v5h4M9 13h6M9 17h4" />
    </svg>
  );
}

/** The chat resolves against the run's root; with a token an address takes the current grant of its root when its message first renders. */
const runUrlResolver = (routePrefix: string): RunUrlResolver => (runId, url) =>
  documentUrlResolver(documentBaseOf(routePrefix, runId), accessTokenInstalled() ? documentGrants.current() : undefined)(url);

const configuredPlugin = (descriptor: WebPluginDescriptor, routePrefix: string): WebPlugin => {
  const { DocumentsPanelContribution, DocumentsBadge } = contribution(routePrefix);
  return {
    ...descriptor,
    needsRunView: true,
    resolveRunUrl: runUrlResolver(routePrefix),
    SessionProvider: DocumentsSessionProvider,
    workspaceTabs: [{
      id: DOCUMENTS_TAB_ID,
      label: "Documents",
      order: 200,
      Icon: IconDocument,
      Panel: DocumentsPanelContribution,
      Badge: DocumentsBadge,
    }],
    toolPresenters: [{
      toolName: "show_document",
      Inline: (props) => <DocumentInline {...props} routePrefix={routePrefix} />,
      reveal: (tool, session) => chatDocumentFrom(tool, routePrefix, session.session.id)
        ? { tabId: DOCUMENTS_TAB_ID, selection: tool.id }
        : undefined,
    }],
    entityPresenters: [{
      reveal: (entity) => entity.type === "artifact"
        ? { tabId: DOCUMENTS_TAB_ID, selection: entity.id }
        : undefined,
    }],
  };
};

const descriptor: WebPluginDescriptor = { id: DOCUMENTS_PLUGIN_ID };

export const webPlugin: WebPlugin = {
  ...descriptor,
  activate: (config) => configuredPlugin(descriptor, pluginRoutePrefixFrom(descriptor.id, config)),
};
