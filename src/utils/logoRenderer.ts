import type { LogoPrefs } from '../types';

/**
 * Draw the uploaded logo cleanly in the top-right corner of Card (1:1) or Reel (9:16) canvases.
 * Keeps the logo visually distinct from body text and completely isolated from highlight pills.
 */
export function drawTopRightLogo(
  ctx: CanvasRenderingContext2D,
  logoElement: HTMLImageElement | null,
  logoPrefs: LogoPrefs,
  canvasWidth: number,
  referenceWidth: number
): number {
  if (!logoElement || !logoPrefs.visible) return 0;

  const natW = logoElement.naturalWidth || 0;
  const natH = logoElement.naturalHeight || 0;
  if (natW <= 0 || natH <= 0) return 0;

  const unitScale = canvasWidth / referenceWidth;
  const baseMaxDim = 180 * unitScale * logoPrefs.scale;
  const aspect = natW / natH;

  let drawW = baseMaxDim;
  let drawH = baseMaxDim;
  if (aspect >= 1) {
    drawW = baseMaxDim;
    drawH = baseMaxDim / aspect;
  } else {
    drawH = baseMaxDim;
    drawW = baseMaxDim * aspect;
  }

  const pad = logoPrefs.padding * unitScale;
  const drawX = canvasWidth - pad - drawW;
  const drawY = pad;

  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0.2, logoPrefs.opacity));
  ctx.drawImage(logoElement, drawX, drawY, drawW, drawH);
  ctx.restore();

  // Return bottom edge of logo slot so layouts can keep safe breathing room if needed
  return drawY + drawH;
}
