import assert from "node:assert/strict";
import test from "node:test";
import { mapCustomTemplateSections } from "./mapCustomTemplateSections.js";

const createParagraph = (text, xmlPath, order, extra = {}) => ({
  type: "paragraph",
  order,
  xmlPath,
  paragraphId: null,
  styleId: extra.styleId || null,
  text,
  formatting: extra.formatting || {},
  location: extra.location || { containerType: "body" },
});

const createCell = (xmlPath, paragraphs = [], width = "1000", extra = {}) => {
  const children = extra.children || paragraphs.map((paragraph) => ({
    type: "paragraph",
    ...paragraph,
  }));
  return {
    order: extra.order || 1,
    xmlPath,
    text: paragraphs.map(({ text }) => text).join("\n"),
    paragraphs,
    tables: extra.tables || [],
    properties: {
      width: { value: width, type: "dxa" },
      ...(extra.properties || {}),
    },
    children,
    descendantText: paragraphs.map(({ text }) => text).join(" "),
  };
};

const createTable = (xmlPath, rows, order = 1, extra = {}) => ({
  type: "table",
  order,
  xmlPath,
  properties: {
    gridColumns: [],
    ...(extra.properties || {}),
  },
  rows: rows.map((cells, rowIndex) => ({
    order: rowIndex + 1,
    xmlPath: `${xmlPath}/w:tr[${rowIndex + 1}]`,
    properties: {},
    cells: cells.map((cell, cellIndex) => ({
      ...cell,
      order: cellIndex + 1,
    })),
  })),
});

const createStructure = (elements, extra = {}) => ({
  sourcePart: "word/document.xml",
  sections: [{ index: 1, startElementOrder: 1 }],
  elements: elements.map((element, index) => ({
    ...element,
    order: element.order ?? index + 1,
  })),
  paragraphCount: 0,
  tableCount: elements.filter(({ type }) => type === "table").length,
  bodyTree: {
    type: "body",
    children: elements.map((element, index) => ({
      ...element,
      order: element.order ?? index + 1,
    })),
  },
  ...extra,
});

const createSection = (name, contentType, extra = {}) => ({
  name,
  headings: [name],
  contentType,
  ...extra,
});

const getMappedSection = (mapping, name) =>
  mapping.sections.find(({ templateSectionName }) => templateSectionName === name);

const paragraph = (text, order, topPath, cellPath) =>
  createParagraph(
    text,
    `${cellPath || topPath}/w:p[${order}]`,
    order,
    {
      location: cellPath
        ? { containerType: "table_cell", cellPath }
        : { containerType: "body" },
    }
  );

const maroonStructure = () => {
  let paragraphOrder = 0;
  const makeCell = (tablePath, rowIndex, cellIndex, width, texts) => {
    const cellPath = `${tablePath}/w:tr[${rowIndex + 1}]/w:tc[${cellIndex + 1}]`;
    const paragraphs = texts.map((text) => {
      paragraphOrder += 1;
      return paragraph(text, paragraphOrder, tablePath, cellPath);
    });
    return createCell(cellPath, paragraphs, width);
  };
  const headerTablePath = "/w:document[1]/w:body[1]/w:tbl[1]";
  const contentTablePath = "/w:document[1]/w:body[1]/w:tbl[2]";
  const headerTable = createTable(
    headerTablePath,
    [[
      makeCell(headerTablePath, 0, 0, "9306", [
        "YOUR FULL NAME",
        "FULL-STACK DEVELOPER",
        "Contact details",
      ]),
      makeCell(headerTablePath, 0, 1, "2600", [""]),
    ]],
    1,
    { properties: { gridColumns: [{ width: "9306" }, { width: "2600" }] } }
  );
  const sections = [
    ["PROFILE", "Profile summary"],
    ["SKILLS", "React, TypeScript"],
    ["EXPERIENCE", "Software Engineer"],
    ["PROJECTS", "Project Name"],
    ["EDUCATION", "B.Tech"],
    ["OTHER", "Certifications"],
  ];
  const contentTable = createTable(
    contentTablePath,
    sections.map(([heading, content], rowIndex) => [
      makeCell(contentTablePath, rowIndex, 0, "2300", [heading]),
      makeCell(contentTablePath, rowIndex, 1, "9606", [content]),
    ]),
    3,
    { properties: { gridColumns: [{ width: "2300" }, { width: "9606" }] } }
  );
  return {
    structure: createStructure([headerTable, contentTable], {
      images: [
        {
          cellXmlPath: `${headerTablePath}/w:tr[1]/w:tc[2]`,
          classification: "possible_profile_photo",
        },
      ],
    }),
    headerTablePath,
    contentTablePath,
  };
};

