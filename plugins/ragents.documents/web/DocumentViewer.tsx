import { ArrowLeftIcon, ArrowUpRight, FileText, Maximize2, RefreshCw } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogContent,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  ImagePreview,
  ImagePreviewGroup,
  InteractiveItem,
  Spinner,
} from "@ragents/web/ui";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Markdown, QuasselProvider, type Message } from "@schlenkr/quassel";
import { formatBytes } from "@ragents/web/lib/format";
import { SourceCode } from "@ragents/web/SourceCode";
import { useDocumentGrants, type GrantSnapshot } from "./grants";
import { useBlobAddress, useDocumentContent, type DocumentContent as LoadedContent } from "./content";
import { baseAddressOf, documentUrlResolver, htmlWithBase, type DocumentBase } from "./links";

export type DocumentFormat = "markdown" | "text" | "html" | "image" | "video" | "binary";

const copyClass = "grid min-w-0 gap-0.5 whitespace-normal wrap-anywhere";
const titleClass = "text-base font-semibold";
const metaClass = "text-base font-normal text-muted-foreground tabular-nums";
const sourceClass = "min-w-0 p-0 whitespace-pre-wrap break-words";
const groupBadgeClass = "flex size-7 items-center justify-center rounded-lg text-base font-bold ";

export interface RunDocument {
  id: string;
  title: string;
  format: DocumentFormat;
  content?: string;
  contentUrl?: string;
  /** Where relative addresses inside the document point; without it they stay as written. */
  base?: DocumentBase;
  createdAt?: string;
  size?: number;
  version?: string;
  meta?: string;
}

export interface DocumentSection {
  id: string;
  label: string;
  kind: "store" | "results" | "chat";
  documents: RunDocument[];
}

const formatLabels: Record<DocumentFormat, string> = {
  markdown: "Markdown",
  text: "Text",
  html: "HTML",
  image: "Image",
  video: "Video",
  binary: "File",
};

const formatByExtension: Record<string, DocumentFormat> = {
  ".md": "markdown",
  ".markdown": "markdown",
  ".html": "html",
  ".htm": "html",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".gif": "image",
  ".svg": "image",
  ".webp": "image",
  ".mp4": "video",
  ".webm": "video",
  ".pdf": "binary",
  ".zip": "binary",
  ".gz": "binary",
  ".tar": "binary",
  ".xlsx": "binary",
  ".docx": "binary",
  ".bin": "binary",
};

export const formatFromName = (name: string): DocumentFormat => {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "text" : formatByExtension[name.slice(dot).toLowerCase()] ?? "text";
};

export const formatOf = (mediaType: string): DocumentFormat =>
  mediaType.includes("html")
    ? "html"
    : mediaType.includes("markdown")
      ? "markdown"
      : mediaType.startsWith("image/")
        ? "image"
        : mediaType.startsWith("video/")
          ? "video"
          : mediaType.startsWith("text/") || mediaType.includes("json") || mediaType.includes("xml")
            ? "text"
            : "binary";

const formatTime = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
};

export const documentMessagesFrom = (
  messages: readonly Message[],
  conversations: Readonly<Record<string, readonly Message[]>> = {},
): Message[] => [...new Map([...Object.values(conversations).flat(), ...messages]
  .filter((message) => message.tool?.name === "show_document")
  .map((message) => [message.tool!.id, message])).values()];

export const documentsFrom = (messages: Message[]): RunDocument[] =>
  messages.flatMap((message) => {
    const tool = message.tool;
    if (tool?.name !== "show_document") return [];
    try {
      const args = JSON.parse(tool.arguments) as { title?: unknown; content?: unknown; format?: unknown };
      if (typeof args.title !== "string" || typeof args.content !== "string") return [];
      const format = args.format === "text" || args.format === "html" ? args.format : "markdown";
      return [{ id: tool.id, title: args.title, content: args.content, format }];
    } catch {
      return [];
    }
  });

interface DocumentToolCallProps {
  active: boolean;
  document: RunDocument;
  onOpen: () => void;
  status: "error" | "ready" | "running";
}

