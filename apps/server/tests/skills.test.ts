import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { StartEntryContributionRegistry } from "@ragents/engine";

import { folderSkills, pluginFolder } from "../src/plugin-support/plugin-folder.ts";
import { skillEnvDescriptors, skillOfDirectory, skillsFromDirectory, skillsFromEnvironment, type SkillStartEntry } from "../src/plugin-support/skills.ts";

import { declaredEnvironment } from "../src/plugin-support/plugin-config.ts";

const fixture = (name: string): string =>
  fileURLToPath(new URL(`./fixtures/skills/${name}/`, import.meta.url));

const cardOwners = ["ragents.reference"] as const;

const cardsOf = (owner: string): readonly SkillStartEntry[] =>
  folderSkills(pluginFolder(owner), owner).startEntries;

test("all reference skill starters are complete and publish in order", () => {
  const registry = new StartEntryContributionRegistry();
  const skillEntries = cardOwners.flatMap((owner) => {
    const cards = cardsOf(owner);
    const files = readdirSync(path.join(pluginFolder(owner), "skills"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory());
    assert.equal(cards.length, files.length);
    assert.ok(cards.length > 0);
    registry.register(owner, cards);
    return cards;
  });

  assert.equal(new Set(skillEntries.map((card) => card.id)).size, skillEntries.length);
  for (const card of skillEntries) {
    assert.match(card.id, /^ragents\.reference\.[a-z0-9-]+$/);
    assert.notEqual(card.title.trim(), "");
    assert.notEqual(card.description.trim(), "");
    assert.notEqual(card.category.trim(), "");
    assert.notEqual(card.prompt.trim(), "");
    assert.equal(typeof card.order, "number");
    assert.ok(Number.isFinite(card.order));
  }

  const ordered = registry.describe();
  assert.ok(ordered.every((card) => card.action === "skill"));
  const orders = ordered.map((card) => card.order as number);
  assert.deepEqual(orders, orders.toSorted((left, right) => left - right));
});

test("reference prompts stay short and omit API names and internal runtime terms", () => {
  const forbidden = [
    /`/,
    /\b(actorinput|actorinputs)\b/i,
    /\bsubscription(s)?\b/i,
    /\bturn(s)?\b/i,
    /\bevent(s)?\b/i,
    /\bmediator\b/i,
    /\bcapabilit/i,
    /\bartifact\b/i,
    /\brun-module\b/i,
    /\btemplate\b/i,
    /\b(agent_spawn|actor_input|actor_list|actor_stop|event_subscribe|event_unsubscribe)\b/,
    /\b(event_subscription_list|event_query|artifact_publish|artifact_read|model_list|tool_open)\b/,
    /\b(actor_program|actor_view|mini_app|script_tool|script_actor)_[a-z]+\b/,
  ];

  for (const card of cardOwners.flatMap((owner) => cardsOf(owner)).filter((entry) => /^ragents\.reference\.\d/.test(entry.id))) {
    const prompt = card.prompt;
    for (const pattern of forbidden) {
      assert.doesNotMatch(prompt, pattern, `${card.id}: the prompt reveals ${pattern}`);
    }
    assert.ok(prompt.length <= 460, `${card.id}: the prompt is too long`);
    assert.match(prompt, /^I would like /);
  }
});

test("a skill starter without frontmatter is rejected", () => {
  assert.throws(
    () => skillsFromDirectory(fixture("no-frontmatter"), "test.file"),
    /the --- header with name and description is missing/,
  );
});

test("an unknown skill frontmatter field is rejected", () => {
  assert.throws(
    () => skillsFromDirectory(fixture("unknown-field"), "test.file"),
    /unknown header lines unknown/,
  );
});

test("the former text frontmatter field is rejected", () => {
  assert.throws(
    () => skillsFromDirectory(fixture("legacy-text-field"), "test.file"),
    /unknown header lines text/,
  );
});

test("a skill starter keeps the complete markdown body without section markers", () => {
  const [card] = skillsFromDirectory(fixture("markdown-body"), "test.file").startEntries;
  assert.equal(
    card?.prompt,
    "I would like a summary.\n\n## Content\n\nDescribe the result.\n\n### Format\n\nUse a short list.",
  );
});

test("a skill starter with an empty body is rejected", () => {
  assert.throws(
    () => skillsFromDirectory(fixture("empty-body"), "test.file"),
    /skill instructions are empty/,
  );
});

test("the contribution registry rejects the former prompts field", () => {
  const registry = new StartEntryContributionRegistry();
  const legacy = {
    id: "test.legacy",
    action: "skill" as const,
    skill: "test-skill",
    category: "Examples",
    title: "Test",
    description: "Description",
    prompts: { technical: "Technical", free: "Free" },
  };

  assert.throws(
    () => registry.register("test", [legacy as never]),
    /unknown fields: prompts/,
  );
});

test("the contribution registry rejects missing, empty and non-text prompts", () => {
  const registry = new StartEntryContributionRegistry();
  const valid = {
    id: "test.valid",
    action: "skill" as const,
    skill: "test-skill",
    category: "Examples",
    title: "Test",
    description: "Description",
    prompt: "Free",
  };

  for (const prompt of [undefined, "", "  ", 42]) {
    assert.throws(
      () => registry.register("test", [{ ...valid, prompt } as never]),
      /no valid prompt/,
    );
  }
});

test("the contribution registry rejects invalid card identity and layout values", () => {
  const registry = new StartEntryContributionRegistry();
  const valid = {
    id: "test.valid",
    action: "skill" as const,
    skill: "test-skill",
    category: "Examples",
    title: "Test",
    description: "Description",
    prompt: "Free",
  };

  assert.throws(
    () => registry.register("test", [{ ...valid, id: "" }]),
    /no valid id/,
  );
  assert.throws(
    () => registry.register("test", [{ ...valid, wide: true } as never]),
    /unknown fields: wide/,
  );
});

test("a directory without markdown skill starters is rejected", () => {
  assert.throws(
    () => skillsFromDirectory(fixture("without-markdown"), "test.file"),
    /the --- header/,
  );
});

for (const name of ["missing-category", "empty-category"]) {
  test(`a skill starter with ${name} is rejected`, () => {
    assert.throws(() => skillsFromDirectory(fixture(name), "test.file"), /category is missing/);
  });
}


test("runtime skills remain off the start page and explicit prompts retain YAML text", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-skills-"));
  try {
    const runtime = path.join(directory, "runtime");
    const starter = path.join(directory, "starter");
    mkdirSync(runtime);
    mkdirSync(starter);
    writeFileSync(path.join(runtime, "SKILL.md"), "---\nname: runtime\ndescription: Work instruction\nmetadata:\n  author: Test\n---\nDo the work.\n");
    writeFileSync(path.join(starter, "SKILL.md"), "---\nname: starter\ndescription: Work instruction\nstart: true\ntitle: Start\ncategory: Work\nprompt: |\n  My own task.\n  With another line.\nguide: test.guide\ndisable-model-invocation: true\n---\nReusable instruction.\n");
    const catalog = skillsFromDirectory(directory, "test");
    assert.deepEqual(catalog.paths, [runtime, starter]);
    assert.equal(catalog.startEntries.length, 1);
    assert.equal(catalog.startEntries[0]?.skill, "starter");
    assert.equal(catalog.startEntries[0]?.prompt, "My own task.\nWith another line.\n");
    assert.equal(catalog.startEntries[0]?.guide, "test.guide");
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("a skill reaches the tools as @skills/<name>, whatever machine the run works on, and the host keeps its own path", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "ragents-skill-location-"));
  try {
    const folder = path.join(directory, "notes");
    mkdirSync(folder);
    writeFileSync(path.join(folder, "SKILL.md"), "---\nname: notes\ndescription: Order notes\n---\nRead template.md.\n");
    const skill = skillOfDirectory(folder);
    assert.equal(skill.location, "@skills/notes/SKILL.md");
    assert.equal(skill.filePath, path.join(folder, "SKILL.md"));
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("external skills register runtime paths and templates from the same directory", () => {
  const environment = { ...declaredEnvironment("test.skills", skillEnvDescriptors), optional: () => fixture("markdown-body") };
  assert.deepEqual(skillsFromEnvironment(environment, "external"), skillsFromDirectory(fixture("markdown-body"), "external"));
  assert.deepEqual(skillsFromEnvironment({ ...declaredEnvironment("test.skills", skillEnvDescriptors), optional: () => undefined }, "external"), { paths: [], startEntries: [] });
});

test("a linked skill folder counts as a skill folder, a linked file does not", () => {
  const root = mkdtempSync(path.join(tmpdir(), "skills-link-"));
  const source = path.join(root, "source", "demo-skill");
  mkdirSync(source, { recursive: true });
  writeFileSync(path.join(source, "SKILL.md"), "---\nname: demo-skill\ndescription: A linked demo skill.\n---\n\nDo the demo.\n");
  const skills = path.join(root, "skills");
  mkdirSync(skills);
  symlinkSync(source, path.join(skills, "demo-skill"));
  assert.deepEqual(skillsFromDirectory(skills, "demo").paths, [path.join(skills, "demo-skill")]);
  symlinkSync(path.join(source, "SKILL.md"), path.join(skills, "stray.md"));
  assert.throws(() => skillsFromDirectory(skills, "demo"), /contains files instead of skill folders: stray.md/);
  rmSync(root, { recursive: true, force: true });
});
