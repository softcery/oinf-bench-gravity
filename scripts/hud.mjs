// Canvas reads of the heads-up display and the message band, shared by the browser checks.
// The dark pixels name the black text; the green terrain lines must not count.

// The dark pixels of one HUD line, as pixel indices.
export function hudLine(page, which) {
  return page.evaluate((which) => {
    const canvas = document.querySelector('#game');
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    const fontPx = Math.max(12, Math.round(canvas.height * 0.03));
    const pad = Math.round(fontPx * 0.6);
    const y0 = which === 'distance' ? Math.max(0, pad - 3) : 2 * pad + fontPx - 3;
    const w = Math.min(canvas.width, 320);
    const data = ctx.getImageData(0, y0, w, fontPx + 6).data;
    const sig = [];
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      // The HUD text is black; the dark green band line reads (0, 100, 0) and must not count.
      if (max < 100 && max - min < 40) sig.push(i / 4);
    }
    return sig;
  }, which);
}

// The dark pixel count of the message band, for the crash poll.
export function messageDark(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('#game');
    if (!canvas) return -1;
    const ctx = canvas.getContext('2d');
    const x0 = Math.round(canvas.width / 2 - 120);
    const y0 = Math.round(canvas.height / 5 - 20);
    const data = ctx.getImageData(x0, y0, 240, 40).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const max = Math.max(data[i], data[i + 1], data[i + 2]);
      const min = Math.min(data[i], data[i + 1], data[i + 2]);
      // The message is black; the dark green band line reads (0, 99, 0) and must not count.
      if (max < 100 && max - min < 40) count++;
    }
    return count;
  });
}
