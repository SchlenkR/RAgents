export const guideChapters = [
  { id: "ideas", title: "Core ideas", description: "How AI, TypeScript, and interactive interfaces work together.", sources: ["docs/spec/overview.md"], next: "guide-runtime.html", nextLabel: "Understand actors and messages" },
  { id: "runtime", title: "Actors and messages", description: "Runs, actors, messages, turns, and the journal form the shared runtime.", sources: ["docs/spec/core.md"], next: "guide-getting-started.html", nextLabel: "Get started" },
  { id: "getting-started", title: "Get started", description: "Install RAgents, start a profile, and create your first run.", sources: ["docs/operations.md", "docs/usage.md"], next: "guide-clients.html", nextLabel: "Use Web and editors" },
  { id: "clients", title: "Web and editors", description: "Use the same runs in the browser, VS Code and its Agents window, and ACP editors; automate them through the API and command-line tools.", sources: ["docs/usage.md"], next: "guide-global-apps.html", nextLabel: "Create global mini-apps" },
  {
    id: "global-apps",
    title: "Global mini-apps",
    description: "Ask an agent to build a mini-app in your global space, with its own triggers and explicit permissions, and verify it with a manual run.",
    sources: ["docs/usage.md"],
    next: "guide-distributed.html",
    nextLabel: "Distribute work across machines",
  },
  { id: "distributed", title: "Distributed work", description: "Run the host locally or remotely, keep tools beside the project, and move runs between servers.", sources: ["docs/operations.md"], next: "guide-access.html", nextLabel: "Assign tokens and permissions" },
  { id: "functions", title: "Work with TypeScript", description: "Combine functions, program deterministic workflows, and involve models where needed.", sources: ["docs/spec/typescript-platform.md"], next: "guide-programs.html", nextLabel: "Build mini-apps" },
  { id: "programs", title: "Build mini-apps", description: "Expose actor state and functions through interactive React views, start programs on times or file changes, and write programs that wait and continue.", sources: ["docs/spec/actor-programs.md"], next: "guide-plugins.html", nextLabel: "Choose a plugin form" },
  { id: "plugins", title: "Plugins and skills", description: "Choose the right plugin form, connect contracts and prompts, and verify lifecycle and UI behavior.", sources: ["docs/spec/plugins.md"], next: "guide-access.html", nextLabel: "Assign permissions" },
  { id: "access", title: "Assign permissions", description: "Distinguish user permissions, actor grants, and the capabilities given to a subagent.", sources: ["docs/spec/profiles.md"], next: "guide.html", nextLabel: "Back to the guide" },
] as const;

export const navigationGroups: { title: string; chapters: string[]; links: { href: string; title: string }[] }[] = [
  { title: "Understand", chapters: ["ideas", "runtime"], links: [] },
  { title: "Use", chapters: ["getting-started", "clients", "global-apps", "distributed"], links: [] },
  { title: "Build", chapters: ["functions", "programs", "plugins"], links: [] },
  { title: "Access", chapters: ["access"], links: [] },
];
