const CANDIDATE_FIELDS_BY_TYPE = {
  contact: ["name", "email", "phone", "location", "linkedIn"],
  summary: "professionalSummary",
  skills: "technicalSkills",
  experience: "workExperience",
  projects: "projects",
  education: "education",
  certifications: "certifications",
  achievements: "achievements",
};

const normalizeText = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const containsHeading = (text, heading) =>
  text === heading ||
  text.startsWith(`${heading} `) ||
  text.endsWith(` ${heading}`) ||
  text.includes(` ${heading} `);

const getElementText = (element) => {
  if (element.type === "paragraph") return element.text || "";
  if (element.type !== "table") return "";

  return (element.rows || [])
    .flatMap((row) =>
      (row.cells || []).flatMap((cell) => [
        cell.text || "",
        ...(cell.paragraphs || []).map((paragraph) => paragraph.text || ""),
      ])
    )
    .join(" ");
};

const getCandidateDataField = (section) => {
  const contentType = normalizeText(section.contentType);
  if (CANDIDATE_FIELDS_BY_TYPE[contentType]) {
    return CANDIDATE_FIELDS_BY_TYPE[contentType];
  }

  const sectionName = normalizeText(
    [section.name, ...(section.headings || [])].join(" ")
  );
  if (/contact|personal information/.test(sectionName)) {
    return CANDIDATE_FIELDS_BY_TYPE.contact;
  }
  if (/summary|profile|objective/.test(sectionName)) {
    return CANDIDATE_FIELDS_BY_TYPE.summary;
  }
  if (/skill|competenc/.test(sectionName)) {
    return CANDIDATE_FIELDS_BY_TYPE.skills;
  }
  if (/experience|employment|career history/.test(sectionName)) {
    return CANDIDATE_FIELDS_BY_TYPE.experience;
  }
  if (/project/.test(sectionName)) {
    return CANDIDATE_FIELDS_BY_TYPE.projects;
  }
  if (/education|academic/.test(sectionName)) {
    return CANDIDATE_FIELDS_BY_TYPE.education;
  }
  if (/certification|license/.test(sectionName)) {
    return CANDIDATE_FIELDS_BY_TYPE.certifications;
  }
  if (/achievement|award|honou?r/.test(sectionName)) {
    return CANDIDATE_FIELDS_BY_TYPE.achievements;
  }
  return null;
};

const findSourceElement = (section, elements) => {
  const headingTerms = [section.name, ...(section.headings || [])]
    .map(normalizeText)
    .filter(Boolean);

  if (!headingTerms.length) return null;

  for (let elementIndex = 0; elementIndex < elements.length; elementIndex += 1) {
    const element = elements[elementIndex];
    const text = normalizeText(getElementText(element));
    if (!text) continue;

    const matchesHeading = headingTerms.some((heading) =>
      containsHeading(text, heading)
    );
    if (matchesHeading) {
      return {
        elementIndex,
        sourceElement: {
          type: element.type,
          path: element.xmlPath,
          styleId: element.type === "paragraph" ? element.styleId : undefined,
          order: element.order,
        },
      };
    }

    if (element.type === "table") {
      for (const row of element.rows || []) {
        for (const cell of row.cells || []) {
          for (const paragraph of cell.paragraphs || []) {
            const paragraphText = normalizeText(paragraph.text);
            if (
              headingTerms.some((heading) =>
                containsHeading(paragraphText, heading)
              )
            ) {
              return {
                elementIndex,
                sourceElement: {
                  type: "table",
                  path: element.xmlPath,
                  order: element.order,
                  headingPath: paragraph.xmlPath,
                  styleId: paragraph.styleId,
                },
              };
            }
          }
        }
      }
    }
  }

  return null;
};

const getSectionSource = (
  section,
  locatedSection,
  locatedSections,
  elements
) => {
  if (!locatedSection) return null;

  const sourceBlock = elements[locatedSection.elementIndex];
  if (sourceBlock.type === "table") {
    return locatedSection.sourceElement;
  }

  const requestsTable = (section.contentFormats || []).some((format) =>
    normalizeText(format).includes("table")
  );
  if (!requestsTable) return locatedSection.sourceElement;

  const nextHeadingOrder = locatedSections
    .filter(
      (candidate) =>
        candidate &&
        candidate !== locatedSection &&
        candidate.sourceElement.order > locatedSection.sourceElement.order
    )
    .reduce(
      (nextOrder, candidate) =>
        Math.min(nextOrder, candidate.sourceElement.order),
      Infinity
    );
  const table = elements.find(
    (element) =>
      element.type === "table" &&
      element.order > sourceBlock.order &&
      element.order < nextHeadingOrder
  );

  return table
    ? {
        type: "table",
        path: table.xmlPath,
        order: table.order,
        headingPath: locatedSection.sourceElement.path,
      }
    : locatedSection.sourceElement;
};

export const mapCustomTemplateSections = (
  templateAnalysis,
  documentStructure
) => {
  const elements = documentStructure?.elements || [];
  const sections = Array.isArray(templateAnalysis?.sections)
    ? templateAnalysis.sections
    : [];
  const locatedSections = sections.map((section) =>
    findSourceElement(section, elements)
  );

  return {
    sections: sections.map((section, index) => {
      const locatedSection = locatedSections[index];
      return {
        templateSectionName:
          section.name || section.headings?.[0] || "Unlabeled",
        order: Number.isInteger(section.order) ? section.order : index + 1,
        candidateDataField: getCandidateDataField(section),
        contentType: section.contentType || "other",
        headings: section.headings || [],
        labels: section.labels || [],
        contentFormats: section.contentFormats || [],
        sourceElement: getSectionSource(
          section,
          locatedSection,
          locatedSections,
          elements
        ),
      };
    }),
    layoutDescription: templateAnalysis?.layoutDescription || "",
  };
};