export function DocumentToolCall({ active, document, onOpen, status }: DocumentToolCallProps) {
  const lineCount = useMemo(
    () => !document.content ? 0 : document.content.split(/\r\n|\r|\n/).length,
    [document.content],
  );
  const statusLabel = status === "error"
    ? "Error"
    : status === "running"
      ? "Opening"
      : active
        ? "Opened"
        : "Open";

  return (
    <InteractiveItem
      aria-pressed={active}
      className="group/call grid min-h-7 w-[min(100%,620px)] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 text-left whitespace-normal wrap-anywhere"
      data-status={status}
      onClick={onOpen}
      type="button"
    >
      <span className="sr-only">Document</span>
      <FileText aria-hidden className="text-primary group-data-[status=error]/call:text-destructive" size={15} />
      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="min-w-0 flex-[1_1_12rem]" aria-label={document.title}>{document.title}</span>
        <span className="text-muted-foreground">
          {document.content === undefined
            ? formatLabels[document.format]
            : `${formatLabels[document.format]}, ${lineCount.toLocaleString()} ${lineCount === 1 ? "line" : "lines"}`}
        </span>
      </span>
      <span className="flex items-center text-primary group-aria-pressed/call:text-selected-foreground group-data-[status=error]/call:text-destructive">
        <span className="sr-only">{statusLabel}</span>
        {status === "running" ? <Spinner className="size-3" /> : status === "error" ? <IconError /> : <ArrowUpRight aria-hidden size={15} />}
      </span>
    </InteractiveItem>
  );
}

type FrameGrant = { grant?: string } | { error: string } | undefined;

/** With a token an HTML document reaches its files through the grant of its root and keeps the one it opened with until its file changes, so that a renewal does not reload it. */
const useFrameGrant = (document: RunDocument, grants: GrantSnapshot | undefined, text: string | undefined): FrameGrant => {
  const base = document.base;
  const current: FrameGrant = document.format === "html" && base !== undefined && grants !== undefined ? grants.grantFor(base.runId, base.root) : {};
  const [opened, setOpened] = useState<{ key: string; grant: string }>();
  const key = `${document.id}\n${document.contentUrl ?? ""}\n${text ?? ""}`;
  const ready = current !== undefined && "grant" in current ? current.grant : undefined;
  if (ready !== undefined && opened?.key !== key) setOpened({ key, grant: ready });
  return opened?.key === key ? { grant: opened.grant } : current;
};

/** A document without a base keeps its addresses as written, also inside a run whose chat resolves them. */
const keepUrl = (url: string): string => url;

function ContentLoading() {
  return (
    <div className="flex items-center justify-center gap-3 p-8 text-sm text-muted-foreground">
      <Spinner className="size-3" />
      <span>Loading</span>
    </div>
  );
}

