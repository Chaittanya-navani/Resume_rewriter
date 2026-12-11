const CANDIDATE_FIELDS_BY_TYPE = {
  contact: [
    "fullName",
    "name",
    "email",
    "phone",
    "location",
    "linkedIn",
    "website",
    "portfolio",
    "github",
  ],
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

const getParagraphsFromChildren = (children) =>
  (children || []).flatMap((child) => {
    if (child.type === "paragraph") return [child];
    if (child.type === "table") return getTableParagraphs(child);
    return getParagraphsFromChildren(child.children);
  });

const getTableParagraphs = (table) =>
  (table.rows || []).flatMap((row) =>
    (row.cells || []).flatMap((cell) => {
      if (Array.isArray(cell.children) && cell.children.length) {
        return getParagraphsFromChildren(cell.children);
      }
      if (cell.paragraphs?.length) return cell.paragraphs;
      if (cell.text) return [{ text: cell.text }];
      return (cell.tables || []).flatMap(getTableParagraphs);
    })
  );

const getCandidateDataField = (section) => {
  const sectionHeadings = [section.name, ...(section.headings || [])]
    .map(normalizeText)
    .filter(Boolean);
  const sectionName = sectionHeadings.join(" ");
  if (
    sectionHeadings.some((heading) =>
      /^(?:(?:programming|coding)\s+)?languages?$/.test(heading)
    )
  ) {
    return "programmingLanguages";
  }
  const headingTypes = [
    ["contact", /contact|personal information/],
    ["summary", /summary|profile|objective/],
    ["skills", /skill|competenc/],
    ["experience", /experience|employment|career history/],
    ["projects", /project/],
    ["education", /education|academic/],
    ["certifications", /certification|license/],
    ["achievements", /achievement|award|honou?r/],
  ];
  const headingType = headingTypes.find(([, pattern]) =>
    pattern.test(sectionName)
  )?.[0];
  if (headingType) {
    return CANDIDATE_FIELDS_BY_TYPE[headingType];
  }

  const contentType = normalizeText(section.contentType);
  if (CANDIDATE_FIELDS_BY_TYPE[contentType]) {
    return CANDIDATE_FIELDS_BY_TYPE[contentType];
  }
  return null;
};

const createStructureIndex = (documentStructure) => {
  const elements = Array.isArray(documentStructure?.elements)
    ? documentStructure.elements
    : [];
  const elementIndexByPath = new Map(
    elements.map((element, index) => [element.xmlPath, index])
  );
  const paragraphs = [];
  const tables = [];
  let documentOrder = 0;

  const addParagraph = (paragraph, context) => {
    documentOrder += 1;
    const record = {
      paragraph,
      text: paragraph.text || "",
      normalizedText: normalizeText(paragraph.text),
      documentOrder,
      paragraphOrder: paragraph.order ?? null,
      topLevelElementIndex: context.topLevelElementIndex ?? null,
      topLevelElementOrder: context.topLevelElementOrder ?? null,
      topLevelElementPath: context.topLevelElementPath ?? null,
      topLevelBodyTreeIndex: context.topLevelBodyTreeIndex ?? null,
      tableRecord: context.tableRecord || null,
      topLevelTableRecord: context.topLevelTableRecord || null,
      rowRecord: context.rowRecord || null,
      cellRecord: context.cellRecord || null,
      parentPath: context.parentPath || null,
      location: {
        containerType: context.cellRecord ? "table_cell" : "body",
        ...(context.tableRecord
          ? {
              tablePath: context.tableRecord.xmlPath,
              tableOrder: context.tableRecord.order,
            }
          : {}),
        ...(context.rowRecord
          ? {
              rowPath: context.rowRecord.xmlPath,
              rowIndex: context.rowRecord.index,
              rowOrder: context.rowRecord.order,
            }
          : {}),
        ...(context.cellRecord
          ? {
              cellPath: context.cellRecord.xmlPath,
              cellIndex: context.cellRecord.index,
              cellOrder: context.cellRecord.order,
            }
          : {}),
        ...(context.parentPath ? { parentPath: context.parentPath } : {}),
        ...(context.tableRecord?.parentTableRecord
          ? {
              parentTablePath:
                context.tableRecord.parentTableRecord.xmlPath,
            }
          : {}),
        ...(context.tableRecord?.parentCellRecord
          ? {
              parentCellPath:
                context.tableRecord.parentCellRecord.xmlPath,
            }
          : {}),
        ...(paragraph.location || {}),
      },
    };

    paragraphs.push(record);
    for (const cellRecord of context.cellAncestors || []) {
      cellRecord.descendantParagraphs.push(record);
    }
    for (const tableRecord of context.tableAncestors || []) {
      tableRecord.descendantParagraphs.push(record);
    }
    if (context.cellRecord) context.cellRecord.paragraphs.push(record);
  };

  const visitNode = (node, context) => {
    if (!node) return;
    if (node.type === "paragraph") {
      addParagraph(node, context);
      return;
    }
    if (node.type === "table") {
      visitTable(node, context);
      return;
    }
    if (node.type === "sectionProperties") return;
    for (const child of node.children || []) {
      visitNode(child, {
        ...context,
        parentPath: node.xmlPath || context.parentPath,
      });
    }
  };

  const visitTable = (table, context) => {
    const tableRecord = {
      table,
      xmlPath: table.xmlPath,
      order: table.order ?? null,
      topLevelElementIndex: context.topLevelElementIndex ?? null,
      topLevelElementOrder: context.topLevelElementOrder ?? null,
      topLevelElementPath: context.topLevelElementPath ?? null,
      topLevelBodyTreeIndex: context.topLevelBodyTreeIndex ?? null,
      parentTableRecord: context.tableRecord || null,
      parentCellRecord: context.cellRecord || null,
      topLevelTableRecord:
        context.topLevelTableRecord || null,
      descendantParagraphs: [],
      rows: [],
      documentOrder: ++documentOrder,
    };
    if (!tableRecord.topLevelTableRecord) {
      tableRecord.topLevelTableRecord = tableRecord;
    }
    tables.push(tableRecord);

    for (const [rowIndex, row] of (table.rows || []).entries()) {
      const rowRecord = {
        row,
        index: rowIndex,
        order: row.order ?? rowIndex + 1,
        xmlPath: row.xmlPath,
        cells: [],
      };
      tableRecord.rows.push(rowRecord);

      for (const [cellIndex, cell] of (row.cells || []).entries()) {
        const cellRecord = {
          cell,
          tableRecord,
          rowRecord,
          index: cellIndex,
          order: cell.order ?? cellIndex + 1,
          xmlPath: cell.xmlPath,
          paragraphs: [],
          descendantParagraphs: [],
        };
        rowRecord.cells.push(cellRecord);
        const childContext = {
          ...context,
          tableRecord,
          topLevelTableRecord: tableRecord.topLevelTableRecord,
          rowRecord,
          cellRecord,
          cellAncestors: [...(context.cellAncestors || []), cellRecord],
          tableAncestors: [...(context.tableAncestors || []), tableRecord],
        };

        if (Array.isArray(cell.children) && cell.children.length) {
          for (const child of cell.children) visitNode(child, childContext);
        } else {
          for (const paragraph of cell.paragraphs || []) {
            addParagraph(paragraph, childContext);
          }
          for (const nestedTable of cell.tables || []) {
            visitNode({ type: "table", ...nestedTable }, childContext);
          }
        }
      }
    }
  };

  const roots = Array.isArray(documentStructure?.bodyTree?.children)
    ? documentStructure.bodyTree.children
    : elements;
  for (const [bodyTreeIndex, node] of roots.entries()) {
    const topLevelElementIndex =
      node.type === "paragraph" || node.type === "table"
        ? elementIndexByPath.get(node.xmlPath) ?? null
        : null;
    const topLevelElement = elements[topLevelElementIndex] || null;
    visitNode(node, {
      topLevelElementIndex,
      topLevelElementOrder: topLevelElement?.order ?? null,
      topLevelElementPath: topLevelElement?.xmlPath ?? null,
      topLevelBodyTreeIndex: bodyTreeIndex,
      cellAncestors: [],
      tableAncestors: [],
    });
  }

  return { elements, paragraphs, tables };
};

const getHeadingTerms = (section) =>
  [...new Set([section.name, ...(section.headings || [])]
    .map(normalizeText)
    .filter(Boolean))];

const isControlledPartialMatch = (text, heading) => {
  const wordCount = text.split(" ").filter(Boolean).length;
  const headingWordCount = heading.split(" ").filter(Boolean).length;
  return (
    text !== heading &&
    wordCount <= Math.max(4, headingWordCount + 3) &&
    containsHeading(text, heading)
  );
};

const locateSectionHeading = (
  section,
  structureIndex,
  usedHeadingPaths,
  reservedHeadingPaths
) => {
  const terms = getHeadingTerms(section);
  if (!terms.length) {
    return {
      status: "unresolved",
      confidence: "none",
      reason: "No section name or heading terms were provided",
      candidates: [],
    };
  }

  const exactMatches = structureIndex.paragraphs.filter((record) =>
    terms.includes(record.normalizedText)
  );
  const availableExactMatches = exactMatches.filter(
    ({ paragraph }) => !usedHeadingPaths.has(paragraph.xmlPath)
  );
  if (availableExactMatches.length === 1) {
    return {
      status: "resolved",
      confidence: "high",
      matchType: "exact",
      record: availableExactMatches[0],
      candidates: [],
    };
  }
  if (availableExactMatches.length > 1) {
    return {
      status: "ambiguous",
      confidence: "none",
      reason: "More than one paragraph exactly matches the section heading",
      candidates: availableExactMatches.map(({ paragraph }) => paragraph.xmlPath),
    };
  }
  if (exactMatches.length) {
    return {
      status: "unresolved",
      confidence: "none",
      reason: "The exact heading paragraph was already assigned to another section",
      candidates: exactMatches.map(({ paragraph }) => paragraph.xmlPath),
    };
  }

  const partialMatches = structureIndex.paragraphs.filter((record) =>
    terms.some((term) =>
      isControlledPartialMatch(record.normalizedText, term)
    )
  );
  const availablePartialMatches = partialMatches.filter(
    ({ paragraph }) =>
      !usedHeadingPaths.has(paragraph.xmlPath) &&
      !reservedHeadingPaths.has(paragraph.xmlPath)
  );
  if (availablePartialMatches.length === 1) {
    return {
      status: "resolved",
      confidence: "medium",
      matchType: "partial",
      record: availablePartialMatches[0],
      candidates: [],
    };
  }
  if (availablePartialMatches.length > 1) {
    return {
      status: "ambiguous",
      confidence: "none",
      reason: "More than one paragraph partially matches the section heading",
      candidates: availablePartialMatches.map(
        ({ paragraph }) => paragraph.xmlPath
      ),
    };
  }
  return {
    status: "unresolved",
    confidence: "none",
    reason: "No paragraph matches the section heading",
    candidates: [],
  };
};

const getCellParagraphs = (cellRecord, headingPaths) =>
  cellRecord.descendantParagraphs.filter(
    ({ paragraph, text }) =>
      text.trim() && !headingPaths.has(paragraph.xmlPath)
  );

const getCellWidth = (cellRecord) => {
  const width = cellRecord.cell.properties?.width;
  if (!width || width.value === undefined) return null;
  const value = Number.parseFloat(width.value);
  return Number.isNaN(value) ? null : { value, type: width.type || null };
};

const compareCellWidths = (left, right) => {
  const leftWidth = getCellWidth(left);
  const rightWidth = getCellWidth(right);
  if (
    !leftWidth ||
    !rightWidth ||
    (leftWidth.type && rightWidth.type && leftWidth.type !== rightWidth.type)
  ) {
    return null;
  }
  return leftWidth.value - rightWidth.value;
};

const createCellLocation = (cellRecord, paragraphPaths = []) => ({
  tablePath: cellRecord.tableRecord.xmlPath,
  tableOrder: cellRecord.tableRecord.order,
  rowIndex: cellRecord.rowRecord.index,
  rowOrder: cellRecord.rowRecord.order,
  rowPath: cellRecord.rowRecord.xmlPath,
  cellIndex: cellRecord.index,
  cellOrder: cellRecord.order,
  cellPath: cellRecord.xmlPath,
  paragraphPaths,
  parentLocation: {
    ...(cellRecord.tableRecord.parentTableRecord
      ? { parentTablePath: cellRecord.tableRecord.parentTableRecord.xmlPath }
      : {}),
    ...(cellRecord.tableRecord.parentCellRecord
      ? { parentCellPath: cellRecord.tableRecord.parentCellRecord.xmlPath }
      : {}),
  },
});

const lowerConfidence = (left, right) => {
  const confidence = { none: 0, low: 1, medium: 2, high: 3 };
  return confidence[left] <= confidence[right] ? left : right;
};

const scoreSiblingCell = (headingCell, candidateCell, headingPaths) => {
  const contentParagraphs = getCellParagraphs(candidateCell, headingPaths);
  if (!contentParagraphs.length) return null;
  const hasMappedHeading = candidateCell.descendantParagraphs.some(
    ({ paragraph }) => headingPaths.has(paragraph.xmlPath)
  );
  if (hasMappedHeading) return null;

  const distance = Math.abs(candidateCell.index - headingCell.index);
  const widthDifference = compareCellWidths(candidateCell, headingCell);
  const score =
    (distance === 1 ? 4 : 0) +
    (widthDifference !== null && widthDifference > 0 ? 2 : 0) +
    (contentParagraphs.length ? 2 : 0);

  return {
    cellRecord: candidateCell,
    contentParagraphs,
    score,
    evidence: {
      adjacentCell: distance === 1,
      widerThanHeadingCell:
        widthDifference === null ? null : widthDifference > 0,
      textualContent: true,
    },
  };
};

const getNextMappedHeading = (locatedSections, currentRecord) =>
  locatedSections
    .filter(
      ({ record }) =>
        record &&
        record.paragraph.xmlPath !== currentRecord.paragraph.xmlPath &&
        record.documentOrder > currentRecord.documentOrder
    )
    .sort((left, right) => left.record.documentOrder - right.record.documentOrder)[0]
    ?.record || null;

const getBoundedCellParagraphs = (
  cellRecord,
  headingPaths,
  nextHeading,
  afterDocumentOrder = -Infinity
) =>
  getCellParagraphs(cellRecord, headingPaths).filter(
    ({ documentOrder }) =>
      documentOrder > afterDocumentOrder &&
      (!nextHeading || documentOrder < nextHeading.documentOrder)
  );

const getContinuationCells = (
  selectedCell,
  headingPaths,
  nextHeading,
  initialParagraphs
) => {
  const cells = [
    {
      cellRecord: selectedCell,
      paragraphs: initialParagraphs,
    },
  ];
  const tableRecord = selectedCell.tableRecord;

  for (
    let rowIndex = selectedCell.rowRecord.index + 1;
    rowIndex < tableRecord.rows.length;
    rowIndex += 1
  ) {
    if (
      nextHeading?.tableRecord === tableRecord &&
      nextHeading.cellRecord?.rowRecord.index <= rowIndex
    ) {
      break;
    }
    const cellRecord =
      tableRecord.rows[rowIndex].cells[selectedCell.index];
    if (!cellRecord) continue;
    const paragraphs = getBoundedCellParagraphs(
      cellRecord,
      headingPaths,
      nextHeading
    );
    if (!paragraphs.length) continue;
    cells.push({ cellRecord, paragraphs });
  }
  return cells;
};

const createSourceLocation = (record) => ({
  topLevelElementIndex: record.topLevelElementIndex,
  topLevelElementOrder: record.topLevelElementOrder,
  topLevelElementPath: record.topLevelElementPath,
  topLevelBodyTreeIndex: record.topLevelBodyTreeIndex,
  tablePath: record.tableRecord?.xmlPath || null,
  tableOrder: record.tableRecord?.order ?? null,
  topLevelTablePath: record.topLevelTableRecord?.xmlPath || null,
  topLevelTableOrder: record.topLevelTableRecord?.order ?? null,
  rowIndex: record.rowRecord?.index ?? null,
  rowOrder: record.rowRecord?.order ?? null,
  rowPath: record.rowRecord?.xmlPath || null,
  cellIndex: record.cellRecord?.index ?? null,
  cellOrder: record.cellRecord?.order ?? null,
  cellPath: record.cellRecord?.xmlPath || null,
  headingParagraphPath: record.paragraph.xmlPath || null,
  headingParagraphOrder: record.paragraphOrder,
  headingDocumentOrder: record.documentOrder,
  headingText: record.text,
  parentLocation: record.location,
});

const createUnresolvedTarget = (status, reason, candidates = []) => ({
  status,
  confidence: "none",
  source: null,
  destination: {
    kind: "unresolved",
    xmlPath: null,
    cellPaths: [],
    paragraphPaths: [],
    tablePaths: [],
    candidates,
  },
  reason,
});

const createLegacySourceElement = (record) => {
  if (record.tableRecord) {
    const topLevelTable = record.topLevelTableRecord;
    return {
      type: "table",
      path: topLevelTable?.xmlPath || record.tableRecord.xmlPath,
      order:
        topLevelTable?.order ??
        record.topLevelElementOrder ??
        record.tableRecord.order,
      headingPath: record.paragraph.xmlPath,
      styleId: record.paragraph.styleId,
    };
  }
  return {
    type: "paragraph",
    path: record.paragraph.xmlPath,
    styleId: record.paragraph.styleId,
    order: record.topLevelElementOrder ?? record.paragraphOrder,
  };
};

const createResolvedCellTarget = (
  record,
  locatedSections,
  headingPaths,
  headingConfidence
) => {
  const cellRecord = record.cellRecord;
  const tableRecord = record.tableRecord;
  if (!cellRecord || !tableRecord) {
    return {
      targetLocation: createUnresolvedTarget(
        "unresolved",
        "The heading paragraph has no table-cell location"
      ),
      sourceElement: createLegacySourceElement(record),
    };
  }

  const nextHeading = getNextMappedHeading(locatedSections, record);
  const sameCellParagraphs = getBoundedCellParagraphs(
    cellRecord,
    headingPaths,
    nextHeading,
    record.documentOrder
  );
  const siblingCandidates = cellRecord.rowRecord.cells
    .filter((candidate) => candidate !== cellRecord)
    .map((candidate) =>
      scoreSiblingCell(cellRecord, candidate, headingPaths)
    )
    .filter(Boolean)
    .sort((left, right) => right.score - left.score);

  let selectedCell;
  let selectedParagraphs;
  let confidence = headingConfidence;
  let resolutionReason;

  if (sameCellParagraphs.length && siblingCandidates.length) {
    const candidateLocations = [
      createCellLocation(cellRecord, sameCellParagraphs.map(({ paragraph }) => paragraph.xmlPath)),
      ...siblingCandidates.map(({ cellRecord: candidate, contentParagraphs }) =>
        createCellLocation(
          candidate,
          contentParagraphs.map(({ paragraph }) => paragraph.xmlPath)
        )
      ),
    ];
    return {
      targetLocation: {
        status: "ambiguous",
        confidence: "none",
        source: createSourceLocation(record),
        destination: {
          kind: "ambiguous",
          xmlPath: null,
          cellPaths: [],
          paragraphPaths: [],
          tablePaths: [],
          candidates: candidateLocations,
        },
        reason:
          "Text follows the heading in its cell and in sibling cells; destination is ambiguous",
      },
      sourceElement: createLegacySourceElement(record),
    };
  }

  if (sameCellParagraphs.length) {
    selectedCell = cellRecord;
    selectedParagraphs = sameCellParagraphs;
    resolutionReason = "Content paragraphs follow the heading in the same cell";
  } else if (siblingCandidates.length) {
    const best = siblingCandidates[0];
    const tied =
      siblingCandidates.length > 1 &&
      siblingCandidates[1].score === best.score;
    if (tied) {
      return {
        targetLocation: {
          status: "ambiguous",
          confidence: "none",
          source: createSourceLocation(record),
          destination: {
            kind: "ambiguous",
            xmlPath: null,
            cellPaths: [],
            paragraphPaths: [],
            tablePaths: [],
            candidates: siblingCandidates
              .filter(({ score }) => score === best.score)
              .map(({ cellRecord: candidate, contentParagraphs }) =>
                createCellLocation(
                  candidate,
                  contentParagraphs.map(({ paragraph }) => paragraph.xmlPath)
                )
              ),
          },
          reason: "Multiple sibling cells have equally strong content evidence",
        },
        sourceElement: createLegacySourceElement(record),
      };
    }
    selectedCell = best.cellRecord;
    selectedParagraphs = best.contentParagraphs.filter(
      ({ documentOrder }) =>
        !nextHeading || documentOrder < nextHeading.documentOrder
    );
    confidence = lowerConfidence(
      headingConfidence,
      best.evidence.adjacentCell ? "high" : "medium"
    );
    resolutionReason = "A unique sibling cell contains section content";
  } else {
    return {
      targetLocation: {
        status: "unresolved",
        confidence: "none",
        source: createSourceLocation(record),
        destination: {
          kind: "unresolved",
          xmlPath: null,
          cellPaths: [],
          paragraphPaths: [],
          tablePaths: [],
          candidates: [],
        },
        reason: "No textual content cell could be identified for the heading",
      },
      sourceElement: createLegacySourceElement(record),
    };
  }

  const destinationCells = getContinuationCells(
    selectedCell,
    headingPaths,
    nextHeading,
    selectedParagraphs
  );
  const cells = destinationCells.map(({ cellRecord: destinationCell, paragraphs }) =>
    createCellLocation(
      destinationCell,
      paragraphs.map(({ paragraph }) => paragraph.xmlPath)
    )
  );
  const cellPaths = cells.map(({ cellPath }) => cellPath);
  const paragraphPaths = cells.flatMap(({ paragraphPaths: paths }) => paths);

  return {
    targetLocation: {
      status: "resolved",
      confidence,
      source: createSourceLocation(record),
      destination: {
        kind: cells.length > 1 ? "cells" : "cell",
        xmlPath: cells.length === 1 ? cells[0].cellPath : null,
        cellPaths,
        paragraphPaths,
        tablePaths: [...new Set(cells.map(({ tablePath }) => tablePath))],
        cells,
        candidates: [],
      },
      reason: resolutionReason,
    },
    sourceElement: createLegacySourceElement(record),
  };
};

const getSectionContentFormatRequestsTable = (section) =>
  (section.contentFormats || []).some((format) =>
    normalizeText(format).includes("table")
  );

const createParagraphTarget = (
  section,
  record,
  locatedSections,
  structureIndex,
  headingPaths,
  headingConfidence
) => {
  const nextHeading = getNextMappedHeading(locatedSections, record);
  const nextOrder = nextHeading?.documentOrder ?? Infinity;
  const contentParagraphs = structureIndex.paragraphs.filter(
    (candidate) =>
      !candidate.tableRecord &&
      candidate.documentOrder > record.documentOrder &&
      candidate.documentOrder < nextOrder &&
      candidate.text.trim() &&
      !headingPaths.has(candidate.paragraph.xmlPath)
  );
  const rootTables = structureIndex.tables.filter(
    (table) =>
      !table.parentTableRecord &&
      table.documentOrder > record.documentOrder &&
      table.documentOrder < nextOrder &&
      !table.descendantParagraphs.some(({ paragraph }) =>
        headingPaths.has(paragraph.xmlPath)
      )
  );
  const requestsTable = getSectionContentFormatRequestsTable(section);

  if (requestsTable && rootTables.length > 1 && !contentParagraphs.length) {
    return {
      targetLocation: {
        status: "ambiguous",
        confidence: "none",
        source: createSourceLocation(record),
        destination: {
          kind: "ambiguous",
          xmlPath: null,
          cellPaths: [],
          paragraphPaths: [],
          tablePaths: [],
          candidates: rootTables.map((table) => ({
            tablePath: table.xmlPath,
            tableOrder: table.order,
            topLevelElementIndex: table.topLevelElementIndex,
          })),
        },
        reason: "Multiple following tables match the requested content format",
      },
      sourceElement: createLegacySourceElement(record),
    };
  }

  const useTableAsLegacySource =
    rootTables.length === 1 &&
    (requestsTable || contentParagraphs.length === 0);
  const destinationKind =
    rootTables.length && contentParagraphs.length
      ? "blocks"
      : rootTables.length
        ? "table"
        : contentParagraphs.length
          ? "paragraphs"
          : "unresolved";
  const status = destinationKind === "unresolved" ? "unresolved" : "resolved";
  const sourceElement = useTableAsLegacySource
    ? {
        type: "table",
        path: rootTables[0].xmlPath,
        order: rootTables[0].order,
        headingPath: record.paragraph.xmlPath,
        styleId: record.paragraph.styleId,
      }
    : createLegacySourceElement(record);
  const paragraphPaths = contentParagraphs.map(
    ({ paragraph }) => paragraph.xmlPath
  );
  const tablePaths = rootTables.map(({ xmlPath }) => xmlPath);

  return {
    sourceElement,
    targetLocation: {
      status,
      confidence: status === "resolved" ? headingConfidence : "none",
      source: createSourceLocation(record),
      destination: {
        kind: destinationKind,
        xmlPath:
          destinationKind === "table" ? rootTables[0].xmlPath : null,
        cellPaths: [],
        paragraphPaths,
        tablePaths,
        cells: [],
        candidates: [],
      },
      reason:
        status === "resolved"
          ? null
          : "No content blocks were found before the next mapped heading",
    },
  };
};

const mapLocatedSection = (
  section,
  locatedSection,
  locatedSections,
  structureIndex,
  headingPaths
) => {
  if (locatedSection.status !== "resolved") {
    return {
      sourceElement: null,
      targetLocation: createUnresolvedTarget(
        locatedSection.status,
        locatedSection.reason,
        locatedSection.candidates
      ),
    };
  }

  const record = locatedSection.record;
  if (record.tableRecord) {
    return createResolvedCellTarget(
      record,
      locatedSections,
      headingPaths,
      locatedSection.confidence
    );
  }
  return createParagraphTarget(
    section,
    record,
    locatedSections,
    structureIndex,
    headingPaths,
    locatedSection.confidence
  );
};

export const mapCustomTemplateSections = (
  templateAnalysis,
  documentStructure
) => {
  const sections = Array.isArray(templateAnalysis?.sections)
    ? templateAnalysis.sections
    : [];
  const structureIndex = createStructureIndex(documentStructure);
  const usedHeadingPaths = new Set();
  const reservedHeadingPaths = new Set();
  for (const section of sections) {
    const terms = getHeadingTerms(section);
    for (const record of structureIndex.paragraphs) {
      if (terms.includes(record.normalizedText)) {
        reservedHeadingPaths.add(record.paragraph.xmlPath);
      }
    }
  }
  const locatedSections = sections.map((section) => {
    const located = locateSectionHeading(
      section,
      structureIndex,
      usedHeadingPaths,
      reservedHeadingPaths
    );
    if (
      located.status === "resolved" &&
      located.record?.paragraph.xmlPath
    ) {
      usedHeadingPaths.add(located.record.paragraph.xmlPath);
    }
    return located;
  });
  const headingPaths = new Set(
    locatedSections
      .filter(({ status }) => status === "resolved")
      .map(({ record }) => record.paragraph.xmlPath)
  );

  return {
    sections: sections.map((section, index) => {
      const { sourceElement, targetLocation } = mapLocatedSection(
        section,
        locatedSections[index],
        locatedSections,
        structureIndex,
        headingPaths
      );
      return {
        templateSectionName:
          section.name || section.headings?.[0] || "Unlabeled",
        order: Number.isInteger(section.order) ? section.order : index + 1,
        candidateDataField: getCandidateDataField(section),
        contentType: section.contentType || "other",
        headings: section.headings || [],
        labels: section.labels || [],
        contentFormats: section.contentFormats || [],
        sourceElement,
        targetLocation,
      };
    }),
    layoutDescription: templateAnalysis?.layoutDescription || "",
  };
};
