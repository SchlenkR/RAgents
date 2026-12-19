import assert from "node:assert/strict";
import test from "node:test";
import { installClipboardBridge } from "@ragents/ui/run-panel/clipboard.ts";

const field = (tagName: string) => ({ tagName, isConnected: true, isContentEditable: false, focused: 0, focus() { this.focused += 1; } });

const fakeWindow = (active: ReturnType<typeof field> | null) => {
  const keyListeners: Array<(event: unknown) => void> = [];
  const messageListeners: Array<(event: unknown) => void> = [];
  const posted: unknown[] = [];
  const commands: Array<{ name: string; text: string | undefined }> = [];
  const parent = { postMessage: (message: unknown) => posted.push(message) };
  const browser = {
    parent,
    focus() {},
    document: {
      activeElement: active,
      execCommand: (name: string, _show?: boolean, text?: string) => { commands.push({ name, text }); return true; },
    },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      if (type === "keydown") keyListeners.push(listener);
      if (type === "message") messageListeners.push(listener);
    },
    removeEventListener: () => undefined,
  };
  return {
    browser: browser as unknown as Window,
    posted,
    commands,
    press: (key: string, extra: Record<string, unknown> = {}) => {
      let prevented = false;
      const event = { key, metaKey: true, ctrlKey: false, altKey: false, defaultPrevented: false, preventDefault: () => { prevented = true; }, ...extra };
      for (const listener of keyListeners) listener(event);
      return prevented;
    },
    reply: (data: unknown) => { for (const listener of messageListeners) listener({ source: parent, data }); },
  };
};

test("pasting in the run panel asks the hull for the text and inserts it into the focused field", async () => {
  const input = field("TEXTAREA");
  const { browser, posted, commands, press, reply } = fakeWindow(input);
  installClipboardBridge(browser);
  assert.equal(press("v"), true);
  const request = posted[0] as { type: string; id: string };
  assert.equal(request.type, "clipboardRead");
  reply({ type: "clipboardContent", id: "foreign", text: "discarded", files: [] });
  reply({ type: "clipboardContent", id: request.id, text: "Dictated sentence.", files: [] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(commands, [{ name: "insertText", text: "Dictated sentence." }]);
  assert.equal(input.focused, 1);
});

test("paste restores the requesting document before its active input, even with an empty clipboard", async () => {
  for (const text of ["Pasted text", ""]) {
    const input = field("TEXTAREA");
    const { browser, commands, press } = fakeWindow(input);
    const focus: string[] = [];
    browser.focus = () => { focus.push("document"); };
    input.focus = () => { focus.push("input"); };
    browser.document.execCommand = (command) => {
      assert.deepEqual(focus, ["document", "input"]);
      assert.equal(command, "insertText");
      commands.push({ name: command, text });
      return true;
    };
    installClipboardBridge(browser, async () => ({ text, files: [] }));
    press("v");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(focus, ["document", "input"]);
    assert.equal(commands.length, text ? 1 : 0);
  }
});

test("copying works without an editable field, cutting and pasting need one", () => {
  const outside = fakeWindow(field("DIV"));
  installClipboardBridge(outside.browser);
  assert.equal(outside.press("c"), true);
  assert.equal(outside.press("x"), false);
  assert.equal(outside.press("v"), false);
  assert.deepEqual(outside.commands, [{ name: "copy", text: undefined }]);
  assert.deepEqual(outside.posted, []);

  const inside = fakeWindow(field("INPUT"));
  installClipboardBridge(inside.browser);
  assert.equal(inside.press("x"), true);
  assert.deepEqual(inside.commands, [{ name: "cut", text: undefined }]);
});

test("other shortcuts and keys handled elsewhere stay untouched", () => {
  const { browser, commands, posted, press } = fakeWindow(field("TEXTAREA"));
  installClipboardBridge(browser);
  assert.equal(press("v", { metaKey: false }), false);
  assert.equal(press("v", { altKey: true }), false);
  assert.equal(press("a"), false);
  assert.equal(press("v", { defaultPrevented: true }), false);
  assert.deepEqual(commands, []);
  assert.deepEqual(posted, []);
});

test("paste ignores composing shortcuts and a reply after disposal", async () => {
  const input = field("TEXTAREA");
  const { browser, posted, commands, press, reply } = fakeWindow(input);
  const dispose = installClipboardBridge(browser);
  assert.equal(press("v", { isComposing: true }), false);
  assert.equal(press("v", { keyCode: 229 }), false);
  assert.equal(press("v", { getModifierState: () => true }), false);
  assert.equal(press("V"), true);
  const request = posted[0] as { id: string };
  dispose();
  reply({ type: "clipboardContent", id: request.id, text: "Too late", files: [] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(commands, []);
});
