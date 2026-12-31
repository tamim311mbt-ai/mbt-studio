import type { FontChoice } from '../types';

export function getCanvasFontFamily(font: FontChoice, customAdorLoaded: boolean): string {
  if (font === 'ador') {
    return customAdorLoaded
      ? '"Ador Noirrit Custom", "Ador Noirrit", "Li Ador Noirrit", "Anek Bangla", "Hind Siliguri", sans-serif'
      : '"Ador Noirrit", "Li Ador Noirrit", "Anek Bangla", "Hind Siliguri", sans-serif';
  }
  return '"Hind Siliguri", "Anek Bangla", sans-serif';
}

export function getFontDisplayName(font: FontChoice): string {
  return font === 'ador' ? 'Ador Noirrit' : 'Hind Siliguri';
}

export async function waitForFontsReady(fontSpec?: string): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  try {
    if (fontSpec) {
      await Promise.allSettled([document.fonts.load(fontSpec), document.fonts.ready]);
    } else {
      await document.fonts.ready;
    }
  } catch {
    // Proceed even if a remote font loader rejects.
  }
}

/**
 * Load a user-provided local font file (.ttf, .otf, .woff, .woff2) for Ador Noirrit
 * directly in memory via FontFace API so canvas exports remain untainted.
 */
export async function loadLocalAdorFont(file: File): Promise<boolean> {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') {
    return false;
  }
  try {
    const buffer = await file.arrayBuffer();
    const regularFace = new FontFace('Ador Noirrit Custom', buffer, {
      weight: '400 700',
      style: 'normal',
    });
    const loaded = await regularFace.load();
    document.fonts.add(loaded);
    await document.fonts.ready;
    return true;
  } catch {
    return false;
  }
}