test("maps the validated maroon-shaped template without fixed table indices", () => {
  const { structure, contentTablePath } = maroonStructure();
  const sectionDefinitions = [
    ["PROFILE", "professionalSummary"],
    ["SKILLS", "technicalSkills"],
    ["EXPERIENCE", "workExperience"],
    ["PROJECTS", "projects"],
    ["EDUCATION", "education"],
    ["OTHER", "certifications"],
  ];
  const mapping = mapCustomTemplateSections(
    {
      layoutDescription: "A two-column resume.",
      sections: sectionDefinitions.map(([name, contentType]) =>
        createSection(name, contentType)
      ),
    },
    structure
  );

  assert.equal(mapping.layoutDescription, "A two-column resume.");
  assert.equal(mapping.sections.length, 6);
  for (const [rowIndex, [name, candidateDataField]] of sectionDefinitions.entries()) {
    const section = getMappedSection(mapping, name);
    const expectedHeadingCell =
      `${contentTablePath}/w:tr[${rowIndex + 1}]/w:tc[1]`;
    const expectedContentCell =
      `${contentTablePath}/w:tr[${rowIndex + 1}]/w:tc[2]`;
    assert.equal(section.candidateDataField, candidateDataField);
    assert.equal(section.targetLocation.status, "resolved");
    assert.equal(section.targetLocation.source.topLevelElementIndex, 1);
    assert.equal(section.targetLocation.source.tableOrder, 3);
    assert.equal(section.targetLocation.source.rowIndex, rowIndex);
    assert.equal(section.targetLocation.source.cellIndex, 0);
    assert.equal(section.targetLocation.source.cellPath, expectedHeadingCell);
    assert.equal(section.targetLocation.destination.cellPaths[0], expectedContentCell);
    assert.equal(section.sourceElement.path, contentTablePath);
    assert.notEqual(section.targetLocation.destination.cellPaths[0], expectedHeadingCell);
  }
});

test("maps six headings in one table to their own heading row and content cell", () => {
  const { structure, contentTablePath } = maroonStructure();
  const mapping = mapCustomTemplateSections(
    {
      sections: [
        createSection("PROFILE", "summary"),
        createSection("SKILLS", "skills"),
        createSection("EXPERIENCE", "experience"),
        createSection("PROJECTS", "projects"),
        createSection("EDUCATION", "education"),
        createSection("OTHER", "certifications"),
      ],
    },
    structure
  );
  const locations = mapping.sections.map(({ targetLocation }) => ({
    row: targetLocation.source.rowIndex,
    sourceCell: targetLocation.source.cellIndex,
    destination: targetLocation.destination.cellPaths[0],
  }));

  assert.deepEqual(
    locations.map(({ row, sourceCell }) => [row, sourceCell]),
    [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0]]
  );
  assert.ok(
    locations.every(({ destination }, index) =>
      destination.endsWith(`/w:tr[${index + 1}]/w:tc[2]`)
    )
  );
  assert.ok(mapping.sections.every(({ sourceElement }) => sourceElement.path === contentTablePath));
});

test("maps header/contact content into its text cell, not the photo placeholder", () => {
  const { structure, headerTablePath } = maroonStructure();
  const mapping = mapCustomTemplateSections(
    {
      sections: [createSection("YOUR FULL NAME", "contact")],
    },
    structure
  );
  const section = mapping.sections[0];

  assert.equal(section.targetLocation.status, "resolved");
  assert.equal(section.targetLocation.source.tablePath, headerTablePath);
  assert.equal(
    section.targetLocation.destination.cellPaths[0],
    `${headerTablePath}/w:tr[1]/w:tc[1]`
  );
  assert.notEqual(
    section.targetLocation.destination.cellPaths[0],
    structure.images[0].cellXmlPath
  );
});

