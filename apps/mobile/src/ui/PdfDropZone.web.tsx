import React, { useRef } from 'react';
import type { PdfDropZoneProps } from './PdfDropZone';

/**
 * Web-only drag-and-drop wrapper for local PDF uploads.
 */
export function PdfDropZone({
  disabled = false,
  onFileDropped,
  onDragStateChange,
  children,
}: PdfDropZoneProps) {
  const depthRef = useRef(0);

  return (
    <div
      onDragEnter={(event) => {
        if (disabled) return;
        event.preventDefault();
        depthRef.current += 1;
        onDragStateChange?.(true);
      }}
      onDragOver={(event) => {
        if (disabled) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(event) => {
        if (disabled) return;
        event.preventDefault();
        depthRef.current = Math.max(0, depthRef.current - 1);
        if (depthRef.current === 0) {
          onDragStateChange?.(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        depthRef.current = 0;
        onDragStateChange?.(false);
        if (disabled) return;
        const file = event.dataTransfer.files?.[0];
        if (file) {
          onFileDropped(file);
        }
      }}
    >
      {children}
    </div>
  );
}
