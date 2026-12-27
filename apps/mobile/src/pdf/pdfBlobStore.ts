/**
 * Native stub — on Android/iOS, original PDFs live on disk at `DocumentMeta.sourceUri`
 * (`Paths.document/pdfs/<sha256>.pdf`) and will be rendered by T3-Native (`pdf-engine`).
 */
export async function savePdfBlob(_documentId: string, _blob: Blob): Promise<boolean> {
  return false;
}

export async function getPdfBlob(_documentId: string): Promise<Blob | null> {
  return null;
}

export async function listPdfBlobIds(): Promise<string[]> {
  return [];
}

export async function deletePdfBlob(_documentId: string): Promise<void> {
  // No-op on native.
}
