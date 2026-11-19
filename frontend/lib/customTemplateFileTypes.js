export const CUSTOM_TEMPLATE_FILE_TYPES = {
  docx: {
    extension: ".docx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  pdf: {
    extension: ".pdf",
    mimeType: "application/pdf",
  },
};

export const getCustomTemplateFileType = (fileName, mimeType) => {
  const normalizedFileName = String(fileName || "").toLowerCase();
  return (
    Object.entries(CUSTOM_TEMPLATE_FILE_TYPES).find(
      ([, type]) =>
        normalizedFileName.endsWith(type.extension) &&
        mimeType === type.mimeType
    )?.[0] || null
  );
};

export const getCustomTemplateFileTypeFromExtension = (fileName) => {
  const normalizedFileName = String(fileName || "").toLowerCase();
  return (
    Object.entries(CUSTOM_TEMPLATE_FILE_TYPES).find(([, type]) =>
      normalizedFileName.endsWith(type.extension)
    )?.[0] || null
  );
};

export const getStoredCustomTemplateFileType = (template) => {
  if (template?.fileType) {
    return Object.hasOwn(CUSTOM_TEMPLATE_FILE_TYPES, template.fileType)
      ? template.fileType
      : null;
  }
  return getCustomTemplateFileTypeFromExtension(
    template?.storedFileName || template?.originalFileName
  );
};
