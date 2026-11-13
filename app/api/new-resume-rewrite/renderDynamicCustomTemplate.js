import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import PizZip from "pizzip";

const WORD_NAMESPACE =
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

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

const getParagraphText = (paragraph) =>
  getDescendants(paragraph, "t")
    .map((textNode) => textNode.textContent || "")
    .join("");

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
  labelPrefix = "",
  preserveUnstyledValue = false
) => {
  const properties = getParagraphProperties(paragraph);
  const sourceRuns = getDescendants(paragraph, "r");
  const firstRunProperties = getRunProperties(paragraph);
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
  const labelRunProperties =
    (labelRun && getWordChildren(labelRun, "rPr")[0]) ||
    firstRunProperties;
  const contentRunProperties =
    (contentRun && getWordChildren(contentRun, "rPr")[0]) ||
    (labelPrefix && preserveUnstyledValue ? null : firstRunProperties);
  while (paragraph.firstChild) {
    paragraph.removeChild(paragraph.firstChild);
  }
  if (properties) paragraph.appendChild(properties);

  const appendRun = (textValue, runProperties) => {
    if (!textValue) return;
    const run = paragraph.ownerDocument.createElementNS(
      WORD_NAMESPACE,
      "w:r"
    );
    if (runProperties) run.appendChild(runProperties.cloneNode(true));
    const text = paragraph.ownerDocument.createElementNS(
      WORD_NAMESPACE,
      "w:t"
    );
    if (/^\s|\s$/.test(textValue)) {
      text.setAttributeNS(
        "http://www.w3.org/XML/1998/namespace",
        "xml:space",
        "preserve"
      );
    }
    text.appendChild(paragraph.ownerDocument.createTextNode(textValue));
    run.appendChild(text);
    paragraph.appendChild(run);
  };

  if (labelPrefix && value.startsWith(labelPrefix)) {
    appendRun(labelPrefix, labelRunProperties);
    appendRun(value.slice(labelPrefix.length), contentRunProperties);
  } else {
    appendRun(value, firstRunProperties);
  }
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
  "workExperience",
  "projects",
  "education",
  "certifications",
  "achievements",
];

const SECTION_HEADINGS = {
  contactInformation: "CONTACT INFORMATION",
  professionalSummary: "PROFESSIONAL SUMMARY",
  technicalSkills: "TECHNICAL SKILLS",
  workExperience: "WORK EXPERIENCE",
  projects: "PROJECTS",
  education: "EDUCATION",
  certifications: "CERTIFICATIONS",
  achievements: "ACHIEVEMENTS",
};

const getArray = (value) => (Array.isArray(value) ? value : []);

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
});

