import { randomBytes } from "node:crypto";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import PizZip from "pizzip";
import sharp from "sharp";
import {
  getCandidateItemIds,
  summarizeCandidateStructure,
  summarizeRendererSection,
} from "./customTemplateDiagnostics.js";
import { isProgrammingLanguageCategory } from "./technicalSkills.js";

const WORD_NAMESPACE =
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const DRAWING_NAMESPACE =
  "http://schemas.openxmlformats.org/drawingml/2006/main";
const WORD_DRAWING_NAMESPACE =
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const PICTURE_NAMESPACE =
  "http://schemas.openxmlformats.org/drawingml/2006/picture";
const VML_NAMESPACE = "urn:schemas-microsoft-com:vml";
const VML_OFFICE_NAMESPACE = "urn:schemas-microsoft-com:office:office";
const WORD_2010_NAMESPACE =
  "http://schemas.microsoft.com/office/word/2010/wordml";
const OFFICE_RELATIONSHIP_NAMESPACE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_RELATIONSHIPS_NAMESPACE =
  "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES_NAMESPACE =
  "http://schemas.openxmlformats.org/package/2006/content-types";
const IMAGE_CONTENT_TYPES = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/gif", "gif"],
  ["image/bmp", "bmp"],
  ["image/tiff", "tif"],
]);
const EMU_PER_INCH = 914400;
const paragraphIdRegistry = new WeakMap();
const sectionDiagnosticIds = new WeakMap();

const getWordChildren = (node, localName) => {
  const children = [];
  for (let index = 0; index < (node?.childNodes?.length || 0); index += 1) {
    const child = node.childNodes[index];
    if (
      child.nodeType === 1 &&
      child.namespaceURI === WORD_NAMESPACE &&
      (!localName || child.localName === localName)
    ) {
      children.push(child);
    }
  }
  return children;
};

const getDescendants = (node, localName) => {
  const elements = [];
  const visit = (current) => {
    if (!current?.childNodes) return;
    for (let index = 0; index < (current.childNodes?.length || 0); index += 1) {
      const child = current.childNodes[index];
      if (child.nodeType === 1) {
        if (
          child.namespaceURI === WORD_NAMESPACE &&
          child.localName === localName
        ) {
          elements.push(child);
        }
        visit(child);
      }
    }
  };
  visit(node);
  return elements;
};

const getAllDescendants = (node, namespaceURI, localName) => {
  const elements = [];
  const visit = (current) => {
    if (!current?.childNodes) return;
    for (let index = 0; index < current.childNodes.length; index += 1) {
      const child = current.childNodes[index];
      if (child.nodeType !== 1) continue;
      if (
        (!namespaceURI || child.namespaceURI === namespaceURI) &&
        (!localName || child.localName === localName)
      ) {
        elements.push(child);
      }
      visit(child);
    }
  };
  visit(node);
  return elements;
};

const getParagraphIdAttribute = (paragraph) => {
  for (const attribute of Array.from(paragraph.attributes || [])) {
    if (
      attribute.namespaceURI === WORD_2010_NAMESPACE &&
      attribute.localName === "paraId"
    ) {
      return attribute;
    }
  }
  return paragraph.getAttributeNode?.("w14:paraId") || null;
};

const collectParagraphIds = (document) => {
  const ids = new Set();
  for (const paragraph of getAllDescendants(
    document,
    WORD_NAMESPACE,
    "p"
  )) {
    const attribute = getParagraphIdAttribute(paragraph);
    if (attribute?.value) ids.add(attribute.value);
  }
  return ids;
};

const createUniqueParagraphId = (usedIds) => {
  let id;
  do {
    id = randomBytes(4).toString("hex").toUpperCase();
  } while (id === "00000000" || usedIds.has(id));
  usedIds.add(id);
  return id;
};

const regenerateClonedParagraphIds = (clone) => {
  const document = clone.ownerDocument;
  const usedIds = paragraphIdRegistry.get(document);
  if (!usedIds) {
    throw new Error("Custom DOCX paragraph ID registry is not initialized");
  }

  const paragraphs = [
    ...(clone.namespaceURI === WORD_NAMESPACE && clone.localName === "p"
      ? [clone]
      : []),
    ...getAllDescendants(clone, WORD_NAMESPACE, "p"),
  ];
  for (const paragraph of paragraphs) {
    const attribute = getParagraphIdAttribute(paragraph);
    if (!attribute) continue;

    const id = createUniqueParagraphId(usedIds);
    if (attribute.namespaceURI === WORD_2010_NAMESPACE) {
      paragraph.setAttributeNS(WORD_2010_NAMESPACE, attribute.name, id);
    } else {
      paragraph.setAttribute(attribute.name, id);
    }
  }
};

const validateUniqueParagraphIds = (document) => {
  const counts = new Map();
  for (const paragraph of getAllDescendants(
    document,
    WORD_NAMESPACE,
    "p"
  )) {
    const attribute = getParagraphIdAttribute(paragraph);
    if (attribute?.value) {
      counts.set(attribute.value, (counts.get(attribute.value) || 0) + 1);
    }
  }
  const duplicates = [...counts].filter(([, count]) => count > 1);
  if (duplicates.length) {
    const summary = duplicates
      .slice(0, 10)
      .map(([id, count]) => `${id} (${count} occurrences)`)
      .join(", ");
    throw new Error(
      `Generated custom DOCX has duplicate w14:paraId values in word/document.xml: ${summary}`
    );
  }
};

const hasVisualContent = (node) =>
  getAllDescendants(node, WORD_NAMESPACE, "drawing").length > 0 ||
  getAllDescendants(node, WORD_NAMESPACE, "pict").length > 0;

const isInsideTextBox = (node) => {
  let current = node?.parentNode;
  while (current?.nodeType === 1) {
    if (
      current.namespaceURI === WORD_NAMESPACE &&
      current.localName === "txbxContent"
    ) {
      return true;
    }
    current = current.parentNode;
  }
  return false;
};

const isUsableParagraphPrototype = (paragraph) =>
  paragraph?.localName === "p" &&
  !hasVisualContent(paragraph) &&
  !isInsideTextBox(paragraph);

const removeVisualContent = (node) => {
  const visuals = [
    ...getAllDescendants(node, WORD_NAMESPACE, "drawing"),
    ...getAllDescendants(node, WORD_NAMESPACE, "pict"),
  ];
  for (const visual of visuals) {
    if (visual.parentNode) visual.parentNode.removeChild(visual);
  }
};

const getParagraphText = (paragraph) =>
  getDescendants(paragraph, "t")
    .map((textNode) => textNode.textContent || "")
    .join("");

const markParagraphGenerated = (paragraph, generated) => {
  let current = paragraph;
  while (current?.nodeType === 1) {
    if (
      current.namespaceURI === WORD_NAMESPACE &&
      current.localName === "p"
    ) {
      generated.add(current);
    }
    current = current.parentNode;
  }
  for (const nestedParagraph of getDescendants(paragraph, "p")) {
    generated.add(nestedParagraph);
  }
};

const hasYearLikeText = (node) =>
  /\b(?:19|20)\d{2}\b/.test(getParagraphText(node));

const normalizeText = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const getParagraphProperties = (paragraph) =>
  getWordChildren(paragraph, "pPr")[0] || null;

const getRunProperties = (paragraph) => {
  const run = getDescendants(paragraph, "r")[0];
  return run ? getWordChildren(run, "rPr")[0] : null;
};

const getWordAttribute = (element, name) =>
  element?.getAttributeNS(WORD_NAMESPACE, name) ||
  element?.getAttribute(`w:${name}`) ||
  null;

const sanitizeAchievementParagraph = (paragraph) => {
  const properties = getParagraphProperties(paragraph);
  if (properties) {
    const style = getWordChildren(properties, "pStyle")[0];
    const styleId = getWordAttribute(style, "val") || "";
    if (
      styleId &&
      !/^(normal|bodytext|listparagraph|listbullet\d*|listnumber\d*)$/i.test(
        styleId
      )
    ) {
      properties.removeChild(style);
    }

    const alignment = getWordChildren(properties, "jc")[0];
    if (getWordAttribute(alignment, "val") === "center") {
      properties.removeChild(alignment);
    }
  }

  const runProperties = getRunProperties(paragraph);
  if (runProperties) {
    for (const propertyName of [
      "b",
      "bCs",
      "sz",
      "szCs",
      "rFonts",
      "rStyle",
    ]) {
      for (const property of getWordChildren(runProperties, propertyName)) {
        runProperties.removeChild(property);
      }
    }
  }
};

const replaceParagraphText = (
  paragraph,
  value,
  labelPrefix = ""
) => {
  const sourceRuns = getDescendants(paragraph, "r");
  const sourceTextNodes = getDescendants(paragraph, "t");
  const sourceText = getParagraphText(paragraph);
  const runAtTextOffset = (offset) => {
    let textOffset = 0;
    for (const run of sourceRuns) {
      const runText = getParagraphText(run);
      if (offset >= textOffset && offset < textOffset + runText.length) {
        return run;
      }
      textOffset += runText.length;
    }
    return null;
  };
  const labelOffset = labelPrefix
    ? sourceText.indexOf(labelPrefix.trim())
    : -1;
  const labelRun =
    labelOffset >= 0 ? runAtTextOffset(labelOffset) : sourceRuns[0];
  let contentOffset =
    labelOffset >= 0 ? labelOffset + labelPrefix.trim().length : -1;
  while (contentOffset >= 0 && /\s/.test(sourceText[contentOffset] || "")) {
    contentOffset += 1;
  }
  const contentRun =
    contentOffset >= 0
      ? runAtTextOffset(contentOffset)
      : sourceRuns[0];
  const setText = (textNode, textValue) => {
    while (textNode.firstChild) textNode.removeChild(textNode.firstChild);
    if (textValue) {
      textNode.appendChild(
        paragraph.ownerDocument.createTextNode(textValue)
      );
    }
    if (/^\s|\s$/.test(textValue)) {
      textNode.setAttributeNS(
        "http://www.w3.org/XML/1998/namespace",
        "xml:space",
        "preserve"
      );
    } else {
      textNode.removeAttributeNS(
        "http://www.w3.org/XML/1998/namespace",
        "space"
      );
    }
  };
  const textNodesForRun = (run) =>
    run ? getDescendants(run, "t") : [];

  if (
    labelPrefix &&
    value.startsWith(labelPrefix) &&
    labelRun &&
    contentRun &&
    labelRun !== contentRun
  ) {
    const labelNodes = textNodesForRun(labelRun);
    const contentNodes = textNodesForRun(contentRun);
    if (labelNodes.length && contentNodes.length) {
      setText(labelNodes[0], labelPrefix);
      labelNodes.slice(1).forEach((node) => setText(node, ""));
      setText(contentNodes[0], value.slice(labelPrefix.length));
      contentNodes.slice(1).forEach((node) => setText(node, ""));
      for (const textNode of sourceTextNodes) {
        if (
          !labelNodes.includes(textNode) &&
          !contentNodes.includes(textNode)
        ) {
          setText(textNode, "");
        }
      }
      return;
    }
  }

  if (sourceTextNodes.length) {
    setText(sourceTextNodes[0], value);
    sourceTextNodes.slice(1).forEach((node) => setText(node, ""));
    return;
  }

  const run = paragraph.ownerDocument.createElementNS(
    WORD_NAMESPACE,
    "w:r"
  );
  const text = paragraph.ownerDocument.createElementNS(
    WORD_NAMESPACE,
    "w:t"
  );
  setText(text, value);
  run.appendChild(text);
  const properties = getParagraphProperties(paragraph);
  paragraph.insertBefore(run, properties?.nextSibling || paragraph.firstChild);
};

const appendTextToCell = (
  cell,
  value,
  paragraphPrototype,
  generated,
  useAchievementFormatting = false
) => {
  const paragraphs = getWordChildren(cell, "p");
  let paragraph;
  if (useAchievementFormatting) {
    paragraph = paragraphPrototype
      ? paragraphPrototype.cloneNode(true)
      : cell.ownerDocument.createElementNS(WORD_NAMESPACE, "w:p");
    if (paragraphPrototype) regenerateClonedParagraphIds(paragraph);
    if (paragraphs.length) {
      cell.replaceChild(paragraph, paragraphs[0]);
      for (const extraParagraph of paragraphs.slice(1)) {
        cell.removeChild(extraParagraph);
      }
    } else {
      cell.appendChild(paragraph);
    }
  } else if (paragraphs.length) {
    paragraph = paragraphs[0];
    for (const extraParagraph of paragraphs.slice(1)) {
      cell.removeChild(extraParagraph);
    }
  } else if (paragraphPrototype) {
    paragraph = paragraphPrototype.cloneNode(false);
    regenerateClonedParagraphIds(paragraph);
    cell.appendChild(paragraph);
  } else {
    paragraph = cell.ownerDocument.createElementNS(WORD_NAMESPACE, "w:p");
    cell.appendChild(paragraph);
  }
  replaceParagraphText(paragraph, value);
  if (useAchievementFormatting) {
    sanitizeAchievementParagraph(paragraph);
  }
  generated.add(paragraph);
  return paragraph;
};

const formatText = (value) => {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) {
    return value.map(formatText).filter(Boolean).join(", ");
  }
  if (typeof value === "object") {
    return Object.values(value).map(formatText).filter(Boolean).join(", ");
  }
  return String(value).trim();
};

const normalizeCandidateField = (field) =>
  Array.isArray(field) ? "contactInformation" : field;

const SECTION_ORDER = [
  "contactInformation",
  "professionalSummary",
  "technicalSkills",
  "programmingLanguages",
  "workExperience",
  "projects",
  "education",
  "certifications",
  "achievements",
];

const getArray = (value) => (Array.isArray(value) ? value : []);

const getCandidateName = (candidate) => {
  const name = [
    candidate?.fullName,
    candidate?.full_name,
    candidate?.candidateFullName,
    candidate?.candidateName,
    candidate?.name,
  ].find(
    (value) =>
      typeof value === "string" &&
      value.trim() &&
      !/^(?:your\s+)?(?:(?:full|candidate)\s+)?name$/i.test(value.trim())
  );
  return formatText(name);
};

const CONTACT_OBJECT_KEYS = [
  "contact",
  "contactInfo",
  "contactDetails",
  "contactInformation",
  "personalInfo",
  "personalInformation",
];

const getCandidateContactValues = (candidate, aliases) => {
  const sources = [
    candidate,
    ...CONTACT_OBJECT_KEYS.map((key) => candidate?.[key]).filter(
      (value) => value && typeof value === "object" && !Array.isArray(value)
    ),
  ].filter(
    (value) => value && typeof value === "object" && !Array.isArray(value)
  );
  const values = [];
  const seen = new Set();
  for (const source of sources) {
    for (const alias of aliases) {
      const rawValues = Array.isArray(source[alias])
        ? source[alias]
        : [source[alias]];
      for (const rawValue of rawValues) {
        const value = formatText(rawValue);
        const normalized = normalizeText(value);
        if (value && normalized && !seen.has(normalized)) {
          values.push(value);
          seen.add(normalized);
        }
      }
    }
  }
  return values;
};

const getCandidateContactFields = (candidate) => ({
  name: [getCandidateName(candidate)].filter(Boolean),
  location: getCandidateContactValues(candidate, [
    "location",
    "address",
    "city",
  ]),
  phone: getCandidateContactValues(candidate, [
    "phone",
    "phoneNumber",
    "mobile",
    "mobileNumber",
  ]),
  email: getCandidateContactValues(candidate, ["email", "emailAddress"]),
  linkedIn: getCandidateContactValues(candidate, [
    "linkedIn",
    "linkedin",
    "linkedinUrl",
    "linkedInUrl",
  ]),
  website: getCandidateContactValues(candidate, [
    "website",
    "websiteUrl",
    "web",
    "webUrl",
  ]),
  portfolio: getCandidateContactValues(candidate, [
    "portfolio",
    "portfolioUrl",
  ]),
  github: getCandidateContactValues(candidate, [
    "github",
    "githubUrl",
    "gitHub",
    "gitHubUrl",
  ]),
});

