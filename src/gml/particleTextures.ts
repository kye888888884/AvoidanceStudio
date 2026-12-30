// Adapted from the supplied _gm_client/src/particleSim.ts for the preview worker.
const textureCache = new Map<number, OffscreenCanvas>();
export function createBuiltinTextureCanvas(texture: number) {
  const normalized = Math.max(0, Math.min(13, Math.round(Number.isFinite(texture) ? texture : 7)));
  const cached = textureCache.get(normalized);
  if (cached) return cached;

  const canvas = new OffscreenCanvas(64, 64);
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, 64, 64);
    ctx.save();
    ctx.translate(32, 32);

    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    switch (normalized) {
      case 0:
        ctx.fillRect(-2, -2, 4, 4);
        break;
      case 1:
        ctx.beginPath(); ctx.arc(0, 0, 24, 0, Math.PI * 2); ctx.fill();
        break;
      case 2:
        ctx.fillRect(-24, -24, 48, 48);
        break;
      case 3:
        {
          const gradient = ctx.createLinearGradient(-28, 0, 28, 0);
          gradient.addColorStop(0, "rgba(255,255,255,0)");
          gradient.addColorStop(0.15, "rgba(255,255,255,0.35)");
          gradient.addColorStop(0.5, "rgba(255,255,255,1)");
          gradient.addColorStop(0.85, "rgba(255,255,255,0.35)");
          gradient.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = gradient;
          ctx.fillRect(-28, -3, 56, 6);
        }
        break;
      case 4:
        ctx.beginPath();
        for (let index = 0; index < 10; index += 1) {
          const angle = -Math.PI / 2 + index * Math.PI / 5;
          const radius = index % 2 === 0 ? 28 : 12;
          const x = Math.cos(angle) * radius;
          const y = Math.sin(angle) * radius;
          if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath(); ctx.fill();
        break;
      case 5:
        ctx.beginPath(); ctx.arc(0, 0, 22, 0, Math.PI * 2); ctx.lineWidth = 4; ctx.stroke();
        break;
      case 6:
        {
          const gradient = ctx.createRadialGradient(0, 0, 16, 0, 0, 28);
          gradient.addColorStop(0, "rgba(255,255,255,0)");
          gradient.addColorStop(0.58, "rgba(255,255,255,0)");
          gradient.addColorStop(0.72, "rgba(255,255,255,1)");
          gradient.addColorStop(0.86, "rgba(255,255,255,0.55)");
          gradient.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = gradient;
          ctx.beginPath(); ctx.arc(0, 0, 28, 0, Math.PI * 2); ctx.fill();
        }
        break;
      case 7:
        {
          const gradient = ctx.createRadialGradient(-7, -7, 1, 0, 0, 28);
          gradient.addColorStop(0, "rgba(255,255,255,1)");
          gradient.addColorStop(0.22, "rgba(255,255,255,0.96)");
          gradient.addColorStop(0.65, "rgba(255,255,255,0.55)");
          gradient.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = gradient;
          ctx.beginPath(); ctx.arc(0, 0, 28, 0, Math.PI * 2); ctx.fill();
        }
        break;
      case 8:
        {
          const horizontal = ctx.createLinearGradient(-30, 0, 30, 0);
          horizontal.addColorStop(0, "rgba(255,255,255,0)");
          horizontal.addColorStop(0.35, "rgba(255,255,255,0.18)");
          horizontal.addColorStop(0.5, "rgba(255,255,255,0.95)");
          horizontal.addColorStop(0.65, "rgba(255,255,255,0.18)");
          horizontal.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = horizontal;
          ctx.fillRect(-30, -2.5, 60, 5);
          const vertical = ctx.createLinearGradient(0, -30, 0, 30);
          vertical.addColorStop(0, "rgba(255,255,255,0)");
          vertical.addColorStop(0.35, "rgba(255,255,255,0.18)");
          vertical.addColorStop(0.5, "rgba(255,255,255,0.95)");
          vertical.addColorStop(0.65, "rgba(255,255,255,0.18)");
          vertical.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = vertical;
          ctx.fillRect(-2.5, -30, 5, 60);
          const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 12);
          glow.addColorStop(0, "rgba(255,255,255,1)");
          glow.addColorStop(0.18, "rgba(255,255,255,1)");
          glow.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = glow;
          ctx.beginPath(); ctx.arc(0, 0, 12, 0, Math.PI * 2); ctx.fill();
        }
        break;
      case 9:
        for (let index = 0; index < 8; index += 1) {
          const angle = index * Math.PI / 4;
          const inner = 3;
          const outer = index % 2 === 0 ? 29 : 20;
          ctx.beginPath();
          ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
          ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
          ctx.lineWidth = index % 2 === 0 ? 2 : 1.25;
          ctx.stroke();
        }
        break;
      case 10:
        {
          const points = 14;
          ctx.beginPath();
          for (let index = 0; index <= points; index += 1) {
            const angle = (index / points) * Math.PI * 2 - Math.PI / 2;
            const radius = 18 + ((index * 11) % 5) * 2.2;
            const x = Math.cos(angle) * radius;
            const y = Math.sin(angle) * radius;
            if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.closePath();
          ctx.fill();
          const inner = ctx.createRadialGradient(0, 0, 1, 0, 0, 18);
          inner.addColorStop(0, "rgba(255,255,255,1)");
          inner.addColorStop(1, "rgba(255,255,255,0.25)");
          ctx.fillStyle = inner;
          ctx.beginPath(); ctx.arc(0, 0, 16, 0, Math.PI * 2); ctx.fill();
        }
        break;
      case 11:
        for (const [x, y, radius] of [[-12, 5, 14], [7, -6, 17], [16, 8, 13], [-16, -9, 12], [2, 12, 12]]) {
          ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
        }
        break;
      case 12:
        for (const [x, y, radius, alpha] of [
          [-14, 8, 13, 0.28], [0, 3, 16, 0.22], [14, 10, 12, 0.24],
          [-8, -10, 11, 0.18], [8, -12, 13, 0.20]
        ]) {
          const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
          gradient.addColorStop(0, `rgba(255,255,255,${alpha})`);
          gradient.addColorStop(0.55, `rgba(255,255,255,${alpha * 0.8})`);
          gradient.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = gradient;
          ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
        }
        break;
      case 13:
        {
          ctx.beginPath();
          for (let index = 0; index < 6; index += 1) {
            const angle = -Math.PI / 2 + index * Math.PI / 3;
            const x = Math.cos(angle) * 20;
            const y = Math.sin(angle) * 20;
            if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.closePath();
          const gradient = ctx.createRadialGradient(0, 0, 2, 0, 0, 22);
          gradient.addColorStop(0, "rgba(255,255,255,0.95)");
          gradient.addColorStop(0.65, "rgba(255,255,255,0.8)");
          gradient.addColorStop(1, "rgba(255,255,255,0.25)");
          ctx.fillStyle = gradient;
          ctx.fill();
          ctx.lineWidth = 1.5;
          for (let index = 0; index < 6; index += 1) {
            const angle = index * Math.PI / 3;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(angle) * 24, Math.sin(angle) * 24);
            ctx.stroke();
          }
        }
        break;
    }
    ctx.restore();
  }
  textureCache.set(normalized, canvas);
  return canvas;
}
