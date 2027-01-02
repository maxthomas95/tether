import { useCallback, useEffect, useState, type DragEvent, type RefObject } from 'react';

/** Receives files for the session in this pane. */
export type AttachFiles = (sessionId: string, files: File[]) => void;

export const PASTED_PICTURE = 'screenshot.png';

/** A picture from the clipboard has no name of its own; Chromium calls it image.png. */
function nameFromClipboard(file: File): File {
  return file.name === 'image.png' ? new File([file], PASTED_PICTURE, { type: file.type }) : file;
}

/**
 * Files pasted into or dropped on one pane. A paste that carries text is left
 * alone, so copying from a spreadsheet, which offers both, still pastes text.
 */
export function usePaneFiles(
  container: RefObject<HTMLElement | null>,
  sessionId: string | null,
  onAttachFiles?: AttachFiles,
  onDropped?: () => void,
) {
  const [draggedCount, setDraggedCount] = useState(0);

  useEffect(() => {
    const element = container.current;
    if (!element || !sessionId || !onAttachFiles) return;
    const handlePaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length === 0 || event.clipboardData?.types.includes('text/plain')) return;
      event.preventDefault();
      event.stopPropagation();
      onAttachFiles(sessionId, files.map(nameFromClipboard));
    };
    // Capture, because xterm handles the paste on the way up.
    element.addEventListener('paste', handlePaste, true);
    return () => element.removeEventListener('paste', handlePaste, true);
  }, [container, sessionId, onAttachFiles]);

  const accepts = (event: DragEvent) => !!sessionId && !!onAttachFiles && event.dataTransfer.types.includes('Files');

  const onDragOver = (event: DragEvent) => {
    if (!accepts(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    setDraggedCount([...event.dataTransfer.items].filter(item => item.kind === 'file').length || 1);
  };
  const onDragLeave = useCallback((event: DragEvent) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDraggedCount(0);
  }, []);
  const onDrop = (event: DragEvent) => {
    setDraggedCount(0);
    if (!accepts(event)) return;
    event.preventDefault();
    event.stopPropagation();
    onAttachFiles!(sessionId!, [...event.dataTransfer.files]);
    onDropped?.();
  };

  return { draggedCount, dropHandlers: { onDragOver, onDragLeave, onDrop } };
}