const getSectionRows = (
  field,
  candidate,
  hasProgrammingLanguagesSection = false
) => {
  field = normalizeCandidateField(field);
  switch (field) {
    case "contactInformation": {
      const contactFields = getCandidateContactFields(candidate);
      const contact = [
        ["Name", contactFields.name],
        ["Email", contactFields.email],
        ["Phone", contactFields.phone],
        ["Location", contactFields.location],
        ["LinkedIn", contactFields.linkedIn],
        ["Website", contactFields.website],
        ["Portfolio", contactFields.portfolio],
        ["GitHub", contactFields.github],
      ].flatMap(([label, values]) =>
        values.map((value) => `${label}: ${formatText(value)}`).filter(Boolean)
      );
      return contact.length ? [contact] : [];
    }
    case "professionalSummary":
      return getArray(candidate?.professionalSummary)
        .map(formatText)
        .filter(Boolean)
        .map((item) => [item]);
    case "technicalSkills":
      return Object.entries(candidate?.technicalSkills || {})
        .filter(
          ([category]) =>
            !hasProgrammingLanguagesSection ||
            !isProgrammingLanguageCategory(category)
        )
        .map(([category, skills]) => [category, formatText(skills)])
        .filter(([, skills]) => skills);
    case "programmingLanguages":
      return Object.entries(candidate?.technicalSkills || {})
        .filter(([category]) => isProgrammingLanguageCategory(category))
        .map(([, skills]) => [formatText(skills)])
        .filter(([skills]) => skills);
    case "workExperience":
      return getArray(candidate?.workExperience)
        .map((entry) => [
          formatText(entry?.role),
          formatText(entry?.organization),
          formatText(entry?.duration),
          formatText(entry?.responsibilities),
        ])
        .filter((row) => row.some(Boolean));
    case "projects":
      return getArray(candidate?.projects)
        .map((entry) => [
          formatText(entry?.project),
          formatText(entry?.role),
          formatText(entry?.duration),
          formatText(entry?.description),
          formatText(entry?.toolsUsed),
          formatText(entry?.responsibilities),
        ])
        .filter((row) => row.some(Boolean));
    case "education":
      return getArray(candidate?.education)
        .map((entry) => [
          formatText(entry?.degree),
          formatText(entry?.institution),
          formatText(entry?.year),
        ])
        .filter((row) => row.some(Boolean));
    case "certifications":
      return getArray(candidate?.certifications)
        .map((entry) => [
          formatText(entry?.name),
          formatText(entry?.issuer),
          formatText(entry?.date),
        ])
        .filter((row) => row.some(Boolean));
    case "achievements":
      return getArray(candidate?.achievements)
        .map(formatText)
        .filter(Boolean)
        .map((achievement) => [achievement]);
    default:
      return [];
  }
};

const projectFieldDefinitions = [
  {
    index: 0,
    label: "Project: ",
    aliases: ["project", "project name", "project title"],
  },
  { index: 1, label: "Role: ", aliases: ["role", "project role", "position"] },
  {
    index: 2,
    label: "Duration: ",
    aliases: ["duration", "timeline", "period"],
  },
  {
    index: 3,
    label: "Description: ",
    aliases: ["description", "overview", "summary", "details", "objective"],
  },
  {
    index: 4,
    label: "Tools Used: ",
    aliases: [
      "tools",
      "tools used",
      "technology",
      "technologies",
      "tech stack",
      "tools and technologies",
      "frameworks",
      "platforms",
    ],
  },
  {
    index: 5,
    label: "Responsibilities: ",
    aliases: [
      "responsibility",
      "responsibilities",
      "duties",
      "tasks",
      "contributions",
    ],
  },
];

const resolveProjectField = (label) => {
  const normalizedLabel = normalizeText(label);
  const exactMatch = projectFieldDefinitions.find((definition) =>
    definition.aliases.includes(normalizedLabel)
  );
  if (exactMatch) return exactMatch;

  if (
    /(technology|technologies|tools|framework|platform|stack)/.test(
      normalizedLabel
    )
  ) {
    return projectFieldDefinitions[4];
  }
  if (/(overview|description|summary|details|objective)/.test(normalizedLabel)) {
    return projectFieldDefinitions[3];
  }
  if (/(responsibilit|dut|task|contribution)/.test(normalizedLabel)) {
    return projectFieldDefinitions[5];
  }
  if (/(duration|timeline|period)/.test(normalizedLabel)) {
    return projectFieldDefinitions[2];
  }
  if (/(project|role|position)/.test(normalizedLabel)) {
    return normalizedLabel.includes("role") ||
      normalizedLabel.includes("position")
      ? projectFieldDefinitions[1]
      : projectFieldDefinitions[0];
  }

  return null;
};

const getProjectParagraphDescriptors = (regionNodes, templateLabels = []) => {
  const analysisLabels = Array.isArray(templateLabels) ? templateLabels : [];
  const analysisLabelFields = new Map(
    analysisLabels
      .map((label) => [normalizeText(label), resolveProjectField(label)])
      .filter(([, field]) => field)
  );
  const descriptors = [];
  const seenFields = new Set();
  const paragraphs = regionNodes.filter(isUsableParagraphPrototype);
  const labeledParagraphs = new Set();

  for (const paragraph of paragraphs) {
    const text = getParagraphText(paragraph);
    const labelMatch = text.match(/^(\s*[^:]+:\s*)/);
    if (!labelMatch) continue;

    labeledParagraphs.add(paragraph);
    const label = labelMatch[1].slice(0, labelMatch[1].indexOf(":"));
    const normalizedLabel = normalizeText(label);
    const projectField =
      analysisLabelFields.get(normalizedLabel) ||
      resolveProjectField(normalizedLabel);
    if (!projectField || seenFields.has(projectField.index)) continue;

    seenFields.add(projectField.index);
    descriptors.push({
      ...projectField,
      label: labelMatch[1],
      prototype: paragraph,
    });
  }

  const bodyParagraphs = paragraphs.filter(
    (paragraph) =>
      !labeledParagraphs.has(paragraph) && getParagraphText(paragraph).trim()
  );
  if (!labeledParagraphs.size) {
    const prototype =
      bodyParagraphs.find(hasListFormatting) || bodyParagraphs[0] || null;
    return [
      {
        ...projectFieldDefinitions[0],
        label: "",
        prototype,
        inline: true,
      },
    ];
  }

  const usedFallbackParagraphs = new Set();
  for (const definition of projectFieldDefinitions) {
    if (seenFields.has(definition.index)) continue;

    const prototype =
      (definition.index === 5
        ? bodyParagraphs.find(
            (paragraph) =>
              !usedFallbackParagraphs.has(paragraph) &&
              hasListFormatting(paragraph)
          )
        : null) ||
      bodyParagraphs.find(
        (paragraph) => !usedFallbackParagraphs.has(paragraph)
      ) ||
      null;
    if (prototype) usedFallbackParagraphs.add(prototype);
    seenFields.add(definition.index);
    descriptors.push({
      ...definition,
      label: "",
      prototype,
    });
  }

  return descriptors.sort((first, second) => {
    const firstIndex = regionNodes.indexOf(first.prototype);
    const secondIndex = regionNodes.indexOf(second.prototype);
    const firstOrder = firstIndex < 0 ? Number.MAX_SAFE_INTEGER : firstIndex;
    const secondOrder = secondIndex < 0 ? Number.MAX_SAFE_INTEGER : secondIndex;
    return firstOrder - secondOrder || first.index - second.index;
  });
};

const getStructuredParagraphDescriptors = (field, regionNodes) => {
  const fieldDefinitions = {
    workExperience: [
      { index: 0, aliases: ["role", "job title", "title", "position"] },
      {
        index: 1,
        aliases: ["organization", "organization name", "company", "company name", "employer"],
      },
      { index: 2, aliases: ["duration", "date", "dates", "period"] },
      {
        index: 3,
        aliases: ["responsibility", "responsibilities", "achievement", "achievements", "duties", "description"],
      },
    ],
    education: [
      { index: 0, aliases: ["degree", "qualification"] },
      { index: 1, aliases: ["institution", "school", "university", "college"] },
      { index: 2, aliases: ["year", "date", "graduation year"] },
    ],
    certifications: [
      { index: 0, aliases: ["certification", "certification name", "certificate"] },
      { index: 1, aliases: ["issuer", "issuing organization", "organization"] },
      { index: 2, aliases: ["date", "year", "issued"] },
    ],
  }[field];

  if (!fieldDefinitions) return null;

  const paragraphs = regionNodes.filter(
    (node) =>
      isUsableParagraphPrototype(node) && !hasSectionProperties(node)
  );
  const descriptors = [];
  const seenFields = new Set();
  for (const paragraph of paragraphs) {
    const labelMatch = getParagraphText(paragraph).match(/^(\s*[^:]+:\s*)/);
    if (!labelMatch) continue;

    const label = labelMatch[1];
    const normalizedLabel = normalizeText(label.slice(0, label.indexOf(":")));
    const definition = fieldDefinitions.find(({ aliases }) =>
      aliases.includes(normalizedLabel)
    );
    if (!definition || seenFields.has(definition.index)) continue;

    seenFields.add(definition.index);
    descriptors.push({
      ...definition,
      label,
      prototype: paragraph,
    });
  }

  if (descriptors.length) return descriptors;

  const isBulletParagraph = (paragraph) => {
    const properties = getParagraphProperties(paragraph);
    const style = getWordChildren(properties || paragraph, "pStyle")[0];
    const styleId =
      style?.getAttributeNS(WORD_NAMESPACE, "val") ||
      style?.getAttribute("w:val") ||
      "";
    return (
      getWordChildren(properties || paragraph, "numPr").length > 0 ||
      /bullet|list/i.test(styleId)
    );
  };
  const bulletParagraph = paragraphs.find(isBulletParagraph);
  const contentParagraphs = paragraphs.filter((paragraph) =>
    getParagraphText(paragraph).trim()
  );
  if (contentParagraphs.length === 1) {
    return [
      {
        index: -1,
        aliases: [],
        label: "",
        prototype: contentParagraphs[0],
        inline: true,
      },
    ];
  }
  const responsibility = fieldDefinitions.find(({ index }) => index === 3);

  return fieldDefinitions.map((definition, index) => ({
    ...definition,
    label: "",
    prototype:
      definition === responsibility && bulletParagraph
        ? bulletParagraph
        : paragraphs[index] || paragraphs[0] || null,
  }));
};

const hasCandidateData = (
  candidate,
  field,
  hasProgrammingLanguagesSection = false
) =>
  getSectionRows(field, candidate, hasProgrammingLanguagesSection).length > 0;

const resolveXmlPath = (document, path) => {
  // Mapping paths point into word/document.xml and locate section anchors in the original package.
  const segments = String(path || "")
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      const match = segment.match(/^[^:]+:([^[]+)\[(\d+)\]$/);
      return match ? { localName: match[1], index: Number(match[2]) } : null;
    });
  if (!segments.length || segments.some((segment) => !segment)) return null;

  let current = document.documentElement;
  if (current.localName !== segments[0].localName) return null;
  for (const segment of segments.slice(1)) {
    const matches = getWordChildren(current, segment.localName);
    current = matches[segment.index - 1];
    if (!current) return null;
  }
  return current;
};

const findBodyIndex = (bodyElements, element) =>
  bodyElements.findIndex((candidate) => candidate === element);

const getBodyIndexForNode = (bodyElements, body, node) => {
  let current = node;
  while (current?.parentNode && current.parentNode !== body) {
    current = current.parentNode;
  }
  return current?.parentNode === body
    ? findBodyIndex(bodyElements, current)
    : -1;
};

const getMappedHeadingParagraph = (document, section, source, anchor) => {
  const headingPath =
    source?.headingPath ||
    section.targetLocation?.source?.headingParagraphPath;
  const mappedHeading = headingPath
    ? resolveXmlPath(document, headingPath)
    : anchor?.localName === "p"
      ? anchor
      : null;
  if (mappedHeading?.localName === "p") return mappedHeading;
  if (anchor?.localName !== "tbl") return null;

  const headingTerms = [section.templateSectionName, ...(section.headings || [])]
    .map(normalizeText)
    .filter(Boolean);
  return (
    getDescendants(anchor, "p").find((paragraph) => {
      const text = normalizeText(getParagraphText(paragraph));
      return headingTerms.some(
        (heading) =>
          text === heading ||
          text.startsWith(`${heading} `) ||
          text.endsWith(` ${heading}`)
      );
    }) || null
  );
};

const hasSectionProperties = (paragraph) =>
  Boolean(
    getWordChildren(
      getWordChildren(paragraph, "pPr")[0] || paragraph,
      "sectPr"
    )[0]
  );

const logSkippedTarget = (section, reason) => {
  const mappedSection = section.section || section;
  const destination =
    section.destination || mappedSection.targetLocation?.destination;
  console.warn(
    "[Custom DOCX] Skipping section target:",
    JSON.stringify(summarizeRendererSection({
      sectionId:
        section.sectionDiagnosticId ||
        sectionDiagnosticIds.get(mappedSection) ||
        "template_section_unknown",
      field: mappedSection.candidateDataField,
      status: "skipped",
      destinationKind:
        section.destinationKind || destination?.kind,
      destination,
      skipReason: reason,
      itemIds: [],
    }))
  );
};

const getCurrentRegionInsertionPoint = (container, regionNodes) => {
  const lastRegionNode = [...regionNodes]
    .reverse()
    .find((node) => node.parentNode === container);
  return lastRegionNode?.nextSibling || null;
};

const getTemplateAnchors = (mapping, document, body, bodyElements) =>
  mapping.sections.map((section, sectionIndex) => {
    const sectionDiagnosticId = `template_section_${sectionIndex + 1}`;
    sectionDiagnosticIds.set(section, sectionDiagnosticId);
    const source = section.sourceElement;
    const targetLocation = section.targetLocation;
    const headingPath =
      source?.headingPath ||
      targetLocation?.source?.headingParagraphPath;
    const anchorPath = headingPath || source?.path;
    const anchor = anchorPath ? resolveXmlPath(document, anchorPath) : null;
    let bodyIndex = findBodyIndex(bodyElements, anchor);

    if (bodyIndex === -1 && source?.path) {
      const sourceElement = resolveXmlPath(document, source.path);
      bodyIndex = findBodyIndex(bodyElements, sourceElement);
    }

    const bodyAnchor = bodyElements[bodyIndex] || anchor;
    const result = {
      section,
      sectionDiagnosticId,
      bodyIndex,
      source,
      headingNode: getMappedHeadingParagraph(
        document,
        section,
        source,
        bodyAnchor
      ),
    };

    if (!targetLocation) return result;
    result.destinationAware = true;
    if (targetLocation.status !== "resolved") {
      result.skipped = true;
      result.skipReason =
        targetLocation.reason ||
        `destination status is ${targetLocation.status || "missing"}`;
      result.candidateHeadingNodes = (
        targetLocation.destination?.candidates || []
      )
        .filter((path) => typeof path === "string")
        .map((path) => resolveXmlPath(document, path))
        .filter((node) => node?.localName === "p");
      logSkippedTarget(section, result.skipReason);
      return result;
    }

    const destination = targetLocation.destination;
    result.destinationKind = destination?.kind;
    result.destination = destination;
    if (destination?.kind === "cell") {
      const cell = destination.xmlPath
        ? resolveXmlPath(document, destination.xmlPath)
        : null;
      const paragraphs = (destination.paragraphPaths || []).map((path) =>
        resolveXmlPath(document, path)
      );
      if (
        result.headingNode?.localName !== "p" ||
        cell?.localName !== "tc" ||
        !paragraphs.length ||
        paragraphs.some(
          (paragraph) =>
            paragraph?.localName !== "p" ||
            !getDescendants(cell, "p").includes(paragraph)
        )
      ) {
        result.skipped = true;
        result.skipReason =
          "the resolved cell or its mapped content paragraphs are missing or invalid";
        logSkippedTarget(section, result.skipReason);
        return result;
      }

      const parentContainer = paragraphs[0].parentNode;
      if (
        paragraphs.some((paragraph) => paragraph.parentNode !== parentContainer)
      ) {
        result.skipped = true;
        result.skipReason =
          "mapped content paragraphs do not share one destination container";
        logSkippedTarget(section, result.skipReason);
        return result;
      }
      const containerChildren = getWordChildren(parentContainer);
      const paragraphIndexes = paragraphs.map((paragraph) =>
        containerChildren.indexOf(paragraph)
      );
      if (paragraphIndexes.some((index) => index < 0)) {
        result.skipped = true;
        result.skipReason =
          "mapped content paragraphs are not direct destination children";
        logSkippedTarget(section, result.skipReason);
        return result;
      }
      const firstIndex = Math.min(...paragraphIndexes);
      const lastIndex = Math.max(...paragraphIndexes);
      const paragraphSet = new Set(paragraphs);
      if (
        containerChildren
          .slice(firstIndex, lastIndex + 1)
          .some((node) => !paragraphSet.has(node))
      ) {
        result.skipped = true;
        result.skipReason =
          "mapped content paragraphs are not a contiguous region";
        logSkippedTarget(section, result.skipReason);
        return result;
      }

      result.destinationCell = cell;
      result.destinationContainer = parentContainer;
      result.destinationParagraphs = paragraphs;
      const sourceNode = source?.path
        ? resolveXmlPath(document, source.path)
        : cell;
      result.bodyIndex = getBodyIndexForNode(
        bodyElements,
        body,
        sourceNode || cell
      );
      if (result.bodyIndex < 0) {
        result.skipped = true;
        result.skipReason = "the destination is not inside the document body";
        logSkippedTarget(section, result.skipReason);
      }
      return result;
    }

    if (destination?.kind === "paragraphs") {
      const paragraphs = (destination.paragraphPaths || []).map((path) =>
        resolveXmlPath(document, path)
      );
      if (
        result.headingNode?.localName !== "p" ||
        !paragraphs.length ||
        paragraphs.some((p) => p?.localName !== "p")
      ) {
        result.skipped = true;
        result.skipReason = "mapped destination paragraphs are missing or invalid";
        logSkippedTarget(section, result.skipReason);
        return result;
      }
      const parentContainer = paragraphs[0].parentNode;
      if (
        paragraphs.some((paragraph) => paragraph.parentNode !== parentContainer)
      ) {
        result.skipped = true;
        result.skipReason =
          "mapped destination paragraphs do not share one container";
        logSkippedTarget(section, result.skipReason);
        return result;
      }
      result.destinationContainer = parentContainer;
      result.destinationParagraphs = paragraphs;
      const containerChildren = getWordChildren(parentContainer);
      const paragraphIndexes = paragraphs.map((paragraph) =>
        containerChildren.indexOf(paragraph)
      );
      if (
        paragraphIndexes.some((index) => index < 0) ||
        containerChildren
          .slice(Math.min(...paragraphIndexes), Math.max(...paragraphIndexes) + 1)
          .some((node) => !new Set(paragraphs).has(node))
      ) {
        result.skipped = true;
        result.skipReason =
          "mapped destination paragraphs are not a contiguous region";
        logSkippedTarget(section, result.skipReason);
        return result;
      }
      result.bodyIndex = getBodyIndexForNode(
        bodyElements,
        body,
        paragraphs[0]
      );
      if (result.bodyIndex < 0) {
        result.skipped = true;
        result.skipReason = "the destination is not inside the document body";
        logSkippedTarget(section, result.skipReason);
      }
      return result;
    }

    if (destination?.kind === "table") {
      const tablePath =
        destination.xmlPath || destination.tablePaths?.[0] || null;
      const table = tablePath ? resolveXmlPath(document, tablePath) : null;
      if (table?.localName !== "tbl") {
        result.skipped = true;
        result.skipReason = "the resolved destination table is missing or invalid";
        logSkippedTarget(section, result.skipReason);
        return result;
      }
      result.destinationTable = table;
      result.source = {
        ...source,
        type: "table",
        path: tablePath,
      };
      result.bodyIndex = getBodyIndexForNode(bodyElements, body, table);
      if (result.bodyIndex < 0) {
        result.skipped = true;
        result.skipReason = "the destination table is not inside the document body";
        logSkippedTarget(section, result.skipReason);
      }
      return result;
    }

    result.skipped = true;
    result.skipReason = `unsupported or ambiguous destination kind: ${destination?.kind || "missing"}`;
    logSkippedTarget(result, result.skipReason);
    return result;
  });

