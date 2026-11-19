import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CUSTOM_TEMPLATE_FILE_TYPES } from "../../utils/customTemplateFileTypes.js";

const PDF_TO_DOCX_TIMEOUT_MS = 60_000;
export const resolvePythonExecutable = () =>
  process.env.PDF_TO_DOCX_PYTHON ||
  (process.platform === "win32" ? "python" : "python3");
const PDF_TO_DOCX_SCRIPT = [
  "import sys",
  "from pdf2docx import Converter",
  "converter = Converter(sys.argv[1])",
  "try:",
  "    converter.convert(sys.argv[2])",
  "finally:",
  "    converter.close()",
].join("\n");

const convertPdfToDocx = (
  inputPath,
  outputPath,
  pythonExecutable = resolvePythonExecutable()
) =>
  new Promise((resolve, reject) => {
    let timedOut = false;
    const conversionProcess = spawn(
      pythonExecutable,
      ["-c", PDF_TO_DOCX_SCRIPT, inputPath, outputPath],
      { stdio: "ignore", windowsHide: true }
    );
    const timeout = setTimeout(() => {
      timedOut = true;
      conversionProcess.kill();
    }, PDF_TO_DOCX_TIMEOUT_MS);

    conversionProcess.once("error", (error) => {
      clearTimeout(timeout);
      reject(
        new Error(
          `Unable to start PDF conversion with "${pythonExecutable}". Install Python and the project requirements, or set PDF_TO_DOCX_PYTHON.`,
          { cause: error }
        )
      );
    });
    conversionProcess.once("close", (exitCode) => {
      clearTimeout(timeout);
      if (timedOut) {
        reject(new Error("PDF-to-DOCX conversion exceeded the 60-second limit"));
      } else if (exitCode !== 0) {
        reject(
          new Error(
            `PDF-to-DOCX conversion failed with exit code ${exitCode}. Verify the PDF and the pdf2docx installation.`
          )
        );
      } else {
        resolve();
      }
    });
  });

export const prepareCustomTemplateForTransformation = async (
  file,
  fileType,
  {
    createTemporaryDirectory = (prefix) => mkdtemp(prefix),
    convertPdf = convertPdfToDocx,
  } = {}
) => {
  const fileTypeInfo = CUSTOM_TEMPLATE_FILE_TYPES[fileType];
  if (!fileTypeInfo) {
    throw new Error("Custom template must be a DOCX or PDF file");
  }
  if (fileType === "docx") return file;

  const temporaryDirectory = await createTemporaryDirectory(
    path.join(os.tmpdir(), "resume-custom-template-")
  );
  const inputPath = path.join(temporaryDirectory, "template.pdf");
  const outputPath = path.join(temporaryDirectory, "template.docx");

  try {
    await writeFile(inputPath, Buffer.from(await file.arrayBuffer()), {
      flag: "wx",
    });
    await convertPdf(inputPath, outputPath);
    const docxBuffer = await readFile(outputPath);
    if (!docxBuffer.length) {
      throw new Error("PDF-to-DOCX conversion produced an empty document");
    }
    return new Blob([docxBuffer], {
      type: CUSTOM_TEMPLATE_FILE_TYPES.docx.mimeType,
    });
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
};