function ContentFailure({ failure }: { failure: string }) {
  return (
    <Empty className="min-h-30 gap-2 p-6">
      <EmptyHeader>
        <EmptyMedia><IconError /></EmptyMedia>
        <EmptyTitle>Content not readable</EmptyTitle>
        <EmptyDescription>{failure}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function HtmlDocument({ html, label }: { html: string; label: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const scroll = useRef({ left: 0, top: 0 });
  useLayoutEffect(() => () => {
    const view = frame.current?.contentWindow;
    if (view) scroll.current = { left: view.scrollX, top: view.scrollY };
  }, [html]);
  return <iframe ref={frame} className="h-full min-h-full w-full border-0 bg-white" sandbox="allow-same-origin" srcDoc={html} aria-label={label}
    onLoad={() => frame.current?.contentWindow?.scrollTo(scroll.current.left, scroll.current.top)} />;
}

function DocumentContent({ document, loaded }: { document: RunDocument; loaded: LoadedContent | undefined }) {
  const grants = useDocumentGrants();
  const base = document.base;
  const routePrefix = base?.routePrefix;
  const runId = base?.runId;
  const folder = base?.folder;
  const root = base?.root;
  const resolveUrl = useMemo(
    () => routePrefix !== undefined && runId !== undefined && folder !== undefined && root !== undefined
      ? documentUrlResolver({ routePrefix, runId, folder, root }, grants)
      : keepUrl,
    [routePrefix, runId, folder, root, grants],
  );
  const blob = loaded && "blob" in loaded ? loaded.blob : undefined;
  const file = useBlobAddress(blob, document.format === "image");
  const grant = useFrameGrant(document, grants, loaded && "text" in loaded ? loaded.text : undefined);
  if (document.format === "image" || document.format === "video" || document.format === "binary") {
    if (file.url === undefined) return file.error === undefined ? <ContentLoading /> : <ContentFailure failure={file.error} />;
    if (blob === undefined) return <ContentLoading />;
    if (document.format === "image") {
      return <>{file.error && <Alert variant="destructive">{file.error}</Alert>}<ImagePreview className="block max-w-full border border-border" fileName={document.title} src={file.url} /></>;
    }
    if (document.format === "video") return <video aria-label={document.title} className="block max-h-full max-w-full" controls src={file.url} />;
    return (
      <Empty className="min-h-30 gap-2 p-6">
        <EmptyHeader>
          <EmptyMedia><IconDocument /></EmptyMedia>
          <EmptyTitle>No preview for this format</EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Button render={<a download={document.title} href={file.url} />} size="sm" variant="outline">Download</Button>
        </EmptyContent>
      </Empty>
    );
  }
  const failure = grant && "error" in grant ? grant.error : undefined;
  if (failure !== undefined) return <ContentFailure failure={failure} />;
  if (!loaded || !("text" in loaded) || !grant || "error" in grant) return <ContentLoading />;
  if (document.format === "html") {
    // Scripts stay off; the app's origin lets the sign-in cookie reach the images the document names, a grant in the base does so without one.
    const html = base ? htmlWithBase(loaded.text, baseAddressOf(base, grant.grant)) : loaded.text;
    return <HtmlDocument html={html} label={document.title} />;
  }
  if (document.format === "text") {
    return <SourceCode className={sourceClass} content={loaded.text} path={document.title} />;
  }
  // quassel resolves an address only when its Markdown mounts, so a changed grant mounts it again.
  return <ImagePreviewGroup><QuasselProvider resolveUrl={resolveUrl}><div className="mx-auto max-w-page"><Markdown key={grants?.revision} text={loaded.text} /></div></QuasselProvider></ImagePreviewGroup>;
}

function DocumentReload({ document, pending, reload }: { document: RunDocument; pending: boolean; reload: () => void }) {
  if (document.content !== undefined || document.contentUrl === undefined) return null;
  return (
    <Button aria-label="Reload document" aria-busy={pending} onClick={reload} size="icon" variant="ghost">
      <RefreshCw className={pending ? "animate-spin" : undefined} size={15} strokeWidth={1.8} />
    </Button>
  );
}

function DocumentHead({ document }: { document: RunDocument }) {
  const meta = [
    formatLabels[document.format],
    document.size !== undefined ? formatBytes(document.size) : undefined,
    document.createdAt ? formatTime(document.createdAt) : undefined,
    document.meta,
  ].filter(Boolean);

  return (
    <>
      <strong className={titleClass} aria-label={document.title}>{document.title}</strong>
      <span className={metaClass}>{meta.join(" · ")}</span>
    </>
  );
}

interface DocumentModalProps {
  document: RunDocument;
  onClose: () => void;
}

export function DocumentModal({ document, onClose }: DocumentModalProps) {
  const { content: loaded, pending, error, reload } = useDocumentContent(document);

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        className="max-w-page"
        heading={<span className={copyClass}><DocumentHead document={document} /></span>}
        headerActions={<DocumentReload document={document} pending={pending} reload={reload} />}
        scope="run"
        size="full"
      >
        {error && <Alert variant="destructive">{error}</Alert>}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {error && loaded === undefined ? <ContentFailure failure={error} /> : <DocumentContent key={document.id} document={document} loaded={loaded} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface DocumentPanelProps {
  activeId: string | undefined;
  sections: DocumentSection[];
  truncated: boolean;
  /** Documents outside the list that a selection can still open. */
  unlisted?: ReadonlyMap<string, RunDocument>;
  onSelect: (id: string | undefined) => void;
}

export function DocumentPanel({ activeId, sections, truncated, unlisted, onSelect }: DocumentPanelProps) {
  const active = sections.flatMap((section) => section.documents).find((document) => document.id === activeId)
    ?? (activeId === undefined ? undefined : unlisted?.get(activeId));
  const { content: loaded, pending, error, reload } = useDocumentContent(active);
  const [modalOpen, setModalOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const toggle = useCallback((id: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!active) setModalOpen(false);
  }, [active]);

  if (sections.every((section) => section.documents.length === 0)) {
    return (
      <Empty className="h-full gap-2 p-6">
        <EmptyHeader>
          <EmptyMedia><IconDocument /></EmptyMedia>
          <EmptyTitle>No documents yet</EmptyTitle>
          <EmptyDescription>Files from the run's store, results, and documents shown in chat collect here.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  if (!active) {
    return (
      <div className="flex h-full flex-col gap-4 overflow-y-auto p-2 [scrollbar-width:thin]">
        {sections.filter((section) => section.documents.length > 0).map((section) => {
          const open = !collapsed.has(section.id);
          return (
            <section key={section.id}>
              <InteractiveItem
                aria-expanded={open}
                className="grid w-full grid-cols-[14px_26px_minmax(0,1fr)_auto] items-center gap-2 rounded-lg px-2 py-1 text-left"
                onClick={() => toggle(section.id)}
              >
                <span aria-hidden className={`flex text-muted-foreground transition-transform duration-150${open ? " rotate-90" : ""}`}>
                  <IconChevron />
                </span>
                {section.kind === "store" && <span aria-hidden className={`${groupBadgeClass} bg-[color-mix(in_srgb,var(--foreground)_8%,var(--background))] text-base text-foreground`}>#</span>}
                {section.kind === "results" && <span aria-hidden className={`${groupBadgeClass} bg-[color-mix(in_srgb,var(--primary)_16%,var(--background))] text-primary`}><IconResult /></span>}
                {section.kind === "chat" && <span aria-hidden className={`${groupBadgeClass} bg-[color-mix(in_srgb,var(--foreground)_9%,var(--background))] text-muted-foreground`}><IconChat /></span>}
                <span className="whitespace-normal wrap-anywhere text-base font-semibold" aria-label={section.label}>{section.label}</span>
                <Badge className="tabular-nums" variant="secondary">{section.documents.length}</Badge>
              </InteractiveItem>
              {open && (
                <div className="ml-2 border-l border-border-soft pl-2">
                  <ul className="entry-list list-none">
                    {section.documents.map((document) => (
                      <li key={document.id}>
                        <InteractiveItem
                          className="grid w-full grid-cols-[24px_minmax(0,1fr)] items-center gap-1 px-2 text-left"
                          onClick={() => onSelect(document.id)}
                        >
                          <span className="flex text-primary"><IconDocument size={18} /></span>
                          <span className={copyClass}><DocumentHead document={document} /></span>
                        </InteractiveItem>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          );
        })}
        {truncated && <p className="text-sm text-muted-foreground">The store contains more files than are shown here.</p>}
      </div>
    );
  }

  return (
    <div className="@container flex h-full min-h-0 flex-col">
      <header className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 border-b border-border-soft p-2">
        <Button aria-label="Back to overview" onClick={() => onSelect(undefined)} size="icon-sm" aria-description="Back to overview" variant="outline">
          <ArrowLeftIcon />
        </Button>
        <span className={copyClass}>
          <DocumentHead document={active} />
        </span>
        <div className="flex items-center gap-1">
          <DocumentReload document={active} pending={pending} reload={reload} />
          {active.format !== "image" && (
            <Button aria-label="Expand document" onClick={() => setModalOpen(true)} size="sm" variant="outline">
              <Maximize2 className="@[420px]:hidden" />
              <span className="@max-[420px]:hidden">Expand document</span>
            </Button>
          )}
        </div>
      </header>
      {error && <Alert variant="destructive">{error}</Alert>}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
        {error && loaded === undefined ? <ContentFailure failure={error} /> : <DocumentContent key={active.id} document={active} loaded={loaded} />}
      </div>
      {modalOpen && <DocumentModal document={active} onClose={() => setModalOpen(false)} />}
    </div>
  );
}

function IconDocument({ size = 28 }: { size?: number }) {
  return (
    <svg aria-hidden fill="none" height={size} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" viewBox="0 0 24 24" width={size}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v5h4M9 13h6M9 17h4" />
    </svg>
  );
}

function IconChevron() {
  return (
    <svg aria-hidden fill="none" height="12" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="12">
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}

function IconChat() {
  return (
    <svg aria-hidden fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="14">
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12z" />
    </svg>
  );
}

function IconResult() {
  return (
    <svg aria-hidden fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="14">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function IconError() {
  return (
    <svg aria-hidden fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="14">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6M12 17h.01" />
    </svg>
  );
}
