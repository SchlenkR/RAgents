/** The browser registry inside playwright-core; its public API names only the full Chromium. */
export interface PlaywrightBundle {
  readonly registry: { readonly registry: { readonly findExecutable: (name: string) => { readonly executablePath: () => string | undefined } | undefined } };
}

/** Where `playwright-core install chromium` puts the headless shell next to the full Chromium. */
export const headlessShellPath = (bundle: PlaywrightBundle): string => {
  const found = bundle.registry.registry.findExecutable("chromium-headless-shell")?.executablePath();
  if (found === undefined) throw new Error("playwright-core offers no Chromium headless shell for this machine.");
  return found;
};
