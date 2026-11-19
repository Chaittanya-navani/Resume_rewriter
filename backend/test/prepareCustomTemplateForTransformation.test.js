import assert from "node:assert/strict";
import { File } from "node:buffer";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  prepareCustomTemplateForTransformation,
  resolvePythonExecutable,
} from "../src/services/resumeRewrite/prepareCustomTemplateForTransformation.js";

const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

test("passes DOCX files through without conversion", async () => {
  const file = new File(["docx"], "template.docx", { type: DOCX_MIME_TYPE });

  assert.equal(
    await prepareCustomTemplateForTransformation(file, "docx"),
    file
  );
});

test("resolves the configured Python executable when conversion is requested", () => {
  const previous = process.env.PDF_TO_DOCX_PYTHON;
  process.env.PDF_TO_DOCX_PYTHON = "configured-python";
  try {
    assert.equal(resolvePythonExecutable(), "configured-python");
  } finally {
    if (previous === undefined) {
      delete process.env.PDF_TO_DOCX_PYTHON;
    } else {
      process.env.PDF_TO_DOCX_PYTHON = previous;
    }
  }
});

test("cleans up temporary conversion files after a conversion failure", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "resume-pdf-cleanup-test-"));
  const temporaryDirectory = path.join(root, "conversion");
  const file = new File(["%PDF-1.7"], "template.pdf", {
    type: "application/pdf",
  });

  try {
    await assert.rejects(
      prepareCustomTemplateForTransformation(file, "pdf", {
        createTemporaryDirectory: async () => {
          await mkdir(temporaryDirectory);
          return temporaryDirectory;
        },
        convertPdf: async (inputPath) => {
          assert.equal(await readFile(inputPath, "utf8"), "%PDF-1.7");
          throw new Error("simulated conversion failure");
        },
      }),
      /simulated conversion failure/
    );
    await assert.rejects(access(temporaryDirectory), { code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("returns a DOCX blob after a successful conversion", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "resume-pdf-success-test-"));
  const temporaryDirectory = path.join(root, "conversion");
  const file = new File(["%PDF-1.7"], "template.pdf", {
    type: "application/pdf",
  });
  const docxBytes = Buffer.from("converted document");

  try {
    const converted = await prepareCustomTemplateForTransformation(
      file,
      "pdf",
      {
        createTemporaryDirectory: async () => {
          await mkdir(temporaryDirectory);
          return temporaryDirectory;
        },
        convertPdf: async (_inputPath, outputPath) => {
          await writeFile(outputPath, docxBytes);
        },
      }
    );

    assert.equal(converted.type, DOCX_MIME_TYPE);
    assert.deepEqual(
      Buffer.from(await converted.arrayBuffer()),
      docxBytes
    );
    await assert.rejects(access(temporaryDirectory), { code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
