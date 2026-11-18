export const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export function createGeneratedResume(result) {
  if (
    typeof result?.file !== "string" ||
    !result.file ||
    typeof result.fileName !== "string" ||
    !result.fileName
  ) {
    throw new Error("The generated resume response is invalid.");
  }

  const byteCharacters = atob(result.file);
  const bytes = new Uint8Array(byteCharacters.length);
  for (let index = 0; index < byteCharacters.length; index += 1) {
    bytes[index] = byteCharacters.charCodeAt(index);
  }

  const blob = new Blob([bytes], { type: DOCX_MIME_TYPE });
  if (!blob.size) {
    throw new Error("The generated resume file is empty.");
  }

  return { blob, fileName: result.fileName };
}

export function renderGeneratedResumePreview(blob, container, renderAsync) {
  return renderAsync(blob, container, undefined, { breakPages: true });
}

export function downloadGeneratedResume(
  generatedResume,
  {
    documentRef = document,
    urlApi = URL,
    schedule = setTimeout,
  } = {}
) {
  const url = urlApi.createObjectURL(generatedResume.blob);
  try {
    const anchor = documentRef.createElement("a");
    anchor.href = url;
    anchor.download = generatedResume.fileName;
    anchor.click();
    schedule(() => urlApi.revokeObjectURL(url), 1000);
  } catch (error) {
    urlApi.revokeObjectURL(url);
    throw error;
  }
}
