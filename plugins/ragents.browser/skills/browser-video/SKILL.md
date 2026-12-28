---
name: browser-video
description: Operate a running web application with mouse and keyboard while watching it, and save a short captioned video as evidence, including charts, 3D views, dragging and animations.
---

# Showing a web application in a video

You operate the application yourself and see what happens; there is no script. The video consists of the
actions you mark with `show: true`, each with its caption below the picture. Your thinking time is cut out.

Call `browser_operate`, `browser_compare` and `browser_save_video` as native tools. Through TypeScript
they return no pictures. Starting the application, targets and checks are in the skill `browser-testing`.

1. Write down what the video has to prove, one sentence per point, and how a viewer recognizes it.
2. Open the application with `browser_navigate` and choose the size with `browser_resize`; 1600 x 900
   keeps text readable in the video.
3. Prepare the starting state with `browser_click` and `browser_type`, which address elements by name.
   They do not appear in the video.
4. Act with `browser_operate`, on a button or field with `target`, elsewhere with `at`. Look at the
   pictures of each action before you choose the next one. Never assume a result. If nothing changed,
   find out why and try another way.
5. Try out a difficult movement with `show: false` first, then show it once.
6. Before you call something done, use `browser_compare` with the picture from before and name what differs
   and what is equal. A view that looks similar is not proof that it is the right one.
7. Save with `browser_save_video`, open the file for the user with `show_document`, and link it in your
   report: `[Zoom in the 3D view](zoom.mp4)`.

Report a defect you find instead of filming around it. A video shows that something looks right; confirm
values and texts with `browser_check` as well.

## How closely you look

- Without `look` you get the state after the action and up to three pictures on the way. That is enough for
  clicks, menus and dialogs.
- With `look` you get a series of small pictures at even intervals; `unchanged` marks one that is identical
  to the picture before. Choose the rate by the movement: 2 per
  second for a chart that turns, 8 for a loading animation. A `region` enlarges the place that matters.
- When something has to stay the same, for example a view during a refresh, watch the action itself with
  4 pictures per second. Comparing before and after misses a jump in between. When the result says that the
  page looked different in between, name what differed. A loading display is fine; content that moves,
  changes its size or turns and then returns is a defect: report it, even if everything is right afterwards.
- If a picture looks wrong, compare that one with the picture before the action (`browser_compare` with
  `time` and `against`). That the page looks right now does not disprove what you saw.
- `wait` with `look` only watches. Use it for animations: does the spinner turn evenly, does it stop, does
  the panel slide or jump.

## Dragging, turning, zooming

- `press` holds the button, `move` travels while it stays held, `release` lets go. Between them the button
  stays held, so you can look and correct.
- For an exact position move in small pieces, compare, correct, and release only when the view is right.
- `wheel` zooms or scrolls at the pointer; move the pointer there first with `at`. Start with one or two
  notches, because applications react differently.

## Captions

One short sentence in the user's language about what is visible: "The view keeps its angle after the
refresh." No advertising, no internal names, no announcement of what comes later.
