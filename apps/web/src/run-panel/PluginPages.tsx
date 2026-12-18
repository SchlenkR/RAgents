import type { ReactNode } from "react";
import { RenderBoundary } from "../RenderBoundary";
import type { PageContribution } from "../PluginRegistry";
import { Button, HeaderLabel } from "../ui";
import { headerGroupClass } from "./RunHeader";

/** One button per plugin page in the top bar, with its icon and title; the titles are the first labels the header collapses. The open page's button is highlighted. */
export function PageButtons({ active, children, onOpen, pages }: {
  active: string | undefined;
  children?: ReactNode;
  onOpen: (pageId: string) => void;
  pages: readonly Pick<PageContribution, "id" | "Icon" | "title">[];
}) {
  if (!children && pages.length === 0) return null;
  return (
    <nav aria-label="Pages" className={headerGroupClass}>
      {children}
      {pages.map(({ id, Icon, title }) => (
        <Button aria-current={id === active ? "page" : undefined} aria-label={title} key={id}
          onClick={() => { if (id !== active) onOpen(id); }} variant="ghost">
          <Icon />
          <HeaderLabel collapse="pages">{title}</HeaderLabel>
        </Button>
      ))}
    </nav>
  );
}

/** The open plugin page as plain content in the main area, which scrolls as a whole like Start. */
export function PluginPage({ onOpenRun, page }: { onOpenRun: (runId: string) => void; page: PageContribution }) {
  return (
    <main aria-label={page.title} className="relative h-full min-w-0 overflow-y-auto px-2 pb-12 [scrollbar-gutter:stable]" data-plugin-page={page.id} tabIndex={-1}>
      <div className="@container/panel w-full min-w-0 pt-2">
        <div className="mx-auto max-w-page">
          <RenderBoundary resetKeys={[page]} title={`The page ${page.title} could not be displayed`}>
            <page.Page onOpenRun={onOpenRun} />
          </RenderBoundary>
        </div>
      </div>
    </main>
  );
}
