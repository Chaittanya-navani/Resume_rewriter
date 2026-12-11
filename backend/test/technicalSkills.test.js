import assert from "node:assert/strict";
import test from "node:test";
import { DOMParser } from "@xmldom/xmldom";
import PizZip from "pizzip";
import { mapCustomTemplateSections } from "../src/services/resumeRewrite/mapCustomTemplateSections.js";
import { readCustomTemplateDocumentStructure } from "../src/services/resumeRewrite/readCustomTemplateDocumentStructure.js";
import { renderDynamicCustomTemplate } from "../src/services/resumeRewrite/renderDynamicCustomTemplate.js";
import {
  isProgrammingLanguageCategory,
  recoverTechnicalSkills,
} from "../src/services/resumeRewrite/technicalSkills.js";

test("recovers categorized technical skills from the source resume", () => {
  const resumeText = [
    "TECHNICAL SKILLS",
    "Languages: Python, SQL, JavaScript",
    "Generative AI: Retrieval-Augmented Generation, Prompt Engineering",
    "Libraries & Tools: LangChain, FastAPI",
    "WORK EXPERIENCE",
    "Languages: English, Hindi",
  ].join("\n");

  assert.deepEqual(recoverTechnicalSkills({}, resumeText), {
    Languages: ["Python", "SQL", "JavaScript"],
    "Generative AI": [
      "Retrieval-Augmented Generation",
      "Prompt Engineering",
    ],
    "Libraries & Tools": ["LangChain", "FastAPI"],
  });
});

test("merges recovered source skills without duplicating model output", () => {
  const recovered = recoverTechnicalSkills(
    { languages: ["Python"], "Generative AI": ["RAG"] },
    "TECHNICAL SKILLS\nLanguages: Python, SQL, JavaScript\nGenerative AI: RAG"
  );

  assert.deepEqual(recovered, {
    languages: ["Python", "SQL", "JavaScript"],
    "Generative AI": ["RAG"],
  });
});

test("maps a Languages template section separately from Skills", () => {
  const mapping = mapCustomTemplateSections(
    {
      sections: [
        { name: "Skills", contentType: "skills" },
        { name: "Languages", headings: ["Languages"], contentType: "other" },
      ],
    },
    { elements: [] }
  );

  assert.deepEqual(
    mapping.sections.map(({ candidateDataField }) => candidateDataField),
    ["technicalSkills", "programmingLanguages"]
  );
});

test("recognizes programming-language skill categories", () => {
  assert.equal(isProgrammingLanguageCategory("Languages"), true);
  assert.equal(isProgrammingLanguageCategory("Programming Languages"), true);
  assert.equal(isProgrammingLanguageCategory("Libraries & Tools"), false);
});

test("renders programming languages separately when the template has both sections", async () => {
  const zip = new PizZip();
  zip.file(
    "[Content_Types].xml",
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="xml" ContentType="application/xml"/>
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`
  );
  zip.file(
    "word/document.xml",
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:r><w:t>Skills</w:t></w:r></w:p>
        <w:p><w:r><w:t>Skill placeholder</w:t></w:r></w:p>
        <w:p><w:r><w:t>Languages</w:t></w:r></w:p>
        <w:p><w:r><w:t>Language placeholder</w:t></w:r></w:p>
        <w:sectPr/>
      </w:body>
    </w:document>`
  );
  const template = new Blob([zip.generate({ type: "nodebuffer" })], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  const analysis = {
    sections: [
      { name: "Skills", headings: ["Skills"], contentType: "skills" },
      {
        name: "Languages",
        headings: ["Languages"],
        contentType: "other",
      },
    ],
  };
  const structure = await readCustomTemplateDocumentStructure(template);
  const mapping = mapCustomTemplateSections(analysis, structure);
  const renderedBuffer = await renderDynamicCustomTemplate(
    template,
    {
      technicalSkills: {
        Languages: ["Python", "SQL", "JavaScript"],
        "Generative AI": ["Retrieval-Augmented Generation"],
        "Libraries & Tools": ["LangChain", "FastAPI"],
      },
    },
    analysis,
    mapping
  );
  const renderedZip = new PizZip(renderedBuffer);
  const document = new DOMParser().parseFromString(
    renderedZip.file("word/document.xml").asText(),
    "application/xml"
  );
  const paragraphs = Array.from(
    document.getElementsByTagNameNS(
      "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
      "p"
    )
  ).map((paragraph) =>
    Array.from(
      paragraph.getElementsByTagNameNS(
        "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
        "t"
      )
    )
      .map((text) => text.textContent)
      .join("")
  );

  const skillsHeadingIndex = paragraphs.indexOf("Skills");
  const languagesHeadingIndex = paragraphs.indexOf("Languages");
  const generativeAiIndex = paragraphs.indexOf("Generative AI");
  const programmingLanguagesIndex = paragraphs.indexOf(
    "Python, SQL, JavaScript"
  );

  assert.ok(generativeAiIndex > skillsHeadingIndex);
  assert.ok(generativeAiIndex < languagesHeadingIndex);
  assert.ok(paragraphs.includes("Retrieval-Augmented Generation"));
  assert.ok(programmingLanguagesIndex > languagesHeadingIndex);
  assert.ok(!paragraphs.includes("Skill placeholder"));
  assert.ok(!paragraphs.includes("Language placeholder"));
});
