import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { hostApi } from "../../server/src/host-api";
import { recipes, styleGuide } from "./style-guide.tsx";

const web = fileURLToPath(new URL("../", import.meta.url));
const fixtures = join(web, "tests/style-guide");

test("the interface chapter quotes every fixture verbatim and the recipes compile for plugins", () => {
  const files = readdirSync(fixtures).filter((file) => file.endsWith(".tsx"));
  assert.deepEqual(recipes().map(({ name }) => name + ".tsx").sort(), files.sort());
  for (const { name, code, snippet } of recipes()) assert.equal(snippet, code, name);

  const config = ts.getParsedCommandLineOfConfigFile(join(web, "tsconfig.plugin.json"), {}, {
    ...ts.sys, onUnRecoverableConfigFileDiagnostic: (error) => assert.fail(String(error.messageText)),
  });
  assert.ok(config);
  const program = ts.createProgram(files.map((file) => join(fixtures, file)), config.options);
  const controls = hostApi.web["@ragents/web/ui"];
  for (const file of files) {
    const source = program.getSourceFile(join(fixtures, file))!;
    const errors = ts.getPreEmitDiagnostics(program, source);
    assert.deepEqual(errors.map((error) => ts.flattenDiagnosticMessageText(error.messageText, "\n")), [], file);
    for (const item of source.statements) {
      if (!ts.isImportDeclaration(item) || !ts.isStringLiteral(item.moduleSpecifier)
        || item.moduleSpecifier.text !== "@ragents/web/ui" || item.importClause?.isTypeOnly) continue;
      const imports = item.importClause?.namedBindings;
      assert.ok(imports && ts.isNamedImports(imports));
      for (const entry of imports.elements) {
        if (entry.isTypeOnly) continue;
        const name = (entry.propertyName ?? entry.name).text;
        assert.ok(controls.includes(name), `${file}: ${name} is missing from the web host API`);
      }
    }
  }
});

test("the standalone page renders open panels and all five recipes at both widths in both themes", async () => {
  const html = await styleGuide();
  assert.doesNotMatch(html, /<(?:script|link)\b|\ssrc=|@import|\burl\(|\stitle=/);
  const markers = {
    dialog: 'data-slot="dialog-content"', dropdown: 'data-slot="header-dropdown"',
    settings: 'data-slot="switch"', error: 'role="alert"', tab: 'aria-label="Checks"',
  };
  for (const [name, marker] of Object.entries(markers)) {
    const article = html.split(`<article id="${name}">`)[1]!.split("</article>")[0]!;
    assert.match(article, /<pre><code>/);
    for (const width of [640, 360]) for (const theme of ["light", "dark"]) {
      const sample = article.split(`style="width:${width}px" data-theme="${theme}"`)[1]?.split("</figure>")[0];
      assert.ok(sample?.includes(marker), `${name} ${width} ${theme}`);
      if (name === "dropdown") assert.ok(sample.includes('aria-expanded="true"'));
    }
  }
});
