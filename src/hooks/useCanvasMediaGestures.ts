import { useRef, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react';
import type { MediaTransformPrefs } from '../types';
import { clamp } from '../utils/mediaLayer';

interface UseCanvasMediaGesturesOptions {
  enabled: boolean;
  prefs: MediaTransformPrefs;
  onUpdatePrefs: (patch: Partial<MediaTransformPrefs>) => void;
}

interface ActivePointer {
  id: number;
  x: number;
  y: number;
}

/**
 * Enable direct drag-to-pan, mouse-wheel zoom, and two-finger pinch zoom
 * directly on the live Card or Reel preview canvas.
 */
export function useCanvasMediaGestures({
  enabled,
  prefs,
  onUpdatePrefs,
}: UseCanvasMediaGesturesOptions) {
  const pointersRef = useRef<Map<number, ActivePointer>>(new Map());
  const pinchBaseRef = useRef<{ dist: number; scale: number } | null>(null);
  const dragStartRef = useRef<{
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!enabled) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointersRef.current.set(event.pointerId, {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    });

    if (pointersRef.current.size === 1) {
      dragStartRef.current = {
        x: event.clientX,
        y: event.clientY,
        offsetX: prefs.mediaOffsetX,
        offsetY: prefs.mediaOffsetY,
      };
      pinchBaseRef.current = null;
    } else if (pointersRef.current.size === 2) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      pinchBaseRef.current = { dist: Math.max(10, dist), scale: prefs.mediaScale };
      dragStartRef.current = null;
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!enabled || !pointersRef.current.has(event.pointerId)) return;

    pointersRef.current.set(event.pointerId, {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    });

    if (pointersRef.current.size === 2 && pinchBaseRef.current) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const nextScale = clamp(
        pinchBaseRef.current.scale * (dist / pinchBaseRef.current.dist),
        0.25,
        3.0
      );
      onUpdatePrefs({ mediaScale: Math.round(nextScale * 20) / 20 });
      return;
    }

    if (pointersRef.current.size === 1 && dragStartRef.current) {
      const rect = event.currentTarget.getBoundingClientRect();
      const dxPct = ((event.clientX - dragStartRef.current.x) / Math.max(1, rect.width / 2)) * 100;
      const dyPct = ((event.clientY - dragStartRef.current.y) / Math.max(1, rect.height / 2)) * 100;
      onUpdatePrefs({
        mediaOffsetX: Math.round(clamp(dragStartRef.current.offsetX + dxPct, -100, 100)),
        mediaOffsetY: Math.round(clamp(dragStartRef.current.offsetY + dyPct, -100, 100)),
      });
    }
  };

  const releasePointer = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(event.pointerId);
    if (pointersRef.current.size < 2) {
      pinchBaseRef.current = null;
    }
    if (pointersRef.current.size === 0) {
      dragStartRef.current = null;
    }
  };

  const onWheel = (event: ReactWheelEvent<HTMLCanvasElement>) => {
    if (!enabled) return;
    event.preventDefault();
    const delta = event.deltaY < 0 ? 0.08 : -0.08;
    const nextScale = clamp(prefs.mediaScale + delta, 0.25, 3.0);
    onUpdatePrefs({ mediaScale: Math.round(nextScale * 20) / 20 });
  };

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: releasePointer,
    onPointerCancel: releasePointer,
    onWheel,
  };
}