test("retains heading row/cell coordinates and parent location information", () => {
  const { structure, contentTablePath } = maroonStructure();
  const section = mapCustomTemplateSections(
    { sections: [createSection("PROJECTS", "projects")] },
    structure
  ).sections[0];

  assert.deepEqual(
    {
      topLevelElementIndex: section.targetLocation.source.topLevelElementIndex,
      tablePath: section.targetLocation.source.tablePath,
      tableOrder: section.targetLocation.source.tableOrder,
      rowIndex: section.targetLocation.source.rowIndex,
      cellIndex: section.targetLocation.source.cellIndex,
      headingParagraphPath:
        section.targetLocation.source.headingParagraphPath,
      headingText: section.targetLocation.source.headingText,
    },
    {
      topLevelElementIndex: 1,
      tablePath: contentTablePath,
      tableOrder: 3,
      rowIndex: 3,
      cellIndex: 0,
      headingParagraphPath:
        `${contentTablePath}/w:tr[4]/w:tc[1]/w:p[11]`,
      headingText: "PROJECTS",
    }
  );
  assert.equal(
    section.targetLocation.source.parentLocation.cellPath,
    section.targetLocation.source.cellPath
  );
});

test("prefers an exact heading over an earlier partial match", () => {
  const first = createParagraph(
    "Professional Summary",
    "/w:document[1]/w:body[1]/w:p[1]",
    1
  );
  const exact = createParagraph(
    "Summary",
    "/w:document[1]/w:body[1]/w:p[2]",
    2
  );
  const content = createParagraph(
    "Candidate summary",
    "/w:document[1]/w:body[1]/w:p[3]",
    3
  );
  const structure = createStructure([first, exact, content]);
  const section = mapCustomTemplateSections(
    { sections: [createSection("Summary", "summary")] },
    structure
  ).sections[0];

  assert.equal(section.sourceElement.path, exact.xmlPath);
  assert.equal(section.targetLocation.confidence, "high");
});

test("allows a unique controlled partial heading fallback", () => {
  const heading = createParagraph(
    "Work Experience",
    "/w:document[1]/w:body[1]/w:p[1]",
    1
  );
  const content = createParagraph(
    "Software Engineer",
    "/w:document[1]/w:body[1]/w:p[2]",
    2
  );
  const section = mapCustomTemplateSections(
    {
      sections: [
        createSection("Experience", "experience", {
          headings: ["Employment"],
        }),
      ],
    },
    createStructure([heading, content])
  ).sections[0];

  assert.equal(section.sourceElement.path, heading.xmlPath);
  assert.equal(section.targetLocation.status, "resolved");
  assert.equal(section.targetLocation.confidence, "medium");
});

test("does not let a partial match consume another section's exact heading", () => {
  const heading = createParagraph(
    "Work Experience",
    "/w:document[1]/w:body[1]/w:p[1]",
    1
  );
  const mapping = mapCustomTemplateSections(
    {
      sections: [
        createSection("Experience", "experience"),
        createSection("Work Experience", "experience"),
      ],
    },
    createStructure([heading])
  );

  assert.equal(mapping.sections[0].targetLocation.status, "unresolved");
  assert.equal(mapping.sections[1].sourceElement.path, heading.xmlPath);
  assert.equal(
    mapping.sections[1].targetLocation.source.headingParagraphPath,
    heading.xmlPath
  );
});

test("does not duplicate cell text or match a concatenated table string", () => {
  const tablePath = "/w:document[1]/w:body[1]/w:tbl[1]";
  const title = paragraph("Company Name", 1, tablePath, `${tablePath}/w:tr[1]/w:tc[1]`);
  const cell = createCell(
    `${tablePath}/w:tr[1]/w:tc[1]`,
    [title],
    "2000"
  );
  cell.text = "Company Name Company Name Skills";
  const table = createTable(tablePath, [[cell]], 1);
  const section = mapCustomTemplateSections(
    { sections: [createSection("Company Name Company Name Skills", "skills")] },
    createStructure([table])
  ).sections[0];

  assert.equal(section.sourceElement, null);
  assert.equal(section.targetLocation.status, "unresolved");
  assert.equal(
    section.targetLocation.reason,
    "No paragraph matches the section heading"
  );
});

