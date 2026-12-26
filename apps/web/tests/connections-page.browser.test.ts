import assert from "node:assert/strict";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {mkdir,mkdtemp,rm,writeFile} from "node:fs/promises";
import {tailwindPlugin} from "./tailwind-plugin";
import {fileURLToPath} from "node:url";
import {build} from "esbuild";
import {chromium} from "playwright-core";
import type {Page} from "playwright-core";

const shots=`${join(tmpdir(),"ragents-browser-shots")}/`;
const suggestions=["/Users/example/repos/RAgents/ragents.config.core.ts","/Users/example/repos/RAgents/ragents.config.developer.ts"];
const server=(name:string,state:unknown,extra:Record<string,unknown>={})=>({name,kind:"server",address:"http://localhost:4715",state,runs:[],entries:[],canCreate:true,...extra});
const core={name:"core",kind:"profile",address:"/Users/example/repos/RAgents/ragents.config.core.ts",state:{kind:"starting"},runs:[],entries:[],canCreate:false};
const patch=(page:Page,values:Record<string,unknown>)=>page.evaluate((next)=>(window as any).fixture.setState((current:any)=>({...current,...next})),values);
const sent=(page:Page)=>page.evaluate(()=>(window as any).fixture.sent.at(-1));

test("the Servers page creates in the dialog, keeps input on an error, edits, signs in and removes after a confirmation in the dialog",{skip:process.env.RAGENTS_BROWSER_TESTS!=="1",timeout:120_000},async(context)=>{
  const scratch="/private/tmp/ragents-connections-page";await mkdir(scratch,{recursive:true});const directory=await mkdtemp(`${scratch}/page-`);const root=fileURLToPath(new URL("../../../",import.meta.url));
  await build({stdin:{contents:`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{PanelPage}from'${root}apps/web/src/panel/PanelPage.tsx';import'${root}apps/web/src/ui/tailwind.css';
function App(){const[state,setState]=useState(window.fixture.initial);window.fixture={...window.fixture,setState};window.fixture.sent??=[];return <PanelPage state={state} send={action=>window.fixture.sent.push(action)}/>};createRoot(document.getElementById('root')).render(<App/>);`,resolveDir:`${root}apps/web`,loader:"tsx"},jsx:"automatic",bundle:true,platform:"browser",format:"iife",outfile:`${directory}/app.js`,plugins:[tailwindPlugin([])],logLevel:"silent"});
  const initial={theme:"dark",page:"connections",connections:[],profileSuggestions:suggestions};
  await writeFile(`${directory}/index.html`,`<!doctype html><html data-theme="dark"><head><meta charset="utf-8"><link rel="stylesheet" href="app.css"><script>window.fixture={initial:${JSON.stringify(initial)}}</script></head><body><div id="root"></div><script src="app.js"></script></body></html>`);
  const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE_PATH??"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"});
  try{
    const browserContext=await browser.newContext({viewport:{width:420,height:1000}});const page=await browserContext.newPage();await page.goto(`file://${directory}/index.html`);
    const dialog=page.getByRole('dialog');
    const closed=()=>page.waitForSelector('[role=dialog]',{state:'detached'});
    await page.getByRole('heading',{name:'Servers'}).waitFor();
    assert.equal(await page.getByText('No server yet.').count(),1);
    assert.equal(await page.getByRole('button',{name:'Back to home'}).count(),1);

    // Creating goes through the dialog, not through a form on the page.
    await page.getByRole('button',{name:'New server'}).click();
    await dialog.waitFor();
    await page.locator('#connection-url').fill('localhost:4715');
    await page.locator('#connection-name').fill('workshop');
    await page.screenshot({path:`${shots}servers-new-420.png`,fullPage:true});
    await page.getByRole('button',{name:'Create'}).click();
    assert.deepEqual(await sent(page),{action:'addServer',name:'workshop',url:'localhost:4715'});

    // A rejected entry stays in the dialog with its input, the reason is shown below the fields.
    await patch(page,{problem:'url: ragents.serverUrl must start with http:// or https://, not localhost:'});
    await dialog.getByRole('alert').waitFor();
    assert.equal(await page.locator('#connection-url').inputValue(),'localhost:4715','the rejected input stays');
    assert.equal(await page.locator('#connection-name').inputValue(),'workshop');
    await page.locator('#connection-url').fill('http://localhost:4715');
    await page.getByRole('button',{name:'Create'}).click();
    await patch(page,{problem:undefined,connections:[server('workshop',{kind:'connected'},{user:'alex',savedLogin:true})]});
    await closed();
    assert.equal(await page.getByText('http://localhost:4715').count(),1);

    // Cancel closes the dialog without sending anything.
    const before=await page.evaluate(()=>(window as any).fixture.sent.length);
    await page.getByRole('button',{name:'New server'}).click();
    await dialog.waitFor();
    await page.getByRole('button',{name:'Cancel'}).click();
    await closed();
    assert.equal(await page.evaluate(()=>(window as any).fixture.sent.length),before);

    // A local profile comes from the suggestions in the host folder; the name comes from the file name.
    await page.getByRole('button',{name:'New server'}).click();
    await page.getByRole('button',{name:'Local profile'}).click();
    await page.getByRole('button',{name:/ragents\.config\.core\.ts$/}).click();
    assert.equal(await page.locator('#connection-name').inputValue(),'core','the chosen file names the profile');
    await page.getByRole('button',{name:'Create'}).click();
    assert.deepEqual(await sent(page),{action:'addProfile',name:'core',profileFile:'/Users/example/repos/RAgents/ragents.config.core.ts'});
    await patch(page,{connections:[server('workshop',{kind:'connected'},{user:'alex',savedLogin:true}),core]});
    await closed();

    // The VS Code file dialog carries its path back into the same dialog.
    await page.getByRole('button',{name:'New server'}).click();
    await patch(page,{pickedProfileFile:'/elsewhere/ragents.config.probe.ts'});
    await page.waitForFunction(()=>(document.getElementById('connection-profile-file') as HTMLInputElement|null)?.value==='/elsewhere/ragents.config.probe.ts');
    assert.equal(await page.locator('#connection-name').inputValue(),'probe');
    await page.getByRole('button',{name:'Cancel'}).click();
    await closed();
    await patch(page,{pickedProfileFile:undefined});

    // The extension starts a local profile itself; there is no Start button and no Stop button.
    assert.equal(await page.getByRole('button',{name:'Start',exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Stop',exact:true}).count(),0);
    assert.equal(await page.locator('[aria-label="starting"]').count(),1);
    await page.screenshot({path:`${shots}servers-420.png`,fullPage:true});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);

    // Edit sends update so that the saved credentials survive a rename.
    await page.getByRole('button',{name:'Edit'}).first().click();
    await dialog.waitFor();
    assert.equal(await page.locator('#connection-url').inputValue(),'http://localhost:4715');
    await page.locator('#connection-name').fill('workshop-new');
    await page.getByRole('button',{name:'Save'}).click();
    assert.deepEqual(await sent(page),{action:'updateServer',name:'workshop',newName:'workshop-new',url:'http://localhost:4715'});
    await patch(page,{connections:[server('workshop-new',{kind:'login-required',mode:'password'},{loginUser:'alex',savedLogin:true}),core]});
    await closed();

    // Sign-in is the same dialog as on the Start page.
    await page.getByRole('button',{name:'Sign in'}).click();
    await dialog.getByRole('heading',{name:'Sign in to workshop-new'}).waitFor();
    await page.screenshot({path:`${shots}servers-sign-in-420.png`,fullPage:true});
    await page.getByLabel('Password').fill('secret');
    await dialog.getByRole('button',{name:'Sign in'}).click();
    assert.deepEqual(await sent(page),{action:'login',name:'workshop-new',user:'alex',password:'secret'});
    await patch(page,{connections:[server('workshop-new',{kind:'connected'},{user:'alex',savedLogin:true}),core]});
    await closed();

    // Remove asks for confirmation in the dialog, not in the row.
    await page.getByRole('button',{name:'Remove core'}).click();
    await dialog.getByRole('heading',{name:'Remove core?'}).waitFor();
    await page.screenshot({path:`${shots}servers-remove-420.png`,fullPage:true});
    await dialog.getByRole('button',{name:'Cancel'}).click();
    await closed();
    await page.getByRole('button',{name:'Remove core'}).click();
    await dialog.getByRole('button',{name:'Remove',exact:true}).click();
    assert.deepEqual(await sent(page),{action:'remove',name:'core'});
    await closed();

    // If a value from ragents.hostEnvironment is missing, the page names it and sends it to the command.
    await patch(page,{connections:[server('workshop-new',{kind:'connected'},{user:'alex',savedLogin:true})],missingSecrets:['SERVICE_TOKEN','SERVICE_URL']});
    await page.getByRole('heading',{name:'Missing values'}).waitFor();
    await page.getByRole('button',{name:'Set value for SERVICE_URL'}).click();
    assert.deepEqual(await sent(page),{action:'setSecret',name:'SERVICE_URL'});
    await patch(page,{missingSecrets:[]});
    await page.getByRole('heading',{name:'Missing values'}).waitFor({state:'detached'});
    assert.equal(await page.getByRole('heading',{name:'Missing values'}).count(),0,'with nothing open, there is no empty box');

    await page.setViewportSize({width:900,height:1000});
    await page.waitForFunction(()=>innerWidth===900);
    await patch(page,{connections:[server('workshop-new',{kind:'connected'},{user:'alex',savedLogin:true}),core]});
    await page.screenshot({path:`${shots}servers-900.png`,fullPage:true});
    await page.getByRole('button',{name:'New server'}).click();
    await dialog.waitFor();
    await page.getByRole('button',{name:'Local profile'}).click();
    await page.getByRole('button',{name:/ragents\.config\.developer\.ts$/}).click();
    await page.screenshot({path:`${shots}servers-new-900.png`,fullPage:true});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.getByRole('button',{name:'Cancel'}).click();
    await closed();

    // From the download to ready a profile keeps its height, and no action covers another one at any width.
    const fetching={kind:'starting',progress:{kind:'fetching',version:'0.1.0',downloadedBytes:46*1024*1024,totalBytes:118*1024*1024}};
    const rowHeight=()=>page.evaluate(()=>document.querySelector('main li')!.getBoundingClientRect().height);
    const covered=()=>page.evaluate(()=>[...document.querySelectorAll('main li')].flatMap((row)=>{
      const boxes=[...row.querySelectorAll('button')].map((button)=>button.getBoundingClientRect());
      return boxes.flatMap((a,index)=>boxes.slice(index+1).filter((b)=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom).map(()=>row.textContent));
    }));
    for(const width of [900,600,480,380]){
      await page.setViewportSize({width,height:1000});
      await page.waitForFunction((expected)=>innerWidth===expected,width);
      const heights:number[]=[];
      for(const state of [fetching,{kind:'starting',progress:{kind:'unpacking',version:'0.1.0'}},{kind:'connected'}]){
        await patch(page,{connections:[{...core,state},server('workshop',{kind:'connected'},{savedLogin:true}),server('shop',{kind:'login-required',mode:'password'}),{...core,name:'broken',state:{kind:'failed',message:'no data for 60 seconds'}}]});
        heights.push(await rowHeight());
      }
      assert.equal(new Set(heights).size,1,`row heights at ${width} px: ${heights.join(', ')}`);
      assert.deepEqual(await covered(),[],`covered actions at ${width} px`);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    }
    context.diagnostic(`Screenshots: ${shots}`);
  }finally{await browser.close()}
});

