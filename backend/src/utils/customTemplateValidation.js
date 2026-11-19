import PizZip from "pizzip";

const PDF_SIGNATURE = Buffer.from("%PDF-");

export function isUsableCustomTemplate(fileType, fileBuffer) {
  if (!Buffer.isBuffer(fileBuffer) || !fileBuffer.length) {
    return false;
  }

  if (fileType === "pdf") {
    return fileBuffer
      .subarray(0, Math.min(fileBuffer.length, 1024))
      .includes(PDF_SIGNATURE);
  }

  if (fileType !== "docx") {
    return false;
  }

  try {
    return Boolean(new PizZip(fileBuffer).file("word/document.xml"));
  } catch {
    return false;
  }
}
