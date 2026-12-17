import { ChatInputToolbar } from "@schlenkr/quassel";
import { createContext, useContext, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";

const NoticeArea = createContext<HTMLDivElement | null>(null);

export function ComposerToolbar(props: ComponentProps<typeof ChatInputToolbar>) {
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  return <NoticeArea value={area}>
    <div className="mb-1 empty:hidden" ref={setArea} />
    <ChatInputToolbar {...props} />
  </NoticeArea>;
}

export function ComposerNotice({ message, error = false }: { message: string; error?: boolean }) {
  const area = useContext(NoticeArea);
  const notice = <span role={error ? "alert" : "status"} aria-label={message} data-slot="composer-notice"
    className={`block type-meta whitespace-normal wrap-anywhere ${error ? "text-destructive" : "text-warning"}`}>{message}</span>;
  return area ? createPortal(notice, area) : notice;
}
