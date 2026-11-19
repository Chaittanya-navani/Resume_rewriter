import assert from "node:assert/strict";
import test from "node:test";
import PizZip from "pizzip";
import { mapCustomTemplateSections } from "./mapCustomTemplateSections.js";
import { readCustomTemplateDocumentStructure } from "./readCustomTemplateDocumentStructure.js";

const WORD_NAMESPACE =
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const RELATIONSHIPS_NAMESPACE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_RELATIONSHIPS_NAMESPACE =
  "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES_NAMESPACE =
  "http://schemas.openxmlformats.org/package/2006/content-types";
const DRAWING_NAMESPACES = `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"`;

const paragraph = (text, properties = "") =>
  `<w:p>${properties}<w:r><w:t>${text}</w:t></w:r></w:p>`;

const sectionProperties = (columns = "") =>
  `<w:sectPr><w:pgSz w:w="12240" w:h="15840" w:orient="portrait"/><w:pgMar w:top="720" w:bottom="720" w:left="900" w:right="900" w:header="360" w:footer="360"/><w:type w:val="continuous"/>${columns}</w:sectPr>`;

const documentXml = (body) =>
  `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${WORD_NAMESPACE}" xmlns:r="${RELATIONSHIPS_NAMESPACE}" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" ${DRAWING_NAMESPACES}><w:body>${body}</w:body></w:document>`;

const relationshipsXml = (relationships) =>
  `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${PACKAGE_RELATIONSHIPS_NAMESPACE}">${relationships
    .map(
      ({ id, type, target, targetMode }) =>
        `<Relationship Id="${id}" Type="${type}" Target="${target}"${
          targetMode ? ` TargetMode="${targetMode}"` : ""
        }/>`
    )
    .join("")}</Relationships>`;

const contentTypesXml = () =>
  `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="${CONTENT_TYPES_NAMESPACE}"><Default Extension="png" ContentType="image/png"/><Default Extension="svg" ContentType="image/svg+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`;

const createDocx = async ({
  body,
  relationships = [],
  parts = {},
  includeContentTypes = true,
} = {}) => {
  const zip = new PizZip();
  zip.file("word/document.xml", documentXml(body || ""));
  if (relationships.length) {
    zip.file(
      "word/_rels/document.xml.rels",
      relationshipsXml(relationships)
    );
  }
  if (includeContentTypes) {
    zip.file("[Content_Types].xml", contentTypesXml());
  }
  for (const [partName, content] of Object.entries(parts)) {
    zip.file(partName, content);
  }
  return new Blob([zip.generate({ type: "nodebuffer" })]);
};

const documentRelationship = (id, type, target) => ({ id, type, target });

test("keeps the existing single-column structure contract", async () => {
  const structure = await readCustomTemplateDocumentStructure(
    await createDocx({ body: paragraph("Summary") + sectionProperties() })
  );

  assert.equal(structure.sourcePart, "word/document.xml");
  assert.equal(structure.sections.length, 1);
  assert.equal(structure.elements.length, 1);
  assert.equal(structure.elements[0].type, "paragraph");
  assert.equal(structure.elements[0].text, "Summary");
  assert.equal(structure.elements[0].order, 1);
  assert.equal(structure.paragraphCount, 1);
  assert.equal(structure.tableCount, 0);
  assert.equal(structure.layout.type, "single_column");
  const mapping = mapCustomTemplateSections(
    {
      sections: [
        {
          name: "Summary",
          headings: ["Summary"],
          contentType: "summary",
        },
      ],
    },
    structure
  );
  assert.equal(mapping.sections[0].sourceElement.path, structure.elements[0].xmlPath);
});

