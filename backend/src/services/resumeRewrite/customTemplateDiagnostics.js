import { isProgrammingLanguageCategory } from "./technicalSkills.js";

const CANDIDATE_ARRAY_FIELDS = [
  "professionalSummary",
  "workExperience",
  "projects",
  "education",
  "certifications",
  "achievements",
];

const CANDIDATE_FIELDS = new Set([
  "contactInformation",
  "professionalSummary",
  "technicalSkills",
  "programmingLanguages",
  "workExperience",
  "projects",
  "education",
  "certifications",
  "achievements",
]);

const CONTENT_TYPE_TO_FIELD = {
  contact: "contactInformation",
  summary: "professionalSummary",
  skills: "technicalSkills",
  experience: "workExperience",
  projects: "projects",
  education: "education",
  certifications: "certifications",
  achievements: "achievements",
};

const HEADING_PATTERNS = [
  ["contactInformation", /contact|personal information/],
  ["professionalSummary", /summary|profile|objective/],
  ["technicalSkills", /skill|competenc/],
  ["workExperience", /experience|employment|career history/],
  ["projects", /project/],
  ["education", /education|academic/],
  ["certifications", /certification|license/],
  ["achievements", /achievement|award|honou?r/],
];

const SUPPORTED_DESTINATION_KINDS = new Set([
  "cell",
  "paragraphs",
  "table",
]);

const normalizeText = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const hasValue = (value) =>
  (typeof value === "string" && value.trim().length > 0) ||
  (Array.isArray(value) && value.some(hasValue)) ||
  (value &&
    typeof value === "object" &&
    Object.values(value).some(hasValue));

const getFieldItemIds = (candidate, field) => {
  if (CANDIDATE_ARRAY_FIELDS.includes(field)) {
    const items = Array.isArray(candidate?.[field]) ? candidate[field] : [];
    return items.flatMap((item, index) =>
      hasValue(item) ? [`${field}_item_${index + 1}`] : []
    );
  }

  if (field === "technicalSkills") {
    const categories =
      candidate?.technicalSkills &&
      typeof candidate.technicalSkills === "object" &&
      !Array.isArray(candidate.technicalSkills)
        ? Object.entries(candidate.technicalSkills)
            .filter(([, skills]) => hasValue(skills))
            .map(([category]) => category)
        : [];
    return categories.map((_, index) => `technicalSkills_category_${index + 1}`);
  }

  if (field === "programmingLanguages") {
    const categories =
      candidate?.technicalSkills &&
      typeof candidate.technicalSkills === "object" &&
      !Array.isArray(candidate.technicalSkills)
        ? Object.entries(candidate.technicalSkills)
            .filter(
              ([category, skills]) =>
                isProgrammingLanguageCategory(category) && hasValue(skills)
            )
            .map(([category]) => category)
        : [];
    return categories.map(
      (_, index) => `programmingLanguages_category_${index + 1}`
    );
  }

  if (field === "contactInformation") {
    const keyGroups = [
      ["fullName", "full_name", "candidateFullName", "candidateName", "name"],
      ["email"],
      ["phone"],
      ["location"],
      ["linkedIn"],
      ["website"],
      ["portfolio"],
      ["github"],
    ];
    const populatedFields = keyGroups.filter((keys) =>
      keys.some((key) => hasValue(candidate?.[key]))
    );
    return populatedFields.map(
      (_, index) => `contactInformation_item_${index + 1}`
    );
  }

  return [];
};

export const getCandidateItemIds = (candidate, field) =>
  getFieldItemIds(candidate, field);

export const summarizeCandidateStructure = (candidate) => {
  const sections = {};
  for (const field of [
    "contactInformation",
    "professionalSummary",
    "technicalSkills",
    "programmingLanguages",
    "workExperience",
    "projects",
    "education",
    "certifications",
    "achievements",
  ]) {
    const itemIds = getFieldItemIds(candidate, field);
    sections[field] = {
      count: itemIds.length,
      items: itemIds.map((id) => ({
        id,
        semanticField: field,
        sourceProvenance: "unavailable",
      })),
    };
  }
  return {
    sections,
    provenanceNote: "The candidate parsing schema does not retain source locations.",
  };
};

const classifyHeading = (section) => {
  const text = normalizeText(
    [section?.name, ...(Array.isArray(section?.headings) ? section.headings : [])]
      .filter(Boolean)
      .join(" ")
  );
  const match = HEADING_PATTERNS.find(([, pattern]) => pattern.test(text));
  return match ? match[0] : "unknown";
};

const normalizeContentType = (contentType) => {
  const normalized = normalizeText(contentType);
  return CONTENT_TYPE_TO_FIELD[normalized] || "unrecognized";
};

const normalizeCandidateField = (field) => {
  if (Array.isArray(field)) return "contactInformation";
  return CANDIDATE_FIELDS.has(field) ? field : "unrecognized";
};

const normalizeMappingStatus = (status) =>
  ["resolved", "ambiguous", "unresolved"].includes(status)
    ? status
    : "unavailable";

const normalizeConfidence = (confidence) => {
  if (["high", "medium", "low", "none"].includes(confidence)) {
    return confidence;
  }
  return typeof confidence === "number" &&
    confidence >= 0 &&
    confidence <= 1
    ? confidence
    : "unavailable";
};

