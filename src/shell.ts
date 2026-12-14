const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('canvas #game is missing');
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('canvas 2d context is unavailable');

resize();
window.addEventListener('resize', resize);

function resize(): void {
  if (!canvas || !ctx) return;
  const ratio = window.devicePixelRatio;
  canvas.width = Math.round(window.innerWidth * ratio);
  canvas.height = Math.round(window.innerHeight * ratio);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}
