import { useState } from "react";
import { FileIcon } from "lucide-react";
import { Button } from "@ragents/web/ui";

export default function Files() {
  const [files, setFiles] = useState(["report.csv", "notes.txt"]);
  return <ul aria-label="Files to import" className="entry-list">
    {files.map((file) => <li key={file} className="flex items-start gap-2">
      <FileIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="grid min-w-0 justify-items-start gap-1">
        <strong className="type-item">{file}</strong>
        {!file.endsWith(".csv") && <>
          <p role="alert" className="text-destructive">Only CSV files can be imported.</p>
          <Button size="sm" variant="outline"
            onClick={() => setFiles(files.filter((item) => item !== file))}>Remove from list</Button>
        </>}
      </div>
    </li>)}
  </ul>;
}