test("extracts table layout, grid, row, and cell properties", async () => {
  const table = `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblInd w:w="120" w:type="dxa"/><w:jc w:val="center"/><w:tblBorders><w:top w:val="single" w:sz="8"/></w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="6000"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/><w:tblHeader/><w:trHeight w:val="400" w:hRule="atLeast"/></w:trPr><w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/><w:gridSpan w:val="1"/><w:vMerge w:val="restart"/><w:tcMar><w:top w:w="50" w:type="dxa"/></w:tcMar><w:tcBorders><w:bottom w:val="single"/></w:tcBorders><w:vAlign w:val="center"/></w:tcPr>${paragraph(
    "Sidebar"
  )}</w:tc><w:tc><w:tcPr><w:tcW w:w="6000" w:type="dxa"/></w:tcPr>${paragraph(
    "Main"
  )}</w:tc></w:tr></w:tbl>`;
  const structure = await readCustomTemplateDocumentStructure(
    await createDocx({ body: table + sectionProperties() })
  );
  const parsedTable = structure.elements[0];
  const parsedRow = parsedTable.rows[0];
  const parsedCell = parsedRow.cells[0];

  assert.equal(structure.layout.type, "table_based");
  assert.equal(structure.tableCount, 1);
  assert.deepEqual(parsedTable.properties.width, {
    value: "9000",
    type: "dxa",
  });
  assert.equal(parsedTable.properties.layout, "fixed");
  assert.equal(parsedTable.properties.indentation.value, "120");
  assert.equal(parsedTable.properties.alignment, "center");
  assert.deepEqual(
    parsedTable.properties.gridColumns.map(({ width }) => width),
    ["3000", "6000"]
  );
  assert.equal(parsedRow.properties.cantSplit, true);
  assert.equal(parsedRow.properties.repeatingHeader, true);
  assert.equal(parsedRow.properties.height.rule, "atLeast");
  assert.equal(parsedCell.properties.width.value, "3000");
  assert.equal(parsedCell.properties.gridSpan, "1");
  assert.equal(parsedCell.properties.verticalMerge.value, "restart");
  assert.equal(parsedCell.properties.margins.top.value, "50");
  assert.equal(parsedCell.properties.borders.bottom.val, "single");
  assert.equal(parsedCell.properties.verticalAlignment, "center");
});

test("extracts section page dimensions, margins, and columns", async () => {
  const columns =
    '<w:cols w:num="2" w:equalWidth="0" w:space="720" w:sep="1"><w:col w:w="4000" w:space="400"/><w:col w:w="5000"/></w:cols>';
  const breakSection = `<w:p><w:pPr>${sectionProperties(columns)}</w:pPr></w:p>`;
  const structure = await readCustomTemplateDocumentStructure(
    await createDocx({
      body: breakSection + paragraph("Two columns") + sectionProperties(),
    })
  );
  const section = structure.sections[0];

  assert.equal(structure.layout.type, "section_columns");
  assert.equal(section.properties.page.width, "12240");
  assert.equal(section.properties.page.height, "15840");
  assert.equal(section.properties.page.orientation, "portrait");
  assert.equal(section.properties.margins.left, "900");
  assert.equal(section.properties.margins.header, "360");
  assert.equal(section.properties.startType, "continuous");
  assert.equal(section.properties.columns.count, "2");
  assert.equal(section.properties.columns.equalWidth, false);
  assert.equal(section.properties.columns.spacing, "720");
  assert.equal(section.properties.columns.columns[0].width, "4000");
});

test("classifies documents with both section columns and table grids as mixed", async () => {
  const columns = '<w:cols w:num="2"/>';
  const table =
    "<w:tbl><w:tblGrid><w:gridCol w:w=\"1000\"/><w:gridCol w:w=\"2000\"/></w:tblGrid><w:tr><w:tc>" +
    paragraph("Left") +
    "</w:tc><w:tc>" +
    paragraph("Right") +
    "</w:tc></w:tr></w:tbl>";
  const structure = await readCustomTemplateDocumentStructure(
    await createDocx({ body: table + sectionProperties(columns) })
  );

  assert.equal(structure.layout.type, "mixed");
  assert.equal(structure.layout.sectionColumns.length, 1);
  assert.equal(structure.layout.tableColumns.length, 1);
  assert.ok(structure.layout.evidence.length >= 2);
});

test("detects explicit section columns when the column count is omitted", async () => {
  const columns =
    '<w:cols><w:col w:w="4000"/><w:col w:w="5000"/></w:cols>';
  const structure = await readCustomTemplateDocumentStructure(
    await createDocx({ body: paragraph("Text") + sectionProperties(columns) })
  );

  assert.equal(structure.layout.type, "section_columns");
  assert.equal(structure.layout.sectionColumns[0].columns.columns.length, 2);
});

test("retains nested table paragraphs, ordering, locations, and text once", async () => {
  const nestedTable = `<w:tbl><w:tr><w:tc>${paragraph(
    "Nested text"
  )}</w:tc></w:tr></w:tbl>`;
  const bodyTable = `<w:tbl><w:tr><w:tc>${paragraph(
    "Outer text"
  )}${nestedTable}</w:tc><w:tc>${paragraph("Second cell")}</w:tc></w:tr></w:tbl>`;
  const structure = await readCustomTemplateDocumentStructure(
    await createDocx({ body: bodyTable + sectionProperties() })
  );
  const outerCell = structure.elements[0].rows[0].cells[0];
  const nestedParagraph = outerCell.tables[0].rows[0].cells[0].paragraphs[0];

  assert.equal(structure.paragraphCount, 3);
  assert.equal(outerCell.paragraphs.length, 1);
  assert.equal(outerCell.tables.length, 1);
  assert.equal(structure.tableCount, 1);
  assert.match(outerCell.descendantText, /Outer text/);
  assert.match(outerCell.descendantText, /Nested text/);
  assert.equal(nestedParagraph.text, "Nested text");
  assert.equal(nestedParagraph.location.containerType, "table_cell");
  assert.equal(nestedParagraph.location.parentCellPath, outerCell.xmlPath);
  assert.equal(outerCell.tables[0].parentCellPath, outerCell.xmlPath);
  assert.match(
    nestedParagraph.xmlPath,
    /w:tc\[1\]\/w:tbl\[1\]\/w:tr\[1\]\/w:tc\[1\]/
  );
});