test("maps headings inside nested tables without losing their parent path", () => {
  const outerTablePath = "/w:document[1]/w:body[1]/w:tbl[1]";
  const innerTablePath =
    `${outerTablePath}/w:tr[1]/w:tc[1]/w:tbl[1]`;
  const headingCell = createCell(
    `${innerTablePath}/w:tr[1]/w:tc[1]`,
    [paragraph("Nested Portfolio", 1, innerTablePath, `${innerTablePath}/w:tr[1]/w:tc[1]`)]
  );
  const contentCell = createCell(
    `${innerTablePath}/w:tr[1]/w:tc[2]`,
    [paragraph("Candidate projects", 2, innerTablePath, `${innerTablePath}/w:tr[1]/w:tc[2]`)],
    "4000"
  );
  const nestedTable = createTable(innerTablePath, [[headingCell, contentCell]], 1);
  const parentCell = createCell(
    `${outerTablePath}/w:tr[1]/w:tc[1]`,
    [],
    "6000",
    { children: [{ type: "table", ...nestedTable }], tables: [nestedTable] }
  );
  const outerTable = createTable(outerTablePath, [[parentCell]], 1);
  const section = mapCustomTemplateSections(
    { sections: [createSection("Nested Portfolio", "projects")] },
    createStructure([outerTable])
  ).sections[0];

  assert.equal(section.targetLocation.status, "resolved");
  assert.equal(section.targetLocation.source.topLevelTablePath, outerTablePath);
  assert.equal(section.targetLocation.source.tablePath, innerTablePath);
  assert.equal(
    section.targetLocation.source.parentLocation.parentCellPath,
    parentCell.xmlPath
  );
  assert.equal(
    section.targetLocation.destination.cellPaths[0],
    contentCell.xmlPath
  );
  assert.equal(section.sourceElement.path, outerTablePath);
  assert.equal(
    section.sourceElement.headingPath,
    headingCell.paragraphs[0].xmlPath
  );
});

test("maps content following a heading in the same cell", () => {
  const tablePath = "/w:document[1]/w:body[1]/w:tbl[1]";
  const cellPath = `${tablePath}/w:tr[1]/w:tc[1]`;
  const cells = [
    createCell(cellPath, [
      paragraph("PROJECTS", 1, tablePath, cellPath),
      paragraph("Project Alpha", 2, tablePath, cellPath),
      paragraph("Project details", 3, tablePath, cellPath),
      paragraph("EDUCATION", 4, tablePath, cellPath),
      paragraph("Degree details", 5, tablePath, cellPath),
    ]),
  ];
  const sectionMapping = mapCustomTemplateSections(
    {
      sections: [
        createSection("PROJECTS", "projects"),
        createSection("EDUCATION", "education"),
      ],
    },
    createStructure([createTable(tablePath, [cells], 1)])
  );

  const projects = getMappedSection(sectionMapping, "PROJECTS");
  const education = getMappedSection(sectionMapping, "EDUCATION");
  assert.equal(projects.targetLocation.status, "resolved");
  assert.deepEqual(
    projects.targetLocation.destination.paragraphPaths,
    [cells[0].paragraphs[1].xmlPath, cells[0].paragraphs[2].xmlPath]
  );
  assert.deepEqual(
    education.targetLocation.destination.paragraphPaths,
    [cells[0].paragraphs[4].xmlPath]
  );
});

test("reports tied sibling-cell destinations as ambiguous", () => {
  const tablePath = "/w:document[1]/w:body[1]/w:tbl[1]";
  const row = [[
    createCell(
      `${tablePath}/w:tr[1]/w:tc[1]`,
      [paragraph("Left content", 1, tablePath, `${tablePath}/w:tr[1]/w:tc[1]`)],
      "2000"
    ),
    createCell(
      `${tablePath}/w:tr[1]/w:tc[2]`,
      [paragraph("EXPERIENCE", 2, tablePath, `${tablePath}/w:tr[1]/w:tc[2]`)],
      "2000"
    ),
    createCell(
      `${tablePath}/w:tr[1]/w:tc[3]`,
      [paragraph("Right content", 3, tablePath, `${tablePath}/w:tr[1]/w:tc[3]`)],
      "2000"
    ),
  ]];
  const section = mapCustomTemplateSections(
    { sections: [createSection("EXPERIENCE", "experience")] },
    createStructure([createTable(tablePath, row, 1)])
  ).sections[0];

  assert.equal(section.targetLocation.status, "ambiguous");
  assert.equal(section.targetLocation.destination.kind, "ambiguous");
  assert.equal(section.targetLocation.destination.candidates.length, 2);
  assert.equal(section.targetLocation.destination.xmlPath, null);
});