test("the Local run history stays readable and actionable at every width and theme",{skip:process.env.RAGENTS_BROWSER_TESTS!=="1",timeout:120_000},async(context)=>{
  const directory=await mkdtemp(join(tmpdir(),"ragents-local-runs-"));const root=fileURLToPath(new URL("../../../",import.meta.url));
  const now=Date.now();
  const run=(id:string,title:string,minutes:number,state="idle")=>({id,title,state,pendingActions:0,updatedAt:now-minutes*60_000});
  const profile=(name:string,state:unknown,runs:unknown[]=[])=>({name,kind:"profile",address:`/work/ragents.config.${name}.ts`,route:{kind:"profile",profile:name},state,runs,entries:[],canCreate:false});
  const longTitle="A very long run title that has to end before the origin and the age begin";
  const filler=Array.from({length:30},(_,index)=>run(`filler-${index}`,`Earlier run ${index}`,600+index));
  const devRuns=[run("same",longTitle,200),...filler];
  const state={theme:"dark",page:"start",profileSuggestions:[],connections:[
    profile("Dev",{kind:"connected"},devRuns),profile("demo",{kind:"stopped"}),profile("lab",{kind:"starting",progress:{kind:"fetching",version:"0.1.8",downloadedBytes:46*1024*1024,totalBytes:118*1024*1024}}),
    server("acme-server",{kind:"connected"},{runs:[run("remote-run","Remote run",4)]}),
  ],localHosts:[
    {key:"profile:dev",origin:{profile:"Dev",place:"widget-shop-with-a-very-long-folder-name"},connections:["Dev"],runs:devRuns},
    {key:"pid:43",pid:43,origin:{profile:"Dev",place:"command line"},connections:[],runs:[run("same","Acme run",3,"running")]},
    {key:"pid:44",pid:44,origin:{profile:"notes",place:"command line"},connections:[],runError:"Sign-in required"},
    {key:"profile:demo",origin:{profile:"demo",place:"widget-shop"},connections:["demo"]},
    {key:"profile:lab",origin:{profile:"lab",place:"widget-shop"},connections:["lab"]},
  ]};
  const initial={dropdown:{kind:"runs",state,current:{connection:"Dev",runId:"same"}}};
  await build({stdin:{contents:`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{ViewDropdown}from'${root}apps/web/src/panel/ViewDropdown.tsx';import'${root}apps/web/src/ui/tailwind.css';
function App(){const[dropdown,setDropdown]=useState(window.fixture.initial.dropdown);window.fixture.setDropdown=setDropdown;return dropdown&&<ViewDropdown dropdown={dropdown} send={action=>window.fixture.sent.push(action)} onClose={()=>{}}/>};createRoot(document.getElementById('root')).render(<App/>);`,resolveDir:`${root}apps/web`,loader:"tsx"},jsx:"automatic",bundle:true,platform:"browser",format:"iife",outfile:`${directory}/app.js`,plugins:[tailwindPlugin([])],logLevel:"silent"});
  await writeFile(`${directory}/index.html`,`<!doctype html><html data-host="vscode" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>html{scrollbar-color:rgb(90,90,90) rgb(0,0,0)}::-webkit-scrollbar{width:10px;height:10px}</style><link rel="stylesheet" href="app.css"><script>window.fixture={initial:${JSON.stringify(initial)},sent:[]}</script></head><body><div id="root"></div><script src="app.js"></script></body></html>`);
  const browser=await chromium.launch({headless:true,ignoreDefaultArgs:["--hide-scrollbars"],executablePath:process.env.BROWSER_EXECUTABLE_PATH??"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"});
  try{
    const page=await browser.newPage({viewport:{width:900,height:900}});await page.goto(`file://${directory}/index.html`);
    await page.getByRole('tab',{name:'Local',exact:true}).waitFor();
    await page.getByText(longTitle,{exact:true}).waitFor();
    for(const theme of ['light','dark'])for(const width of [900,600,480,380,290]){
      await page.setViewportSize({width,height:700});await page.evaluate((value)=>{document.documentElement.dataset.theme=value},theme);await page.waitForTimeout(100);
      const layout=await page.evaluate(()=>{
        const rows=[...document.querySelectorAll('ul[aria-label="Runs"] > li:not([role=presentation])')].map((row)=>{
          const[title,origin,time]=['.type-body','[data-cell="origin"]','[data-cell="time"]'].map((selector)=>row.querySelector(selector)!.getBoundingClientRect());
          return{height:Math.round(row.getBoundingClientRect().height),overlaps:title!.right>origin!.left||origin!.right>time!.left,readable:origin!.left-title!.left>=row.getBoundingClientRect().width*0.3};
        });
        return{overflow:document.documentElement.scrollWidth>innerWidth,heights:[...new Set(rows.map(({height})=>height))],overlaps:rows.some(({overlaps})=>overlaps),readable:rows.every(({readable})=>readable)};
      });
      assert.equal(layout.overflow,false,`overflow at ${width} ${theme}`);
      assert.equal(layout.heights.length,1,`every run takes one line at ${width} ${theme}`);
      assert.equal(layout.overlaps,false,`overlap at ${width} ${theme}`);
      assert.equal(layout.readable,true,`the title keeps enough room at ${width} ${theme}`);
      for(const text of ['notes, command line: Sign-in required','demo: stopped','lab: Fetching host 0.1.8, 46 of 118 MB'])
        assert.equal(await page.getByText(text,{exact:true}).evaluate((element)=>{const{top,bottom}=element.getBoundingClientRect();return top>=0&&bottom<=innerHeight}),true,`"${text}" stays in view at ${width} ${theme}`);
      await page.screenshot({path:`${shots}local-runs-${width}-${theme}.png`});
    }
    assert.deepEqual(await page.locator('ul[aria-label="Runs"] h3').allTextContents(),['This window','Other hosts on this computer']);
    const scrollbars=await page.evaluate(()=>({page:getComputedStyle(document.body).scrollbarColor,list:getComputedStyle(document.querySelector('ul[aria-label="Runs"]')!.parentElement!).scrollbarColor}));
    assert.equal(scrollbars.page,'auto','the scrollbar colors VS Code sets on html do not reach the page');
    assert.match(scrollbars.list,/rgba\(0, 0, 0, 0\)$/,'the list scrollbar has no track');
    assert.equal(await page.locator('ul[aria-label="Runs"] [aria-current=true]').count(),1,"equal run ids of two hosts mark only the open run");
    const search=page.getByLabel('Search runs');await search.fill('command line');
    assert.equal(await page.locator('ul[aria-label="Runs"] > li:not([role=presentation])').count(),1);
    await page.getByRole('button',{name:'Acme run',exact:true}).click();
    assert.deepEqual(await sent(page),{action:'openLocalRun',pid:43,runId:'same'});
    await search.fill('Earlier run 7');await search.press('Enter');
    assert.deepEqual(await sent(page),{action:'openRun',name:'Dev',runId:'filler-7'});
    await page.getByRole('button',{name:'Start',exact:true}).click();
    assert.deepEqual(await sent(page),{action:'startProfile',name:'demo'});
    await page.getByRole('button',{name:'All runs of Dev',exact:true}).click();
    assert.deepEqual(await sent(page),{action:'showRuns',name:'Dev'});
    await page.setViewportSize({width:480,height:700});
    await page.getByRole('tab',{name:'acme-server',exact:true}).click();
    await page.getByRole('button',{name:'Remote run',exact:true}).waitFor();
    assert.equal(await page.locator('[data-cell="origin"]').count(),0);

    // Opened by the Runs button inside the server's iframe, the list starts below that button at every zoom.
    await page.setViewportSize({width:1400,height:700});
    const button=`<body style="margin:0"><button style="position:absolute;left:60px;top:8px;width:80px;height:28px">Runs</button></body>`;
    await page.evaluate(async(content)=>{
      const frame=Object.assign(document.createElement('iframe'),{id:'frame',srcdoc:content});
      Object.assign(frame.style,{display:'block',width:'100%',height:'100%',border:'0'});
      document.documentElement.style.height='100%';Object.assign(document.body.style,{margin:'0',height:'100%'});
      document.body.prepend(frame);await new Promise((resolve)=>frame.addEventListener('load',resolve,{once:true}));
    },button);
    for(const zoom of [1,1.25,0.8]){
      const anchor=await page.evaluate(async(value)=>{
        document.body.style.zoom=String(value);await new Promise((resolve)=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const view=(document.getElementById('frame') as HTMLIFrameElement).contentWindow!;
        const{left,bottom}=view.document.querySelector('button')!.getBoundingClientRect();
        return{x:left/view.innerWidth,y:bottom/view.innerHeight};
      },zoom);
      const show=(dropdown:unknown)=>page.evaluate((value)=>(window as unknown as {fixture:{setDropdown(value:unknown):void}}).fixture.setDropdown(value),dropdown);
      await show(undefined);
      await page.locator('[data-slot="header-dropdown"]').waitFor({state:'detached'});
      await show({...initial.dropdown,anchor});
      await page.waitForTimeout(300);
      const box=(await page.locator('[data-slot="header-dropdown"]').boundingBox())!;
      context.diagnostic(`zoom ${zoom}: ${JSON.stringify(box)}`);
      const left=Math.min(60*zoom,1400-8*zoom-box.width);
      assert.ok(Math.abs(box.x-left)<=2,`left edge ${box.x} at zoom ${zoom}`);
      assert.ok(box.y>=36*zoom-1&&box.y<=36*zoom+16,`top edge ${box.y} at zoom ${zoom}`);
      await page.screenshot({path:`${shots}local-runs-anchored-${zoom}.png`});
    }
    context.diagnostic(`Screenshots: ${shots}`);
  }finally{await browser.close();await rm(directory,{recursive:true,force:true})}
});
