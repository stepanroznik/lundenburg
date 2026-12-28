// Executed once on a local, offline canvas during cache preparation.
// All coordinates refer to the compact L, even when the canvas grows to the right.
function cornerFrames(width, opacity, last) {
  const { paint } = createPen();
  const even = x => Math.ceil(x / 2) * 2;
  const scale = width / 1010;
  const ink = document.createElement('canvas');
  ink.width = 1476;
  ink.height = 336;
  const pen = ink.getContext('2d');
  const output = document.createElement('canvas');
  const ctx = output.getContext('2d');
  const frames = [];
  const cache = new Map();

  // Light in the shape of the pen stroke itself. Only the shadow lands on the
  // canvas: the stroke that casts it is drawn far outside the picture.
  function halo(blur, rgb, strength) {
    const away = 9000;
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.shadowColor = 'rgba(' + rgb + ',' + strength + ')';
    ctx.shadowBlur = width * blur;
    ctx.shadowOffsetX = away;
    ctx.drawImage(ink, -115 * scale - away, -78 * scale, 7380 * scale, 1680 * scale);
    ctx.restore();
  }

  for (let i = 0; i <= last; i++) {
    const t = last ? 9.3 * i / last : 0;
    const time = t <= .7 || t >= 8.65 ? 0 : t >= 3.55 && t <= 6.55 ? 4 : t;
    if (cache.has(time)) {
      frames.push(cache.get(time));
      continue;
    }
    cache.set(time, i);
    paint(pen, time);
    const pair = [];
    for (const repaired of [false, true]) {
      const dx = repaired ? even(width * 1.65) : 0;
      const dy = repaired ? even(width * .43) : 0;
      output.width = dx + even(7300 * scale);
      output.height = dy + even(1640 * scale);
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(dx, dy);
      ctx.globalAlpha = opacity;
      if (repaired) {
        // A single breath as the pen starts and returns. Its light remains
        // close to the crossing, without a solid field behind the letter.
        const pulse = Math.sin(Math.PI * Math.min(1, Math.max(0, Math.min(
          (time - .7) / 2.85, (8.65 - time) / 2.1)))) ** 2;
        // Follow the letter closely, so nothing reaches a pillarbox bar.
        halo(.44 + .05 * pulse, '255,248,222', .46);
        halo(.2 + .03 * pulse, '255,250,232', .44);
      }
      ctx.drawImage(ink, -115 * scale, -78 * scale, 7380 * scale, 1680 * scale);
      pair.push(output.toDataURL().split(',')[1]);
    }
    frames.push(pair);
  }
  document.body.textContent = JSON.stringify(frames);
}