const normalizeDestinationKind = (kind) =>
  ["cell", "cells", "paragraphs", "table", "blocks", "unresolved", "ambiguous"].includes(
    kind
  )
    ? kind
    : "unavailable";

const getSkipReasonCode = (reason) => {
  if (!reason) return null;
  const text = normalizeText(reason);
  if (text.includes("unsupported")) return "unsupported_destination";
  if (text.includes("ambiguous")) return "ambiguous_destination";
  if (text.includes("no destination found")) return "destination_not_found";
  if (text.includes("multiple") && text.includes("cell")) {
    return "ambiguous_cell_destination";
  }
  if (text.includes("no paragraph matches")) return "heading_not_found";
  if (text.includes("no content blocks")) return "content_not_found";
  if (text.includes("not inside the document body")) return "outside_document_body";
  if (text.includes("missing") || text.includes("invalid")) {
    return "destination_missing_or_invalid";
  }
  if (text.includes("contiguous")) return "destination_not_contiguous";
  if (text.includes("share one")) return "destination_container_mismatch";
  return "other_redacted_reason";
};

const getSkipReasonLabel = (reason) => {
  const text = normalizeText(reason);
  if (text.includes("multiple candidate cells")) return "Multiple candidate cells";
  if (text.includes("multiple") && text.includes("cell")) {
    return "Multiple candidate cell destinations";
  }
  if (text.includes("no destination found")) return "No destination found";
  if (text.includes("unsupported")) return "Unsupported destination kind";
  if (text.includes("ambiguous")) return "Ambiguous destination";
  if (text.includes("no paragraph matches")) return "Heading not found";
  if (text.includes("no content blocks")) return "Content region not found";
  if (text.includes("not inside the document body")) {
    return "Destination outside document body";
  }
  if (text.includes("contiguous")) return "Destination is not contiguous";
  if (text.includes("share one")) return "Destination containers differ";
  if (text.includes("missing") || text.includes("invalid")) {
    return "Destination missing or invalid";
  }
  return reason ? "Other redacted mapping reason" : null;
};

const isStructuralPath = (value) =>
  typeof value === "string" &&
  /^\/w:document(?:\[\d+\])?(?:\/[A-Za-z0-9_:-]+(?:\[\d+\])?)*$/.test(value);

const getDestinationStructuralIds = (destination) => {
  const paths = [
    destination?.xmlPath,
    ...(Array.isArray(destination?.cellPaths) ? destination.cellPaths : []),
    ...(Array.isArray(destination?.paragraphPaths)
      ? destination.paragraphPaths
      : []),
    ...(Array.isArray(destination?.tablePaths) ? destination.tablePaths : []),
    ...(Array.isArray(destination?.cells)
      ? destination.cells.flatMap((cell) => [
          cell?.cellPath,
          ...(Array.isArray(cell?.paragraphPaths) ? cell.paragraphPaths : []),
        ])
      : []),
  ];
  return [...new Set(paths.filter(isStructuralPath))];
};

export const summarizeTemplateMapping = (analysis, mapping) => {
  const analysisSections = Array.isArray(analysis?.sections)
    ? analysis.sections
    : [];
  const mappingSections = Array.isArray(mapping?.sections)
    ? mapping.sections
    : [];

  return analysisSections.map((section, index) => {
    const mapped = mappingSections[index] || {};
    const headingSemantic = classifyHeading(section);
    const analyzerContentType = normalizeContentType(section?.contentType);
    const destination = mapped.targetLocation?.destination;
    const destinationKind = normalizeDestinationKind(destination?.kind);

    return {
      sectionId: `template_section_${index + 1}`,
      headingSemantic,
      analyzerContentType,
      headingContentTypeMismatch:
        headingSemantic === "unknown" || analyzerContentType === "unrecognized"
          ? null
          : headingSemantic !== analyzerContentType,
      analyzerConfidence: normalizeConfidence(section?.confidence),
      candidateDataField: normalizeCandidateField(mapped.candidateDataField),
      mappingStatus: normalizeMappingStatus(mapped.targetLocation?.status),
      mappingConfidence: normalizeConfidence(
        mapped.targetLocation?.confidence
      ),
      destinationKind,
      destinationStructuralIds: getDestinationStructuralIds(destination),
      skipReason: getSkipReasonLabel(mapped.targetLocation?.reason),
      skipReasonCode: getSkipReasonCode(mapped.targetLocation?.reason),
      rendererSupportsDestination:
        SUPPORTED_DESTINATION_KINDS.has(destination?.kind),
    };
  });
};

export const summarizeRendererSection = ({
  sectionId,
  field,
  status,
  destinationKind,
  destination,
  skipReason,
  itemIds,
  fieldBlocked = null,
}) => ({
  sectionId,
  semanticField: normalizeCandidateField(field),
  status,
  destinationKind: normalizeDestinationKind(destinationKind),
  destinationStructuralIds: getDestinationStructuralIds(destination),
  rendererSupportsDestination:
    SUPPORTED_DESTINATION_KINDS.has(destinationKind),
  fieldBlocked,
  skipReason: getSkipReasonLabel(skipReason),
  skipReasonCode: getSkipReasonCode(skipReason),
  candidateItemIds: itemIds,
});