test("identifies content cells spanning rows and stops at the next section", () => {
  const tablePath = "/w:document[1]/w:body[1]/w:tbl[1]";
  const rows = [
    [
      createCell(`${tablePath}/w:tr[1]/w:tc[1]`, [
        paragraph("EXPERIENCE", 1, tablePath, `${tablePath}/w:tr[1]/w:tc[1]`),
      ]),
      createCell(`${tablePath}/w:tr[1]/w:tc[2]`, [
        paragraph("First role", 2, tablePath, `${tablePath}/w:tr[1]/w:tc[2]`),
      ], "5000"),
    ],
    [
      createCell(`${tablePath}/w:tr[2]/w:tc[1]`, [
        paragraph("", 3, tablePath, `${tablePath}/w:tr[2]/w:tc[1]`),
      ]),
      createCell(`${tablePath}/w:tr[2]/w:tc[2]`, [
        paragraph("Role responsibilities", 4, tablePath, `${tablePath}/w:tr[2]/w:tc[2]`),
      ], "5000"),
    ],
    [
      createCell(`${tablePath}/w:tr[3]/w:tc[1]`, [
        paragraph("PROJECTS", 5, tablePath, `${tablePath}/w:tr[3]/w:tc[1]`),
      ]),
      createCell(`${tablePath}/w:tr[3]/w:tc[2]`, [
        paragraph("Project information", 6, tablePath, `${tablePath}/w:tr[3]/w:tc[2]`),
      ], "5000"),
    ],
  ];
  const mapping = mapCustomTemplateSections(
    {
      sections: [
        createSection("EXPERIENCE", "experience"),
        createSection("PROJECTS", "projects"),
      ],
    },
    createStructure([createTable(tablePath, rows, 1)])
  );

  const experience = getMappedSection(mapping, "EXPERIENCE");
  assert.deepEqual(
    experience.targetLocation.destination.cellPaths,
    [
      `${tablePath}/w:tr[1]/w:tc[2]`,
      `${tablePath}/w:tr[2]/w:tc[2]`,
    ]
  );
  assert.deepEqual(
    experience.targetLocation.destination.paragraphPaths,
    [
      rows[0][1].paragraphs[0].xmlPath,
      rows[1][1].paragraphs[0].xmlPath,
    ]
  );
});

test("maps standalone paragraph sections and preserves legacy source fields", () => {
  const elements = [
    createParagraph("SUMMARY", "/w:document[1]/w:body[1]/w:p[1]", 1),
    createParagraph("Summary content", "/w:document[1]/w:body[1]/w:p[2]", 2),
    createParagraph("SKILLS", "/w:document[1]/w:body[1]/w:p[3]", 3),
    createParagraph("TypeScript", "/w:document[1]/w:body[1]/w:p[4]", 4),
  ];
  const mapping = mapCustomTemplateSections(
    {
      sections: [
        createSection("SUMMARY", "summary", { order: 10 }),
        createSection("SKILLS", "skills", { order: 20 }),
      ],
    },
    createStructure(elements)
  );
  const summary = getMappedSection(mapping, "SUMMARY");

  assert.deepEqual(
    {
      templateSectionName: summary.templateSectionName,
      order: summary.order,
      candidateDataField: summary.candidateDataField,
      contentType: summary.contentType,
      headings: summary.headings,
      labels: summary.labels,
      contentFormats: summary.contentFormats,
      sourceElement: summary.sourceElement,
    },
    {
      templateSectionName: "SUMMARY",
      order: 10,
      candidateDataField: "professionalSummary",
      contentType: "summary",
      headings: ["SUMMARY"],
      labels: [],
      contentFormats: [],
      sourceElement: {
        type: "paragraph",
        path: elements[0].xmlPath,
        styleId: null,
        order: 1,
      },
    }
  );
  assert.deepEqual(summary.targetLocation.destination.paragraphPaths, [
    elements[1].xmlPath,
  ]);
  assert.equal(getMappedSection(mapping, "SKILLS").targetLocation.status, "resolved");
});

