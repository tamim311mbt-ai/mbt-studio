/**
 * Trigger a browser download for a Blob without opening popups.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  if (!blob || blob.size === 0) return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

export type ShareOutcome = 'shared' | 'downloaded' | 'cancelled';

/**
 * Share an exported Blob via Web Share API when supported (`navigator.canShare({ files })`),
 * gracefully falling back to direct file download on desktop or unsupported browsers.
 */
export async function shareOrDownloadBlob(
  blob: Blob,
  filename: string,
  mimeType: string
): Promise<ShareOutcome> {
  const file = new File([blob], filename, { type: mimeType });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  ) {
    try {
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
        });
        return 'shared';
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to standard download on share failure
    }
  }

  downloadBlob(blob, filename);
  return 'downloaded';
}
