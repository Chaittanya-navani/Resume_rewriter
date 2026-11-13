import { DOMParser } from "@xmldom/xmldom";
import PizZip from "pizzip";

const WORD_NAMESPACE =
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

const getChildElements = (node, localName) => {
  const elements = [];
  for (let index = 0; index < node.childNodes.length; index += 1) {
    const child = node.childNodes[index];
    if (
      child.nodeType === 1 &&
      child.namespaceURI === WORD_NAMESPACE &&
      (!localName || child.localName === localName)
    ) {
      elements.push(child);
    }
  }
  return elements;
};

const getElementPath = (element) => {
  const segments = [];
  let current = element;

  while (current?.nodeType === 1) {
    let position = 0;
    for (let sibling = current.previousSibling; sibling; sibling = sibling.previousSibling) {
      if (
        sibling.nodeType === 1 &&
        sibling.namespaceURI === current.namespaceURI &&
        sibling.localName === current.localName
      ) {
        position += 1;
      }
    }
    segments.unshift(`${current.prefix || "w"}:${current.localName}[${position + 1}]`);
    current = current.parentNode;
  }

  return `/${segments.join("/")}`;
};

const getWordAttribute = (element, name) =>
  element.getAttributeNS(WORD_NAMESPACE, name) ||
  element.getAttribute(`w:${name}`) ||
  null;

const getParagraphText = (paragraph) => {
  const parts = [];
  const visit = (node) => {
    if (
      node.nodeType === 1 &&
      node.namespaceURI === WORD_NAMESPACE
    ) {
      if (node.localName === "t") {
        parts.push(node.textContent || "");
        return;
      }
      if (node.localName === "tab") {
        parts.push("\t");
        return;
      }
      if (node.localName === "br" || node.localName === "cr") {
        parts.push("\n");
        return;
      }
    }

    for (let index = 0; index < (node.childNodes?.length || 0); index += 1) {
      visit(node.childNodes[index]);
    }
  };
  visit(paragraph);
  return parts.join("");
};

const parseParagraph = (paragraph, order) => {
  const properties = getChildElements(paragraph, "pPr")[0];
  const style = properties && getChildElements(properties, "pStyle")[0];
  const paragraphId =
    paragraph.getAttributeNS(
      "http://schemas.microsoft.com/office/word/2010/wordml",
      "paraId"
    ) ||
    paragraph.getAttribute("w14:paraId") ||
    null;

  return {
    order,
    xmlPath: getElementPath(paragraph),
    paragraphId,
    styleId: style ? getWordAttribute(style, "val") : null,
    text: getParagraphText(paragraph),
  };
};

const parseTable = (table, order, nextParagraphOrder) => {
  const rows = getChildElements(table, "tr").map((row, rowIndex) => ({
    order: rowIndex + 1,
    xmlPath: getElementPath(row),
    cells: getChildElements(row, "tc").map((cell, cellIndex) => {
      const paragraphs = getChildElements(cell, "p").map((paragraph) =>
        parseParagraph(paragraph, nextParagraphOrder())
      );
      const nestedTables = getChildElements(cell, "tbl").map((nestedTable) =>
        parseTable(nestedTable, 1, nextParagraphOrder)
      );

      return {
        order: cellIndex + 1,
        xmlPath: getElementPath(cell),
        text: paragraphs.map(({ text }) => text).join("\n"),
        paragraphs,
        tables: nestedTables,
      };
    }),
  }));

  return {
    order,
    xmlPath: getElementPath(table),
    rows,
  };
};

export const readCustomTemplateDocumentStructure = async (file) => {
  const buffer = Buffer.from(await file.arrayBuffer());
  const zip = new PizZip(buffer);
  const documentFile = zip.file("word/document.xml");
  if (!documentFile) {
    throw new Error("Custom DOCX is missing word/document.xml");
  }

  const parseErrors = [];
  const parser = new DOMParser({
    errorHandler: {
      warning: (message) => parseErrors.push(message),
      error: (message) => parseErrors.push(message),
      fatalError: (message) => parseErrors.push(message),
    },
  });
  const document = parser.parseFromString(
    documentFile.asText(),
    "application/xml"
  );
  if (parseErrors.length) {
    throw new Error(`Unable to parse custom DOCX XML: ${parseErrors[0]}`);
  }

  const body = getChildElements(document.documentElement, "body")[0];
  if (!body) {
    throw new Error("Custom DOCX is missing the document body");
  }

  let paragraphOrder = 0;
  const nextParagraphOrder = () => {
    paragraphOrder += 1;
    return paragraphOrder;
  };
  const blocks = getChildElements(body);
  const contentBlocks = blocks.filter(
    (block) => block.localName === "p" || block.localName === "tbl"
  );
  const sections = [{ index: 1, startElementOrder: 1 }];
  let sectionIndex = 1;

  const elements = contentBlocks.map((element, index) => {
    const order = index + 1;
    const parsed =
      element.localName === "p"
        ? {
            type: "paragraph",
            ...parseParagraph(element, nextParagraphOrder()),
          }
        : {
            type: "table",
            ...parseTable(element, order, nextParagraphOrder),
          };
    parsed.order = order;
    parsed.sectionIndex = sectionIndex;

    const paragraphProperties =
      element.localName === "p" && getChildElements(element, "pPr")[0];
    const paragraphSectionProperties =
      paragraphProperties && getChildElements(paragraphProperties, "sectPr")[0];
    if (paragraphSectionProperties) {
      sections[sectionIndex - 1].endElementOrder = order;
      sections[sectionIndex - 1].sectionPropertiesPath =
        getElementPath(paragraphSectionProperties);
      if (order < contentBlocks.length) {
        sectionIndex += 1;
        sections.push({ index: sectionIndex, startElementOrder: order + 1 });
      }
    }

    return parsed;
  });

  const bodySectionProperties = blocks.find(
    (block) => block.localName === "sectPr"
  );
  if (bodySectionProperties) {
    sections[sectionIndex - 1].endElementOrder = contentBlocks.length;
    sections[sectionIndex - 1].sectionPropertiesPath =
      getElementPath(bodySectionProperties);
  }

  return {
    sourcePart: "word/document.xml",
    sections,
    elements,
    paragraphCount: paragraphOrder,
    tableCount: elements.filter(({ type }) => type === "table").length,
  };
};
