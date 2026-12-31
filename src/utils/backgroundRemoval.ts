export interface BgRemovalProgress {
  percent: number;
  label: string;
}

export interface BgRemovalResult {
  blob: Blob;
  method: 'imgly' | 'canvas-fallback';
}

function formatStageLabel(key: string): string {
  const lower = key.toLowerCase();
  if (lower.includes('fetch') || lower.includes('download')) {
    return 'Loading background removal model…';
  }
  if (lower.includes('compute') || lower.includes('inference')) {
    return 'Separating subject…';
  }
  return 'Removing background…';
}

/**
 * Pure client-side canvas edge/color fallback used only when WASM or model fetch
 * is unavailable (e.g., restricted offline device or blocked CDN on GitHub Pages).
 * Samples border corner colors and smoothly feathers matching background pixels to alpha 0.
 */
async function fallbackCanvasRemoveBackground(
  sourceUrl: string,
  onProgress?: (progress: BgRemovalProgress) => void
): Promise<Blob> {
  onProgress?.({ percent: 25, label: 'Using local edge fallback…' });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode image.'));
    el.src = sourceUrl;
  });

  const maxDim = 1600;
  const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const width = Math.max(1, Math.round((img.naturalWidth || 1) * ratio));
  const height = Math.max(1, Math.round((img.naturalHeight || 1) * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }

  ctx.drawImage(img, 0, 0, width, height);
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // Sample average color from the 4 outer corners
  const corners = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (const [cx, cy] of corners) {
    const idx = (cy * width + cx) * 4;
    sumR += data[idx];
    sumG += data[idx + 1];
    sumB += data[idx + 2];
  }
  const bgR = sumR / corners.length;
  const bgG = sumG / corners.length;
  const bgB = sumB / corners.length;

  onProgress?.({ percent: 60, label: 'Refining edges…' });

  const hardThreshold = 34;
  const softThreshold = 68;

  const isBgLike = (idx: number): number => {
    const dr = data[idx] - bgR;
    const dg = data[idx + 1] - bgG;
    const db = data[idx + 2] - bgB;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };

  // Flood fill from perimeter so matching colors inside the subject stay intact
  const totalPixels = width * height;
  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let head = 0;
  let tail = 0;

  const enqueue = (x: number, y: number) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const p = y * width + x;
    if (visited[p]) return;
    const dist = isBgLike(p * 4);
    if (dist <= softThreshold) {
      visited[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < width; x += 1) {
    enqueue(x, 0);
    enqueue(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    enqueue(0, y);
    enqueue(width - 1, y);
  }

  while (head < tail) {
    const p = queue[head++];
    const idx = p * 4;
    const dist = isBgLike(idx);
    if (dist <= hardThreshold) {
      data[idx + 3] = 0;
    } else {
      const feather = (dist - hardThreshold) / (softThreshold - hardThreshold);
      data[idx + 3] = Math.round(data[idx + 3] * feather);
    }

    const x = p % width;
    const y = (p - x) / width;
    enqueue(x + 1, y);
    enqueue(x - 1, y);
    enqueue(x, y + 1);
    enqueue(x, y - 1);
  }

  ctx.putImageData(imageData, 0, 0);
  onProgress?.({ percent: 95, label: 'Finalizing cutout…' });

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode PNG cutout.'));
      },
      'image/png',
      1.0
    );
  });
}

/**
 * Remove the background from an image entirely client-side.
 * Uses @imgly/background-removal (automatically single-threaded when SharedArrayBuffer
 * headers are unavailable, such as on GitHub Pages) and falls back to edge-aware
 * canvas cutout if WASM/model loading fails.
 */
export async function removeImageBackgroundClientSide(
  sourceUrl: string,
  onProgress?: (progress: BgRemovalProgress) => void
): Promise<BgRemovalResult> {
  const hasIsolation = typeof window !== 'undefined' && Boolean(window.crossOriginIsolated);

  onProgress?.({
    percent: 8,
    label: hasIsolation ? 'Loading model…' : 'Loading single-thread model…',
  });

  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      throw new Error('Background removal requires a browser environment.');
    }

    const imglyModule = await import('@imgly/background-removal');
    const removeFn = imglyModule.removeBackground;

    if (typeof removeFn !== 'function') {
      throw new Error('Background removal module unavailable.');
    }

    const blob = await removeFn(sourceUrl, {
      debug: false,
      device: 'cpu',
      model: 'isnet_fp16',
      output: {
        format: 'image/png',
        quality: 0.95,
      },
      progress: (key: string, current: number, total: number) => {
        const ratio = total > 0 ? current / total : 0.4;
        const pct = Math.min(96, Math.max(10, Math.round(10 + ratio * 84)));
        onProgress?.({
          percent: pct,
          label: formatStageLabel(key),
        });
      },
    });

    onProgress?.({ percent: 100, label: 'Background removed' });
    return { blob, method: 'imgly' };
  } catch {
    // Graceful client-side fallback if WASM/model assets cannot load
    const fallbackBlob = await fallbackCanvasRemoveBackground(sourceUrl, onProgress);
    onProgress?.({ percent: 100, label: 'Background removed (local fallback)' });
    return { blob: fallbackBlob, method: 'canvas-fallback' };
  }
}