test("maps a paragraph heading followed by a requested table", () => {
  const heading = createParagraph(
    "PROJECTS",
    "/w:document[1]/w:body[1]/w:p[1]",
    1
  );
  const contentTable = createTable(
    "/w:document[1]/w:body[1]/w:tbl[1]",
    [[
      createCell(
        "/w:document[1]/w:body[1]/w:tbl[1]/w:tr[1]/w:tc[1]",
        [paragraph("Project record", 2, "/w:document[1]/w:body[1]/w:tbl[1]", "/w:document[1]/w:body[1]/w:tbl[1]/w:tr[1]/w:tc[1]")]
      ),
    ]],
    2
  );
  const section = mapCustomTemplateSections(
    {
      sections: [
        createSection("PROJECTS", "projects", {
          contentFormats: ["table"],
        }),
      ],
    },
    createStructure([heading, contentTable])
  ).sections[0];

  assert.equal(section.targetLocation.status, "resolved");
  assert.equal(section.targetLocation.destination.kind, "table");
  assert.equal(section.targetLocation.destination.tablePaths[0], contentTable.xmlPath);
  assert.deepEqual(section.sourceElement, {
    type: "table",
    path: contentTable.xmlPath,
    order: 2,
    headingPath: heading.xmlPath,
    styleId: null,
  });
});

test("reports missing and duplicate headings explicitly", () => {
  const duplicateHeading = createParagraph(
    "EDUCATION",
    "/w:document[1]/w:body[1]/w:p[1]",
    1
  );
  const duplicateHeadingTwo = createParagraph(
    "EDUCATION",
    "/w:document[1]/w:body[1]/w:p[2]",
    2
  );
  const structure = createStructure([duplicateHeading, duplicateHeadingTwo]);
  const mapping = mapCustomTemplateSections(
    {
      sections: [
        createSection("EDUCATION", "education"),
        createSection("CERTIFICATIONS", "certifications"),
      ],
    },
    structure
  );

  assert.equal(mapping.sections[0].targetLocation.status, "ambiguous");
  assert.equal(mapping.sections[0].sourceElement, null);
  assert.equal(mapping.sections[1].targetLocation.status, "unresolved");
});

test("uses template heading semantics over a conflicting analyzer content type", () => {
  const structure = createStructure([
    createParagraph("EDUCATION", "/w:document[1]/w:body[1]/w:p[1]", 1),
    createParagraph("Sample degree", "/w:document[1]/w:body[1]/w:p[2]", 2),
  ]);
  const mapping = mapCustomTemplateSections(
    {
      sections: [createSection("EDUCATION", "projects")],
    },
    structure
  );

  assert.equal(mapping.sections[0].candidateDataField, "education");
  assert.equal(mapping.sections[0].targetLocation.status, "resolved");
});

test("maps a unique wider content cell in a table with more than two cells", () => {
  const tablePath = "/w:document[1]/w:body[1]/w:tbl[1]";
  const cells = [
    createCell(
      `${tablePath}/w:tr[1]/w:tc[1]`,
      [paragraph("decorative", 1, tablePath, `${tablePath}/w:tr[1]/w:tc[1]`)],
      "1000"
    ),
    createCell(
      `${tablePath}/w:tr[1]/w:tc[2]`,
      [paragraph("SKILLS", 2, tablePath, `${tablePath}/w:tr[1]/w:tc[2]`)],
      "2000"
    ),
    createCell(
      `${tablePath}/w:tr[1]/w:tc[3]`,
      [paragraph("TypeScript and React", 3, tablePath, `${tablePath}/w:tr[1]/w:tc[3]`)],
      "6000"
    ),
  ];
  const section = mapCustomTemplateSections(
    { sections: [createSection("SKILLS", "skills")] },
    createStructure([createTable(tablePath, [cells], 1)])
  ).sections[0];

  assert.equal(section.targetLocation.status, "resolved");
  assert.equal(
    section.targetLocation.destination.cellPaths[0],
    cells[2].xmlPath
  );
});

test("uses a unique paragraph destination when the structure is single-column", () => {
  const heading = createParagraph(
    "EDUCATION",
    "/w:document[1]/w:body[1]/w:p[1]",
    1
  );
  const content = createParagraph(
    "Bachelor of Science",
    "/w:document[1]/w:body[1]/w:p[2]",
    2
  );
  const section = mapCustomTemplateSections(
    { sections: [createSection("EDUCATION", "education")] },
    createStructure([heading, content], {
      layout: { type: "single_column" },
    })
  ).sections[0];

  assert.equal(section.sourceElement.type, "paragraph");
  assert.equal(section.targetLocation.status, "resolved");
  assert.equal(section.targetLocation.destination.kind, "paragraphs");
  assert.deepEqual(section.targetLocation.destination.paragraphPaths, [
    content.xmlPath,
  ]);
});
