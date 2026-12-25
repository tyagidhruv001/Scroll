import React from 'react';
import { View } from 'react-native';

export interface PdfDropZoneProps {
  disabled?: boolean;
  onFileDropped: (file: unknown) => void;
  onDragStateChange?: (active: boolean) => void;
  children: React.ReactNode;
}

/**
 * Native passthrough (drag-and-drop PDF dropzone is Web-only).
 */
export function PdfDropZone({ children }: PdfDropZoneProps) {
  return <View>{children}</View>;
}
