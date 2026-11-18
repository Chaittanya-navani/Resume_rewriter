import assert from "node:assert/strict";
import test from "node:test";
import {
  createGeneratedResume,
  DOCX_MIME_TYPE,
  downloadGeneratedResume,
  renderGeneratedResumePreview,
} from "./generatedResume.mjs";

test("creates the preview/download document from the API's base64 DOCX", async () => {
  const originalBytes = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff]);
  const generatedResume = createGeneratedResume({
    file: Buffer.from(originalBytes).toString("base64"),
    fileName: "candidate_resume.docx",
  });

  assert.equal(generatedResume.fileName, "candidate_resume.docx");
  assert.equal(generatedResume.blob.type, DOCX_MIME_TYPE);
  assert.deepEqual(
    new Uint8Array(await generatedResume.blob.arrayBuffer()),
    originalBytes
  );
});

test("preparing the generated resume does not create a browser download", () => {
  let downloadTriggered = false;
  const originalCreateObjectURL = URL.createObjectURL;
  URL.createObjectURL = () => {
    downloadTriggered = true;
    return "blob:unexpected";
  };

  try {
    const generatedResume = createGeneratedResume({
      file: Buffer.from([1, 2, 3]).toString("base64"),
      fileName: "candidate_resume.docx",
    });

    assert.ok(generatedResume.blob.size > 0);
    assert.equal(downloadTriggered, false);
  } finally {
    URL.createObjectURL = originalCreateObjectURL;
  }
});

test("renders the retained DOCX with page breaks for a multi-page preview", async () => {
  const generatedResume = createGeneratedResume({
    file: Buffer.from([1, 2, 3]).toString("base64"),
    fileName: "candidate_resume.docx",
  });
  const container = {};
  let renderArguments;

  await renderGeneratedResumePreview(
    generatedResume.blob,
    container,
    async (...args) => {
      renderArguments = args;
    }
  );

  assert.equal(renderArguments[0], generatedResume.blob);
  assert.equal(renderArguments[1], container);
  assert.deepEqual(renderArguments[3], { breakPages: true });
});

test("downloads the retained DOCX blob without making another request", () => {
  const blob = new Blob(["original DOCX bytes"], { type: DOCX_MIME_TYPE });
  const generatedResume = { blob, fileName: "candidate_resume.docx" };
  const downloadEvents = [];
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = () => {
    fetchCalls += 1;
    throw new Error("Downloading a retained resume must not fetch again");
  };
  const urlApi = {
    createObjectURL(downloadBlob) {
      assert.equal(downloadBlob, blob);
      return "blob:generated-resume";
    },
    revokeObjectURL(url) {
      downloadEvents.push(["revoke", url]);
    },
  };
  const documentRef = {
    createElement(tagName) {
      assert.equal(tagName, "a");
      return {
        click() {
          downloadEvents.push(["download", this.href, this.download]);
        },
      };
    },
  };
  const schedule = (callback, delay) => {
    assert.equal(delay, 1000);
    callback();
  };

  try {
    downloadGeneratedResume(generatedResume, { documentRef, urlApi, schedule });

    assert.equal(fetchCalls, 0);
    assert.deepEqual(downloadEvents, [
      ["download", "blob:generated-resume", "candidate_resume.docx"],
      ["revoke", "blob:generated-resume"],
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects an invalid API response rather than pretending a resume was generated", () => {
  assert.throws(
    () => createGeneratedResume({ file: "", fileName: "resume.docx" }),
    /generated resume response is invalid/
  );
});
