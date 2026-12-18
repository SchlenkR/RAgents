import { useState } from "react";
import { ChoiceSelect, SettingRow, Switch } from "@ragents/web/ui";

export default function ReportSettings() {
  const [format, setFormat] = useState("csv");
  return <section>
    <h2 className="type-label">Weekly reports</h2>
    <div className="entry-list">
      <SettingRow label="Format" description="Applies to new reports.">
        <ChoiceSelect label="Format" size="sm" value={format} onValueChange={setFormat}
          options={[{ value: "csv", label: "CSV" }, { value: "json", label: "JSON" }]} />
      </SettingRow>
      <SettingRow label="Include drafts">
        <Switch aria-label="Include drafts" />
      </SettingRow>
    </div>
  </section>;
}