test("captures paragraph formatting without supplying unspecified values", async () => {
  const formatted = `<w:p><w:pPr><w:pStyle w:val="ResumeBody"/><w:jc w:val="both"/><w:ind w:left="240" w:firstLine="120" w:hanging="0"/><w:spacing w:before="80" w:after="120" w:line="276" w:lineRule="auto"/><w:keepNext/><w:keepLines w:val="0"/><w:pageBreakBefore w:val="1"/></w:pPr><w:r><w:t>Formatted paragraph</w:t></w:r></w:p>`;
  const structure = await readCustomTemplateDocumentStructure(
    await createDocx({ body: formatted + paragraph("Plain") })
  );

  assert.equal(structure.elements[0].styleId, "ResumeBody");
  assert.deepEqual(structure.elements[0].formatting, {
    alignment: "both",
    indentation: { left: "240", firstLine: "120", hanging: "0" },
    spacing: { before: "80", after: "120", line: "276", lineRule: "auto" },
    keepWithNext: true,
    keepLinesTogether: false,
    pageBreakBefore: true,
  });
  assert.deepEqual(structure.elements[1].formatting, {});
});

test("resolves DrawingML and VML image relationships and photo evidence", async () => {
  const drawingImage = (relationshipId, alt, placement = "inline") => {
    const position =
      placement === "anchored"
        ? `<wp:anchor><wp:extent cx="914400" cy="914400"/><wp:docPr id="1" name="${alt}" descr="${alt}" title="Profile"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${relationshipId}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:anchor>`
        : `<wp:inline><wp:extent cx="914400" cy="914400"/><wp:docPr id="1" name="${alt}" descr="${alt}"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${relationshipId}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline>`;
    return `<w:p><w:r><w:drawing>${position}</w:drawing></w:r></w:p>`;
  };
  const vmlImage =
    '<w:p><w:r><w:pict><v:shape id="decorative" title="Decorative icon" style="width:12pt;height:12pt"><v:imagedata r:id="rIdVml"/></v:shape></w:pict></w:r></w:p>';
  const relationships = [
    documentRelationship(
      "rIdPhoto",
      `${RELATIONSHIPS_NAMESPACE}/image`,
      "media/profile.png"
    ),
    documentRelationship(
      "rIdLogo",
      `${RELATIONSHIPS_NAMESPACE}/image`,
      "media/logo.svg"
    ),
    documentRelationship(
      "rIdVml",
      `${RELATIONSHIPS_NAMESPACE}/image`,
      "media/icon.png"
    ),
  ];
  const photoLayout = `<w:tbl><w:tr><w:tc>${paragraph(
    "Profile Photo"
  )}${drawingImage("rIdPhoto", "Profile Photo")}</w:tc></w:tr></w:tbl>`;
  const structure = await readCustomTemplateDocumentStructure(
    await createDocx({
      body:
        photoLayout +
        drawingImage("rIdLogo", "Decorative logo", "anchored") +
        vmlImage +
        sectionProperties(),
      relationships,
      parts: {
        "word/media/profile.png": "profile",
        "word/media/logo.svg": "logo",
        "word/media/icon.png": "icon",
      },
    })
  );
  const [photo, logo, icon] = structure.images;

  assert.equal(structure.images.length, 3);
  assert.equal(photo.relationshipId, "rIdPhoto");
  assert.equal(photo.resolvedTarget, "word/media/profile.png");
  assert.equal(photo.contentType, "image/png");
  assert.equal(photo.dimensions.width, "914400");
  assert.equal(photo.placement, "inline");
  assert.equal(photo.classification, "possible_profile_photo");
  assert.ok(photo.cellXmlPath);
  assert.ok(photo.paragraphXmlPath);
  assert.equal(logo.placement, "anchored");
  assert.equal(logo.classification, "unknown");
  assert.equal(icon.imageType, "vml");
  assert.equal(icon.dimensions.width, "12pt");
  assert.equal(icon.classification, "unknown");
});

