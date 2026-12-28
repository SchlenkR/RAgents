import { createRequire } from "node:module";
import path from "node:path";
import { BROWSER_MAX_WINDOW_NAME, BROWSER_POSITION_RANGE } from "../../packages/browser/src/contract.ts";
import { installChromium } from "../../packages/browser/src/install.ts";
import { commands, parseCommand } from "./commands.ts";
import { IDLE_MINUTES, serve } from "./service.ts";
import { SERVE, ask, openBrowser, openBrowsers } from "./session.ts";

const COMMANDS_WITHOUT_NAME = ["help", "install", "list"];

const usage = (): string => `Usage: browser-control <name> <command> [arguments]

Operates a real browser from the command line. The name is free to choose at open and says which
browser every further command means. The browser stays open between the commands until close, or
until it was not used for ${IDLE_MINUTES} minutes.

${Object.values(commands).map(({ usage: line, about }) => `  ${line}\n      ${about}`).join("\n")}

  browser-control list      print the open browsers
  browser-control install   fetch Chromium for this program

<target> is one of --role <role> [--name <name>], --label <label>, --text <text>, --test-id <id> or
--css <selector>, with --frame <selector> inside an iframe, and --nth <n> from 0 or --first for one
of several matches. snapshot prints roles and names.

--at and --region are positions on the page from 0 to ${BROWSER_POSITION_RANGE} in both directions: 0,0 is the top
left corner. act press holds the left button, move travels with it, release lets go. A positive
--amount turns the wheel up. --per-second adds a series of small pictures for movement.
Pictures are written as files and named with their time; look at them before the next act.

Example:
  browser-control demo open http://localhost:3000 --width 1600 --height 900
  browser-control demo act wheel --at 500,400 --amount 2 --caption "The chart zooms in."
  browser-control demo video zoom.mp4
  browser-control demo close
`;

const install = async (): Promise<void> => {
  const cli = path.join(path.dirname(createRequire(import.meta.url).resolve("playwright-core/package.json")), "cli.js");
  await installChromium(cli, (line) => console.log(line));
};

const list = async (): Promise<void> => {
  const browsers = await openBrowsers();
  console.log(browsers.length === 0 ? "No browser is open." : browsers.map(({ name, url }) => `${name}  ${url}`).join("\n"));
};

const nameOf = (value: string): string => {
  if (new RegExp(`^[A-Za-z0-9][A-Za-z0-9_-]{0,${BROWSER_MAX_WINDOW_NAME - 1}}$`).test(value)) return value;
  throw new Error(`A browser name has 1 to ${BROWSER_MAX_WINDOW_NAME} letters, digits, - or _, not "${value}".`);
};

const run = async (first: string, rest: readonly string[], directory: string): Promise<void> => {
  if (first === "install") return install();
  if (first === "list") return list();
  const [verb, ...args] = rest;
  if (verb === undefined) throw new Error(`Usage: browser-control <name> <command>. browser-control help lists the commands.`);
  const { command, call } = parseCommand(nameOf(first), verb, args, directory);
  const request = { operation: command.operation, input: command.input(call) };
  const reply = await (verb === "open" ? openBrowser(call.name, request) : ask(call.name, request));
  console.log((await command.show(reply, call)).join("\n"));
};

export const main = async (argv: readonly string[], directory = process.cwd()): Promise<void> => {
  const [first, ...rest] = argv;
  if (first === SERVE) return serve(rest[0]!);
  if (first === undefined || first === "help" || first === "--help") { console.log(usage()); return; }
  if (rest.length > 0 && COMMANDS_WITHOUT_NAME.includes(first)) throw new Error(`${first} takes no arguments and cannot be a browser name.`);
  await run(first, rest, directory);
};
