import assert from "node:assert/strict";
import test from "node:test";
import PizZip from "pizzip";
import { extractCustomTemplateStructure } from "../src/services/resumeRewrite/extractCustomTemplateStructure.js";

const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const imageParagraph = `<w:p>
  <w:r><w:t>Before image</w:t></w:r>
  <w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="914400"/>
    <wp:docPr id="1" name="Profile" descr="Candidate portrait"/>
    <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
      <pic:pic><pic:blipFill><a:blip r:embed="rIdImage"/></pic:blipFill></pic:pic>
    </a:graphicData></a:graphic>
  </wp:inline></w:drawing></w:r>
  <w:r><w:t>After image</w:t></w:r>
</w:p>`;

function createDocxWithImage() {
  const zip = new PizZip();
  zip.file(
    "[Content_Types].xml",
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Default Extension="png" ContentType="image/png"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`
  );
  zip.file(
    "_rels/.rels",
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rIdRoot" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
    </Relationships>`
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <w:document
      xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
      xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
      xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
      xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
      <w:body>${imageParagraph}<w:sectPr/></w:body>
    </w:document>`
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rIdImage" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/profile.png"/>
    </Relationships>`
  );
  zip.file("word/media/profile.png", Buffer.from("image bytes are not needed"));
  return new Blob([zip.generate({ type: "nodebuffer" })], {
    type: DOCX_MIME_TYPE,
  });
}

test("template analysis HTML keeps image placeholders without embedding image data", async () => {
  const result = await extractCustomTemplateStructure(createDocxWithImage());

  assert.equal(result.imageCount, 1);
  assert.match(result.html, /Before image[\s\S]*<img[\s\S]*After image/);
  assert.match(result.html, /src="template-image-placeholder:1"/);
  assert.match(result.html, /data-template-image-index="1"/);
  assert.match(result.html, /data-template-image-content-type="image\/png"/);
  assert.match(result.html, /alt="Candidate portrait"/);
  assert.doesNotMatch(result.html, /data:image\/[^;]+;base64,/i);
});