const getHeaderTerms = (templateAnalysis) => {
  const terms = new Set();
  for (const section of templateAnalysis?.sections || []) {
    for (const value of [
      section.name,
      ...(section.headings || []),
      ...(section.labels || []),
    ]) {
      const normalized = normalizeText(value);
      if (normalized) terms.add(normalized);
    }
  }
  return terms;
};

const clearParagraph = (paragraph) => {
  for (const text of getDescendants(paragraph, "t")) {
    while (text.firstChild) text.removeChild(text.firstChild);
  }
};

const getAncestor = (node, localName) => {
  let current = node?.parentNode;
  while (current?.nodeType === 1) {
    if (current.localName === localName) return current;
    current = current.parentNode;
  }
  return null;
};

const getPartRelationshipsPath = (partName) => {
  const separator = partName.lastIndexOf("/");
  const directory = separator < 0 ? "" : partName.slice(0, separator);
  const baseName = partName.slice(separator + 1);
  return `${directory ? `${directory}/` : ""}_rels/${baseName}.rels`;
};

const getRelationshipOwnerPart = (relationshipsPath) =>
  relationshipsPath.replace(/\/_rels\//, "/").replace(/\.rels$/, "");

const normalizePackagePath = (basePath, target) => {
  const segments = (target.startsWith("/")
    ? target.slice(1)
    : `${basePath}/${target}`
  ).split("/");
  const normalized = [];
  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") normalized.pop();
    else normalized.push(segment);
  }
  return normalized.join("/");
};

const readRelationships = (zip, partName) => {
  const relationshipsPath = getPartRelationshipsPath(partName);
  const relationshipsFile = zip.file(relationshipsPath);
  if (!relationshipsFile) return { relationshipsPath, relationships: [] };
  const relationshipDocument = new DOMParser().parseFromString(
    relationshipsFile.asText(),
    "application/xml"
  );
  const relationships = getAllDescendants(
    relationshipDocument,
    "http://schemas.openxmlformats.org/package/2006/relationships",
    "Relationship"
  );
  return { relationshipsPath, relationships };
};

const isCandidatePhotoDrawing = (drawing, paragraph) => {
  const extents = getAllDescendants(
    drawing,
    WORD_DRAWING_NAMESPACE,
    "extent"
  );
  const extent = extents[0];
  const width = Number(extent?.getAttribute("cx")) / EMU_PER_INCH;
  const height = Number(extent?.getAttribute("cy")) / EMU_PER_INCH;
  const metadata = getAllDescendants(drawing, WORD_DRAWING_NAMESPACE, "docPr")
    .concat(getAllDescendants(drawing, PICTURE_NAMESPACE, "cNvPr"))
    .flatMap((element) =>
      ["name", "title", "descr"].map((attribute) =>
        element.getAttribute(attribute) || ""
      )
    )
    .join(" ");
  const explicitPhoto = /profile\s*(?:photo|picture|image)|headshot|portrait|avatar|candidate\s*photo/i.test(
    metadata
  );
  const explicitlyDecorative = /logo|icon|decorative|background|watermark|banner|brand/i.test(
    metadata
  );
  if (explicitlyDecorative) return false;

  const anchor = getAllDescendants(
    drawing,
    WORD_DRAWING_NAMESPACE,
    "anchor"
  ).find((element) => element.getAttribute("behindDoc") === "1");
  if (anchor && !explicitPhoto) return false;

  const aspectRatio = width / height;
  const photoLikeSize =
    width >= 0.8 &&
    height >= 0.8 &&
    width <= 3.2 &&
    height <= 3.2 &&
    aspectRatio >= 0.58 &&
    aspectRatio <= 1.65;
  if (explicitPhoto) return true;
  if (!photoLikeSize) return false;

  const row = getAncestor(paragraph, "tr");
  const rowText = row
    ? getDescendants(row, "p")
        .map(getParagraphText)
        .join(" ")
    : "";
  const contactContext =
    /@|linkedin|e-?mail|(?:\+?\d[\d ().-]{6,}\d)/i.test(rowText);
  const cell = getAncestor(paragraph, "tc");
  const cellChildren = getWordChildren(cell);
  const firstTextParagraphIndex = cellChildren.findIndex(
    (node) => node.localName === "p" && getParagraphText(node).trim()
  );
  const paragraphIndex = cellChildren.indexOf(paragraph);
  const atStartOfCell =
    paragraphIndex >= 0 &&
    (firstTextParagraphIndex < 0 || paragraphIndex <= firstTextParagraphIndex);
  const body = getAncestor(paragraph, "body");
  let bodyBlock = paragraph;
  while (body && bodyBlock.parentNode && bodyBlock.parentNode !== body) {
    bodyBlock = bodyBlock.parentNode;
  }
  if (!body || bodyBlock.parentNode !== body) bodyBlock = null;
  const bodyBlockIndex = body ? getWordChildren(body).indexOf(bodyBlock) : -1;
  const atStartOfLayout =
    bodyBlockIndex >= 0 && bodyBlockIndex <= 1 && atStartOfCell;
  const table = getAncestor(cell, "tbl");
  const tableCells = getDescendants(table, "tc");
  const atStartOfSidebar =
    tableCells.length > 1 &&
    tableCells[0] === cell &&
    atStartOfCell;

  return contactContext || atStartOfLayout || atStartOfSidebar;
};

