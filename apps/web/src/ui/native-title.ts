import { useLayoutEffect } from "react";

const descriptions = new WeakMap<Element, string>();

function removeTitle(element: Element) {
  const title = element.getAttribute("title");
  if (title === null) return;
  const current = element.getAttribute("aria-description");
  if (title && (current === null || current === descriptions.get(element))) {
    element.setAttribute("aria-description", title);
    descriptions.set(element, title);
  }
  element.removeAttribute("title");
}

function removeTitles(root: Element) {
  removeTitle(root);
  root.querySelectorAll("[title]").forEach(removeTitle);
}

// Foreign controls can render into portals anywhere in the same document.
let observer: MutationObserver | undefined;
let users = 0;

export function useNoNativeTitles() {
  useLayoutEffect(() => {
    if (!observer) {
      removeTitles(document.body);
      observer = new MutationObserver((changes) => {
        for (const change of changes) {
          if (change.target instanceof Element && change.type === "attributes") removeTitle(change.target);
          for (const node of change.addedNodes) if (node instanceof Element) removeTitles(node);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["title"] });
    }
    users++;
    return () => {
      if (--users === 0) {
        observer?.disconnect();
        observer = undefined;
      }
    };
  }, []);
}
