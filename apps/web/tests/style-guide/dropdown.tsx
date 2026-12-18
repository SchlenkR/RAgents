import { useState } from "react";
import { FolderIcon } from "lucide-react";
import { Button, HeaderDropdown, HeaderLabel, InteractiveItem } from "@ragents/web/ui";

const projects = [
  ["acme", "Check the latest build and publish the release notes."],
  ["demo-project", "Try the sample data."],
];

export default function ProjectPicker() {
  const [open, setOpen] = useState(true);
  const [name, setName] = useState("acme");
  return <HeaderDropdown label="Projects" open={open} onOpenChange={setOpen}
    trigger={<Button variant="ghost"><FolderIcon /><HeaderLabel collapse="pages">{name}</HeaderLabel></Button>}>
    <ul className="entry-list">
      {projects.map(([title, detail]) => <li key={title}>
        <InteractiveItem className="grid w-full gap-0.5 text-left"
          onClick={() => { setName(title); setOpen(false); }}>
          <span className="type-item">{title}</span>
          <span className="text-muted-foreground">{detail}</span>
        </InteractiveItem>
      </li>)}
    </ul>
  </HeaderDropdown>;
}
