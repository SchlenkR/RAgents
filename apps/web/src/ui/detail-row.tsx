import type { ReactNode } from "react";

export function DetailRow({ label, explanation, children }: { label: string; explanation?: ReactNode; children: ReactNode }) {
  return <dl className="grid min-w-0 @min-[400px]/header-dropdown:grid-cols-[6.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-0.5 py-1 text-base [overflow-wrap:anywhere] has-[>dd>div:empty]:hidden" data-slot="detail-row">
    <dt className="min-w-0 text-muted-foreground">{label}</dt>
    <dd className="min-w-0">
      <div className="min-w-0 whitespace-normal" data-slot="detail-value">{children}</div>
      {explanation && <p className="mt-0.5 text-sm text-muted-foreground">{explanation}</p>}
    </dd>
  </dl>;
}
