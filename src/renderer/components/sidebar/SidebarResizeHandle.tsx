import { useCallback, useRef } from 'react';
import { SIDEBAR_KEY_STEP, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, clampSidebarWidth } from '../../utils/sidebar-width';

interface SidebarResizeHandleProps {
  /** The sidebar's current width: reported to assistive tech and stepped by the arrow keys. */
  width: number;
  onResize: (width: number) => void;
  /** Called once when a drag ends, and after each keyboard step, with the final width. */
  onResizeEnd?: (width: number) => void;
}

export function SidebarResizeHandle({ width, onResize, onResizeEnd }: Readonly<SidebarResizeHandleProps>) {
  const dragging = useRef(false);

  const onMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    dragging.current = true;
    let lastWidth: number | null = null;

    const onMouseMove = (e: MouseEvent) => {
      if (!dragging.current) return;
      lastWidth = clampSidebarWidth(e.clientX);
      onResize(lastWidth);
    };

    const onMouseUp = () => {
      dragging.current = false;
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      if (lastWidth !== null) onResizeEnd?.(lastWidth);
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, [onResize, onResizeEnd]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    // The handle sits on the sidebar's right edge, so Right makes the sidebar wider.
    let step = 0;
    if (event.key === 'ArrowRight') step = SIDEBAR_KEY_STEP;
    else if (event.key === 'ArrowLeft') step = -SIDEBAR_KEY_STEP;
    if (!step) return;
    event.preventDefault();
    const next = clampSidebarWidth(width + step);
    if (next === width) return;
    onResize(next);
    onResizeEnd?.(next);
  };

  return (
    <div
      className="sidebar-resize-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      onMouseDown={onMouseDown}
      onKeyDown={onKeyDown}
    />
  );
}
