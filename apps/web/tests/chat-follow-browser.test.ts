import assert from "node:assert/strict";
import test from "node:test";
import { tailwindPlugin } from "./tailwind-plugin";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

test("chat following survives browser clamping, streaming and waiting while real upward input pauses", {
  skip: process.env.RAGENTS_BROWSER_TESTS !== "1", timeout: 60_000,
}, async () => {
  const scratch = "/private/tmp/ragents-chat-follow";
  await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(`${scratch}/run-`);
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{flushSync}from'react-dom';
import{ChatMessages,ChatPanel}from'@schlenkr/quassel';
import '${root}apps/web/src/ui/tailwind.css';
const root=createRoot(document.getElementById('app'));
window.fixture={mode:'grouped',composer:40,messages:Array.from({length:20},(_,i)=>({key:String(i),role:'assistant',text:('This is a longer message with several lines and concrete content. ').repeat(8)}))};
window.update=()=>flushSync(()=>root.render(<ChatPanel composer={<div style={{height:window.fixture.composer}}>Input</div>}><ChatMessages running detailMode={window.fixture.mode} messages={[...window.fixture.messages]}/></ChatPanel>));window.update();`,resolveDir:`${root}apps/web`,loader:"tsx"},bundle:true,platform:"browser",format:"iife",outfile:`${directory}/app.js`,plugins: [tailwindPlugin([`${root}apps/web/src/chat`])], logLevel:"silent"});
  await writeFile(`${directory}/index.html`,'<!doctype html><html><head><link rel="stylesheet" href="app.css"><style>#app{width:420px;height:500px;display:flex;flex-direction:column}#app>[data-chat=panel]{height:100%;width:100%}</style></head><body><div id="app"></div><script src="app.js"></script></body></html>');
  const browser = await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"});
  try {
    const page = await browser.newPage({viewport:{width:1300,height:900}});
    await page.goto(`file://${directory}/index.html`);
    const bottom = async () => {
      await page.waitForFunction(() => {const e=document.querySelector<HTMLElement>("[aria-label='Chat history']")!;return e.clientHeight>0&&e.scrollHeight-e.clientHeight-e.scrollTop<2;});
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    };
    const stream = () => page.evaluate(() => {const w=window as any;w.fixture.messages.push({key:String(w.fixture.messages.length),role:"assistant",text:"Another paragraph. ".repeat(20)});w.update();});
    await bottom();
    const clamped = await page.evaluate(() => {
      const e=document.querySelector<HTMLElement>("[aria-label='Chat history']")!;const app=document.querySelector<HTMLElement>("#app")!;const before=e.scrollTop;
      app.style.width="1200px";void e.scrollHeight;const reduced=e.scrollTop;app.style.width="420px";
      const w=window as any;w.fixture.messages.push({key:"resize",role:"assistant",text:"New message"});w.update();return {before,reduced,gap:e.scrollHeight-e.clientHeight-e.scrollTop};
    });
    assert.ok(clamped.reduced < clamped.before,"The browser actually clamped the scroll value.");
    assert.ok(clamped.gap < 2,JSON.stringify(clamped));
    await page.locator("[aria-label='Chat history']").hover();
    await page.mouse.wheel(0,-600);
    await page.waitForFunction(() => !!document.querySelector("[aria-label='Jump to end']"));
    const beforeStream = await page.locator("[aria-label='Chat history']").evaluate(e=>e.scrollTop);
    await stream();
    assert.equal(await page.locator("[aria-label='Chat history']").evaluate(e=>e.scrollTop),beforeStream,"Real upward scrolling is preserved.");
    await page.mouse.wheel(0,100000);
    await bottom();
    const waiting = page.locator("[data-chat=working]");
    assert.equal(await waiting.count(), 0, "Streaming content already shows activity.");
    for(let i=0;i<4;i++){await stream();await bottom();}
    assert.equal(await page.locator("[aria-label='Jump to end']").count(),0);
    await page.evaluate(()=>{const w=window as any;w.fixture.composer=180;w.update();});await bottom();
    await page.evaluate(()=>{const w=window as any;w.fixture.messages.push({key:"tool",role:"tool",text:"Tool running",tool:{id:"tool",name:"read",arguments:"{}"}});w.fixture.mode="off";w.update();});await bottom();
    assert.equal(await waiting.count(), 1, "A hidden tool needs a waiting status.");
    await page.evaluate(()=>{const w=window as any;w.fixture.mode="grouped";w.update();});await bottom();
    assert.equal(await waiting.count(), 0, "The active group replaces the waiting status.");
    await page.evaluate(()=>{const app=document.querySelector<HTMLElement>("#app")!;app.style.display="none";(window as any).update();});
    await stream();
    await page.evaluate(()=>{document.querySelector<HTMLElement>("#app")!.style.display="flex";});await bottom();
    await page.locator("[aria-label='Chat history']").press("PageUp");
    await page.waitForFunction(()=>!!document.querySelector("[aria-label='Jump to end']"));
    await stream();assert.equal(await page.locator("[aria-label='Jump to end']").count(),1);
    await page.evaluate(()=>{document.querySelector<HTMLElement>("#app")!.style.display="none";(window as any).update();});
    await stream();
    await page.evaluate(()=>{document.querySelector<HTMLElement>("#app")!.style.display="flex";});
    await page.waitForFunction(()=>document.querySelector<HTMLElement>("[aria-label='Chat history']")!.clientHeight>0);
    await stream();assert.equal(await page.locator("[aria-label='Jump to end']").count(),1,"The reading position is preserved across inactive tabs.");
    await page.locator("[aria-label='Chat history']").hover();await page.mouse.wheel(0,100000);await bottom();await stream();await bottom();
    await page.screenshot({path:`${directory}/following.png`});
  } finally {await browser.close();}
});