const getCssLength = (style, property) => {
  const match = String(style || "").match(
    new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([\\d.]+)\\s*(pt|in|cm|mm|px)?`, "i")
  );
  if (!match) return null;
  return { value: Number(match[1]), unit: (match[2] || "").toLowerCase() };
};

const cssLengthInInches = (length) => {
  if (!length || !Number.isFinite(length.value)) return null;
  const conversion = {
    "": 1 / 96,
    px: 1 / 96,
    pt: 1 / 72,
    in: 1,
    cm: 1 / 2.54,
    mm: 1 / 25.4,
  }[length.unit];
  return conversion ? length.value * conversion : null;
};

const getVmlShapeDimensions = (shape) => {
  const style = shape.getAttribute("style") || "";
  const width = getCssLength(style, "width");
  const height = getCssLength(style, "height");
  let group = shape.parentNode;
  while (
    group?.nodeType === 1 &&
    !(group.namespaceURI === VML_NAMESPACE && group.localName === "group")
  ) {
    group = group.parentNode;
  }

  const coordinateSize = (group?.getAttribute("coordsize") || "")
    .split(/[,\s]+/)
    .map(Number);
  const groupWidth = cssLengthInInches(
    getCssLength(group?.getAttribute("style"), "width")
  );
  const groupHeight = cssLengthInInches(
    getCssLength(group?.getAttribute("style"), "height")
  );
  if (
    width?.unit === "" &&
    height?.unit === "" &&
    coordinateSize.length === 2 &&
    coordinateSize.every((value) => value > 0) &&
    groupWidth &&
    groupHeight
  ) {
    return {
      width: (groupWidth * width.value) / coordinateSize[0],
      height: (groupHeight * height.value) / coordinateSize[1],
    };
  }

  return {
    width: cssLengthInInches(width),
    height: cssLengthInInches(height),
  };
};

const hasCandidatePhotoPositionContext = (paragraph) => {
  const row = getAncestor(paragraph, "tr");
  const rowText = row
    ? getDescendants(row, "p")
        .map(getParagraphText)
        .join(" ")
    : "";
  const contactContext =
    /@|linkedin|e-?mail|(?:\+?\d[\d ().-]{6,}\d)/i.test(rowText);
  const cell = getAncestor(paragraph, "tc");
  const cellChildren = getWordChildren(cell);
  const firstTextParagraphIndex = cellChildren.findIndex(
    (node) => node.localName === "p" && getParagraphText(node).trim()
  );
  const paragraphIndex = cellChildren.indexOf(paragraph);
  const atStartOfCell =
    !cell ||
    (paragraphIndex >= 0 &&
      (firstTextParagraphIndex < 0 ||
        paragraphIndex <= firstTextParagraphIndex));
  const body = getAncestor(paragraph, "body");
  let bodyBlock = paragraph;
  while (body && bodyBlock.parentNode && bodyBlock.parentNode !== body) {
    bodyBlock = bodyBlock.parentNode;
  }
  if (!body || bodyBlock.parentNode !== body) bodyBlock = null;
  const bodyBlockIndex = body ? getWordChildren(body).indexOf(bodyBlock) : -1;
  const atStartOfLayout =
    bodyBlockIndex >= 0 && bodyBlockIndex <= 1 && atStartOfCell;
  const table = getAncestor(cell, "tbl");
  const tableCells = getDescendants(table, "tc");
  const atStartOfSidebar =
    tableCells.length > 1 &&
    tableCells[0] === cell &&
    atStartOfCell;

  return contactContext || atStartOfLayout || atStartOfSidebar;
};

const isCandidatePhotoVmlShape = (shape, paragraph) => {
  const imageData = getAllDescendants(shape, VML_NAMESPACE, "imagedata");
  if (!imageData.length) return false;

  const metadata = [
    shape.getAttribute("id") || "",
    shape.getAttribute("title") || "",
    ...getAllDescendants(shape, VML_OFFICE_NAMESPACE, "title").map(
      (element) => element.textContent || ""
    ),
    ...imageData.flatMap((element) =>
      ["title", "alt"].map((attribute) => element.getAttribute(attribute) || "")
    ),
  ].join(" ");
  const explicitPhoto =
    /profile\s*(?:photo|picture|image)|headshot|portrait|avatar|candidate\s*photo/i.test(
      metadata
    );
  if (
    /logo|icon|decorative|background|watermark|banner|brand/i.test(metadata)
  ) {
    return false;
  }
  if (explicitPhoto) return true;

  const { width, height } = getVmlShapeDimensions(shape);
  const aspectRatio = width / height;
  const photoLikeSize =
    width >= 0.8 &&
    height >= 0.8 &&
    width <= 3.2 &&
    height <= 3.2 &&
    aspectRatio >= 0.58 &&
    aspectRatio <= 1.65;
  return photoLikeSize && hasCandidatePhotoPositionContext(paragraph);
};

const removeUnusedImageRelationships = (zip, partName, removedIds) => {
  const { relationshipsPath, relationships } = readRelationships(zip, partName);
  if (!relationships.length) return;

  const unusedRelationships = relationships.filter((relationship) => {
    const id = relationship.getAttribute("Id");
    const isImageRelationship = (relationship.getAttribute("Type") || "")
      .endsWith("/image");
    if (!removedIds.has(id) || !isImageRelationship) return false;
    return true;
  });
  const partFile = zip.file(partName);
  const remainingPartDocument = partFile
    ? new DOMParser().parseFromString(partFile.asText(), "application/xml")
    : null;

  for (const relationship of unusedRelationships) {
    const id = relationship.getAttribute("Id");
    const stillReferenced = remainingPartDocument
      ? getAllDescendants(remainingPartDocument)
          .flatMap((element) => Array.from(element.attributes || []))
          .some(
            (attribute) =>
              attribute.namespaceURI === OFFICE_RELATIONSHIP_NAMESPACE &&
              attribute.value === id
          )
      : false;
    if (stillReferenced) continue;
    const target = relationship.getAttribute("Target") || "";
    if (!target || relationship.getAttribute("TargetMode") === "External") {
      relationship.parentNode.removeChild(relationship);
      continue;
    }

    const ownerDirectory = getRelationshipOwnerPart(relationshipsPath)
      .split("/")
      .slice(0, -1)
      .join("/");
    const mediaPath = normalizePackagePath(ownerDirectory, target);
    relationship.parentNode.removeChild(relationship);
    const referencedInCurrentPart = relationships.some(
      (otherRelationship) =>
        otherRelationship !== relationship &&
        otherRelationship.parentNode &&
        (otherRelationship.getAttribute("Type") || "").endsWith("/image") &&
        normalizePackagePath(
          ownerDirectory,
          otherRelationship.getAttribute("Target") || ""
        ) === mediaPath
    );
    const referencedElsewhere =
      referencedInCurrentPart ||
      Object.keys(zip.files).some((fileName) => {
        if (
          !/\/_rels\/[^/]+\.rels$/.test(fileName) ||
          fileName === relationshipsPath
        ) {
          return false;
        }
        const ownerPart = getRelationshipOwnerPart(fileName);
        const otherDirectory = ownerPart.split("/").slice(0, -1).join("/");
        const relationshipsFile = zip.file(fileName);
        const otherDocument = relationshipsFile
          ? new DOMParser().parseFromString(
              relationshipsFile.asText(),
              "application/xml"
            )
          : null;
        const otherRelationships = otherDocument
          ? getAllDescendants(
              otherDocument,
              "http://schemas.openxmlformats.org/package/2006/relationships",
              "Relationship"
            )
          : [];
        return otherRelationships.some(
          (otherRelationship) =>
            (otherRelationship.getAttribute("Type") || "").endsWith("/image") &&
            normalizePackagePath(
              otherDirectory,
              otherRelationship.getAttribute("Target") || ""
            ) === mediaPath
        );
      });
    if (!referencedElsewhere) zip.remove(mediaPath);
  }

  zip.file(
    relationshipsPath,
    new XMLSerializer().serializeToString(relationships[0].ownerDocument)
  );
};

const normalizeCandidateProfileImage = (image) => {
  if (!image) return null;
  const contentType = String(image.contentType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const extension = IMAGE_CONTENT_TYPES.get(contentType);
  if (!extension) {
    throw new Error(
      `Unsupported candidate profile image type: ${contentType || "missing"}`
    );
  }
  if (
    !(Buffer.isBuffer(image.data) || image.data instanceof Uint8Array) ||
    !image.data.length
  ) {
    throw new Error("Candidate profile image must contain non-empty image data");
  }
  return {
    data: Buffer.from(image.data),
    contentType,
    extension,
    sourceTransform: image.sourceTransform || null,
  };
};

const normalizeRotation = (value) => {
  const rotation = Number(value);
  if (!Number.isFinite(rotation)) return 0;
  const normalized = rotation % 360;
  return normalized < 0 ? normalized + 360 : normalized;
};

const normalizeCandidateImageOrientation = async (candidateImage) => {
  const transform = candidateImage.sourceTransform || {};
  const rotation = normalizeRotation(transform.rotation);
  const flipH = Boolean(transform.flipH);
  const flipV = Boolean(transform.flipV);
  const metadata = await sharp(candidateImage.data).metadata();
  if (!metadata.orientation && !rotation && !flipH && !flipV) {
    return candidateImage;
  }
  // Sharp's no-argument rotate applies EXIF orientation.  Materialize it
  // before applying DOCX/VML display transforms, which EXIF cannot express.
  let data = await sharp(candidateImage.data).rotate().toBuffer();
  if (rotation || flipH || flipV) {
    let pipeline = sharp(data);
    if (rotation) pipeline = pipeline.rotate(rotation);
    if (flipH) pipeline = pipeline.flop();
    if (flipV) pipeline = pipeline.flip();
    data = await pipeline.toBuffer();
  }
  return { ...candidateImage, data, sourceTransform: null };
};

const isTemplateAlphaMask = ({ data, info }) => {
  const { width, height, channels } = info;
  if (width < 16 || height < 16 || channels !== 4) return false;

  let transparent = 0;
  let opaque = 0;
  let centerAlpha = 0;
  let centerPixels = 0;
  const cornerSizeX = Math.max(1, Math.floor(width * 0.05));
  const cornerSizeY = Math.max(1, Math.floor(height * 0.05));
  const cornerAlpha = [0, 0, 0, 0];
  const cornerPixels = [0, 0, 0, 0];
  const centerStartX = Math.floor(width * 0.45);
  const centerEndX = Math.ceil(width * 0.55);
  const centerStartY = Math.floor(height * 0.45);
  const centerEndY = Math.ceil(height * 0.55);
  const pixelCount = width * height;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = data[(y * width + x) * channels + 3];
      if (alpha < 16) transparent += 1;
      if (alpha > 239) opaque += 1;
      if (x >= centerStartX && x < centerEndX && y >= centerStartY && y < centerEndY) {
        centerAlpha += alpha;
        centerPixels += 1;
      }

      const cornerIndex =
        y < cornerSizeY
          ? x < cornerSizeX
            ? 0
            : x >= width - cornerSizeX
              ? 1
              : -1
          : y >= height - cornerSizeY
            ? x < cornerSizeX
              ? 2
              : x >= width - cornerSizeX
                ? 3
                : -1
            : -1;
      if (cornerIndex >= 0) {
        cornerAlpha[cornerIndex] += alpha;
        cornerPixels[cornerIndex] += 1;
      }
    }
  }

  return (
    transparent / pixelCount >= 0.02 &&
    opaque / pixelCount >= 0.45 &&
    centerAlpha / centerPixels >= 220 &&
    cornerAlpha.every(
      (sum, index) => sum / cornerPixels[index] <= 48
    )
  );
};

const getTemplatePngAlphaMask = async (zip, partName, candidate) => {
  const reference = candidate.references.find(({ relationshipId }) =>
    Boolean(relationshipId)
  );
  if (!reference) return null;

  const { relationships } = readRelationships(zip, partName);
  const relationship = relationships.find(
    (item) => item.getAttribute("Id") === reference.relationshipId
  );
  if (
    !relationship ||
    (relationship.getAttribute("Type") || "").split("/").pop() !== "image" ||
    relationship.getAttribute("TargetMode") === "External"
  ) {
    return null;
  }

  const target = relationship.getAttribute("Target") || "";
  if (!/\.png$/i.test(target)) return null;
  const ownerDirectory = partName.split("/").slice(0, -1).join("/");
  const imagePart = zip.file(normalizePackagePath(ownerDirectory, target));
  if (!imagePart) return null;

  const templateImage = imagePart.asNodeBuffer();
  const metadata = await sharp(templateImage).metadata();
  if (metadata.format !== "png" || !metadata.hasAlpha) return null;

  const mask = await sharp(templateImage)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return isTemplateAlphaMask(mask) ? mask : null;
};

const applyTemplateAlphaMask = async (candidateImage, mask) => {
  if (!mask) return candidateImage;

  const { width, height } = mask.info;
  const fitted = await sharp(candidateImage.data)
    .resize(width, height, { fit: "cover" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const output = fitted.data;

  for (let index = 0; index < output.length; index += 4) {
    output[index + 3] = mask.data[index + 3];
  }

  const data = await sharp(output, {
    raw: { width, height, channels: 4 },
  })
    .png()
    .toBuffer();
  return { data, contentType: "image/png", extension: "png" };
};

const removeCandidateImageMask = async (candidateImage) => {
  const metadata = await sharp(candidateImage.data).metadata();
  if (!metadata.hasAlpha) return candidateImage;

  const { data, info } = await sharp(candidateImage.data)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let hasTransparentPixels = false;
  for (let index = 3; index < data.length; index += info.channels) {
    if (data[index] !== 255) {
      hasTransparentPixels = true;
      data[index] = 255;
    }
  }
  if (!hasTransparentPixels) return candidateImage;

  return {
    data: await sharp(data, {
      raw: { width: info.width, height: info.height, channels: info.channels },
    })
      .png()
      .toBuffer(),
    contentType: "image/png",
    extension: "png",
  };
};

const getPhotoMetadataPriority = (metadata) =>
  /\b(photo|photograph|profile\s*(?:photo|picture|image)|passport(?:\s+size)?|headshot|portrait|avatar)\b/i.test(
    metadata
  )
    ? 100
    : 50;

const getDrawingPhotoPriority = (drawing, paragraph) => {
  if (!isCandidatePhotoDrawing(drawing, paragraph)) return 0;
  const metadata = getAllDescendants(drawing, WORD_DRAWING_NAMESPACE, "docPr")
    .concat(getAllDescendants(drawing, PICTURE_NAMESPACE, "cNvPr"))
    .flatMap((element) =>
      ["name", "title", "descr"].map(
        (attribute) => element.getAttribute(attribute) || ""
      )
    )
    .join(" ");
  return getPhotoMetadataPriority(metadata);
};

const getVmlPhotoPriority = (shape, paragraph) => {
  if (!isCandidatePhotoVmlShape(shape, paragraph)) return 0;
  const metadata = [
    shape.getAttribute("id") || "",
    shape.getAttribute("title") || "",
    ...getAllDescendants(shape, VML_OFFICE_NAMESPACE, "title").map(
      (element) => element.textContent || ""
    ),
    ...getAllDescendants(shape, VML_NAMESPACE, "imagedata").flatMap(
      (element) => ["title", "alt"].map((attribute) => element.getAttribute(attribute) || "")
    ),
  ].join(" ");
  return getPhotoMetadataPriority(metadata);
};

const addCandidateImagePart = (zip, image, state) => {
  if (state.imagePartName) return state.imagePartName;

  const contentTypesFile = zip.file("[Content_Types].xml");
  if (!contentTypesFile) {
    throw new Error("Custom DOCX is missing [Content_Types].xml");
  }
  const contentTypesDocument = new DOMParser().parseFromString(
    contentTypesFile.asText(),
    "application/xml"
  );
  const contentTypesRoot = contentTypesDocument.documentElement;
  if (
    contentTypesRoot?.namespaceURI !== CONTENT_TYPES_NAMESPACE ||
    contentTypesRoot.localName !== "Types"
  ) {
    throw new Error("Custom DOCX has an invalid [Content_Types].xml root");
  }

  let imagePartName;
  do {
    imagePartName = `word/media/candidate-profile-${randomBytes(8).toString("hex")}.${image.extension}`;
  } while (zip.file(imagePartName));

  const override = contentTypesDocument.createElementNS(
    CONTENT_TYPES_NAMESPACE,
    "Override"
  );
  override.setAttribute("PartName", `/${imagePartName}`);
  override.setAttribute("ContentType", image.contentType);
  contentTypesRoot.appendChild(override);

  zip.file(imagePartName, image.data);
  zip.file(
    "[Content_Types].xml",
    new XMLSerializer().serializeToString(contentTypesDocument)
  );
  state.imagePartName = imagePartName;
  return imagePartName;
};

const addImageRelationship = (zip, partName, imagePartName) => {
  const { relationshipsPath, relationships } = readRelationships(zip, partName);
  const relationshipDocument = relationships[0]?.ownerDocument;
  if (!relationshipDocument?.documentElement) {
    throw new Error(`Missing image relationships for ${partName}`);
  }

  const relationshipIds = new Set(
    relationships.map((relationship) => relationship.getAttribute("Id"))
  );
  let relationshipId;
  do {
    relationshipId = `rIdProfile${randomBytes(8).toString("hex")}`;
  } while (relationshipIds.has(relationshipId));

  const relationship = relationshipDocument.createElementNS(
    PACKAGE_RELATIONSHIPS_NAMESPACE,
    "Relationship"
  );
  relationship.setAttribute("Id", relationshipId);
  relationship.setAttribute(
    "Type",
    `${OFFICE_RELATIONSHIP_NAMESPACE}/image`
  );
  relationship.setAttribute(
    "Target",
    `media/${imagePartName.split("/").pop()}`
  );
  relationshipDocument.documentElement.appendChild(relationship);
  zip.file(
    relationshipsPath,
    new XMLSerializer().serializeToString(relationshipDocument)
  );
  return relationshipId;
};

const getImageRelationshipId = (element, attribute) =>
  element.getAttributeNS(OFFICE_RELATIONSHIP_NAMESPACE, attribute) ||
  element.getAttribute(`r:${attribute}`) ||
  null;

const getTemplatePhotoCandidates = (document, imageRelationshipIds) => {
  const candidates = new Map();
  const addCandidate = (candidate) => {
    const previous = candidates.get(candidate.node);
    if (!previous || candidate.priority > previous.priority) {
      candidates.set(candidate.node, candidate);
    }
  };

  for (const paragraph of getDescendants(document, "p")) {
    for (const drawing of getAllDescendants(
      paragraph,
      WORD_NAMESPACE,
      "drawing"
    )) {
      const priority = getDrawingPhotoPriority(drawing, paragraph);
      if (!priority) continue;
      const references = getAllDescendants(
        drawing,
        DRAWING_NAMESPACE,
        "blip"
      )
        .map((element) => ({
          element,
          relationshipId:
            getImageRelationshipId(element, "embed") ||
            getImageRelationshipId(element, "link"),
          kind: "drawingml",
        }))
        .filter(({ relationshipId }) =>
          imageRelationshipIds.has(relationshipId)
        );
      if (references.length) {
        addCandidate({ node: drawing, kind: "drawingml", priority, references });
      }
    }

    for (const pict of getAllDescendants(
      paragraph,
      WORD_NAMESPACE,
      "pict"
    )) {
      for (const shape of getAllDescendants(pict, VML_NAMESPACE, "shape")) {
        const priority = getVmlPhotoPriority(shape, paragraph);
        if (!priority) continue;
        const references = getAllDescendants(
          shape,
          VML_NAMESPACE,
          "imagedata"
        )
          .map((element) => ({
            element,
            relationshipId:
              getImageRelationshipId(element, "id") ||
              element.getAttributeNS(VML_OFFICE_NAMESPACE, "relid"),
            kind: "vml",
          }))
          .filter(({ relationshipId }) =>
            imageRelationshipIds.has(relationshipId)
          );
        if (references.length) {
          addCandidate({ node: shape, kind: "vml", priority, references });
        }
      }
    }
  }
  return [...candidates.values()];
};

const removeTemplatePhotoCandidate = (candidate) => {
  const { node, kind } = candidate;
  if (kind === "drawingml") {
    node.parentNode?.removeChild(node);
    return;
  }

  const pict = getAncestor(node, "pict");
  node.parentNode?.removeChild(node);
  if (
    pict?.parentNode &&
    !getAllDescendants(pict, VML_NAMESPACE, "shape").length &&
    !getAllDescendants(pict, WORD_NAMESPACE, "txbxContent").length
  ) {
    pict.parentNode.removeChild(pict);
  }
};

const replaceTemplatePhotoReference = (
  candidate,
  newRelationshipId,
  removedIds
) => {
  for (const { element, relationshipId, kind } of candidate.references) {
    if (relationshipId) removedIds.add(relationshipId);
    if (kind === "drawingml") {
      element.setAttributeNS(
        OFFICE_RELATIONSHIP_NAMESPACE,
        "r:embed",
        newRelationshipId
      );
      element.removeAttributeNS(OFFICE_RELATIONSHIP_NAMESPACE, "link");
    } else {
      element.setAttributeNS(
        OFFICE_RELATIONSHIP_NAMESPACE,
        "r:id",
        newRelationshipId
      );
      element.removeAttributeNS(VML_OFFICE_NAMESPACE, "relid");
    }
  }
};

const removeCandidateSvgFallbacks = (drawing, imageRelationshipIds, removedIds) => {
  for (const svgBlip of getAllDescendants(drawing, null, "svgBlip")) {
    const relationshipId =
      getImageRelationshipId(svgBlip, "embed") ||
      getImageRelationshipId(svgBlip, "link");
    if (!imageRelationshipIds.has(relationshipId)) continue;
    removedIds.add(relationshipId);
    const extension = svgBlip.parentNode;
    extension?.removeChild(svgBlip);
    if (
      extension?.parentNode &&
      !Array.from(extension.childNodes || []).some(
        (child) => child.nodeType === 1
      )
    ) {
      const extensionList = extension.parentNode;
      extensionList.removeChild(extension);
      if (
        extensionList.parentNode &&
        !Array.from(extensionList.childNodes || []).some(
          (child) => child.nodeType === 1
        )
      ) {
        extensionList.parentNode.removeChild(extensionList);
      }
    }
  }
};

const collectCandidateImageRelationshipIds = (node, removedIds) => {
  for (const element of getAllDescendants(node)) {
    for (const attribute of Array.from(element.attributes || [])) {
      if (
        attribute.namespaceURI === OFFICE_RELATIONSHIP_NAMESPACE ||
        (attribute.namespaceURI === VML_OFFICE_NAMESPACE &&
          attribute.localName === "relid")
      ) {
        removedIds.add(attribute.value);
      }
    }
  }
};

const processTemplateProfileImages = async (
  document,
  zip,
  partName,
  candidateImage,
  state
) => {
  const { relationships } = readRelationships(zip, partName);
  const imageRelationshipIds = new Set(
    relationships
      .filter((relationship) =>
        (relationship.getAttribute("Type") || "").endsWith("/image")
      )
      .map((relationship) => relationship.getAttribute("Id"))
  );
  if (!imageRelationshipIds.size) return false;

  const removedIds = new Set();
  const candidates = getTemplatePhotoCandidates(
    document,
    imageRelationshipIds
  );
  const availableImage = candidateImage && !state.used;
  const highestPriority = candidates.length
    ? Math.max(...candidates.map(({ priority }) => priority))
    : 0;
  const highestPriorityCandidates = candidates.filter(
    ({ priority }) => priority === highestPriority
  );
  const selectedCandidate =
    availableImage && highestPriorityCandidates.length === 1
      ? highestPriorityCandidates[0]
      : null;

  if (selectedCandidate) {
    collectCandidateImageRelationshipIds(selectedCandidate.node, removedIds);
    if (!state.imagePartName) {
      const mask = await getTemplatePngAlphaMask(
        zip,
        partName,
        selectedCandidate
      );
      const orientedCandidateImage = await normalizeCandidateImageOrientation(
        candidateImage
      );
      const imageWithTemplateMask = mask
        ? await applyTemplateAlphaMask(orientedCandidateImage, mask)
        : await removeCandidateImageMask(orientedCandidateImage);
      state.imagePartName = addCandidateImagePart(
        zip,
        imageWithTemplateMask,
        state
      );
    }
    const newRelationshipId = addImageRelationship(
      zip,
      partName,
      state.imagePartName
    );
    replaceTemplatePhotoReference(
      selectedCandidate,
      newRelationshipId,
      removedIds
    );
    if (selectedCandidate.kind === "drawingml") {
      removeCandidateSvgFallbacks(
        selectedCandidate.node,
        imageRelationshipIds,
        removedIds
      );
    }
    state.used = true;
  }

  for (const candidate of candidates) {
    if (candidate === selectedCandidate) continue;
    collectCandidateImageRelationshipIds(candidate.node, removedIds);
    removeTemplatePhotoCandidate(candidate);
  }

  if (removedIds.size) {
    zip.file(partName, new XMLSerializer().serializeToString(document));
    removeUnusedImageRelationships(zip, partName, removedIds);
  }
  return Boolean(selectedCandidate);
};

const createParagraph = (
  document,
  prototype,
  text,
  generated,
  labelPrefix = "",
  reusePrototype = false
) => {
  const paragraph =
    reusePrototype && prototype
      ? prototype
      : prototype
        ? prototype.cloneNode(true)
        : document.createElementNS(WORD_NAMESPACE, "w:p");
  if (!reusePrototype) {
    if (prototype) regenerateClonedParagraphIds(paragraph);
    removeVisualContent(paragraph);
  }
  replaceParagraphText(paragraph, text, labelPrefix);
  generated.add(paragraph);
  return paragraph;
};

const ensureTableCellHasBlockContent = (
  document,
  cell,
  prototype,
  generated
) => {
  if (
    cell?.namespaceURI !== WORD_NAMESPACE ||
    cell.localName !== "tc" ||
    getWordChildren(cell).some(
      (child) => child.localName === "p" || child.localName === "tbl"
    )
  ) {
    return;
  }

  cell.appendChild(createParagraph(document, prototype, "", generated));
};

const ensureTableCellsHaveBlockContent = (document, generated) => {
  for (const cell of getDescendants(document, "tc")) {
    ensureTableCellHasBlockContent(document, cell, null, generated);
  }
};

const createAchievementParagraph = (document, prototype, text, generated) => {
  const paragraph = createParagraph(document, prototype, text, generated);
  sanitizeAchievementParagraph(paragraph);
  return paragraph;
};

const getSectionBodyParagraphs = (
  regionNodes,
  headingParagraphs,
  headingTerms
) =>
  regionNodes.filter((paragraph) => {
    if (
      paragraph.localName !== "p" ||
      !isUsableParagraphPrototype(paragraph) ||
      hasSectionProperties(paragraph) ||
      headingParagraphs.has(paragraph) ||
      !getParagraphText(paragraph).trim() ||
      isSectionHeadingParagraph(paragraph, headingTerms)
    ) {
      return false;
    }
    return true;
  });

const getParagraphStyleId = (paragraph) => {
  const properties = getParagraphProperties(paragraph);
  const style = getWordChildren(properties || paragraph, "pStyle")[0];
  return (
    style?.getAttributeNS(WORD_NAMESPACE, "val") ||
    style?.getAttribute("w:val") ||
    ""
  );
};

const isHeaderContactParagraph = (paragraph) => {
  const text = getParagraphText(paragraph);
  return (
    /@|linkedin|github|portfolio|website|www\.|\b(?:email|e-mail|phone|mobile|tel|location|address|city)\b/i.test(
      text
    ) || /(?:\+?\d[\d ().-]{6,}\d)/.test(text)
  );
};

const isSectionHeadingParagraph = (paragraph, headingTerms) => {
  const text = normalizeText(getParagraphText(paragraph));
  return (
    headingTerms.has(text) ||
    /^heading/i.test(getParagraphStyleId(paragraph))
  );
};

const CONTACT_FIELD_LABELS = [
  {
    field: "name",
    aliases: [
      "candidate full name",
      "your full name",
      "candidate name",
      "your name",
      "full name",
      "name",
    ],
  },
  {
    field: "title",
    aliases: [
      "professional title",
      "professional headline",
      "headline",
    ],
  },
  { field: "email", aliases: ["email address", "e-mail", "email"] },
  {
    field: "phone",
    aliases: ["phone number", "mobile number", "telephone", "mobile", "phone", "tel"],
  },
  {
    field: "location",
    aliases: ["location", "address", "city"],
  },
  {
    field: "linkedIn",
    aliases: ["linkedin profile", "linkedin url", "linkedin"],
  },
  {
    field: "website",
    aliases: ["website address", "website url", "website", "web"],
  },
  {
    field: "portfolio",
    aliases: ["portfolio url", "portfolio website", "portfolio"],
  },
  {
    field: "github",
    aliases: ["github profile", "github url", "github"],
  },
];

const getContactLabel = (text) => {
  const aliases = CONTACT_FIELD_LABELS.flatMap(({ field, aliases }) =>
    aliases.map((alias) => ({ field, alias }))
  ).sort((left, right) => right.alias.length - left.alias.length);
  const alternatives = aliases
    .map(({ alias }) =>
      alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")
    )
    .join("|");
  const match = String(text || "").match(
    new RegExp(
      `^(\\s*(?:${alternatives}))(?:(\\s*[:：|–—-]\\s*)|(\\s+)|$)(.*)$`,
      "i"
    )
  );
  if (!match) return null;

  const normalizedLabel = normalizeText(match[1]);
  const definition = aliases.find(
    ({ alias }) => normalizeText(alias) === normalizedLabel
  );
  if (!definition) return null;

  return {
    field: definition.field,
    label: match[1],
    separator: match[2] || match[3] || "",
    value: match[4] || "",
  };
};

const getContactFieldValue = (field, candidate) => {
  if (field === "name") return getCandidateName(candidate);
  if (field === "title") return getCandidateHeadline(candidate);
  const contactValues = getCandidateContactFields(candidate)[field] || [];
  return contactValues.map(formatText).filter(Boolean);
};

const claimContactValue = (field, candidate, usedValues) => {
  const values = getContactFieldValue(field, candidate);
  const candidates = Array.isArray(values) ? values : [values];
  const value = candidates.find(
    (candidateValue) =>
      candidateValue &&
      (field === "name" ||
        !usedValues.has(normalizeText(candidateValue)))
  );
  if (value && field !== "name") {
    usedValues.add(normalizeText(value));
  }
  return value || "";
};

const getHeaderContactLine = (paragraph, candidate, usedValues) => {
  const templateText = getParagraphText(paragraph);
  const separator =
    templateText.match(/\s*(?:\||•|·|—|–|\/|,|;)\s*/)?.[0] || " | ";
  const defaultOrder = [
    "location",
    "phone",
    "email",
    "linkedIn",
    "website",
    "portfolio",
    "github",
  ];
  const templateOrder = templateText
    .split(separator)
    .map((segment) => {
      if (/@|\be-?mail\b/i.test(segment)) return "email";
      if (/linkedin/i.test(segment)) return "linkedIn";
      if (/github/i.test(segment)) return "github";
      if (/portfolio/i.test(segment)) return "portfolio";
      if (/website|web\s*site|www\.|https?:\/\//i.test(segment)) {
        return "website";
      }
      if (/\b(?:phone|mobile|tel)\b|\d{7,}/i.test(segment)) return "phone";
      if (/\b(?:location|address|city)\b/i.test(segment)) return "location";
      return null;
    })
    .filter(Boolean)
    .filter((field, index, fields) => fields.indexOf(field) === index);
  const order =
    templateOrder.length > 1
      ? [
          ...templateOrder,
          ...defaultOrder.filter((field) => !templateOrder.includes(field)),
        ]
      : defaultOrder;
  const contactFields = getCandidateContactFields(candidate);
  const values = [];
  const seen = new Set();
  for (const field of order) {
    for (const value of contactFields[field]) {
      const normalized = normalizeText(value);
      if (
        normalized &&
        !seen.has(normalized) &&
        !usedValues.has(normalized)
      ) {
        values.push(value);
        seen.add(normalized);
        usedValues.add(normalized);
      }
    }
  }
  return values.join(separator);
};

const getCandidateHeadline = (candidate) =>
  formatText(
    candidate?.professionalTitle ||
      candidate?.headline
  );

const getUnlabeledContactField = (text) => {
  if (/@/.test(text)) return "email";
  if (/linkedin(?:\.com|\/|$)/i.test(text)) return "linkedIn";
  if (/github(?:\.com|\/|$)/i.test(text)) return "github";
  if (/^city\s*,\s*country$/i.test(text.trim())) return "location";
  if (/(?:\+?\d[\d ().-]{6,}\d)/.test(text)) return "phone";
  if (/^(?:https?:\/\/|www\.)/i.test(text.trim())) return "website";
  return null;
};

// Contact placeholders are layout-independent.  In particular, a paragraph in
// a leading table must not become invisible merely because a later section was
// mapped to the same top-level body element.
const isSemanticContactDestination = (paragraph) => {
  const text = getParagraphText(paragraph);
  if (!text.trim()) return false;
  if (getContactLabel(text) || getUnlabeledContactField(text)) return true;

  const segments = text.split(/\s*(?:\||â€¢|Â·|â€”|â€“|\/|,|;)\s*/);
  return (
    segments.length > 1 &&
    isHeaderContactParagraph(paragraph) &&
    segments.some(
      (segment) =>
        getContactLabel(segment) || getUnlabeledContactField(segment)
    )
  );
};

const getSemanticContactDestinations = (root) =>
  [...new Set(getDescendants(root, "p"))].filter(
    isSemanticContactDestination
  );

const getRegionContactOwnership = (replacements, contactParagraphs) => {
  const preserved = new Set();
  const ambiguous = new Set();

  for (const replacement of replacements) {
    if (replacement.field === "contactInformation") continue;
    for (const node of replacement.regionNodes) {
      const descendants = node.localName === "p"
        ? [node]
        : getDescendants(node, "p");
      for (const paragraph of descendants) {
        if (!contactParagraphs.has(paragraph)) continue;
        // A direct paragraph can be retained while its surrounding section is
        // regenerated.  Retaining one paragraph inside a table that is itself
        // the mapped section target would require partially rewriting that
        // table, so leave that individual destination untouched instead.
        if (node.localName === "p") {
          preserved.add(paragraph);
        } else {
          ambiguous.add(paragraph);
        }
      }
    }
  }

  return { preserved, ambiguous };
};

const markContactParagraphProcessed = (paragraph, processedParagraphs) => {
  if (!processedParagraphs) return;
  processedParagraphs.add(paragraph);
  for (const nestedParagraph of getDescendants(paragraph, "p")) {
    processedParagraphs.add(nestedParagraph);
  }
};

const renderContactParagraphs = (
  paragraphs,
  candidate,
  generated,
  protectedNodes,
  headingParagraphs,
  headingTerms,
  usedContactValues,
  processedParagraphs = null
) => {
  const paragraphSet = new Set(paragraphs);
  let renderedContact = false;

  for (const paragraph of paragraphs) {
    if (processedParagraphs?.has(paragraph)) continue;
    if (
      generated.has(paragraph) ||
      headingParagraphs.has(paragraph) ||
      hasSectionProperties(paragraph)
    ) {
      continue;
    }

    const text = getParagraphText(paragraph);
    if (!text.trim()) continue;
    const hasContactSeparator =
      text.split(/\s*(?:\||•|·|—|–|\/|,|;)\s*/).length > 1;
    if (hasContactSeparator && isHeaderContactParagraph(paragraph)) {
      replaceParagraphText(
        paragraph,
        getHeaderContactLine(paragraph, candidate, usedContactValues)
      );
      markParagraphGenerated(paragraph, generated);
      markContactParagraphProcessed(paragraph, processedParagraphs);
      renderedContact = true;
      continue;
    }

    const label = getContactLabel(text);
    if (label) {
      renderedContact = true;
      // A label may consume its following value paragraph.  Record the label
      // too so a later discovery pass cannot claim the same value a second
      // time.
      markContactParagraphProcessed(paragraph, processedParagraphs);
      const value = claimContactValue(
        label.field,
        candidate,
        usedContactValues
      );
      const standaloneIdentityPlaceholder =
        !label.separator &&
        !label.value &&
        [
          "your name",
          "your full name",
          "full name",
          "candidate name",
          "candidate full name",
          "professional title",
        ].includes(
          normalizeText(label.label)
        );
      if (standaloneIdentityPlaceholder) {
        if (value) {
          replaceParagraphText(paragraph, value);
          markParagraphGenerated(paragraph, generated);
          markContactParagraphProcessed(paragraph, processedParagraphs);
        } else {
          markParagraphGenerated(paragraph, generated);
          markContactParagraphProcessed(paragraph, processedParagraphs);
          protectedNodes.add(paragraph);
        }
        continue;
      }
      if (label.value) {
        const labelPrefix = `${label.label}${label.separator}`;
        replaceParagraphText(
          paragraph,
          value ? `${labelPrefix}${value}` : label.label.trimEnd(),
          value ? labelPrefix : ""
        );
        markParagraphGenerated(paragraph, generated);
        markContactParagraphProcessed(paragraph, processedParagraphs);
      } else {
        protectedNodes.add(paragraph);
        const siblings = getWordChildren(paragraph.parentNode, "p");
        const paragraphIndex = siblings.indexOf(paragraph);
        let valueParagraph = null;
        for (const sibling of siblings.slice(paragraphIndex + 1)) {
          if (!paragraphSet.has(sibling)) break;
          if (
            headingParagraphs.has(sibling) ||
            isSectionHeadingParagraph(sibling, headingTerms)
          ) {
            break;
          }
          if (!getParagraphText(sibling).trim()) continue;
          if (getContactLabel(getParagraphText(sibling))) break;
          valueParagraph = sibling;
          break;
        }

        if (valueParagraph) {
          replaceParagraphText(valueParagraph, value);
          markParagraphGenerated(valueParagraph, generated);
          markContactParagraphProcessed(valueParagraph, processedParagraphs);
        } else if (value) {
          replaceParagraphText(paragraph, `${label.label}: ${value}`);
          markParagraphGenerated(paragraph, generated);
          markContactParagraphProcessed(paragraph, processedParagraphs);
          protectedNodes.delete(paragraph);
        }
      }
      continue;
    }

    const field = getUnlabeledContactField(text);
    if (!field) continue;
    renderedContact = true;
    replaceParagraphText(
      paragraph,
      claimContactValue(field, candidate, usedContactValues)
    );
    markParagraphGenerated(paragraph, generated);
    markContactParagraphProcessed(paragraph, processedParagraphs);
  }

  return renderedContact;
};

const renderTemplateHeader = (
  bodyElements,
  orderedAnchors,
  semanticContactParagraphs,
  headingTerms,
  candidate,
  generated,
  protectedNodes,
  headingParagraphs,
  usedContactValues,
  diagnostics,
  processedContactParagraphs
) => {
  const headerParagraphs = [...semanticContactParagraphs];
  let contactRendered = renderContactParagraphs(
    headerParagraphs,
    candidate,
    generated,
    protectedNodes,
    headingParagraphs,
    headingTerms,
    usedContactValues,
    processedContactParagraphs
  );

  const firstHeadingByContainer = new Map();
  for (const anchor of orderedAnchors) {
    const heading = anchor.headingNode;
    if (heading?.localName !== "p" || !heading.parentNode) continue;
    const siblings = getWordChildren(heading.parentNode);
    const position = siblings.indexOf(heading);
    const existing = firstHeadingByContainer.get(heading.parentNode);
    if (!existing || position < existing.position) {
      firstHeadingByContainer.set(heading.parentNode, {
        heading,
        position,
        siblings,
      });
    }
  }

  let identityRendered = false;
  let bestIdentityParagraphs = [];
  for (const { position, siblings } of firstHeadingByContainer.values()) {
    const prefixParagraphs = siblings
      .slice(0, position)
      .filter((node) => node.localName === "p");
    contactRendered =
      renderContactParagraphs(
        prefixParagraphs,
        candidate,
        generated,
        protectedNodes,
        headingParagraphs,
        headingTerms,
        usedContactValues,
        processedContactParagraphs
      ) || contactRendered;

    const identityParagraphs = prefixParagraphs.filter((paragraph) => {
      const text = getParagraphText(paragraph);
      return (
        text.trim() &&
        !headingParagraphs.has(paragraph) &&
        !isSectionHeadingParagraph(paragraph, headingTerms) &&
        !getContactLabel(text) &&
        !getUnlabeledContactField(text) &&
        !generated.has(paragraph)
      );
    });
    if (identityParagraphs.length > bestIdentityParagraphs.length) {
      bestIdentityParagraphs = identityParagraphs;
    }
  }

  const nameParagraph = bestIdentityParagraphs[0];
  const titleParagraph = bestIdentityParagraphs[1];
  if (nameParagraph) {
    replaceParagraphText(nameParagraph, getCandidateName(candidate));
    markParagraphGenerated(nameParagraph, generated);
    identityRendered = true;
  }
  const candidateHeadline = getCandidateHeadline(candidate);
  if (titleParagraph && candidateHeadline) {
    replaceParagraphText(titleParagraph, candidateHeadline);
    markParagraphGenerated(titleParagraph, generated);
    identityRendered = true;
  }

  diagnostics.bodyHeaderFound = identityRendered || contactRendered;
  diagnostics.identityRendered = identityRendered;
  return { contactRendered };
};

const hasListFormatting = (paragraph) => {
  const properties = getParagraphProperties(paragraph);
  return (
    getWordChildren(properties || paragraph, "numPr").length > 0 ||
    /bullet|list/i.test(getParagraphStyleId(paragraph))
  );
};

const getParagraphFormattingDetails = (paragraph) => {
  const properties = getParagraphProperties(paragraph);
  const spacing = getWordChildren(properties || paragraph, "spacing")[0];
  const indentation = getWordChildren(properties || paragraph, "ind")[0];
  const alignment = getWordChildren(properties || paragraph, "jc")[0];
  const runProperties = getRunProperties(paragraph);
  const fontSize = getWordChildren(runProperties || paragraph, "sz")[0];
  const fonts = getWordChildren(runProperties || paragraph, "rFonts")[0];
  const bold = getWordChildren(runProperties || paragraph, "b")[0];
  const italic = getWordChildren(runProperties || paragraph, "i")[0];

  return {
    styleId: getParagraphStyleId(paragraph),
    alignment: getWordAttribute(alignment, "val"),
    spacing: spacing
      ? {
          before: getWordAttribute(spacing, "before"),
          after: getWordAttribute(spacing, "after"),
          line: getWordAttribute(spacing, "line"),
        }
      : null,
    indentation: indentation
      ? {
          left: getWordAttribute(indentation, "left"),
          right: getWordAttribute(indentation, "right"),
          firstLine: getWordAttribute(indentation, "firstLine"),
          hanging: getWordAttribute(indentation, "hanging"),
        }
      : null,
    numbering: hasListFormatting(paragraph),
    fontSize: getWordAttribute(fontSize, "val"),
    bold: Boolean(bold && getWordAttribute(bold, "val") !== "0"),
    italic: Boolean(italic && getWordAttribute(italic, "val") !== "0"),
    fontFamily: fonts
      ? {
          ascii: getWordAttribute(fonts, "ascii"),
          hAnsi: getWordAttribute(fonts, "hAnsi"),
        }
      : null,
  };
};

const getTableParagraphLocation = (table, paragraph) => {
  for (const [rowIndex, row] of getWordChildren(table, "tr").entries()) {
    for (const [cellIndex, cell] of getWordChildren(row, "tc").entries()) {
      const paragraphIndex = getDescendants(cell, "p").indexOf(paragraph);
      if (paragraphIndex >= 0) {
        return { rowIndex, cellIndex, paragraphIndex };
      }
    }
  }
  return null;
};

const isAchievementContentParagraph = (
  paragraph,
  headingParagraphs,
  headingTerms
) => {
  if (headingParagraphs.has(paragraph) || hasSectionProperties(paragraph)) {
    return false;
  }

  const text = normalizeText(getParagraphText(paragraph));
  if (!text || headingTerms.has(text)) return false;

  const styleId = getParagraphStyleId(paragraph);
  if (/^(heading|title|subtitle|caption)/i.test(styleId)) return false;

  const formatting = getParagraphFormattingDetails(paragraph);
  if (
    formatting.alignment === "center" ||
    (formatting.fontSize && Number(formatting.fontSize) > 32)
  ) {
    return false;
  }

  return true;
};

const getAchievementFallbackPrototype = (
  body,
  headingParagraphs,
  headingTerms,
  anchor
) => {
  const contentParagraphs = getDescendants(body, "p").filter((paragraph) =>
    isUsableParagraphPrototype(paragraph) &&
    isAchievementContentParagraph(paragraph, headingParagraphs, headingTerms)
  );
  const allParagraphs = getDescendants(body, "p");
  const anchorParagraph =
    anchor?.localName === "p" ? anchor : getDescendants(anchor, "p")[0] || null;
  const anchorIndex = allParagraphs.indexOf(anchorParagraph);
  const nearest = (paragraphs) =>
    anchorIndex < 0
      ? paragraphs[0] || null
      : [...paragraphs].sort(
          (left, right) =>
            Math.abs(allParagraphs.indexOf(left) - anchorIndex) -
            Math.abs(allParagraphs.indexOf(right) - anchorIndex)
        )[0] || null;

  return (
    nearest(contentParagraphs.filter(hasListFormatting)) ||
    nearest(contentParagraphs)
  );
};

const isRecognizedTableHeader = (row, field) => {
  const headerTerms = {
    technicalSkills: [
      "skill",
      "skills",
      "competency",
      "competencies",
      "category",
      "proficiency",
    ],
    workExperience: [
      "role",
      "job title",
      "title",
      "organization",
      "company",
      "duration",
      "responsibility",
      "responsibilities",
    ],
    projects: ["project", "role", "tools", "duration", "description"],
    education: ["degree", "institution", "school", "year"],
    certifications: ["certification", "issuer", "date"],
  }[field] || [];
  const matchingCells = getWordChildren(row, "tc").filter((cell) => {
    const text = normalizeText(
      getWordChildren(cell, "p").map(getParagraphText).join(" ")
    );
    return headerTerms.some(
      (term) =>
        text === term || text.startsWith(`${term} `) || text.endsWith(` ${term}`)
    );
  });
  return matchingCells.length >= 2;
};

const hasRecognizedTableHeader = (table, field) =>
  Boolean(
    field &&
      getWordChildren(table, "tr").some((row) =>
        isRecognizedTableHeader(row, field)
      )
  );

const renderTable = (
  table,
  field,
  rows,
  generated,
  sectionHeadings = [],
  achievementParagraphPrototype = null,
  achievementDiagnostics = null,
  certificationDiagnostics = null
) => {
  const tableRows = getWordChildren(table, "tr");
  const rowsWithCells = tableRows.filter(
    (row) => getWordChildren(row, "tc").length > 0
  );
  const normalizedHeadings = sectionHeadings.map(normalizeText);
  const recognizedHeader = rowsWithCells.find((row) =>
    isRecognizedTableHeader(row, field)
  );
  const sectionHeadingRows = rowsWithCells.filter((row) => {
    const text = normalizeText(
      getWordChildren(row, "tc")
        .map((cell) => getWordChildren(cell, "p").map(getParagraphText).join(" "))
        .join(" ")
    );
    return normalizedHeadings.some(
      (heading) => heading && (text === heading || text.includes(heading))
    );
  });
  const preservedRows = new Set(sectionHeadingRows);
  if (recognizedHeader) preservedRows.add(recognizedHeader);
  const header = recognizedHeader || sectionHeadingRows[0] || null;
  const achievementPrototypeRow =
    field === "achievements" && achievementParagraphPrototype
      ? tableRows.find(
          (row) =>
            row !== header &&
            getDescendants(row, "p").includes(achievementParagraphPrototype)
        )
      : null;
  const prototype =
    field === "achievements"
      ? achievementPrototypeRow ||
        rowsWithCells.find(
          (row) => !preservedRows.has(row) && !hasVisualContent(row)
        ) ||
        rowsWithCells.find((row) => !preservedRows.has(row)) ||
        null
    : rowsWithCells.find(
        (row) => !preservedRows.has(row) && !hasVisualContent(row)
      ) ||
      rowsWithCells.find((row) => !preservedRows.has(row)) ||
      rowsWithCells.find((row) => row !== header) ||
      rowsWithCells[0] ||
      null;
  if (field === "projects") {
    console.log("[Custom DOCX] Projects rendering path:", {
      path: "table",
      rowPrototypeIndex: tableRows.indexOf(prototype),
      paragraphPrototypes: prototype
        ? getWordChildren(prototype, "tc").flatMap((cell, cellIndex) =>
            getWordChildren(cell, "p").map((paragraph, paragraphIndex) => ({
              cellIndex,
              paragraphIndex,
              type: paragraph.localName,
            }))
          )
        : [],
    });
  }
  const achievementPrototypeIsInTable =
    field === "achievements" &&
    getDescendants(table, "p").includes(achievementParagraphPrototype);
  const achievementPrototypeLocation = achievementPrototypeIsInTable
    ? getTableParagraphLocation(table, achievementParagraphPrototype)
    : null;
  const tableProperties = getWordChildren(table, "tblPr")[0];
  const tableGrid = getWordChildren(table, "tblGrid")[0];

  if (certificationDiagnostics) {
    console.log("[Custom DOCX] Certification table source nodes:", {
      rows: tableRows.map((row, rowIndex) => ({
        rowIndex,
        action:
          row === header
            ? "preserved as header"
            : row === prototype
              ? "used as prototype; original replaced"
              : "removed",
        paragraphs: getDescendants(row, "p").map((paragraph) => ({
          paragraphIndex:
            certificationDiagnostics.paragraphIndexes.get(paragraph) ?? null,
          containsYearLikeText: hasYearLikeText(paragraph),
        })),
        containsYearLikeText: hasYearLikeText(row),
      })),
    });
  }

  if (rows.length && !prototype) {
    if (field === "achievements") return false;
    throw new Error(
      `Custom template table for ${field} has no row structure to populate`
    );
  }

  for (const row of tableRows) table.removeChild(row);

  for (const preservedRow of tableRows.filter((row) =>
    preservedRows.has(row)
  )) {
    table.appendChild(preservedRow);
  }
  for (const [rowIndex, values] of rows.entries()) {
    const row = rowIndex === 0 ? prototype : prototype.cloneNode(true);
    if (rowIndex > 0) {
      regenerateClonedParagraphIds(row);
      removeVisualContent(row);
    }
    const cells = getWordChildren(row, "tc");
    if (!cells.length) {
      throw new Error(
        `Custom template table for ${field} contains a row without cells`
      );
    }
    const cellParagraphPrototype = cells
      .flatMap((cell) => getWordChildren(cell, "p"))
      .find(Boolean);
    const cellValues = cells.map((_, index) =>
      index === cells.length - 1
        ? values.slice(index).filter(Boolean).join(" | ")
        : values[index] || ""
    );

    cells.forEach((cell, index) => {
      const generatedParagraph = appendTextToCell(
        cell,
        cellValues[index],
        field === "achievements" && index === 0
          ? achievementParagraphPrototype
          : cellParagraphPrototype,
        generated,
        field === "achievements" && index === 0
      );
      if (field === "achievements" && index === 0) {
        achievementDiagnostics?.set(generatedParagraph, {
          prototype: achievementParagraphPrototype,
          sourceType: achievementParagraphPrototype
            ? achievementPrototypeIsInTable
              ? "table cell paragraph"
              : "document paragraph fallback"
            : "plain default paragraph",
          sourceLocation: achievementPrototypeLocation,
        });
      }
    });
    table.appendChild(row);
  }

  if (tableProperties && table.firstChild !== tableProperties) {
    table.insertBefore(tableProperties, table.firstChild);
  }
  if (tableGrid && tableGrid.parentNode !== table) {
    table.insertBefore(tableGrid, table.firstChild?.nextSibling || null);
  }
  return true;
};

const renderParagraphRegion = (
  document,
  body,
  anchor,
  regionNodes,
  rows,
  generated,
  field,
  candidate,
  achievementFallbackPrototype,
  headingParagraphs,
  headingTerms,
  achievementDiagnostics,
  parentContainer = body,
  insertionPointOverride
) => {
  const prototype =
    regionNodes.find(isUsableParagraphPrototype) || null;
  const reusedPrototypes = new Set();
  const renderedParagraphs = new Set();
  const createRegionParagraph = (paragraphPrototype, text, labelPrefix = "") => {
    const reusePrototype =
      paragraphPrototype &&
      regionNodes.includes(paragraphPrototype) &&
      !reusedPrototypes.has(paragraphPrototype);
    if (reusePrototype) reusedPrototypes.add(paragraphPrototype);
    const paragraph = createParagraph(
      document,
      paragraphPrototype,
      text,
      generated,
      labelPrefix,
      reusePrototype
    );
    renderedParagraphs.add(paragraph);
    return paragraph;
  };
  const descriptors = getStructuredParagraphDescriptors(field, regionNodes);
  const explicitCertificationDescriptors =
    field === "certifications"
      ? (descriptors || []).filter((descriptor) => descriptor.label)
      : [];
  const certificationNameDescriptor = explicitCertificationDescriptors.find(
    ({ index }) => index === 0
  );
  const certificationNamePrototype =
    certificationNameDescriptor?.prototype ||
    regionNodes.find(
      (node) => isUsableParagraphPrototype(node) && hasListFormatting(node)
    ) ||
    prototype;
  const sectionBodyParagraphs =
    field === "professionalSummary"
      ? getSectionBodyParagraphs(
          regionNodes,
          headingParagraphs,
          headingTerms
        )
      : [];
  const achievementPrototypes =
    field === "achievements"
      ? regionNodes.filter(
          (node) =>
            isUsableParagraphPrototype(node) &&
            isAchievementContentParagraph(
              node,
              headingParagraphs,
              headingTerms
            )
        )
      : [];
  const experienceEntries = getArray(candidate?.workExperience).filter((entry) =>
    [
      entry?.role,
      entry?.organization,
      entry?.duration,
      entry?.responsibilities,
    ].some((value) => formatText(value))
  );
  const inlineDescriptor = descriptors?.find((descriptor) => descriptor.inline);
  const paragraphs = rows.flatMap((values, rowIndex) => {
    if (field === "achievements") {
      return values.filter(Boolean).map((value) => {
        const paragraphPrototype =
          achievementPrototypes[
            Math.min(rowIndex, achievementPrototypes.length - 1)
          ] || achievementFallbackPrototype;
        const paragraph = createRegionParagraph(paragraphPrototype, value);
        sanitizeAchievementParagraph(paragraph);
        achievementDiagnostics?.set(paragraph, {
          prototype: paragraphPrototype,
          sourceType: achievementPrototypes.includes(paragraphPrototype)
            ? "section content paragraph"
            : paragraphPrototype
              ? "document paragraph fallback"
              : "plain default paragraph",
          sourceLocation: null,
        });
        return paragraph;
      });
    }

    if (field === "professionalSummary") {
      return values.filter(Boolean).map((value) =>
        createRegionParagraph(
          sectionBodyParagraphs[
            Math.min(rowIndex, sectionBodyParagraphs.length - 1)
          ] || null,
          value
        )
      );
    }

    if (field === "certifications") {
      const explicitFields = new Set(
        explicitCertificationDescriptors.map(({ index }) => index)
      );
      const [name, issuer, date] = values.map(formatText);
      const inlineValues = [
        name,
        explicitFields.has(1) ? "" : issuer,
        explicitFields.has(2) ? "" : date,
      ].filter(Boolean);
      const uniqueInlineValues = [...new Set(inlineValues)];
      const paragraphs = [];

      if (uniqueInlineValues.length) {
        const label = name ? certificationNameDescriptor?.label || "" : "";
        paragraphs.push(
          createRegionParagraph(
            certificationNamePrototype,
            `${label}${uniqueInlineValues.join(" - ")}`,
            label
          )
        );
      }

      for (const descriptor of explicitCertificationDescriptors) {
        if (descriptor.index === 0) continue;
        const value = formatText(values[descriptor.index]);
        if (!value || uniqueInlineValues.includes(value)) continue;
        paragraphs.push(
          createRegionParagraph(
            descriptor.prototype,
            `${descriptor.label}${value}`,
            descriptor.label
          )
        );
      }

      return paragraphs;
    }

    if (!descriptors) {
      return values
        .filter(Boolean)
        .map((value) => createRegionParagraph(prototype, value));
    }

    return descriptors.flatMap(({ index, label, prototype: fieldPrototype }) => {
      if (inlineDescriptor) {
        let inlineValues = values.map(formatText).filter(Boolean);
        if (field === "workExperience") {
          const entry = experienceEntries[rowIndex];
          const responsibilities = Array.isArray(entry?.responsibilities)
            ? entry.responsibilities
            : [entry?.responsibilities];
          inlineValues = [
            formatText(entry?.role),
            formatText(entry?.organization),
            formatText(entry?.duration),
            ...responsibilities.map(formatText),
          ].filter(Boolean);
        }
        return [
          createRegionParagraph(
            fieldPrototype || prototype,
            [...new Set(inlineValues)].join(" | ")
          ),
        ];
      }

      const fieldValue =
        field === "workExperience" && index === 3
          ? experienceEntries[rowIndex]?.responsibilities
          : values[index];
      const fieldValues = Array.isArray(fieldValue)
        ? fieldValue.map(formatText).filter(Boolean)
        : [formatText(fieldValue)].filter(Boolean);

      return fieldValues.map((value, valueIndex) =>
        createRegionParagraph(
          fieldPrototype || prototype,
          `${valueIndex === 0 ? label : ""}${value}`
        )
      );
    });
  });

  const regionSet = new Set(regionNodes);
  let insertionPoint =
    insertionPointOverride === undefined
      ? anchor?.nextSibling || null
      : insertionPointOverride;
  if (insertionPointOverride === undefined) {
    while (insertionPoint && regionSet.has(insertionPoint)) {
      insertionPoint = insertionPoint.nextSibling;
    }
  }
  for (const node of regionNodes) {
    if (
      node.localName !== "p" ||
      (!hasSectionProperties(node) && !hasVisualContent(node))
    ) {
      if (
        node.parentNode === parentContainer &&
        !renderedParagraphs.has(node)
      ) {
        parentContainer.removeChild(node);
      }
    }
  }
  for (const paragraph of paragraphs) {
    parentContainer.insertBefore(paragraph, insertionPoint);
  }
  ensureTableCellHasBlockContent(
    document,
    parentContainer,
    regionNodes.find((node) => node.localName === "p") || prototype,
    generated
  );
};

const renderProjectParagraphRegion = (
  document,
  body,
  anchor,
  regionNodes,
  rows,
  generated,
  candidate,
  templateLabels,
  parentContainer = body,
  insertionPointOverride
) => {
  const descriptors = getProjectParagraphDescriptors(
    regionNodes,
    templateLabels
  );
  const reusedPrototypes = new Set();
  const renderedParagraphs = new Set();
  const createProjectParagraph = (prototype, text, labelPrefix = "") => {
    const reusePrototype =
      prototype &&
      regionNodes.includes(prototype) &&
      !reusedPrototypes.has(prototype);
    if (reusePrototype) reusedPrototypes.add(prototype);
    const paragraph = createParagraph(
      document,
      prototype,
      text,
      generated,
      labelPrefix,
      reusePrototype
    );
    renderedParagraphs.add(paragraph);
    return paragraph;
  };
  const projectEntries = getArray(candidate?.projects).filter((entry) =>
    [
      entry?.project,
      entry?.role,
      entry?.duration,
      entry?.description,
      entry?.toolsUsed,
      entry?.responsibilities,
    ].some((value) => formatText(value))
  );
  const inlineDescriptor = descriptors.find((descriptor) => descriptor.inline);
  const projectGroups = rows.map((values, rowIndex) =>
    inlineDescriptor
      ? [
          createProjectParagraph(
            inlineDescriptor.prototype,
            [...new Set(values.map(formatText).filter(Boolean))].join(" | ")
          ),
        ]
      : descriptors.flatMap(({ index, label, prototype }) => {
          const fieldValue =
            index === 5
              ? projectEntries[rowIndex]?.responsibilities
              : values[index];
          const fieldValues = Array.isArray(fieldValue)
            ? fieldValue.map(formatText).filter(Boolean)
            : [formatText(fieldValue)].filter(Boolean);

          return fieldValues.map((value, valueIndex) => {
            const labelPrefix = valueIndex === 0 ? label : "";
            return createProjectParagraph(
              prototype,
              `${labelPrefix}${value}`,
              labelPrefix
            );
          });
        })
  );
  const spacerPrototype = regionNodes.find(
    (node) =>
      isUsableParagraphPrototype(node) &&
      !getParagraphText(node).trim() &&
      !hasSectionProperties(node)
  );
  const paragraphs = projectGroups.flatMap((group, index) => {
    if (!group.length) return [];
    const hasFollowingProject = projectGroups
      .slice(index + 1)
      .some((nextGroup) => nextGroup.length > 0);
    return hasFollowingProject && spacerPrototype
      ? [...group, createProjectParagraph(spacerPrototype, "")]
      : group;
  });

  const regionSet = new Set(regionNodes);
  let insertionPoint =
    insertionPointOverride === undefined
      ? anchor?.nextSibling || null
      : insertionPointOverride;
  if (insertionPointOverride === undefined) {
    while (insertionPoint && regionSet.has(insertionPoint)) {
      insertionPoint = insertionPoint.nextSibling;
    }
  }
  for (const node of regionNodes) {
    if (
      node.localName !== "p" ||
      (!hasSectionProperties(node) && !hasVisualContent(node))
    ) {
      if (
        node.parentNode === parentContainer &&
        !renderedParagraphs.has(node)
      ) {
        parentContainer.removeChild(node);
      }
    }
  }
  for (const paragraph of paragraphs) {
    parentContainer.insertBefore(paragraph, insertionPoint);
  }
  ensureTableCellHasBlockContent(
    document,
    parentContainer,
    regionNodes.find((node) => node.localName === "p") ||
      descriptors.find((descriptor) => descriptor.prototype)?.prototype ||
      null,
    generated
  );
};

const sanitizeWordPart = (
  document,
  allowedTerms,
  generated,
  protectedNodes,
  certificationDiagnosticParagraphs
) => {
  for (const paragraph of getDescendants(document, "p")) {
    const normalized = normalizeText(getParagraphText(paragraph));
    const isGenerated = generated.has(paragraph);
    const isProtectedHeading = protectedNodes.has(paragraph);
    const matchesHeadingOrLabel = allowedTerms.has(normalized);
    const styleId = getParagraphStyleId(paragraph);
    const hasHeadingStyle = /^heading\b/i.test(styleId);
    const protectedBy = [];
    if (isGenerated) protectedBy.push("generated-content");
    if (isProtectedHeading) protectedBy.push("mapped-heading");
    if (matchesHeadingOrLabel) protectedBy.push("analysis-heading-or-label");
    if (hasHeadingStyle) protectedBy.push("heading-style");

    if (
      certificationDiagnosticParagraphs?.has(paragraph)
    ) {
      console.log("[Custom DOCX] Certification sanitizer node:", {
        ...certificationDiagnosticParagraphs.get(paragraph),
        containsYearLikeText: hasYearLikeText(paragraph),
        protectedBy,
        action:
          isGenerated ||
          isProtectedHeading ||
          matchesHeadingOrLabel ||
          hasHeadingStyle
            ? "preserved"
            : normalized
              ? "cleared"
              : "unchanged-empty",
      });
    }

    if (isGenerated || isProtectedHeading || matchesHeadingOrLabel || hasHeadingStyle) {
      continue;
    }
    if (normalized) {
      const text = getParagraphText(paragraph);
      const labelMatch = text.match(/^(\s*[^:：|–—-]{1,48}[:：|–—-]\s*)/);
      const label = labelMatch?.[1] || "";
      if (label && allowedTerms.has(normalizeText(label.replace(/[:：|–—-]/g, "")))) {
        replaceParagraphText(paragraph, label);
      } else {
        clearParagraph(paragraph);
      }
    }
  }
};

export const renderDynamicCustomTemplate = async (
  file,
  candidate,
  templateAnalysis,
  mapping,
  { candidateProfileImage: rawCandidateProfileImage = null } = {}
) => {
  const candidateProfileImage = normalizeCandidateProfileImage(
    rawCandidateProfileImage
  );
  const profileImageState = { imagePartName: null, used: false };
  mapping = {
    ...mapping,
    sections: Array.isArray(mapping?.sections) ? mapping.sections : [],
  };
  const hasProgrammingLanguagesSection = mapping.sections.some(
    (section) =>
      normalizeCandidateField(section.candidateDataField) ===
      "programmingLanguages"
  );

  const zip = new PizZip(Buffer.from(await file.arrayBuffer()));
  const documentFile = zip.file("word/document.xml");
  if (!documentFile) {
    throw new Error("Custom DOCX is missing word/document.xml");
  }

  const parserErrors = [];
  const parser = new DOMParser({
    errorHandler: {
      warning: (message) => parserErrors.push(message),
      error: (message) => parserErrors.push(message),
      fatalError: (message) => parserErrors.push(message),
    },
  });
  const document = parser.parseFromString(
    documentFile.asText(),
    "application/xml"
  );
  if (parserErrors.length) {
    throw new Error(`Unable to parse custom DOCX XML: ${parserErrors[0]}`);
  }

  paragraphIdRegistry.set(document, collectParagraphIds(document));
  const body = getWordChildren(document.documentElement, "body")[0];
  if (!body) throw new Error("Custom DOCX is missing the document body");

  await processTemplateProfileImages(
    document,
    zip,
    "word/document.xml",
    candidateProfileImage,
    profileImageState
  );
  const bodyElements = getWordChildren(body);
  const anchors = getTemplateAnchors(
    mapping,
    document,
    body,
    bodyElements
  );
  const paragraphOwners = new Map();
  const conflictingAnchors = new Set();
  for (const anchor of anchors) {
    if (anchor.skipped || !anchor.destinationParagraphs) continue;
    for (const paragraph of anchor.destinationParagraphs) {
      const owner = paragraphOwners.get(paragraph);
      if (owner && owner !== anchor) {
        conflictingAnchors.add(owner);
        conflictingAnchors.add(anchor);
      } else {
        paragraphOwners.set(paragraph, anchor);
      }
    }
  }
  for (const anchor of conflictingAnchors) {
    anchor.skipped = true;
    anchor.skipReason = "another section maps to the same content paragraph";
    logSkippedTarget(anchor.section, anchor.skipReason);
  }
  const blockedFields = new Set(
    anchors
      .filter(({ skipped }) => skipped)
      .map(({ section }) =>
        normalizeCandidateField(section.candidateDataField)
      )
      .filter(Boolean)
  );
  const mappedFields = new Set();
  for (const anchor of anchors) {
    if (anchor.skipped) continue;
    const field = normalizeCandidateField(anchor.section.candidateDataField);
    if (
      !field ||
      !hasCandidateData(candidate, field, hasProgrammingLanguagesSection)
    ) {
      continue;
    }
    if (anchor.bodyIndex >= 0) mappedFields.add(field);
  }

  const missingFields = SECTION_ORDER.filter(
    (field) =>
      hasCandidateData(candidate, field, hasProgrammingLanguagesSection) &&
      !mappedFields.has(field) &&
      !blockedFields.has(field)
  );

  const generated = new Set();
  const rendererItemRoutes = [];
  const insertedParagraphsByField = {};
  const generatedHeadingsByField = {};
  const snapshotDocumentParagraphs = () =>
    new Set(getDescendants(document, "p"));
  const countInsertedGeneratedParagraphs = (previousParagraphs) => {
    const currentParagraphs = new Set(getDescendants(document, "p"));
    return [...generated].filter(
      (node) =>
        node?.localName === "p" &&
        !previousParagraphs.has(node) &&
        currentParagraphs.has(node)
    ).length;
  };
  const protectedHeadings = new Set();
  const headingParagraphs = new Set();
  for (const anchor of anchors) {
    if (anchor.skipped && anchor.headingNode?.localName === "p") {
      protectedHeadings.add(anchor.headingNode);
      headingParagraphs.add(anchor.headingNode);
    }
    for (const candidateHeading of anchor.candidateHeadingNodes || []) {
      protectedHeadings.add(candidateHeading);
      headingParagraphs.add(candidateHeading);
    }
  }
  const orderedAnchors = anchors
    .filter(({ bodyIndex, skipped }) => bodyIndex >= 0 && !skipped)
    .sort((left, right) => {
      if (left.bodyIndex !== right.bodyIndex) {
        return left.bodyIndex - right.bodyIndex;
      }
      const bodyContainer = bodyElements[left.bodyIndex];
      const paragraphs = getDescendants(bodyContainer, "p");
      return (
        paragraphs.indexOf(left.headingNode) -
        paragraphs.indexOf(right.headingNode)
      );
    });
  for (const anchor of orderedAnchors) {
    const heading = anchor.headingNode;
    const sourceTable = bodyElements[anchor.bodyIndex];
    const field = normalizeCandidateField(anchor.section.candidateDataField);
    const isDataTable =
      sourceTable?.localName === "tbl" &&
      hasRecognizedTableHeader(sourceTable, field);
    if (
      heading?.localName === "p" &&
      heading.parentNode &&
      !isDataTable &&
      !anchor.destinationAware
    ) {
      anchor.sharedContainer = heading.parentNode;
    }
  }

  const replacements = [];
  const renderedFields = new Set();

  for (let index = 0; index < orderedAnchors.length; index += 1) {
    const current = orderedAnchors[index];
    const next = orderedAnchors
      .slice(index + 1)
      .find((anchor) => anchor.bodyIndex > current.bodyIndex);
    const anchorNode = current.destinationContainer
      ? current.headingNode
      : current.sharedContainer
        ? current.headingNode
        : bodyElements[current.bodyIndex];
    if (anchorNode.localName !== "p" && anchorNode.localName !== "tbl") {
      throw new Error(
        `Unsupported custom template section anchor: ${current.section.templateSectionName}`
      );
    }
    if (anchorNode.localName === "p") {
      protectedHeadings.add(anchorNode);
      headingParagraphs.add(anchorNode);
    }
    const mappedHeading = current.headingNode;
    if (mappedHeading?.localName === "p") {
      headingParagraphs.add(mappedHeading);
      protectedHeadings.add(mappedHeading);
    }

    const field = normalizeCandidateField(current.section.candidateDataField);
    const isTableAnchor =
      !current.destinationContainer &&
      (current.destinationTable === anchorNode ||
        (!current.sharedContainer &&
          current.source?.type === "table" &&
          resolveXmlPath(document, current.source.path) === anchorNode)) &&
      anchorNode.localName === "tbl" &&
      (current.destinationTable === anchorNode ||
        hasRecognizedTableHeader(anchorNode, field));
    let container = body;
    let regionNodes;
    let startIndex;
    let endIndex;
    if (current.destinationContainer) {
      container = current.destinationContainer;
      regionNodes = current.destinationParagraphs;
      startIndex = getWordChildren(container).indexOf(
        current.destinationParagraphs[0]
      );
      endIndex = startIndex + current.destinationParagraphs.length;
    } else if (current.sharedContainer) {
      container = current.sharedContainer;
      const containerElements = getWordChildren(container);
      const headingIndex = containerElements.indexOf(anchorNode);
      const nextNestedHeading = orderedAnchors
        .filter(
          (anchor) =>
            anchor.sharedContainer === container &&
            getWordChildren(container).indexOf(anchor.headingNode) > headingIndex
        )
        .sort(
          (left, right) =>
            getWordChildren(container).indexOf(left.headingNode) -
            getWordChildren(container).indexOf(right.headingNode)
        )[0];
      endIndex = nextNestedHeading
        ? containerElements.indexOf(nextNestedHeading.headingNode)
        : containerElements.length;
      startIndex = headingIndex + 1;
      regionNodes = containerElements
        .slice(startIndex, endIndex)
        .filter((node) => node.localName !== "sectPr");
    } else {
      startIndex = isTableAnchor
        ? current.bodyIndex
        : current.bodyIndex + 1;
      endIndex = next ? next.bodyIndex : bodyElements.length;
      regionNodes = bodyElements
        .slice(startIndex, endIndex)
        .filter((node) => node.localName !== "sectPr");
    }
    const shouldRenderField = field && !renderedFields.has(field);
    const rows = shouldRenderField
      ? getSectionRows(field, candidate, hasProgrammingLanguagesSection)
      : [];
    if (rows.length) {
      renderedFields.add(field);
      rendererItemRoutes.push({
        sectionId: current.sectionDiagnosticId,
        semanticField: field,
        status: "mapped",
        candidateItemIds: getCandidateItemIds(candidate, field),
      });
      console.log("[Custom DOCX] Mapped candidate items:", {
        sectionId: current.sectionDiagnosticId,
        semanticField: field,
        entryCount: rows.length,
      });
    } else if (field && renderedFields.has(field)) {
      rendererItemRoutes.push({
        sectionId: current.sectionDiagnosticId,
        semanticField: field,
        status: "duplicate_mapping_not_rendered",
        candidateItemIds: getCandidateItemIds(candidate, field),
      });
      console.log("[Custom DOCX] Duplicate mapped field not rendered:", {
        sectionId: current.sectionDiagnosticId,
        semanticField: field,
      });
    }
    replacements.push({
      sectionId: current.sectionDiagnosticId,
      sectionName: current.section.templateSectionName,
      sectionHeadings: current.section.headings || [],
      sectionLabels: current.section.labels || [],
      anchor: anchorNode,
      container,
      sharedContainer: Boolean(current.sharedContainer),
      destinationAware: Boolean(current.destinationAware),
      destinationParagraphRegion: Boolean(current.destinationContainer),
      source: current.source,
      bodyIndex: current.bodyIndex,
      startIndex,
      endIndex,
      isTableAnchor,
      regionNodes,
      rows,
      field,
    });
  }

  const headingTerms = getHeaderTerms(templateAnalysis);
  const headerDiagnostics = { bodyHeaderFound: false };
  const usedContactValues = new Set();
  const processedContactParagraphs = new Set();
  const semanticContactParagraphs = new Set(
    getSemanticContactDestinations(body)
  );
  const contactOwnership = getRegionContactOwnership(
    replacements,
    semanticContactParagraphs
  );
  for (const paragraph of contactOwnership.ambiguous) {
    semanticContactParagraphs.delete(paragraph);
  }
  for (const replacement of replacements) {
    if (replacement.field === "contactInformation") continue;
    replacement.regionNodes = replacement.regionNodes.filter(
      (node) =>
        !(
          node.localName === "p" &&
          contactOwnership.preserved.has(node)
        )
    );
  }
  // Mapping can occasionally mistake an explicit placeholder for a section
  // heading.  Semantic contact evidence is more specific, while genuine
  // headings (for example, "CONTACT") are not destinations and stay protected.
  for (const paragraph of semanticContactParagraphs) {
    headingParagraphs.delete(paragraph);
    protectedHeadings.delete(paragraph);
  }
  const headerRendering = renderTemplateHeader(
    bodyElements,
    orderedAnchors,
    semanticContactParagraphs,
    headingTerms,
    candidate,
    generated,
    protectedHeadings,
    headingParagraphs,
    usedContactValues,
    headerDiagnostics,
    processedContactParagraphs
  );
  const headerLayoutRendered = headerRendering.contactRendered;
  const contactReplacement = replacements.find(
    (replacement) => replacement.field === "contactInformation"
  );
  const headerRenderingPath = headerLayoutRendered
    ? "dedicated-body-header"
    : contactReplacement
      ? contactReplacement.regionNodes.some((node) => node.localName === "tbl")
        ? "mapped-contact-table"
        : "mapped-contact-paragraphs"
      : missingFields.includes("contactInformation")
        ? "unmatched-contact-skipped"
        : "none";
  const contactFields = getCandidateContactFields(candidate);
  console.log("[Custom DOCX] Header rendering diagnostic:", {
    selectedPath: headerRenderingPath,
    bodyHeaderFound: headerDiagnostics.bodyHeaderFound,
    wordHeaderPartFound: Object.keys(zip.files).some((fileName) =>
      /^word\/header[^/]*\.xml$/i.test(fileName)
    ),
    contactFieldsAvailable: Object.fromEntries(
      Object.entries(contactFields).map(([field, values]) => [
        field,
        values.length > 0,
      ])
    ),
  });
  const achievementSection = replacements.find(
    (replacement) => replacement.field === "achievements"
  );
  const achievementFallbackPrototype = getAchievementFallbackPrototype(
    body,
    headingParagraphs,
    headingTerms,
    achievementSection?.anchor
  );
  const originalParagraphs = getDescendants(body, "p");
  const originalParagraphIndexes = new Map(
    originalParagraphs.map((paragraph, index) => [paragraph, index])
  );
  const certificationDiagnosticParagraphs = new Map();
  const certificationReplacementDiagnostics = new Map();
  for (const replacement of replacements) {
    const isCertificationSection =
      replacement.field === "certifications" ||
      replacement.field === "achievements" ||
      /certification|achievement/.test(normalizeText(replacement.sectionName));
    if (!isCertificationSection) continue;

    const mappedHeading = replacement.source?.headingPath
      ? resolveXmlPath(document, replacement.source.headingPath)
      : replacement.anchor?.localName === "p"
        ? replacement.anchor
        : null;
    const registerParagraph = (paragraph, location, bodyIndex = null) => {
      if (!paragraph || paragraph.localName !== "p") return;
      certificationDiagnosticParagraphs.set(paragraph, {
        sectionId: replacement.sectionId,
        location,
        bodyIndex,
        paragraphIndex: originalParagraphIndexes.get(paragraph) ?? null,
      });
    };
    registerParagraph(replacement.anchor, "mapped-heading");
    for (const paragraph of getDescendants(replacement.anchor, "p")) {
      registerParagraph(paragraph, "mapped-heading-descendant");
    }
    replacement.regionNodes.forEach((node, regionIndex) => {
      const bodyIndex = bodyElements.indexOf(node);
      registerParagraph(node, "region-node", bodyIndex);
      for (const paragraph of getDescendants(node, "p")) {
        registerParagraph(
          paragraph,
          `region-node-${regionIndex}-descendant`,
          bodyIndex
        );
      }
    });

    certificationReplacementDiagnostics.set(replacement, {
      paragraphIndexes: originalParagraphIndexes,
    });
    console.log("[Custom DOCX] Certification region selected:", {
      sectionId: replacement.sectionId,
      candidateField: replacement.field,
      mappedHeading: {
        bodyIndex: replacement.bodyIndex,
        type: replacement.anchor?.localName || "missing",
        paragraphIndex: originalParagraphIndexes.get(mappedHeading) ?? null,
        tableLocation:
          replacement.anchor?.localName === "tbl" && mappedHeading
            ? getTableParagraphLocation(replacement.anchor, mappedHeading)
            : null,
      },
      regionBoundaries: {
        startIndex: replacement.startIndex,
        endIndexExclusive: replacement.endIndex,
        nextBoundaryIndex:
          replacement.endIndex < bodyElements.length
            ? replacement.endIndex
            : null,
      },
      followingNodes: replacement.regionNodes.map((node, regionIndex) => ({
        bodyIndex: bodyElements.indexOf(node),
        regionIndex,
        type: node.localName,
        containsYearLikeText: hasYearLikeText(node),
      })),
    });
  }
  const achievementDiagnostics = new Map();
  for (const replacement of replacements.reverse()) {
    const {
      anchor,
      container,
      regionNodes,
      rows,
      field,
      sectionId,
      sectionName,
      sectionHeadings,
      sectionLabels,
      destinationParagraphRegion,
    } = replacement;
    const insertionPointOverride = destinationParagraphRegion
      ? getCurrentRegionInsertionPoint(container, regionNodes)
      : undefined;
    const certificationDiagnostic =
      certificationReplacementDiagnostics.get(replacement);
    const generatedBefore = certificationDiagnostic
      ? new Set(generated)
      : null;
    const paragraphsBeforeRendering = snapshotDocumentParagraphs();
    const table = regionNodes.find((node) => node.localName === "tbl");
    if (field === "achievements") {
      console.log("[Custom DOCX] Achievement rendering path:", {
        mode: table
          ? "table"
          : regionNodes.some((node) => node.localName === "p")
            ? "paragraphs"
            : "other DOCX structure",
        anchorType: anchor?.localName || "missing",
        regionNodeTypes: regionNodes.map((node) => node.localName),
      });
    }
    if (field === "contactInformation") {
      const contactParagraphs = regionNodes.flatMap((node) =>
        node.localName === "p" ? [node] : getDescendants(node, "p")
      );
      renderContactParagraphs(
        contactParagraphs,
        candidate,
        generated,
        protectedHeadings,
        headingParagraphs,
        headingTerms,
        usedContactValues,
        processedContactParagraphs
      );
    } else if (table && field) {
      const achievementParagraphPrototype =
        field === "achievements"
          ? getDescendants(table, "p").find((paragraph) =>
              isAchievementContentParagraph(
                paragraph,
                headingParagraphs,
                headingTerms
              )
            ) || achievementFallbackPrototype
          : null;
      const renderedInTable = renderTable(
        table,
        field,
        rows,
        generated,
        [sectionName, ...sectionHeadings],
        achievementParagraphPrototype,
        achievementDiagnostics,
        certificationDiagnostic
      );
      if (renderedInTable === false && field === "achievements") {
        console.log(
          "[Custom DOCX] Achievement table has no usable row; using paragraph fallback."
        );
        renderParagraphRegion(
          document,
          body,
          anchor,
          regionNodes,
          rows,
          generated,
          field,
          candidate,
          achievementFallbackPrototype,
          headingParagraphs,
          headingTerms,
          achievementDiagnostics,
          container,
          insertionPointOverride
        );
      } else {
        for (const node of regionNodes) {
          if (
            node !== table &&
            node.parentNode === container &&
            (node.localName !== "p" ||
              (!hasSectionProperties(node) && !hasVisualContent(node)))
          ) {
            container.removeChild(node);
          }
        }
      }
    } else if (field === "projects") {
      const projectDescriptors = getProjectParagraphDescriptors(
        regionNodes,
        sectionLabels
      );
      console.log("[Custom DOCX] Projects rendering path:", {
        path: "paragraphs",
        regionNodeTypes: regionNodes.map((node) => node.localName),
        paragraphPrototypes: projectDescriptors.map(
          ({ index, prototype }) => ({
            fieldIndex: index,
            paragraphIndex: regionNodes.indexOf(prototype),
            type: prototype?.localName || "missing",
          })
        ),
      });
      renderProjectParagraphRegion(
        document,
        body,
        anchor,
        regionNodes,
        rows,
        generated,
        candidate,
        sectionLabels,
        container,
        insertionPointOverride
      );
    } else {
      renderParagraphRegion(
        document,
        body,
        anchor,
        regionNodes,
        rows,
        generated,
        field,
        candidate,
        achievementFallbackPrototype,
        headingParagraphs,
        headingTerms,
        achievementDiagnostics,
        container,
        insertionPointOverride
      );
    }

    if (certificationDiagnostic) {
      for (const paragraph of generated) {
        if (!generatedBefore.has(paragraph)) {
          certificationDiagnosticParagraphs.set(paragraph, {
            sectionId,
            location: "generated-content",
            bodyIndex: null,
            paragraphIndex: null,
          });
        }
        if (field && rows.length) {
          insertedParagraphsByField[field] =
            (insertedParagraphsByField[field] || 0) +
            Math.max(
              0,
              countInsertedGeneratedParagraphs(paragraphsBeforeRendering)
            );
        }
      }
      console.log("[Custom DOCX] Certification region replacement:", {
        sectionId,
        nodes: regionNodes.map((node, regionIndex) => ({
          bodyIndex: bodyElements.indexOf(node),
          regionIndex,
          type: node.localName,
          containsYearLikeText: hasYearLikeText(node),
          action:
            node === table && node.parentNode === container
              ? "table content replaced"
              : node.parentNode !== container
                ? "removed"
                : node.localName === "p" && hasSectionProperties(node)
                  ? "preserved section-properties paragraph"
                  : "preserved",
        })),
      });
    }
  }

  const allowedTerms = headingTerms;
  ensureTableCellsHaveBlockContent(document, generated);
  sanitizeWordPart(
    document,
    allowedTerms,
    generated,
    protectedHeadings,
    certificationDiagnosticParagraphs
  );
  validateUniqueParagraphIds(document);
  const serializedDocument = new XMLSerializer().serializeToString(document);
  zip.file("word/document.xml", serializedDocument);
  for (const fileName of Object.keys(zip.files)) {
    if (
      !fileName.startsWith("word/") ||
      !fileName.endsWith(".xml") ||
      fileName === "word/document.xml"
    ) {
      continue;
    }
    const part = zip.file(fileName);
    if (!part) continue;
    const partErrors = [];
    const partParser = new DOMParser({
      errorHandler: {
        warning: (message) => partErrors.push(message),
        error: (message) => partErrors.push(message),
        fatalError: (message) => partErrors.push(message),
      },
    });
    const partDocument = partParser.parseFromString(
      part.asText(),
      "application/xml"
    );
    if (partErrors.length) {
      throw new Error(
        `Unable to parse custom DOCX part ${fileName}: ${partErrors[0]}`
      );
    }
    if (/^word\/(?:header|footer)[^/]*\.xml$/i.test(fileName)) {
      await processTemplateProfileImages(
        partDocument,
        zip,
        fileName,
        candidateProfileImage,
        profileImageState
      );
    }
    if (/^word\/header[^/]*\.xml$/i.test(fileName)) {
      renderContactParagraphs(
        getDescendants(partDocument, "p"),
        candidate,
        generated,
        protectedHeadings,
        headingParagraphs,
        headingTerms,
        usedContactValues,
        new Set()
      );
    }
    ensureTableCellsHaveBlockContent(partDocument, generated);
    sanitizeWordPart(partDocument, allowedTerms, generated, protectedHeadings);
    zip.file(fileName, new XMLSerializer().serializeToString(partDocument));
  }

  let achievementIndex = 0;
  for (const [paragraph, diagnostic] of achievementDiagnostics) {
    console.log("[Custom DOCX] Achievement formatting trace:", {
      item: ++achievementIndex,
      sourceType: diagnostic.sourceType,
      sourceParagraphIndex:
        originalParagraphIndexes.get(diagnostic.prototype) ?? -1,
      sourceCell: diagnostic.sourceLocation,
      sourceProperties: diagnostic.prototype
        ? getParagraphFormattingDetails(diagnostic.prototype)
        : "plain default paragraph",
      generatedProperties: getParagraphFormattingDetails(paragraph),
    });
  }

  const rendererSectionDiagnostics = anchors.map((anchor) => {
    const field = normalizeCandidateField(
      anchor.section.candidateDataField
    );
    const destination =
      anchor.destination || anchor.section.targetLocation?.destination;
    const destinationKind =
      anchor.destinationKind || destination?.kind;
    const status = anchor.skipped
      ? "skipped"
      : field &&
          !hasCandidateData(candidate, field, hasProgrammingLanguagesSection)
        ? "no_candidate_data"
        : mappedFields.has(field)
          ? "resolved"
          : "unmapped";
    return summarizeRendererSection({
      sectionId: anchor.sectionDiagnosticId,
      field,
      status,
      destinationKind,
      destination,
      skipReason: anchor.skipReason || anchor.section.targetLocation?.reason,
      itemIds: getCandidateItemIds(candidate, field),
      fieldBlocked: blockedFields.has(field),
    });
  });
  const blockedFieldDiagnostics = [...blockedFields].map((field) => ({
    semanticField: field,
    candidateItemIds: getCandidateItemIds(candidate, field),
  }));
  const unmatchedFieldDiagnostics = missingFields.map((field) => ({
    semanticField: field,
    candidateItemIds: getCandidateItemIds(candidate, field),
    skipReasonCode: "no_template_section",
  }));
  console.log("[Custom DOCX] Redacted renderer diagnostics:", {
    candidateFieldsReceived: summarizeCandidateStructure(candidate),
    sections: rendererSectionDiagnostics,
    mappedFields: [...mappedFields],
    blockedFields: blockedFieldDiagnostics,
    unsupportedDestinationKinds: rendererSectionDiagnostics
      .filter(
        ({ destinationKind, rendererSupportsDestination }) =>
          !["unavailable", "unresolved", "ambiguous"].includes(
            destinationKind
          ) && !rendererSupportsDestination
      )
      .map(({ sectionId, destinationKind }) => ({
        sectionId,
        destinationKind,
      })),
    skippedFields: rendererSectionDiagnostics
      .filter(({ status }) => status === "skipped")
      .map(({ sectionId, semanticField, skipReasonCode }) => ({
        sectionId,
        semanticField,
        skipReasonCode,
      }))
      .concat(
        unmatchedFieldDiagnostics.map(({ semanticField, skipReasonCode }) => ({
          sectionId: `unmapped_${semanticField}`,
          semanticField,
          skipReasonCode,
        }))
      ),
    unmatchedFields: unmatchedFieldDiagnostics,
    fallbackSections: rendererItemRoutes
      .filter(({ status }) => status === "fallback")
      .map(({ sectionId, semanticField, candidateItemIds }) => ({
        sectionId,
        semanticField,
        candidateItemIds,
      })),
    renderedItemRoutes: rendererItemRoutes,
    generatedHeadingsByField,
    insertedParagraphsByField,
  });

  return zip.generate({ type: "nodebuffer" });
};
