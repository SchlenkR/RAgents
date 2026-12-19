import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DiffCode } from "@ragents/ui/DiffCode.tsx";

test("a multi-file diff associates counts and accessible status with each path", () => {
  const content = `diff --git a/src/cart.ts b/src/cart.ts
--- a/src/cart.ts
+++ b/src/cart.ts
@@ -1 +1,2 @@
-const a = 1;
+const a = 2;
+const b = 4;
diff --git a/src/old.ts b/src/new.ts
similarity index 100%
rename from src/old.ts
rename to src/new.ts
`;
  const html = renderToStaticMarkup(createElement(DiffCode, { content }));
  const [changed, renamed] = html.split("</section>");
  assert.match(changed, /aria-label="Modified".*>src\/cart\.ts<.*>\+2<.*>-1</);
  assert.match(renamed, /aria-label="Renamed".*>src\/old\.ts<.*>renamed to<.*>src\/new\.ts</);
  assert.match(renamed, /Renamed without content changes/);
  assert.doesNotMatch(html, /\stitle=/);
});
