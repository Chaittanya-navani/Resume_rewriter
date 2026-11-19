import assert from "node:assert/strict";
import test from "node:test";
import {
  getCandidateItemIds,
  summarizeCandidateStructure,
  summarizeRendererSection,
  summarizeTemplateMapping,
} from "./customTemplateDiagnostics.js";

test("candidate diagnostics expose field membership and IDs without candidate text", () => {
  const candidate = {
    fullName: "Private Candidate",
    email: "private@example.test",
    education: [{ degree: "Private Degree", institution: "Private School" }],
    projects: [{ project: "Private Project" }],
  };
  const summary = summarizeCandidateStructure(candidate);
  const serialized = JSON.stringify(summary);

  assert.deepEqual(getCandidateItemIds(candidate, "education"), [
    "education_item_1",
  ]);
  assert.deepEqual(getCandidateItemIds(candidate, "projects"), [
    "projects_item_1",
  ]);
  assert.equal(summary.sections.education.items[0].semanticField, "education");
  assert.equal(summary.sections.projects.items[0].semanticField, "projects");
  assert.equal(summary.sections.education.items[0].sourceProvenance, "unavailable");
  assert.equal(serialized.includes("Private Candidate"), false);
  assert.equal(serialized.includes("private@example.test"), false);
  assert.equal(serialized.includes("Private Degree"), false);
  assert.equal(serialized.includes("Private Project"), false);
});

test("template mapping diagnostics classify heading/content-type mismatches safely", () => {
  const summary = summarizeTemplateMapping(
    {
      sections: [
        {
          name: "Education",
          headings: ["Education"],
          contentType: "projects",
        },
      ],
    },
    {
      sections: [
        {
          candidateDataField: "projects",
          targetLocation: {
            status: "resolved",
            confidence: "high",
            destination: {
              kind: "blocks",
              paragraphPaths: ["/w:document[1]/w:body[1]/w:p[4]"],
            },
          },
        },
      ],
    }
  );

  assert.deepEqual(summary[0], {
    sectionId: "template_section_1",
    headingSemantic: "education",
    analyzerContentType: "projects",
    headingContentTypeMismatch: true,
    analyzerConfidence: "unavailable",
    candidateDataField: "projects",
    mappingStatus: "resolved",
    mappingConfidence: "high",
    destinationKind: "blocks",
    destinationStructuralIds: ["/w:document[1]/w:body[1]/w:p[4]"],
    skipReason: null,
    skipReasonCode: null,
    rendererSupportsDestination: false,
  });
  assert.equal(JSON.stringify(summary).includes("Education"), false);
});

test("renderer diagnostics carry item IDs and skip codes without raw headings", () => {
  const result = summarizeRendererSection({
    sectionId: "template_section_2",
    field: "education",
    status: "skipped",
    destinationKind: "cells",
    destination: { cellPaths: ["/w:document[1]/w:body[1]/w:tbl[1]/w:tr[1]/w:tc[2]"] },
    skipReason: "unsupported or ambiguous destination kind: cells",
    itemIds: ["education_item_1"],
  });

  assert.equal(result.semanticField, "education");
  assert.equal(result.rendererSupportsDestination, false);
  assert.equal(result.fieldBlocked, null);
  assert.equal(result.skipReasonCode, "unsupported_destination");
  assert.deepEqual(result.candidateItemIds, ["education_item_1"]);
  assert.equal(JSON.stringify(result).includes("unsupported or ambiguous"), false);
});