const getSectionRows = (field, candidate) => {
  field = normalizeCandidateField(field);
  switch (field) {
    case "contactInformation": {
      const contactFields = getCandidateContactFields(candidate);
      const contact = [
        ["Name", [candidate?.name]],
        ["Email", contactFields.email],
        ["Phone", contactFields.phone],
        ["Location", contactFields.location],
        ["LinkedIn", contactFields.linkedIn],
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
        .map(([category, skills]) => [category, formatText(skills)])
        .filter(([, skills]) => skills);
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
  const paragraphs = regionNodes.filter((node) => node.localName === "p");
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
    (node) => node.localName === "p" && !hasSectionProperties(node)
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

const hasCandidateData = (candidate, field) =>
  getSectionRows(field, candidate).length > 0;

const getSectionRank = (section) => {
  const field = normalizeCandidateField(section.candidateDataField);
  const directRank = SECTION_ORDER.indexOf(field);
  if (directRank !== -1) return directRank;

  const sectionName = normalizeText(
    [section.templateSectionName, section.contentType, ...(section.headings || [])]
      .filter(Boolean)
      .join(" ")
  );
  const patterns = [
    ["contactInformation", /contact|personal information/],
    ["professionalSummary", /summary|profile|objective/],
    ["technicalSkills", /skill|competenc/],
    ["workExperience", /experience|employment|career history/],
    ["projects", /project/],
    ["education", /education|academic/],
    ["certifications", /certification|license/],
    ["achievements", /achievement|award|honou?r/],
  ];
  const match = patterns.find(([, pattern]) => pattern.test(sectionName));
  return match ? SECTION_ORDER.indexOf(match[0]) : -1;
};

const getFallbackContentLines = (field, candidate) => {
  if (field === "contactInformation") {
    const name = formatText(candidate?.name);
    const contactFields = getCandidateContactFields(candidate);
    const details = [
      ...contactFields.email,
      ...contactFields.phone,
      ...contactFields.location,
      ...contactFields.linkedIn,
    ]
      .map(formatText)
      .filter(Boolean)
      .join(" | ");
    return [name, details].filter(Boolean);
  }

  if (field === "workExperience") {
    return getArray(candidate?.workExperience).flatMap((entry) => {
      const responsibilities = Array.isArray(entry?.responsibilities)
        ? entry.responsibilities
        : [entry?.responsibilities];
      return [
        entry?.role ? `Role: ${formatText(entry.role)}` : "",
        entry?.organization
          ? `Organization: ${formatText(entry.organization)}`
          : "",
        entry?.duration ? `Duration: ${formatText(entry.duration)}` : "",
        ...responsibilities
          .map(formatText)
          .filter(Boolean)
          .map((value) => `Responsibilities: ${value}`),
      ].filter(Boolean);
    });
  }

  if (field === "projects") {
    return getArray(candidate?.projects).flatMap((entry) => {
      return [
        entry?.project ? `Project: ${formatText(entry.project)}` : "",
        entry?.role ? `Role: ${formatText(entry.role)}` : "",
        entry?.toolsUsed ? `Tools Used: ${formatText(entry.toolsUsed)}` : "",
        entry?.duration ? `Duration: ${formatText(entry.duration)}` : "",
        entry?.description ? `Description: ${formatText(entry.description)}` : "",
        ...(Array.isArray(entry?.responsibilities)
          ? entry.responsibilities
          : [entry?.responsibilities]
        )
          .map(formatText)
          .filter(Boolean)
          .map((value) => `Responsibilities: ${value}`),
      ].filter(Boolean);
    });
  }

  return getSectionRows(field, candidate)
    .flatMap((values) => values.filter(Boolean))
    .filter(Boolean);
};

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

const getMappedHeadingParagraph = (document, section, source, anchor) => {
  const mappedHeading = source?.headingPath
    ? resolveXmlPath(document, source.headingPath)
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

const getTemplateAnchors = (mapping, document, bodyElements) =>
  mapping.sections.map((section) => {
    const source = section.sourceElement;
    const anchorPath = source?.headingPath || source?.path;
    const anchor = anchorPath ? resolveXmlPath(document, anchorPath) : null;
    let bodyIndex = findBodyIndex(bodyElements, anchor);

    if (bodyIndex === -1 && source?.path) {
      const sourceElement = resolveXmlPath(document, source.path);
      bodyIndex = findBodyIndex(bodyElements, sourceElement);
    }

    const bodyAnchor = bodyElements[bodyIndex] || anchor;
    return {
      section,
      bodyIndex,
      source,
      headingNode: getMappedHeadingParagraph(
        document,
        section,
        source,
        bodyAnchor
      ),
    };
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

const createParagraph = (
  document,
  prototype,
  text,
  generated,
  labelPrefix = ""
) => {
  const paragraph = prototype
    ? prototype.cloneNode(true)
    : document.createElementNS(WORD_NAMESPACE, "w:p");
  replaceParagraphText(paragraph, text, labelPrefix);
  generated.add(paragraph);
  return paragraph;
};

const createAchievementParagraph = (document, prototype, text, generated) => {
  const paragraph = createParagraph(document, prototype, text, generated);
  sanitizeAchievementParagraph(paragraph);
  return paragraph;
};

const getSectionHeadingPrototype = (mapping, document) => {
  for (const section of mapping.sections) {
    const source = section.sourceElement;
    const headingPath = source?.headingPath || source?.path;
    const node = headingPath ? resolveXmlPath(document, headingPath) : null;
    if (node?.localName === "p") return node;
  }
  return null;
};

const getContentParagraphPrototype = (body, headingParagraphs) =>
  getDescendants(body, "p").find(
    (paragraph) =>
      !headingParagraphs.has(paragraph) &&
      !hasSectionProperties(paragraph)
  ) || null;

const getSectionBodyParagraphs = (
  regionNodes,
  headingParagraphs,
  headingTerms
) =>
  regionNodes.filter((paragraph) => {
    if (
      paragraph.localName !== "p" ||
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
    /@|linkedin\.com|\b(?:email|e-mail|phone|mobile|tel|location|address)\b/i.test(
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
  { field: "name", aliases: ["candidate name", "full name", "name"] },
  {
    field: "title",
    aliases: [
      "professional title",
      "job title",
      "designation",
      "headline",
      "title",
      "position",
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
  if (field === "name") return formatText(candidate?.name);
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
      !usedValues.has(normalizeText(candidateValue))
  );
  if (value) usedValues.add(normalizeText(value));
  return value || "";
};

const getHeaderContactLine = (paragraph, candidate, usedValues) => {
  const templateText = getParagraphText(paragraph);
  const separator =
    templateText.match(/\s*(?:\||•|·|—|–|\/|,|;)\s*/)?.[0] || " | ";
  const defaultOrder = ["location", "phone", "email", "linkedIn"];
  const templateOrder = templateText
    .split(separator)
    .map((segment) => {
      if (/@|\be-?mail\b/i.test(segment)) return "email";
      if (/linkedin/i.test(segment)) return "linkedIn";
      if (/\b(?:phone|mobile|tel)\b|\d{7,}/i.test(segment)) return "phone";
      if (/\b(?:location|address|city)\b/i.test(segment)) return "location";
      return "location";
    })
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
      candidate?.headline ||
      candidate?.title ||
      candidate?.designation ||
      getArray(candidate?.workExperience)[0]?.role
  );

const getUnlabeledContactField = (text) => {
  if (/@/.test(text)) return "email";
  if (/linkedin\.com/i.test(text)) return "linkedIn";
  if (/(?:\+?\d[\d ().-]{6,}\d)/.test(text)) return "phone";
  return null;
};

const renderContactParagraphs = (
  paragraphs,
  candidate,
  generated,
  protectedNodes,
  headingParagraphs,
  headingTerms,
  usedContactValues
) => {
  const paragraphSet = new Set(paragraphs);
  let renderedContact = false;

  for (const paragraph of paragraphs) {
    if (
      generated.has(paragraph) ||
      headingParagraphs.has(paragraph) ||
      hasSectionProperties(paragraph)
    ) {
      continue;
    }

    const text = getParagraphText(paragraph);
    if (!text.trim()) continue;
    const label = getContactLabel(text);
    if (label) {
      renderedContact = true;
      const value = claimContactValue(
        label.field,
        candidate,
        usedContactValues
      );
      if (label.value) {
        const labelPrefix = `${label.label}${label.separator}`;
        replaceParagraphText(
          paragraph,
          value ? `${labelPrefix}${value}` : label.label.trimEnd(),
          value ? labelPrefix : "",
          true
        );
        generated.add(paragraph);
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
          generated.add(valueParagraph);
        } else if (value) {
          replaceParagraphText(paragraph, `${label.label}: ${value}`);
          generated.add(paragraph);
          protectedNodes.delete(paragraph);
        }
      }
      continue;
    }

    const hasContactSeparator =
      text.split(/\s*(?:\||•|·|—|–|\/|,|;)\s*/).length > 1;
    if (hasContactSeparator && isHeaderContactParagraph(paragraph)) {
      replaceParagraphText(
        paragraph,
        getHeaderContactLine(paragraph, candidate, usedContactValues)
      );
      generated.add(paragraph);
      renderedContact = true;
      continue;
    }

    const field = getUnlabeledContactField(text);
    if (!field) continue;
    renderedContact = true;
    replaceParagraphText(
      paragraph,
      claimContactValue(field, candidate, usedContactValues)
    );
    generated.add(paragraph);
  }

  return renderedContact;
};

const renderTemplateHeader = (
  bodyElements,
  orderedAnchors,
  headingTerms,
  candidate,
  generated,
  protectedNodes,
  headingParagraphs,
  usedContactValues,
  diagnostics
) => {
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
  let contactRendered = false;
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
        usedContactValues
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
    replaceParagraphText(nameParagraph, formatText(candidate?.name));
    generated.add(nameParagraph);
    identityRendered = true;
  }
  if (titleParagraph) {
    replaceParagraphText(titleParagraph, getCandidateHeadline(candidate));
    generated.add(titleParagraph);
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

const insertParagraphBlock = (
  document,
  body,
  beforeNode,
  texts,
  paragraphPrototype,
  generated,
  onParagraph
) => {
  const paragraphs = texts.map((text) =>
    createParagraph(document, paragraphPrototype, text, generated)
  );
  for (const paragraph of paragraphs) {
    onParagraph?.(paragraph);
    body.insertBefore(paragraph, beforeNode || null);
  }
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
  const header = rowsWithCells.find((row) => {
    const text = normalizeText(
      getWordChildren(row, "tc")
        .map((cell) => getWordChildren(cell, "p").map(getParagraphText).join(" "))
        .join(" ")
    );
    return (
      isRecognizedTableHeader(row, field) ||
      normalizedHeadings.some(
        (heading) => heading && (text === heading || text.includes(heading))
      )
    );
  });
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
        rowsWithCells.find((row) => row !== header) ||
        null
      : rowsWithCells.find((row) => row !== header) || rowsWithCells[0] || null;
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

  if (header) table.appendChild(header);
  for (const values of rows) {
    const row = prototype.cloneNode(true);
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
  parentContainer = body
) => {
  const prototype = regionNodes.find((node) => node.localName === "p") || null;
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
      (node) => node.localName === "p" && hasListFormatting(node)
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
            node.localName === "p" &&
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
  const paragraphs = rows.flatMap((values, rowIndex) => {
    if (field === "achievements") {
      return values.filter(Boolean).map((value) => {
        const paragraphPrototype =
          achievementPrototypes[
            Math.min(rowIndex, achievementPrototypes.length - 1)
          ] || achievementFallbackPrototype;
        const paragraph = createAchievementParagraph(
          document,
          paragraphPrototype,
          value,
          generated
        );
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
        createParagraph(
          document,
          sectionBodyParagraphs[
            Math.min(rowIndex, sectionBodyParagraphs.length - 1)
          ] || null,
          value,
          generated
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
          createParagraph(
            document,
            certificationNamePrototype,
            `${label}${uniqueInlineValues.join(" - ")}`,
            generated,
            label
          )
        );
      }

      for (const descriptor of explicitCertificationDescriptors) {
        if (descriptor.index === 0) continue;
        const value = formatText(values[descriptor.index]);
        if (!value || uniqueInlineValues.includes(value)) continue;
        paragraphs.push(
          createParagraph(
            document,
            descriptor.prototype,
            `${descriptor.label}${value}`,
            generated,
            descriptor.label
          )
        );
      }

      return paragraphs;
    }

    if (!descriptors) {
      return values
        .filter(Boolean)
        .map((value) => createParagraph(document, prototype, value, generated));
    }

    return descriptors.flatMap(({ index, label, prototype: fieldPrototype }) => {
      const fieldValue =
        field === "workExperience" && index === 3
          ? experienceEntries[rowIndex]?.responsibilities
          : values[index];
      const fieldValues = Array.isArray(fieldValue)
        ? fieldValue.map(formatText).filter(Boolean)
        : [formatText(fieldValue)].filter(Boolean);

      return fieldValues.map((value, valueIndex) =>
        createParagraph(
          document,
          fieldPrototype || prototype,
          `${valueIndex === 0 ? label : ""}${value}`,
          generated
        )
      );
    });
  });

  const regionSet = new Set(regionNodes);
  let insertionPoint = anchor?.nextSibling || null;
  while (insertionPoint && regionSet.has(insertionPoint)) {
    insertionPoint = insertionPoint.nextSibling;
  }
  for (const node of regionNodes) {
    if (node.localName !== "p" || !hasSectionProperties(node)) {
      if (node.parentNode === parentContainer) parentContainer.removeChild(node);
    }
  }
  for (const paragraph of paragraphs) {
    parentContainer.insertBefore(paragraph, insertionPoint);
  }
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
  parentContainer = body
) => {
  const descriptors = getProjectParagraphDescriptors(
    regionNodes,
    templateLabels
  );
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
  const projectGroups = rows.map((values, rowIndex) =>
    descriptors.flatMap(({ index, label, prototype }) => {
      const fieldValue =
        index === 5
          ? projectEntries[rowIndex]?.responsibilities
          : values[index];
      const fieldValues = Array.isArray(fieldValue)
        ? fieldValue.map(formatText).filter(Boolean)
        : [formatText(fieldValue)].filter(Boolean);

      return fieldValues.map((value, valueIndex) => {
        const labelPrefix = valueIndex === 0 ? label : "";
        return createParagraph(
          document,
          prototype,
          `${labelPrefix}${value}`,
          generated,
          labelPrefix
        );
      });
    })
  );
  const spacerPrototype = regionNodes.find(
    (node) =>
      node.localName === "p" &&
      !getParagraphText(node).trim() &&
      !hasSectionProperties(node)
  );
  const paragraphs = projectGroups.flatMap((group, index) => {
    if (!group.length) return [];
    const hasFollowingProject = projectGroups
      .slice(index + 1)
      .some((nextGroup) => nextGroup.length > 0);
    return hasFollowingProject && spacerPrototype
      ? [...group, createParagraph(document, spacerPrototype, "", generated)]
      : group;
  });

  for (const node of regionNodes) {
    if (node.localName !== "p" || !hasSectionProperties(node)) {
      if (node.parentNode === parentContainer) parentContainer.removeChild(node);
    }
  }
  let insertionPoint = anchor.nextSibling;
  for (const paragraph of paragraphs) {
    parentContainer.insertBefore(paragraph, insertionPoint);
  }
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
    const protectedBy = [];
    if (isGenerated) protectedBy.push("generated-content");
    if (isProtectedHeading) protectedBy.push("mapped-heading");
    if (matchesHeadingOrLabel) protectedBy.push("analysis-heading-or-label");

    if (
      certificationDiagnosticParagraphs?.has(paragraph)
    ) {
      console.log("[Custom DOCX] Certification sanitizer node:", {
        ...certificationDiagnosticParagraphs.get(paragraph),
        containsYearLikeText: hasYearLikeText(paragraph),
        protectedBy,
        action:
          isGenerated || isProtectedHeading || matchesHeadingOrLabel
            ? "preserved"
            : normalized
              ? "cleared"
              : "unchanged-empty",
      });
    }

    if (isGenerated || isProtectedHeading) continue;
    if (normalized && !matchesHeadingOrLabel) clearParagraph(paragraph);
  }
};

export const renderDynamicCustomTemplate = async (
  file,
  candidate,
  templateAnalysis,
  mapping
) => {
  mapping = {
    ...mapping,
    sections: Array.isArray(mapping?.sections) ? mapping.sections : [],
  };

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

  const body = getWordChildren(document.documentElement, "body")[0];
  if (!body) throw new Error("Custom DOCX is missing the document body");

  const bodyElements = getWordChildren(body);
  const anchors = getTemplateAnchors(
    mapping,
    document,
    bodyElements
  );
  const mappedFields = new Set();
  for (const anchor of anchors) {
    const field = normalizeCandidateField(anchor.section.candidateDataField);
    if (!field || !hasCandidateData(candidate, field)) continue;
    if (anchor.bodyIndex >= 0) mappedFields.add(field);
  }

  const missingFields = SECTION_ORDER.filter(
    (field) => hasCandidateData(candidate, field) && !mappedFields.has(field)
  );

  const generated = new Set();
  const protectedHeadings = new Set();
  const headingParagraphs = new Set();
  const orderedAnchors = anchors
    .filter(({ bodyIndex }) => bodyIndex >= 0)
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
  const anchorsByBodyIndex = new Map();
  for (const anchor of orderedAnchors) {
    const siblings = anchorsByBodyIndex.get(anchor.bodyIndex) || [];
    siblings.push(anchor);
    anchorsByBodyIndex.set(anchor.bodyIndex, siblings);
  }
  for (const siblings of anchorsByBodyIndex.values()) {
    if (siblings.length < 2) continue;
    const headingNodes = siblings.map(({ headingNode }) => headingNode);
    if (
      headingNodes.some(
        (headingNode) =>
          headingNode?.localName !== "p" || !headingNode.parentNode
      ) ||
      new Set(headingNodes).size !== headingNodes.length
    ) {
      continue;
    }
    for (const anchor of siblings) {
      anchor.sharedContainer = anchor.headingNode.parentNode;
    }
  }

  const replacements = [];
  const renderedFields = new Set();

  for (let index = 0; index < orderedAnchors.length; index += 1) {
    const current = orderedAnchors[index];
    const next = orderedAnchors
      .slice(index + 1)
      .find((anchor) => anchor.bodyIndex > current.bodyIndex);
    const anchorNode = current.sharedContainer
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

    const isTableAnchor =
      !current.sharedContainer &&
      current.source?.type === "table" &&
      resolveXmlPath(document, current.source.path) === anchorNode &&
      anchorNode.localName === "tbl";
    let container = body;
    let regionNodes;
    let startIndex;
    let endIndex;
    if (current.sharedContainer) {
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
    const field = normalizeCandidateField(current.section.candidateDataField);
    const shouldRenderField = field && !renderedFields.has(field);
    const rows = shouldRenderField && hasCandidateData(candidate, field)
      ? getSectionRows(field, candidate)
      : [];
    if (rows.length) {
      renderedFields.add(field);
      console.log(
        `[Custom DOCX] Rendering ${field} (${current.section.templateSectionName}): ${rows.length} candidate entries`
      );
    } else if (field && renderedFields.has(field)) {
      console.log(
        `[Custom DOCX] Skipping duplicate ${field} section: ${current.section.templateSectionName}`
      );
    }
    replacements.push({
      sectionName: current.section.templateSectionName,
      sectionHeadings: current.section.headings || [],
      sectionLabels: current.section.labels || [],
      anchor: anchorNode,
      container,
      sharedContainer: Boolean(current.sharedContainer),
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
  const headerRendering = renderTemplateHeader(
    bodyElements,
    orderedAnchors,
    headingTerms,
    candidate,
    generated,
    protectedHeadings,
    headingParagraphs,
    usedContactValues,
    headerDiagnostics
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
        ? "missingFields-contact-fallback"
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
        sectionName: replacement.sectionName,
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
      sectionName: replacement.sectionName,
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
      sectionName,
      sectionHeadings,
      sectionLabels,
    } = replacement;
    const certificationDiagnostic =
      certificationReplacementDiagnostics.get(replacement);
    const generatedBefore = certificationDiagnostic
      ? new Set(generated)
      : null;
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
        usedContactValues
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
          container
        );
      } else {
        for (const node of regionNodes) {
          if (
            node !== table &&
            node.parentNode === container &&
            (node.localName !== "p" || !hasSectionProperties(node))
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
        container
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
        container
      );
    }

    if (certificationDiagnostic) {
      for (const paragraph of generated) {
        if (!generatedBefore.has(paragraph)) {
          certificationDiagnosticParagraphs.set(paragraph, {
            sectionName,
            location: "generated-content",
            bodyIndex: null,
            paragraphIndex: null,
          });
        }
      }
      console.log("[Custom DOCX] Certification region replacement:", {
        sectionName,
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

  const headingPrototype = getSectionHeadingPrototype(mapping, document);
  const contentPrototype = getContentParagraphPrototype(
    body,
    headingParagraphs
  );

  if (
    missingFields.includes("contactInformation") &&
    !headerLayoutRendered
  ) {
    console.log(
      `[Custom DOCX] Rendering contactInformation (fallback): ${
        getSectionRows("contactInformation", candidate).length
      } candidate entries`
    );
    const firstContentNode = bodyElements.find(
      (node) => node.localName !== "sectPr"
    );
    const contactLines = getFallbackContentLines(
      "contactInformation",
      candidate
    );
    const name = formatText(candidate?.name);
    if (name && contactLines.length) {
      insertParagraphBlock(
        document,
        body,
        firstContentNode,
        [name],
        headingPrototype || contentPrototype,
        generated
      );
      insertParagraphBlock(
        document,
        body,
        firstContentNode,
        contactLines.slice(1),
        contentPrototype || headingPrototype,
        generated
      );
    } else {
      insertParagraphBlock(
        document,
        body,
        firstContentNode,
        contactLines,
        contentPrototype || headingPrototype,
        generated
      );
    }
  }

  for (const field of missingFields) {
    if (field === "contactInformation") continue;
    console.log(
      `[Custom DOCX] Rendering ${field} (fallback): ${
        getSectionRows(field, candidate).length
      } candidate entries`
    );
    if (field === "achievements") {
      console.log(
        "[Custom DOCX] Achievement rendering path:",
        "missing-section paragraph fallback"
      );
    }
    const rank = SECTION_ORDER.indexOf(field);
    const nextSection = orderedAnchors.find(
      (anchor) =>
        getSectionRank(anchor.section) > rank &&
        bodyElements[anchor.bodyIndex]?.parentNode === body
    );
    const beforeNode = nextSection
      ? bodyElements[nextSection.bodyIndex]
      : bodyElements.find(
          (node) =>
            node.localName === "sectPr" &&
            node.parentNode === body
        ) || null;
    insertParagraphBlock(
      document,
      body,
      beforeNode,
      [SECTION_HEADINGS[field]],
      headingPrototype || contentPrototype,
      generated
    );
    const fallbackParagraphPrototype =
      field === "achievements"
        ? achievementFallbackPrototype
        : contentPrototype || headingPrototype;
    insertParagraphBlock(
      document,
      body,
      beforeNode,
      getFallbackContentLines(field, candidate),
      fallbackParagraphPrototype,
      generated,
      field === "achievements"
        ? (paragraph) => {
            sanitizeAchievementParagraph(paragraph);
            achievementDiagnostics.set(paragraph, {
              prototype: fallbackParagraphPrototype,
              sourceType: fallbackParagraphPrototype
                ? "document paragraph fallback"
                : "plain default paragraph",
              sourceLocation: null,
            });
          }
        : undefined
    );
  }

  const allowedTerms = headingTerms;
  sanitizeWordPart(
    document,
    allowedTerms,
    generated,
    protectedHeadings,
    certificationDiagnosticParagraphs
  );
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

  return zip.generate({ type: "nodebuffer" });
};