test("reads headers and footers separately, including their images", async () => {
  const bodySection =
    '<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/></w:sectPr>';
  const relationships = [
    documentRelationship(
      "rIdHeader",
      `${RELATIONSHIPS_NAMESPACE}/header`,
      "header1.xml"
    ),
    documentRelationship(
      "rIdFooter",
      `${RELATIONSHIPS_NAMESPACE}/footer`,
      "footer1.xml"
    ),
  ];
  const header = `<w:hdr xmlns:w="${WORD_NAMESPACE}" xmlns:r="${RELATIONSHIPS_NAMESPACE}" ${DRAWING_NAMESPACES}>${paragraph(
    "Header text"
  )}<w:p><w:r><w:drawing><wp:inline><wp:extent cx="100" cy="100"/><wp:docPr id="2" name="Header graphic"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdHeaderImage"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:hdr>`;
  const footer = `<w:ftr xmlns:w="${WORD_NAMESPACE}">${paragraph(
    "Footer text"
  )}</w:ftr>`;
  const headerRelationships = relationshipsXml([
    {
      id: "rIdHeaderImage",
      type: `${RELATIONSHIPS_NAMESPACE}/image`,
      target: "media/header.png",
    },
  ]);
  const structure = await readCustomTemplateDocumentStructure(
    await createDocx({
      body: paragraph("Body text") + bodySection,
      relationships,
      parts: {
        "word/header1.xml": header,
        "word/footer1.xml": footer,
        "word/_rels/header1.xml.rels": headerRelationships,
        "word/media/header.png": "header image",
      },
    })
  );
  const headerPart = structure.headerFooters.find(
    ({ type }) => type === "header"
  );
  const footerPart = structure.headerFooters.find(
    ({ type }) => type === "footer"
  );

  assert.equal(structure.elements.length, 1);
  assert.deepEqual(headerPart.paragraphs.map(({ text }) => text), [
    "Header text",
    "",
  ]);
  assert.equal(headerPart.images[0].resolvedTarget, "word/media/header.png");
  assert.equal(footerPart.paragraphs[0].text, "Footer text");
  assert.equal(headerPart.sectionIndex, 1);
});

test("records missing optional header parts as limitations", async () => {
  const bodySection =
    '<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/></w:sectPr>';
  const structure = await readCustomTemplateDocumentStructure(
    await createDocx({
      body: paragraph("Body text") + bodySection,
      relationships: [
        documentRelationship(
          "rIdHeader",
          `${RELATIONSHIPS_NAMESPACE}/header`,
          "header1.xml"
        ),
      ],
    })
  );

  assert.equal(structure.headerFooters.length, 1);
  assert.equal(structure.headerFooters[0].paragraphs.length, 0);
  assert.ok(
    structure.headerFooters[0].limitations.some((limitation) =>
      limitation.includes("word/header1.xml")
    )
  );
});

test("handles absent formatting and reports unresolved image relationships", async () => {
  const imageWithoutRelationship =
    '<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="Image"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdMissing"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
  const structure = await readCustomTemplateDocumentStructure(
    await createDocx({
      body: paragraph("No formatting") + imageWithoutRelationship,
      relationships: [],
    })
  );

  assert.deepEqual(structure.elements[0].formatting, {});
  assert.equal(structure.images[0].resolvedTarget, null);
  assert.ok(
    structure.limitations.some((limitation) =>
      limitation.includes("rIdMissing")
    )
  );
});

test("does not mistake every table for a multi-column layout", async () => {
  const singleCellTable =
    `<w:tbl><w:tblGrid><w:gridCol w:w="5000"/></w:tblGrid><w:tr><w:tc>${paragraph(
      "Cell"
    )}</w:tc></w:tr></w:tbl>`;
  const structure = await readCustomTemplateDocumentStructure(
    await createDocx({ body: singleCellTable + sectionProperties() })
  );

  assert.equal(structure.tableCount, 1);
  assert.equal(structure.layout.type, "single_column");
});

test("reports invalid XML and a missing document part with clear errors", async () => {
  const invalidXmlZip = new PizZip();
  invalidXmlZip.file("word/document.xml", "<w:document><w:body>");
  const invalidXml = new Blob([
    invalidXmlZip.generate({ type: "nodebuffer" }),
  ]);
  await assert.rejects(
    readCustomTemplateDocumentStructure(invalidXml),
    /Unable to parse word\/document\.xml/
  );

  const missingDocumentZip = new PizZip();
  missingDocumentZip.file("[Content_Types].xml", contentTypesXml());
  const missingDocument = new Blob([
    missingDocumentZip.generate({ type: "nodebuffer" }),
  ]);
  await assert.rejects(
    readCustomTemplateDocumentStructure(missingDocument),
    /missing word\/document\.xml/
  );
});
