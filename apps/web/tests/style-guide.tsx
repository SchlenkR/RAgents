import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { highlightSource } from "@ragents/ui/highlighting.ts";
import { Scanner } from "@tailwindcss/oxide";
import { build } from "esbuild";
import React, { type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compileStylesheet, hostWebClasses } from "../../server/src/web-stylesheet";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const fixtures = join(root, "apps/web/tests/style-guide");
const names = ["dialog", "dropdown", "settings", "error", "tab"];
const chapterFile = join(root, "docs/spec/interface.md");
const recipeBlock = /^### (.+)\n\n([^\n]+)\n\n```tsx\n([\s\S]*?)^```$/gm;

async function components(): Promise<Record<string, ComponentType>> {
  const bundle = await build({
    stdin: {
      contents: names.map((name) => `export { default as ${name} } from "./${name}.tsx";`).join("\n"),
      resolveDir: fixtures,
    },
    bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic",
    external: ["react", "react-dom"], loader: { ".css": "empty" },
    plugins: [{
      name: "inline-portals",
      setup(build) {
        // Without a DOM, open panels mount in place.
        build.onLoad({ filter: /@base-ui[\\/]react[\\/](dialog|popover)[\\/].*\.m?js$/ }, ({ path }) => ({
          contents: readFileSync(path, "utf8")
            .replaceAll("store.useState('mounted')", "store.useState('open')")
            .replaceAll("store.useState('isOpenedByTrigger', thisTriggerId)", "store.useState('open')"),
        }));
        build.onLoad({ filter: /@base-ui[\\/]react[\\/].*[\\/]FloatingPortal\.m?js$/ }, ({ path }) => ({
          contents: readFileSync(path, "utf8").replace(/function FloatingPortal\([^)]+\) \{/, "$& return componentProps.children;"),
        }));
      },
    }],
  });
  const module = { exports: {} as Record<string, ComponentType> };
  runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, process, require: createRequire(import.meta.url) });
  return module.exports;
}

export function recipes(chapter = readFileSync(chapterFile, "utf8")) {
  const blocks = [...chapter.matchAll(recipeBlock)];
  if (blocks.length !== names.length) throw new Error("Expected one TSX recipe per fixture in docs/spec/interface.md");
  return names.map((name, index) => {
    const [, title, rule, snippet] = blocks[index];
    const code = readFileSync(join(fixtures, name + ".tsx"), "utf8");
    return { name, title, rule, snippet, code };
  });
}

export async function styleGuide() {
  const classes = new Scanner({ sources: [{ base: fixtures, pattern: "*.tsx", negated: false }] }).scan();
  const [views, sheet] = await Promise.all([components(), compileStylesheet(root, [...await hostWebClasses(root), ...classes], true)]);
  const css = [sheet.css, readFileSync(join(root, "packages/ui/src/highlighting.css"), "utf8"),
    readFileSync(join(fixtures, "guide.css"), "utf8")].join("\n");
  const examples = recipes();
  return "<!doctype html>" + renderToStaticMarkup(<html lang="en" data-theme="light">
    <head>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>RAgents interface</title>
      <style dangerouslySetInnerHTML={{ __html: css }} />
    </head>
    <body>
      <nav aria-label="Recipes">
        <strong>RAgents interface</strong>
        {examples.map(({ name, title }) => <a key={name} href={`#${name}`}>{title}</a>)}
      </nav>
      <main>
        {examples.map(({ name, title, rule, code }) => {
          const View = views[name];
          return <article id={name} key={name}>
            <h1>{title}</h1>
            <p>{rule}</p>
            <div className="comparison">
              <div className="samples">
                {[640, 360].map((width) => <div key={width} className="pair">
                  {["light", "dark"].map((theme) => <figure key={theme}>
                    <figcaption>{theme} / {width} px</figcaption>
                    <div className="sample" style={{ width }} data-theme={theme} data-palette="midnight" inert>
                      <View />
                    </div>
                  </figure>)}
                </div>)}
              </div>
              <pre><code dangerouslySetInnerHTML={{ __html: highlightSource(code, name + ".tsx").html }} /></pre>
            </div>
          </article>;
        })}
      </main>
    </body>
  </html>);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--sync")) {
    const chapter = readFileSync(chapterFile, "utf8");
    const examples = recipes(chapter);
    let index = 0;
    writeFileSync(chapterFile, chapter.replace(recipeBlock, (_, title, rule) =>
      "### " + title + "\n\n" + rule + "\n\n```tsx\n" + examples[index++].code + "```"));
  }
  const html = await styleGuide();
  const file = join(mkdtempSync(join(tmpdir(), "ragents-style-guide-")), "index.html");
  writeFileSync(file, html);
  console.log(file);
}
