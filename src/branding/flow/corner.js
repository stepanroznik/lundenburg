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

  function light(x, y, rx, ry, rgb, intensity) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const [at, alpha] of [[0, 1], [.38, .68], [.72, .19], [1, 0]]) {
      g.addColorStop(at, 'rgba(' + rgb + ',' + intensity * alpha + ')');
    }
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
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
        ctx.save();
        ctx.scale(width / 92, width / 92);
        light(34, 44, 134, 67, '146,227,247', .25 + .09 * pulse);
        light(61, 61, 123, 66, '255,214,129', .22 + .08 * pulse);
        light(46, 52, 70, 65, '255,246,199', .26);
        ctx.restore();
        ctx.shadowColor = 'rgba(255,244,197,.64)';
        ctx.shadowBlur = width * (.12 + .04 * pulse);
      }
      ctx.drawImage(ink, -115 * scale, -78 * scale, 7380 * scale, 1680 * scale);
      pair.push(output.toDataURL().split(',')[1]);
    }
    frames.push(pair);
  }
  document.body.textContent = JSON.stringify(frames);
}
