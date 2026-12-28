/** The page that draws pictures and encodes the video, a window of its own so that nothing is added to the operated page. */
export const filmPage = `<!doctype html><html><body><canvas></canvas><script>
const canvas = document.querySelector("canvas");
const context = canvas.getContext("2d");
const arrow = new Path2D("M2 2v23l6-5.5 4 9.5 4.5-2-4-9.2h8.5z");
const font = (size, weight = 400) => weight + " " + size + "px -apple-system, 'Segoe UI', Roboto, sans-serif";
const background = "#16202e";
const accent = "#2a94fa";
const blobs = new Map();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bitmapOf = async (data) => createImageBitmap(await (await fetch("data:image/jpeg;base64," + data)).blob());
const base64Of = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});
const drawPointer = ({ x, y, held }, scale, pressed) => {
  context.save();
  context.translate(x, y);
  context.scale(scale, scale);
  if (held) {
    context.beginPath();
    context.arc(0, 0, 17, 0, 2 * Math.PI);
    context.fillStyle = accent + "55";
    context.fill();
    context.lineWidth = 2;
    context.strokeStyle = accent;
    context.stroke();
  }
  if (pressed !== undefined && pressed < 0.5) {
    context.beginPath();
    context.arc(0, 0, 14 + 40 * pressed, 0, 2 * Math.PI);
    context.lineWidth = 3;
    context.globalAlpha = 1 - 2 * pressed;
    context.strokeStyle = accent;
    context.stroke();
    context.globalAlpha = 1;
  }
  context.fillStyle = "#111";
  context.fill(arrow);
  context.lineWidth = 2;
  context.strokeStyle = "#fff";
  context.stroke(arrow);
  context.restore();
};
const pointerAt = (trail, time) => {
  const index = trail.findLastIndex((entry) => entry.at <= time);
  const before = trail[Math.max(0, index)];
  const after = trail[index + 1];
  if (index < 0 || !after || after.at - before.at > 0.1) return before;
  const part = (time - before.at) / (after.at - before.at);
  return { x: before.x + (after.x - before.x) * part, y: before.y + (after.y - before.y) * part, held: before.held };
};
const pixelsOf = async (data, [left, top, right, bottom]) => {
  const bitmap = await bitmapOf(data);
  const width = Math.max(8, Math.round((right - left) * bitmap.width));
  const height = Math.max(8, Math.round((bottom - top) * bitmap.height));
  canvas.width = width;
  canvas.height = height;
  context.drawImage(bitmap, left * bitmap.width, top * bitmap.height, width, height, 0, 0, width, height);
  bitmap.close();
  return context.getImageData(0, 0, width, height).data;
};
const thumbnailOf = async (data) => {
  const bitmap = await bitmapOf(data);
  canvas.width = 320;
  canvas.height = 180;
  context.drawImage(bitmap, 0, 0, 320, 180);
  bitmap.close();
  return context.getImageData(0, 0, 320, 180).data;
};
const shareOf = (one, other) => {
  let different = 0;
  for (let index = 0; index < one.length; index += 4) {
    if (Math.abs(one[index] - other[index]) + Math.abs(one[index + 1] - other[index + 1]) + Math.abs(one[index + 2] - other[index + 2]) > 60) different += 1;
  }
  return 4 * different / one.length;
};
window.film = {
  /** For each picture whether its region looks exactly like the one before; the tolerance covers JPEG rounding. */
  unchanged: async ({ pictures, region }) => {
    const result = [];
    let before;
    for (const data of pictures) {
      const pixels = await pixelsOf(data, region);
      result.push(before !== undefined && pixels.every((value, index) => Math.abs(value - before[index]) <= 8));
      before = pixels;
    }
    return result;
  },
  /** The longest looks of the page that lasted at least two pictures and resemble neither the first nor the last one. */
  detours: async ({ pictures, most }) => {
    const small = [];
    for (const data of pictures) small.push(await thumbnailOf(data));
    const last = small.length - 1;
    const limit = Math.max(0.02, 2 * shareOf(small[0], small[last]));
    const stays = [];
    for (let index = 1; index < last; index += 1) {
      const stay = stays.at(-1);
      if (stay && stay.to === index - 1 && shareOf(small[stay.to], small[index]) < 0.01) stay.to = index;
      else stays.push({ from: index, to: index });
    }
    return stays
      .filter(({ from, to }) => to > from && shareOf(small[to], small[0]) > limit && shareOf(small[to], small[last]) > limit)
      .sort((one, other) => (other.to - other.from) - (one.to - one.from))
      .slice(0, most)
      .sort((one, other) => one.from - other.from);
  },
  drawSheet: async ({ cells, region, columns, maxWidth, maxHeight, labelled }) => {
    const drawn = await Promise.all(cells.map(async (cell) => ({ ...cell, bitmap: await bitmapOf(cell.data) })));
    const [left, top, right, bottom] = region;
    const { width: fullWidth, height: fullHeight } = drawn[0].bitmap;
    const sourceWidth = Math.max(8, (right - left) * fullWidth);
    const sourceHeight = Math.max(8, (bottom - top) * fullHeight);
    const rows = Math.ceil(drawn.length / columns);
    const gap = drawn.length > 1 ? 8 : 0;
    const head = labelled ? 28 : 0;
    const scale = Math.min((maxWidth - gap * (columns - 1)) / columns / sourceWidth, (maxHeight - gap * (rows - 1)) / rows / sourceHeight - head / sourceHeight, right - left < 1 ? 4 : 1);
    const width = Math.round(sourceWidth * scale);
    const height = Math.round(sourceHeight * scale);
    canvas.width = columns * width + gap * (columns - 1);
    canvas.height = rows * (height + head) + gap * (rows - 1);
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
    drawn.forEach(({ bitmap, pointer, label }, index) => {
      const x = (index % columns) * (width + gap);
      const y = Math.floor(index / columns) * (height + head + gap);
      if (labelled) {
        context.fillStyle = "#fff";
        context.font = font(18, 600);
        context.fillText(label, x + 8, y + 20);
      }
      context.save();
      context.beginPath();
      context.rect(x, y + head, width, height);
      context.clip();
      context.translate(x, y + head);
      context.drawImage(bitmap, left * fullWidth, top * fullHeight, sourceWidth, sourceHeight, 0, 0, width, height);
      drawPointer({ x: (pointer.x - left * fullWidth) * scale, y: (pointer.y - top * fullHeight) * scale, held: pointer.held }, Math.max(1, Math.min(2, scale)));
      context.restore();
      bitmap.close();
    });
    return canvas.toDataURL("image/jpeg", 0.88).split(",")[1];
  },
  addFrame: async ({ file, data }) => { blobs.set(file, await (await fetch("data:image/jpeg;base64," + data)).blob()); },
  supports: (mimeType) => MediaRecorder.isTypeSupported(mimeType),
  encode: async ({ scenes, width, height, mimeType, bitsPerSecond }) => {
    const strip = 2 * Math.round(width * 0.035);
    canvas.width = width;
    canvas.height = height + strip;
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType, videoBitsPerSecond: bitsPerSecond });
    const parts = [];
    recorder.ondataavailable = (event) => { if (event.data.size > 0) parts.push(event.data); };
    const ended = new Promise((resolve, reject) => { recorder.onstop = resolve; recorder.onerror = (event) => reject(event.error); });
    for (const [number, scene] of scenes.entries()) {
      const decoded = new Map();
      const decode = (index) => {
        if (index < scene.frames.length && !decoded.has(index)) decoded.set(index, createImageBitmap(blobs.get(scene.frames[index].file)));
      };
      const show = async (time) => {
        const index = Math.max(0, scene.frames.findLastIndex((frame) => frame.at <= time));
        for (let ahead = index; ahead < index + 6; ahead += 1) decode(ahead);
        for (const [old, bitmap] of decoded) if (old < index) { decoded.delete(old); void bitmap.then((value) => value.close()); }
        const bitmap = await decoded.get(index);
        const scale = Math.min(width / bitmap.width, height / bitmap.height);
        context.fillStyle = background;
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, bitmap.width * scale, bitmap.height * scale);
        const pointer = pointerAt(scene.trail, time);
        const press = scene.presses.findLast((at) => at <= time);
        drawPointer({ ...pointer, x: pointer.x * scale, y: pointer.y * scale }, width / 1600, press === undefined ? undefined : time - press);
        context.fillStyle = background;
        context.fillRect(0, height, width, strip);
        const unit = strip / 112;
        context.textBaseline = "middle";
        context.fillStyle = "#8fb4d9";
        context.font = font(20 * unit);
        const counter = (number + 1) + " / " + scenes.length;
        context.fillText(counter, 36 * unit, height + strip / 2);
        const start = 58 * unit + context.measureText(counter).width;
        context.fillStyle = "#fff";
        context.font = font(28 * unit, 500);
        const lines = scene.caption.split(" ").reduce((all, word) => {
          const extended = all.at(-1) === "" ? word : all.at(-1) + " " + word;
          return context.measureText(extended).width <= width - start - 36 * unit ? [...all.slice(0, -1), extended] : [...all, word];
        }, [""]);
        lines.forEach((line, index) => context.fillText(line, start, height + strip / 2 + (index - (lines.length - 1) / 2) * 36 * unit));
        context.textBaseline = "alphabetic";
      };
      await show(0);
      if (number === 0) recorder.start(); else recorder.resume();
      const begin = performance.now();
      for (let time = 0; time < scene.seconds; time = (performance.now() - begin) / 1000) {
        await show(time);
        await sleep(Math.max(1, 1000 / 30 - (performance.now() - begin) % (1000 / 30)));
      }
      recorder.pause();
      for (const bitmap of decoded.values()) (await bitmap).close();
    }
    recorder.stop();
    await ended;
    blobs.clear();
    return base64Of(new Blob(parts, { type: mimeType }));
  },
};
</script></body></html>`;
