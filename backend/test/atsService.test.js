import assert from "node:assert/strict";
import { OutputParserException } from "@langchain/core/output_parsers";
import { describe, test } from "node:test";
import {
  AtsServiceError,
  createAtsService,
  validateAtsAnalysis,
} from "../src/services/atsService.js";
import {
  AtsPdfError,
  extractAtsPdfText,
} from "../src/services/atsPdfService.js";

const VALID_ANALYSIS = {
  name: "Ada Lovelace",
  jobDescriptionMatch: "84%",
  candidateSummary: "An experienced software engineer.",
  experienceAssessment: "Experience aligns with the role.",
  missingKeywords: ["Kubernetes"],
  matchingKeyword: ["JavaScript"],
};

function createPdfBuffer(text) {
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n`;
  pdf += `startxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf);
}

describe("ATS PDF extraction", () => {
  test("extracts text using PdfReader.parseBuffer", async () => {
    const text = await extractAtsPdfText(createPdfBuffer("ATS extraction works"));

    assert.match(text, /ATS extraction works/);
  });

  test("rejects malformed PDFs reported by PdfReader", async () => {
    class MalformedPdfReader {
      parseBuffer(_buffer, callback) {
        callback(new Error("malformed PDF"));
      }
    }

    await assert.rejects(
      extractAtsPdfText(
        Buffer.from("%PDF-1.4\nmalformed"),
        { PdfReaderClass: MalformedPdfReader }
      ),
      (error) => error instanceof AtsPdfError && error.status === 422
    );
  });

  test("converts synchronous parser failures to unreadable-PDF errors", async () => {
    class FailingPdfReader {
      parseBuffer() {
        throw new Error("parser failure");
      }
    }

    await assert.rejects(
      extractAtsPdfText(
        Buffer.from("%PDF-1.4\ncontent"),
        { PdfReaderClass: FailingPdfReader }
      ),
      (error) => error instanceof AtsPdfError && error.status === 422
    );
  });

  test("rejects empty extraction results", async () => {
    class EmptyPdfReader {
      parseBuffer(_buffer, callback) {
        callback(null, null);
      }
    }

    await assert.rejects(
      extractAtsPdfText(
        Buffer.from("%PDF-1.4\ncontent"),
        { PdfReaderClass: EmptyPdfReader }
      ),
      (error) => error instanceof AtsPdfError && error.status === 422
    );
  });
});

describe("ATS analysis service", () => {
  test("passes extracted resume text and job description to the analysis provider", async () => {
    let received;
    const service = createAtsService({
      extractText: async () => "Extracted resume text",
      analyze: async (jobDescription, extractedText) => {
        received = { jobDescription, extractedText };
        return VALID_ANALYSIS;
      },
    });

    const result = await service.analyze({
      fileBuffer: Buffer.from("%PDF-1.4"),
      jobDescription: "  Software engineer role  ",
    });

    assert.deepEqual(received, {
      jobDescription: "Software engineer role",
      extractedText: "Extracted resume text",
    });
    assert.deepEqual(result, VALID_ANALYSIS);
  });

  test("rejects missing and blank job descriptions", async () => {
    const service = createAtsService({
      extractText: async () => "resume text",
      analyze: async () => VALID_ANALYSIS,
    });

    for (const jobDescription of [undefined, "", " \n "]) {
      await assert.rejects(
        service.analyze({
          fileBuffer: Buffer.from("%PDF-1.4"),
          jobDescription,
        }),
        (error) => error instanceof AtsServiceError && error.status === 400
      );
    }
  });

  test("propagates PDF extraction failures without invoking Gemini", async () => {
    let providerCalled = false;
    const service = createAtsService({
      extractText: async () => {
        throw new AtsPdfError();
      },
      analyze: async () => {
        providerCalled = true;
        return VALID_ANALYSIS;
      },
    });

    await assert.rejects(
      service.analyze({
        fileBuffer: Buffer.from("%PDF-1.4"),
        jobDescription: "A role",
      }),
      (error) => error instanceof AtsPdfError && error.status === 422
    );
    assert.equal(providerCalled, false);
  });

  test("maps Gemini provider rejections to 502 without exposing provider details", async () => {
    const service = createAtsService({
      extractText: async () => "resume text",
      analyze: async () => {
        throw new Error("provider response included secret details");
      },
    });

    await assert.rejects(
      service.analyze({
        fileBuffer: Buffer.from("%PDF-1.4"),
        jobDescription: "A role",
      }),
      (error) =>
        error.status === 502 &&
        error.code === "GEMINI_PROVIDER_FAILURE" &&
        !error.message.includes("secret")
    );
  });

  test("maps Gemini timeouts to 504", async () => {
    const service = createAtsService({
      extractText: async () => "resume text",
      analyze: async () => {
        const error = new Error("request timed out");
        error.name = "TimeoutError";
        throw error;
      },
    });

    await assert.rejects(
      service.analyze({
        fileBuffer: Buffer.from("%PDF-1.4"),
        jobDescription: "A role",
      }),
      (error) => error.status === 504 && error.code === "GEMINI_TIMEOUT"
    );
  });

  test("maps JSON parser failures to 422", async () => {
    const service = createAtsService({
      extractText: async () => "resume text",
      analyze: async () => {
        throw new OutputParserException("Invalid JSON with sensitive output");
      },
    });

    await assert.rejects(
      service.analyze({
        fileBuffer: Buffer.from("%PDF-1.4"),
        jobDescription: "A role",
      }),
      (error) =>
        error.status === 422 &&
        error.code === "INVALID_MODEL_OUTPUT" &&
        !error.message.includes("sensitive")
    );
  });

  test("rejects missing fields and unexpected model responses", () => {
    for (const result of [
      undefined,
      [],
      { ...VALID_ANALYSIS, name: "" },
      { ...VALID_ANALYSIS, jobDescriptionMatch: 84 },
      { ...VALID_ANALYSIS, jobDescriptionMatch: "101%" },
      { ...VALID_ANALYSIS, candidateSummary: undefined },
      { ...VALID_ANALYSIS, missingKeywords: "Kubernetes" },
      { ...VALID_ANALYSIS, matchingKeyword: [""] },
    ]) {
      assert.throws(
        () => validateAtsAnalysis(result),
        (error) => error.status === 422 && error.code === "INVALID_MODEL_OUTPUT"
      );
    }
  });

  test("returns only the existing ATS analysis fields", () => {
    const result = validateAtsAnalysis({
      ...VALID_ANALYSIS,
      additionalModelField: "not part of the ATS response contract",
    });

    assert.deepEqual(Object.keys(result), [
      "name",
      "jobDescriptionMatch",
      "candidateSummary",
      "experienceAssessment",
      "missingKeywords",
      "matchingKeyword",
    ]);
  });
});
