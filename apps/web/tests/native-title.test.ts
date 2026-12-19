import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const lint = new ESLint({ cwd: root });
const messages = async (source: string, filePath = "apps/web/src/example.tsx") => (await lint.lintText(source, { filePath }))[0]!.messages
  .filter((message) => message.ruleId === "ragents-ui/controls");

test("native title attributes fail for HTML and shared controls in host and plugin views", async () => {
  for (const filePath of ["apps/web/src/example.tsx", "plugins/example/web/index.tsx"]) {
    const errors = await messages(`import { Button as Action } from "@ragents/web/ui";
import { Radio } from "@base-ui/react/radio";
import { Button as BaseButton } from "@base-ui/react";
import { XIcon } from "lucide-react";
export const view = <><span title="Full text">Text</span><Action title="Action" /><Radio.Root title="Choice" />
<BaseButton title="Action" /><XIcon title="Close" /><button {...{ title: "Hidden hint" }} />
<Action {...(true ? { title: "Hint" } : {})} /></>;`, filePath);
    assert.equal(errors.length, 7);
    assert.ok(errors.every((message) => message.severity === 2));
  }
});

test("namespaced UI controls fail while accessible SVG and semantic headings keep their titles", async () => {
  assert.equal((await messages(`import * as Ui from "@ragents/web/ui"; export const view = <Ui.Button title="Action" />;`)).length, 1);
  assert.deepEqual(await messages(`import { BrandLogo } from "./ui/brand-logo";
import { SectionHeading } from "./ui/SectionLabel";
import { RenderBoundary } from "./RenderBoundary";
document.title = "Run";
export const view = <><svg role="img"><title>Diagram</title></svg><BrandLogo title="Product" />
<SectionHeading title="Workspace" /><RenderBoundary title="The view failed"><span aria-label="Full text">Text</span></RenderBoundary></>;`), []);
});

test("Cancel stays quiet and only the library draws popup and card frames", async () => {
  const view = `import { Button as Action } from "@ragents/web/ui";
    export const view = <>
      <Action>Cancel</Action><Action variant="outline">{"Cancel"}</Action>
      <Action variant="ghost">Cancel</Action>
      <div className="rounded-lg selected:border-b-2" />
      <div className="border-b rounded-t-lg" />
      <div className="rounded-none border-b" />
      <div className="rounded-lg border border-border bg-popover" />
      <div className="bg-card rounded-md border" />
      <div className="rounded-md border border-border-soft p-2" />
      <div className="rounded-lg bg-popover shadow-md ring-1 ring-foreground/10" />
      <div className="rounded-lg border border-dashed" />
      <div className="rounded-lg border-b-0" />
    </>;`;
  for (const path of ["apps/web/src/example.tsx", "plugins/example/web/index.tsx"]) {
    assert.deepEqual((await messages(view, path)).map((error) => error.messageId), ["cancel", "cancel", "edge", "frame", "frame", "frame", "frame"]);
  }
  assert.deepEqual((await messages(view, "packages/ui/src/ui/example.tsx")).map((error) => error.messageId), ["cancel", "cancel", "edge"]);
});

test("a full-size dialog names its width limit", async () => {
  const errors = await messages(`export const view = <>
    <DialogContent size="full" /><Modal className="p-0" size="full" />
    <DialogContent className="max-w-page" size="full" /><Modal className={cn("max-w-none", extra)} size="full" /><DialogContent size="wide" />
  </>;`);
  assert.deepEqual(errors.map((error) => error.messageId), ["width", "width"]);
});

test("host and plugin views use shared controls without native titles or tooltips", async () => {
  const files = globSync(["apps/web/src/**/*.tsx", "packages/ui/src/**/*.tsx", "plugins/*/{web,client}/**/*.tsx"], { cwd: root });
  assert.ok(files.length > 100 && files.some((path) => path.startsWith("plugins")));
  for (const path of files) {
    const source = readFileSync(join(root, path), "utf8");
    assert.doesNotMatch(source, /\bTooltip\w*|\/tooltip\b|role=["']tooltip["']/, path);
    if (/\btitle\b|rounded|Cancel|size="full"/.test(source)) assert.deepEqual(await messages(source, path), [], path);
  }
});
