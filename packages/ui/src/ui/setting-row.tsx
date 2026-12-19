import type { ReactNode } from "react";

export function SettingRow({ label, description, children }: {
  label: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  return <div className="@container/setting min-w-0" data-slot="setting-row">
    <div className="grid min-w-0 gap-1 @[480px]/setting:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @[480px]/setting:items-center @[480px]/setting:gap-3">
      <div className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
        <div className="font-medium">{label}</div>
        {description != null && <div className="text-muted-foreground">{description}</div>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-1 @[480px]/setting:justify-end">{children}</div>
    </div>
  </div>;
}
