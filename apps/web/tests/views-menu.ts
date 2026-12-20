import type { Page } from "playwright-core";

export const viewsButton = (page: Page) => page.getByRole("button", { name: "Views", exact: true });

const openMenu = async (page: Page) => {
  await viewsButton(page).click();
  const menu = page.getByRole("menu");
  await menu.waitFor();
  return menu;
};

export const pickView = async (page: Page, name: string) => {
  const menu = await openMenu(page);
  await menu.getByRole("menuitemcheckbox").filter({ hasText: name }).click();
  await menu.waitFor({ state: "hidden" });
};

export const moveViewToHeader = async (page: Page, name: string) => {
  const menu = await openMenu(page);
  await menu.getByRole("menuitem", { name: `Move ${name} to header`, exact: true }).click();
  await menu.waitFor({ state: "hidden" });
};

/** The views in the menu with their text, badge included, and whether each is open. */
export const menuViews = async (page: Page): Promise<(readonly [string, boolean])[]> => {
  const menu = await openMenu(page);
  const views = await menu.getByRole("menuitemcheckbox").evaluateAll((items) => items.map((item) => [item.textContent ?? "", item.getAttribute("aria-checked") === "true"] as const));
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  return views;
};
