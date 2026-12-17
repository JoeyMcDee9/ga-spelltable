/**
 * Dev-only fake camera: real card images (from the Grand Archive API) lying on a table,
 * drawn to a canvas, so click-to-scan can be tried without a webcam.
 * ?testtable uses a few built-in cards; ?testtable=<edition id>,<edition id>... picks them.
 */
const DEFAULT_CARDS = ['gx83sfhvfi', '2zw7a98f7b'];

export function isTestTableRequested(): boolean {
  // Dev server, or the desktop app started with --testtable.
  return (import.meta.env.DEV || location.protocol === 'app:') && new URLSearchParams(location.search).has('testtable');
}

export function createTestTableStream(width = 1920, height = 1080): MediaStream {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const ids = (new URLSearchParams(location.search).get('testtable') ?? '').split(',').filter(Boolean);
  const faces = (ids.length ? ids : DEFAULT_CARDS).map((id) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = `https://api.gatcg.com/cards/images/${encodeURIComponent(id)}.jpg`;
    return img;
  });
  // Spread the cards over the table in a loose row, slightly turned.
  const cardH = height * 0.3;
  const cardW = cardH * (63 / 88);
  const spots = faces.map((_, i) => ({
    x: width * ((i + 0.5) / faces.length),
    y: height * (i % 2 ? 0.62 : 0.38),
    rot: (((i * 37) % 30) - 15) * (Math.PI / 180),
  }));

  const draw = () => {
    ctx.fillStyle = '#3d4a3a';
    ctx.fillRect(0, 0, width, height);
    faces.forEach((face, i) => {
      if (!face.complete || !face.naturalWidth) return;
      const s = spots[i];
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rot);
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = 14;
      ctx.drawImage(face, -cardW / 2, -cardH / 2, cardW, cardH);
      ctx.restore();
    });
    requestAnimationFrame(draw);
  };
  draw();
  return canvas.captureStream(30);
}
