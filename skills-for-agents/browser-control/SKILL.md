---
name: browser-control
description: Operate a real browser from the command line while watching it - open a web application, click, type, drag, turn and zoom by position, look at pictures of every action, compare states, and save a short captioned video as evidence.
---

# Operating a browser from the command line

`browser-control <name> <command>` operates a browser that stays open between the commands. You choose
the name at `open`; every further command uses it. You see the page through pictures: `act` and
`compare` print paths of image files with what each one shows. Read these files before you go on.

`browser-control help` lists all commands and options. The program comes with the package
`@schlenkr/ragents` (`npm install -g @schlenkr/ragents`); in a checkout of the repository it is
`node scripts/package/browser-control.mjs`. `browser-control install` fetches Chromium once per machine.
It needs no RAgents server and no model. If you work inside a RAgents run, use its browser tools instead.

```sh
browser-control demo open http://localhost:3000 --width 1600 --height 900
browser-control demo click --role button --name "Load"
browser-control demo act wheel --at 500,400 --amount 2 --caption "The chart zooms in."
browser-control demo compare 0
browser-control demo video zoom.mp4
browser-control demo close
```

## Two ways to address the page

- `click`, `type`, `select`, `key`, `drag`, and `check` name an element, for example
  `--role button --name Save`. `open` and `snapshot` print the roles and names. They do not appear in the
  video. Use them for forms, menus, and tables.
- `act` moves the visible mouse, for charts, 3D views, drawings, animations, and everything the video shows.
  It takes the same element options, or a position with `--at`. Positions run from 0 to 1000 in both
  directions, not in pixels: `--at 500,500` is the center, and pixel 160 of a 1600 wide picture is 100.

`check` fails with exit code 1 when a text, an element, or an address is not there. A picture shows that
something looks right; confirm values and texts with `check`.

## Making a video as evidence

There is no script: you decide each action after you saw the result of the one before. The video consists
of the `act` commands with `--caption`; the time between them is cut out.

1. Write down what the video has to prove and how a viewer recognizes it.
2. Bring the application into its starting state with `click` and `type`. They do not appear in the video.
3. Act with `act` and look at the pictures. If nothing changed, find out why. Try a difficult movement
   without `--caption` first.
4. Before you call something done, `compare` the page with an earlier time and name what differs. Limit it
   with `--region` to the part that matters; otherwise a changed clock in the header already counts.
5. Save with `video`, look at the file or hand it over, then `close`.

A caption belongs to its action and cannot be changed later. If something unexpected happened, do the action
once more with a caption that names it. After `video` the next `act` starts a new video, so save and
start over when too much went wrong.

Report a defect you find instead of filming around it.

## How closely you look

- Without further options you get the state after the action and up to three pictures on the way. A picture
  carries the time of its last change, so while nothing moves the time stands still.
- `--per-second <n>` adds a sheet of small pictures at even intervals: 2 for a chart that turns, 8 for a
  loading animation. `--region` enlarges the place that matters.
- When something has to stay the same, for example a view during a refresh, watch the action itself with
  `--per-second 4`. If the output says that the page looked different in between, look at that picture and
  name what differed. A loading display is fine; content that moves or changes its size and then returns is
  a defect, even if everything is right afterwards.
- `act wait --seconds 3 --per-second 8` only watches.

## Dragging, turning, zooming

- `act press` holds the button, `act move` travels while it stays held, `act release` lets go. In between
  you can look and correct.
- `act wheel` zooms or scrolls at `--at`. Start with one or two notches.

## Names and cleanup

A name that is already open is refused; take another one, never close a browser you did not open.
`browser-control list` prints the open ones. Close yours at the end: this also deletes the pictures, while
saved videos and screenshots stay. After 30 minutes without a command a browser closes by itself.
