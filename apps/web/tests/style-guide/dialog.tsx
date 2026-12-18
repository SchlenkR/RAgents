import { useId, useState } from "react";
import { Button, Dialog, DialogContent, DialogFooter, Input, Label } from "@ragents/web/ui";

export default function RenameProject() {
  const id = useId();
  const [name, setName] = useState("demo-project");
  const [open, setOpen] = useState(true);
  if (!open) return <Button variant="outline" onClick={() => setOpen(true)}>Rename {name}</Button>;

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogContent heading="Rename project" size="small">
      <form className="@container/form grid gap-3 overflow-auto" onSubmit={(event) => {
        event.preventDefault();
        setName(String(new FormData(event.currentTarget).get("name")));
        setOpen(false);
      }}>
        <div className="form-row">
          <Label htmlFor={id}>Project name</Label>
          <Input id={id} name="name" defaultValue={name} required />
        </div>
        <DialogFooter className="flex-row flex-wrap justify-end">
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="submit">Rename</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
