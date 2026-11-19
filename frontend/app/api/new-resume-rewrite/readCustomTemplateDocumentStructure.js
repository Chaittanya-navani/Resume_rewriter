import { DOMParser } from "@xmldom/xmldom";
import PizZip from "pizzip";
import path from "node:path";

const WORD_NAMESPACE =
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WORD_2010_NAMESPACE =
  "http://schemas.microsoft.com/office/word/2010/wordml";
const OFFICE_RELATIONSHIPS_NAMESPACE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const OFFICE_NAMESPACE = "urn:schemas-microsoft-com:office:office";
const PACKAGE_RELATIONSHIPS_NAMESPACE =
  "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES_NAMESPACE =
  "http://schemas.openxmlformats.org/package/2006/content-types";
const WORD_DRAWING_NAMESPACE =
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const DRAWINGML_NAMESPACE =
  "http://schemas.openxmlformats.org/drawingml/2006/main";
const VML_NAMESPACE = "urn:schemas-microsoft-com:vml";

const getChildElements = (node, namespaceURI, localName) => {
  const elements = [];
  for (let index = 0; index < (node?.childNodes?.length || 0); index += 1) {
    const child = node.childNodes[index];
    if (
      child.nodeType === 1 &&
      (!namespaceURI || child.namespaceURI === namespaceURI) &&
      (!localName || child.localName === localName)
    ) {
      elements.push(child);
    }
  }
  return elements;
};

const getWordChildren = (node, localName) =>
  getChildElements(node, WORD_NAMESPACE, localName);

const getDescendants = (node, namespaceURI, localName) => {
  const matches = [];
  const visit = (current) => {
    if (
      current?.nodeType === 1 &&
      (!namespaceURI || current.namespaceURI === namespaceURI) &&
      (!localName || current.localName === localName)
    ) {
      matches.push(current);
    }
    for (let index = 0; index < (current?.childNodes?.length || 0); index += 1) {
      visit(current.childNodes[index]);
    }
  };
  visit(node);
  return matches;
};

const getElementPath = (element) => {
  const segments = [];
  let current = element;

  while (current?.nodeType === 1) {
    let position = 0;
    for (
      let sibling = current.previousSibling;
      sibling;
      sibling = sibling.previousSibling
    ) {
      if (
        sibling.nodeType === 1 &&
        sibling.namespaceURI === current.namespaceURI &&
        sibling.localName === current.localName
      ) {
        position += 1;
      }
    }
    segments.unshift(
      `${current.prefix || "w"}:${current.localName}[${position + 1}]`
    );
    current = current.parentNode;
  }

  return `/${segments.join("/")}`;
};

const getAttribute = (element, namespaceURI, name, prefix) =>
  element?.getAttributeNS(namespaceURI, name) ||
  (prefix ? element?.getAttribute(`${prefix}:${name}`) : null) ||
  null;

const getWordAttribute = (element, name) =>
  getAttribute(element, WORD_NAMESPACE, name, "w");

const getUnqualifiedAttribute = (element, name) =>
  element?.getAttribute(name) || null;

const getParagraphText = (paragraph) => {
  const parts = [];
  const visit = (node) => {
    if (node.nodeType === 1 && node.namespaceURI === WORD_NAMESPACE) {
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

const getPropertyValue = (element) => {
  if (!element) return null;
  return getWordAttribute(element, "val");
};

const getOnOffValue = (element) => {
  if (!element) return undefined;
  const value = getWordAttribute(element, "val");
  if (value === null || value === "1" || value === "true" || value === "on") {
    return true;
  }
  if (value === "0" || value === "false" || value === "off") return false;
  return value;
};

const getElementAttributes = (element) => {
  const attributes = {};
  for (let index = 0; index < (element?.attributes?.length || 0); index += 1) {
    const attribute = element.attributes[index];
    attributes[attribute.localName || attribute.name] = attribute.value;
  }
  return attributes;
};

const parseParagraphFormatting = (paragraphProperties) => {
  if (!paragraphProperties) return {};

  const formatting = {};
  const alignment = getWordChildren(paragraphProperties, "jc")[0];
  if (alignment) formatting.alignment = getPropertyValue(alignment);

  const indentation = getWordChildren(paragraphProperties, "ind")[0];
  if (indentation) {
    const values = {};
    for (const name of ["left", "right", "start", "end", "firstLine", "hanging"]) {
      const value = getWordAttribute(indentation, name);
      if (value !== null) values[name] = value;
    }
    if (Object.keys(values).length) formatting.indentation = values;
  }

  const spacing = getWordChildren(paragraphProperties, "spacing")[0];
  if (spacing) {
    const values = {};
    for (const name of ["before", "after", "line", "lineRule", "beforeLines", "afterLines"]) {
      const value = getWordAttribute(spacing, name);
      if (value !== null) values[name] = value;
    }
    if (Object.keys(values).length) formatting.spacing = values;
  }

  for (const [elementName, outputName] of [
    ["keepNext", "keepWithNext"],
    ["keepLines", "keepLinesTogether"],
    ["pageBreakBefore", "pageBreakBefore"],
  ]) {
    const element = getWordChildren(paragraphProperties, elementName)[0];
    if (element) formatting[outputName] = getOnOffValue(element);
  }

  return formatting;
};

const parseParagraph = (paragraph, order, location) => {
  const properties = getWordChildren(paragraph, "pPr")[0];
  const style = properties && getWordChildren(properties, "pStyle")[0];
  const paragraphId =
    getAttribute(
      paragraph,
      WORD_2010_NAMESPACE,
      "paraId",
      "w14"
    ) ||
    paragraph.getAttribute("w14:paraId") ||
    null;

  return {
    order,
    xmlPath: getElementPath(paragraph),
    paragraphId,
    styleId: style ? getWordAttribute(style, "val") : null,
    text: getParagraphText(paragraph),
    formatting: parseParagraphFormatting(properties),
    location: { ...location },
  };
};

const parseBorderSet = (properties, propertyName) => {
  const borderSet = getWordChildren(properties, propertyName)[0];
  if (!borderSet) return undefined;
  const borders = {};
  for (const border of getWordChildren(borderSet)) {
    borders[border.localName] = getElementAttributes(border);
  }
  return borders;
};

const parseTableWidth = (element) => {
  if (!element) return undefined;
  const width = getWordAttribute(element, "w");
  const type = getWordAttribute(element, "type");
  const result = {};
  if (width !== null) result.value = width;
  if (type !== null) result.type = type;
  return result;
};

const parseTableProperties = (table) => {
  const tableProperties = getWordChildren(table, "tblPr")[0];
  const grid = getWordChildren(table, "tblGrid")[0];
  const result = {};

  if (tableProperties) {
    const width = parseTableWidth(getWordChildren(tableProperties, "tblW")[0]);
    if (width) result.width = width;

    const layout = getWordChildren(tableProperties, "tblLayout")[0];
    if (layout) result.layout = getWordAttribute(layout, "type");

    const indentation = parseTableWidth(
      getWordChildren(tableProperties, "tblInd")[0]
    );
    if (indentation) result.indentation = indentation;

    const alignment = getWordChildren(tableProperties, "jc")[0];
    if (alignment) result.alignment = getPropertyValue(alignment);

    const borders = parseBorderSet(tableProperties, "tblBorders");
    if (borders) result.borders = borders;
    const margins = parseCellMargins(tableProperties, "tblCellMar");
    if (margins) result.cellMargins = margins;
  }

  if (grid) {
    result.gridColumns = getWordChildren(grid, "gridCol").map((column) => {
      const width = getWordAttribute(column, "w");
      return width === null ? {} : { width };
    });
  }

  return result;
};

const parseCellMargins = (properties, propertyName) => {
  const marginsElement = getWordChildren(properties, propertyName)[0];
  if (!marginsElement) return undefined;
  const margins = {};
  for (const margin of getWordChildren(marginsElement)) {
    const value = getWordAttribute(margin, "w");
    const type = getWordAttribute(margin, "type");
    if (value !== null || type !== null) {
      margins[margin.localName] = {
        ...(value === null ? {} : { value }),
        ...(type === null ? {} : { type }),
      };
    }
  }
  return margins;
};

const parseCellProperties = (cell) => {
  const properties = getWordChildren(cell, "tcPr")[0];
  if (!properties) return {};
  const result = {};
  const width = parseTableWidth(getWordChildren(properties, "tcW")[0]);
  if (width) result.width = width;

  const gridSpan = getWordChildren(properties, "gridSpan")[0];
  if (gridSpan) result.gridSpan = getWordAttribute(gridSpan, "val");

  const verticalMerge = getWordChildren(properties, "vMerge")[0];
  if (verticalMerge) {
    result.verticalMerge = {
      value: getWordAttribute(verticalMerge, "val"),
    };
  }

  const margins = parseCellMargins(properties, "tcMar");
  if (margins) result.margins = margins;
  const borders = parseBorderSet(properties, "tcBorders");
  if (borders) result.borders = borders;

  const verticalAlignment = getWordChildren(properties, "vAlign")[0];
  if (verticalAlignment) {
    result.verticalAlignment = getPropertyValue(verticalAlignment);
  }
  return result;
};

const parseRowProperties = (row) => {
  const properties = getWordChildren(row, "trPr")[0];
  if (!properties) return {};
  const result = {};

  for (const [elementName, outputName] of [
    ["cantSplit", "cantSplit"],
    ["tblHeader", "repeatingHeader"],
  ]) {
    const element = getWordChildren(properties, elementName)[0];
    if (element) result[outputName] = getOnOffValue(element);
  }

  const height = getWordChildren(properties, "trHeight")[0];
  if (height) {
    result.height = {
      ...(getWordAttribute(height, "val") === null
        ? {}
        : { value: getWordAttribute(height, "val") }),
      ...(getWordAttribute(height, "hRule") === null
        ? {}
        : { rule: getWordAttribute(height, "hRule") }),
    };
  }

  for (const name of ["gridBefore", "gridAfter"]) {
    const element = getWordChildren(properties, name)[0];
    if (element) result[name] = getWordAttribute(element, "val");
  }
  return result;
};

const getAncestor = (node, namespaceURI, localName) => {
  let current = node?.parentNode;
  while (current?.nodeType === 1) {
    if (
      current.localName === localName &&
      (!namespaceURI || current.namespaceURI === namespaceURI)
    ) {
      return current;
    }
    current = current.parentNode;
  }
  return null;
};

const parseTable = (table, order, paragraphOrder, parentLocation = {}) => {
  const tablePath = getElementPath(table);
  const rows = getWordChildren(table, "tr").map((row, rowIndex) => {
    const rowPath = getElementPath(row);
    const cells = getWordChildren(row, "tc").map((cell, cellIndex) => {
      const cellPath = getElementPath(cell);
      const location = {
        containerType: "table_cell",
        tablePath,
        rowPath,
        cellPath,
        ...(parentLocation.tablePath
          ? {
              parentTablePath: parentLocation.tablePath,
              parentCellPath: parentLocation.cellPath,
            }
          : {}),
      };
      const children = parseContentChildren(cell, paragraphOrder, location);
      const paragraphs = children
        .filter((child) => child.type === "paragraph")
        .map(({ type, ...paragraph }) => paragraph);
      const nestedTables = children
        .filter((child) => child.type === "table")
        .map(({ type, ...nestedTable }) => nestedTable);

      return {
        order: cellIndex + 1,
        xmlPath: cellPath,
        text: paragraphs.map(({ text }) => text).join("\n"),
        paragraphs,
        tables: nestedTables,
        properties: parseCellProperties(cell),
        children,
        descendantText: getDescendantText(children),
      };
    });

    return {
      order: rowIndex + 1,
      xmlPath: rowPath,
      properties: parseRowProperties(row),
      cells,
    };
  });

  return {
    order,
    xmlPath: tablePath,
    ...(parentLocation.cellPath
      ? {
          parentTablePath: parentLocation.tablePath,
          parentRowPath: parentLocation.rowPath,
          parentCellPath: parentLocation.cellPath,
        }
      : {}),
    properties: parseTableProperties(table),
    rows,
  };
};

const getDescendantText = (children) =>
  children
    .map((child) => {
      if (child.type === "paragraph") return child.text || "";
      if (child.type === "table") {
        return child.rows
          .flatMap((row) => row.cells.map((cell) => cell.descendantText || ""))
          .join(" ");
      }
      return getDescendantText(child.children || []);
    })
    .filter(Boolean)
    .join(" ");

const parseContentChildren = (container, paragraphOrder, location) => {
  const children = [];
  for (let index = 0; index < (container?.childNodes?.length || 0); index += 1) {
    const child = container.childNodes[index];
    if (child.nodeType !== 1) continue;

    if (
      child.namespaceURI === WORD_NAMESPACE &&
      child.localName === "p"
    ) {
      paragraphOrder.value += 1;
      children.push({
        type: "paragraph",
        ...parseParagraph(child, paragraphOrder.value, location),
      });
    } else if (
      child.namespaceURI === WORD_NAMESPACE &&
      child.localName === "tbl"
    ) {
      children.push({
        type: "table",
        ...parseTable(child, 1, paragraphOrder, location),
      });
    } else if (
      child.namespaceURI === WORD_NAMESPACE &&
      child.localName === "sectPr"
    ) {
      children.push({
        type: "sectionProperties",
        xmlPath: getElementPath(child),
      });
    } else {
      children.push({
        type: "container",
        elementName: child.localName,
        namespaceURI: child.namespaceURI || null,
        xmlPath: getElementPath(child),
        ...(child.childNodes?.length
          ? { children: parseContentChildren(child, paragraphOrder, location) }
          : { text: child.textContent || "" }),
      });
    }
  }
  return children;
};

const parseSectionProperties = (sectionProperties) => {
  const result = {};
  const pageSize = getWordChildren(sectionProperties, "pgSz")[0];
  if (pageSize) {
    const page = {};
    for (const [attributeName, propertyName] of [
      ["w", "width"],
      ["h", "height"],
      ["orient", "orientation"],
      ["code", "paperCode"],
    ]) {
      const value = getWordAttribute(pageSize, attributeName);
      if (value !== null) page[propertyName] = value;
    }
    result.page = page;
  }

  const pageMargins = getWordChildren(sectionProperties, "pgMar")[0];
  if (pageMargins) {
    const margins = {};
    for (const name of [
      "top",
      "bottom",
      "left",
      "right",
      "header",
      "footer",
      "gutter",
    ]) {
      const value = getWordAttribute(pageMargins, name);
      if (value !== null) margins[name] = value;
    }
    result.margins = margins;
  }

  const columns = getWordChildren(sectionProperties, "cols")[0];
  if (columns) {
    const columnProperties = {};
    for (const [attributeName, propertyName] of [
      ["num", "count"],
      ["equalWidth", "equalWidth"],
      ["space", "spacing"],
      ["sep", "separator"],
    ]) {
      const value = getWordAttribute(columns, attributeName);
      if (value !== null) {
        if (attributeName === "equalWidth" || attributeName === "sep") {
          columnProperties[propertyName] =
            value === "1" || value === "true"
              ? true
              : value === "0" || value === "false"
                ? false
                : value;
        } else {
          columnProperties[propertyName] = value;
        }
      }
    }
    columnProperties.columns = getWordChildren(columns, "col").map((column) => {
      const values = {};
      for (const name of ["w", "space"]) {
        const value = getWordAttribute(column, name);
        if (value !== null) values[name === "w" ? "width" : "spacing"] = value;
      }
      return values;
    });
    result.columns = columnProperties;
  }

  const startType = getWordChildren(sectionProperties, "type")[0];
  if (startType) result.startType = getWordAttribute(startType, "val");

  result.headerFooterReferences = getWordChildren(sectionProperties)
    .filter(
      (child) =>
        child.localName === "headerReference" ||
        child.localName === "footerReference"
    )
    .map((reference) => ({
      type: reference.localName === "headerReference" ? "header" : "footer",
      referenceType: getWordAttribute(reference, "type"),
      relationshipId:
        getAttribute(reference, OFFICE_RELATIONSHIPS_NAMESPACE, "id", "r") ||
        reference.getAttribute("r:id") ||
        null,
    }));

  return result;
};

const parseXml = (xmlText, partName, limitations, required = false) => {
  const parseErrors = [];
  const parser = new DOMParser({
    errorHandler: {
      warning: (message) => parseErrors.push(message),
      error: (message) => parseErrors.push(message),
      fatalError: (message) => parseErrors.push(message),
    },
  });
  let document;
  try {
    document = parser.parseFromString(xmlText, "application/xml");
  } catch (error) {
    parseErrors.push(error.message);
  }
  if (parseErrors.length || !document?.documentElement) {
    const message = parseErrors[0] || "XML document has no root element";
    if (required) throw new Error(`Unable to parse ${partName}: ${message}`);
    limitations.push(`Unable to parse optional part ${partName}: ${message}`);
    return null;
  }
  return document;
};

const getRelationshipsPartName = (sourcePart) => {
  const directory = path.posix.dirname(sourcePart);
  const fileName = path.posix.basename(sourcePart);
  return path.posix.join(directory, "_rels", `${fileName}.rels`);
};

const resolveRelationshipTarget = (sourcePart, target, targetMode) => {
  if (!target) return null;
  if (targetMode?.toLowerCase() === "external") return target;
  let decodedTarget = target;
  try {
    decodedTarget = decodeURIComponent(target);
  } catch {
    // Keep the package target unchanged when it contains malformed escapes.
  }
  const resolved = decodedTarget.startsWith("/")
    ? path.posix.normalize(decodedTarget.slice(1))
    : path.posix.normalize(
        path.posix.join(path.posix.dirname(sourcePart), decodedTarget)
      );
  if (
    resolved === ".." ||
    resolved.startsWith("../") ||
    path.posix.isAbsolute(resolved)
  ) {
    return null;
  }
  return resolved;
};

const readRelationships = (zip, sourcePart, limitations) => {
  const relationshipPart = getRelationshipsPartName(sourcePart);
  const file = zip.file(relationshipPart);
  if (!file) return new Map();
  const document = parseXml(
    file.asText(),
    relationshipPart,
    limitations,
    false
  );
  if (!document) return new Map();

  const relationships = new Map();
  for (const relationship of getChildElements(
    document.documentElement,
    PACKAGE_RELATIONSHIPS_NAMESPACE,
    "Relationship"
  )) {
    const id = getUnqualifiedAttribute(relationship, "Id");
    if (!id) continue;
    const target = getUnqualifiedAttribute(relationship, "Target");
    const targetMode = getUnqualifiedAttribute(relationship, "TargetMode");
    relationships.set(id, {
      id,
      type: getUnqualifiedAttribute(relationship, "Type"),
      target,
      targetMode,
      resolvedTarget: resolveRelationshipTarget(
        sourcePart,
        target,
        targetMode
      ),
    });
  }
  return relationships;
};

const readContentTypes = (zip, limitations) => {
  const file = zip.file("[Content_Types].xml");
  if (!file) {
    limitations.push("Missing optional part [Content_Types].xml");
    return { defaults: new Map(), overrides: new Map() };
  }
  const document = parseXml(
    file.asText(),
    "[Content_Types].xml",
    limitations,
    false
  );
  if (!document) return { defaults: new Map(), overrides: new Map() };

  const defaults = new Map();
  const overrides = new Map();
  for (const element of getChildElements(
    document.documentElement,
    CONTENT_TYPES_NAMESPACE
  )) {
    if (element.localName === "Default") {
      const extension = getUnqualifiedAttribute(element, "Extension");
      const contentType = getUnqualifiedAttribute(element, "ContentType");
      if (extension && contentType) {
        defaults.set(extension.toLowerCase(), contentType);
      }
    } else if (element.localName === "Override") {
      const partName = getUnqualifiedAttribute(element, "PartName");
      const contentType = getUnqualifiedAttribute(element, "ContentType");
      if (partName && contentType) {
        overrides.set(path.posix.normalize(partName.replace(/^\/+/, "")), contentType);
      }
    }
  }
  return { defaults, overrides };
};

const getContentType = (target, contentTypes) => {
  if (!target || target.startsWith("http:") || target.startsWith("https:")) {
    return null;
  }
  const normalizedTarget = path.posix.normalize(target);
  const override = contentTypes.overrides.get(normalizedTarget);
  if (override) return override;
  const extension = path.posix.extname(normalizedTarget).slice(1).toLowerCase();
  return contentTypes.defaults.get(extension) || null;
};

const getParagraphNeighbors = (paragraph) => {
  const nearby = [];
  for (const sibling of [
    paragraph.previousSibling,
    paragraph,
    paragraph.nextSibling,
  ]) {
    if (
      sibling?.nodeType === 1 &&
      sibling.namespaceURI === WORD_NAMESPACE &&
      sibling.localName === "p"
    ) {
      const text = getParagraphText(sibling).trim();
      if (text) nearby.push(text);
    }
  }
  return nearby;
};

const normalizeForClassification = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const classifyPhotoCandidate = (altText, title, nearbyParagraphText) => {
  const clues = [altText, title, ...nearbyParagraphText].filter(Boolean);
  const normalizedClues = clues.map(normalizeForClassification);
  const photoCue =
    /\b(photo|photograph|profile picture|passport size|headshot|portrait)\b/;
  const decorativeCue = /\b(logo|icon|decorative|background|watermark)\b/;
  const photoEvidence = normalizedClues.filter((text) => photoCue.test(text));
  const decorativeEvidence = normalizedClues.filter((text) =>
    decorativeCue.test(text)
  );

  if (photoEvidence.length && !decorativeEvidence.length) {
    return {
      classification: "possible_profile_photo",
      evidence: photoEvidence,
    };
  }
  return {
    classification: "unknown",
    evidence: decorativeEvidence,
  };
};

const getVmlDimensions = (imageReference) => {
  const shape = getAncestor(imageReference, VML_NAMESPACE, "shape");
  const style = shape?.getAttribute("style") || "";
  const readDimension = (name) =>
    style.match(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, "i"))?.[1]
      ?.trim() || null;
  const width = readDimension("width");
  const height = readDimension("height");
  if (!width && !height) return undefined;
  return { width, height, source: "vml-style" };
};

const getImageDimensions = (imageReference, imageType) => {
  if (imageType === "vml") return getVmlDimensions(imageReference);
  const drawing = getAncestor(
    imageReference,
    WORD_NAMESPACE,
    "drawing"
  );
  const extent = getDescendants(drawing, WORD_DRAWING_NAMESPACE, "extent")[0];
  if (!extent) return undefined;
  const width = getUnqualifiedAttribute(extent, "cx");
  const height = getUnqualifiedAttribute(extent, "cy");
  if (width === null && height === null) return undefined;
  return {
    ...(width === null ? {} : { width }),
    ...(height === null ? {} : { height }),
    unit: "EMU",
  };
};

const getImageDescription = (imageReference, imageType) => {
  if (imageType === "drawingml") {
    const drawingProperties = getDescendants(
      getAncestor(imageReference, WORD_NAMESPACE, "drawing"),
      WORD_DRAWING_NAMESPACE,
      "docPr"
    )[0];
    return {
      altText:
        getUnqualifiedAttribute(drawingProperties, "descr") ||
        getUnqualifiedAttribute(drawingProperties, "name") ||
        null,
      title: getUnqualifiedAttribute(drawingProperties, "title"),
    };
  }

  const shape = getAncestor(imageReference, VML_NAMESPACE, "shape");
  return {
    altText:
      getUnqualifiedAttribute(imageReference, "alt") ||
      getUnqualifiedAttribute(shape, "alt") ||
      null,
    title:
      getUnqualifiedAttribute(imageReference, "title") ||
      getUnqualifiedAttribute(shape, "title"),
  };
};

const parseImages = (
  document,
  sourcePart,
  relationships,
  contentTypes,
  limitations
) => {
  const imageReferences = [
    ...getDescendants(document, DRAWINGML_NAMESPACE, "blip").map((element) => ({
      element,
      imageType: "drawingml",
      relationshipId:
        getAttribute(
          element,
          OFFICE_RELATIONSHIPS_NAMESPACE,
          "embed",
          "r"
        ) ||
        getAttribute(element, OFFICE_RELATIONSHIPS_NAMESPACE, "link", "r"),
    })),
    ...getDescendants(document, VML_NAMESPACE, "imagedata").map((element) => ({
      element,
      imageType: "vml",
      relationshipId:
        getAttribute(element, OFFICE_RELATIONSHIPS_NAMESPACE, "id", "r") ||
        getAttribute(element, OFFICE_NAMESPACE, "relid", "o") ||
        getAttribute(element, OFFICE_RELATIONSHIPS_NAMESPACE, "relid", "o"),
    })),
  ];

  return imageReferences.map(({ element, imageType, relationshipId }) => {
    const relationship = relationshipId
      ? relationships.get(relationshipId)
      : null;
    if (relationshipId && !relationship) {
      limitations.push(
        `Missing relationship ${relationshipId} in ${sourcePart}`
      );
    }
    const paragraph = getAncestor(element, WORD_NAMESPACE, "p");
    const table = paragraph && getAncestor(paragraph, WORD_NAMESPACE, "tbl");
    const row = paragraph && getAncestor(paragraph, WORD_NAMESPACE, "tr");
    const cell = paragraph && getAncestor(paragraph, WORD_NAMESPACE, "tc");
    const description = getImageDescription(element, imageType);
    const nearbyParagraphText = paragraph
      ? getParagraphNeighbors(paragraph)
      : [];
    const photoClassification = classifyPhotoCandidate(
      description.altText,
      description.title,
      nearbyParagraphText
    );

    return {
      relationshipId: relationshipId || null,
      resolvedTarget: relationship?.resolvedTarget || null,
      contentType: getContentType(
        relationship?.resolvedTarget,
        contentTypes
      ),
      imageType,
      dimensions: getImageDimensions(element, imageType),
      placement:
        imageType === "vml"
          ? "vml"
          : getAncestor(element, WORD_DRAWING_NAMESPACE, "anchor")
            ? "anchored"
            : "inline",
      altText: description.altText,
      title: description.title,
      paragraphXmlPath: paragraph ? getElementPath(paragraph) : null,
      tableXmlPath: table ? getElementPath(table) : null,
      rowXmlPath: row ? getElementPath(row) : null,
      cellXmlPath: cell ? getElementPath(cell) : null,
      nearbyParagraphText,
      classification: photoClassification.classification,
      classificationEvidence: photoClassification.evidence,
    };
  });
};

const getAllParagraphs = (children) =>
  children.flatMap((child) => {
    if (child.type === "paragraph") return [child];
    if (child.type === "table") {
      return child.rows.flatMap((row) =>
        row.cells.flatMap((cell) => getAllParagraphs(cell.children || []))
      );
    }
    return getAllParagraphs(child.children || []);
  });

const getAllTables = (children) =>
  children.flatMap((child) => {
    if (child.type === "table") {
      return [child, ...getAllTablesFromTable(child)];
    }
    return getAllTables(child.children || []);
  });

const getAllTablesFromTable = (table) =>
  table.rows.flatMap((row) =>
    row.cells.flatMap((cell) => getAllTables(cell.children || []))
  );

const getSectionColumnCount = (sectionProperties) => {
  const count = sectionProperties?.columns?.count;
  if (count === undefined) {
    return sectionProperties?.columns?.columns?.length || 0;
  }
  const parsedCount = Number.parseInt(count, 10);
  return Number.isNaN(parsedCount)
    ? sectionProperties?.columns?.columns?.length || 0
    : parsedCount;
};

const classifyLayout = (bodyTree, sections, allSectionProperties) => {
  const sectionColumns = allSectionProperties
    .filter(({ properties }) => getSectionColumnCount(properties) > 1)
    .map(({ xmlPath, sectionIndex, properties }) => ({
      xmlPath,
      sectionIndex,
      columns: properties.columns,
    }));
  const tables = getAllTables(bodyTree.children || []);
  const tableEvidence = tables
    .map((table) => {
      const gridColumnCount = table.properties.gridColumns?.length || 0;
      const maxCellCount = Math.max(
        0,
        ...table.rows.map((row) => row.cells.length)
      );
      const hasMultipleColumns =
        gridColumnCount >= 2 || maxCellCount >= 2;
      return hasMultipleColumns
        ? {
            xmlPath: table.xmlPath,
            gridColumnCount,
            maxCellCount,
            layoutMode: table.properties.layout || null,
          }
        : null;
    })
    .filter(Boolean);

  let type = "unknown";
  if (sectionColumns.length && tableEvidence.length) {
    type = "mixed";
  } else if (sectionColumns.length) {
    type = "section_columns";
  } else if (tableEvidence.length) {
    type = "table_based";
  } else if (getAllParagraphs(bodyTree.children || []).length) {
    type = "single_column";
  }

  const evidence = [
    ...sectionColumns.map((section) => ({
      type: "section_columns",
      ...section,
    })),
    ...tableEvidence.map((table) => ({ type: "table_grid", ...table })),
    ...(type === "single_column"
      ? [{ type: "single_flow", reason: "No multi-column section or table grid detected" }]
      : []),
  ];

  return {
    type,
    evidence,
    sectionColumns,
    tableColumns: tableEvidence,
    sectionCount: sections.length,
  };
};

const getSectionIndexForPath = (sections, xmlPath) =>
  sections.find(
    ({ sectionPropertiesPath }) => sectionPropertiesPath === xmlPath
  )?.index ?? null;

const readHeaderFooterParts = (
  zip,
  documentRelationships,
  sectionProperties,
  contentTypes,
  limitations
) => {
  const parts = [];
  for (const section of sectionProperties) {
    for (const reference of section.properties.headerFooterReferences || []) {
      const relationship = documentRelationships.get(reference.relationshipId);
      const limitationStart = limitations.length;
      if (!relationship?.resolvedTarget) {
        limitations.push(
          `Unable to resolve ${reference.type} relationship ${reference.relationshipId || "(missing)"} in word/document.xml`
        );
        parts.push({
          sectionIndex: section.sectionIndex,
          type: reference.type,
          referenceType: reference.referenceType,
          relationshipId: reference.relationshipId,
          sourcePart: relationship?.resolvedTarget || null,
          paragraphs: [],
          images: [],
          limitations: limitations.slice(limitationStart),
        });
        continue;
      }

      const partName = relationship.resolvedTarget;
      const file = zip.file(partName);
      if (!file) {
        limitations.push(`Missing optional part ${partName}`);
        parts.push({
          sectionIndex: section.sectionIndex,
          type: reference.type,
          referenceType: reference.referenceType,
          relationshipId: reference.relationshipId,
          sourcePart: partName,
          paragraphs: [],
          images: [],
          limitations: limitations.slice(limitationStart),
        });
        continue;
      }

      const headerDocument = parseXml(
        file.asText(),
        partName,
        limitations,
        false
      );
      if (!headerDocument) {
        parts.push({
          sectionIndex: section.sectionIndex,
          type: reference.type,
          referenceType: reference.referenceType,
          relationshipId: reference.relationshipId,
          sourcePart: partName,
          paragraphs: [],
          images: [],
          limitations: limitations.slice(limitationStart),
        });
        continue;
      }

      const paragraphOrder = { value: 0 };
      const context = {
        containerType: reference.type,
        sectionIndex: section.sectionIndex,
        sourcePart: partName,
      };
      const children = parseContentChildren(
        headerDocument.documentElement,
        paragraphOrder,
        context
      );
      const relationships = readRelationships(zip, partName, limitations);
      const images = parseImages(
        headerDocument,
        partName,
        relationships,
        contentTypes,
        limitations
      );
      parts.push({
        sectionIndex: section.sectionIndex,
        type: reference.type,
        referenceType: reference.referenceType,
        relationshipId: reference.relationshipId,
        sourcePart: partName,
        contentType: getContentType(partName, contentTypes),
        paragraphs: getAllParagraphs(children),
        elements: children.filter(
          ({ type: elementType }) =>
            elementType === "paragraph" || elementType === "table"
        ),
        images,
        limitations: limitations.slice(limitationStart),
      });
    }
  }

  return parts;
};

export const readCustomTemplateDocumentStructure = async (file) => {
  const buffer = Buffer.from(await file.arrayBuffer());
  let zip;
  try {
    zip = new PizZip(buffer);
  } catch (error) {
    throw new Error(`Unable to open custom DOCX archive: ${error.message}`);
  }

  const documentFile = zip.file("word/document.xml");
  if (!documentFile) {
    throw new Error("Custom DOCX is missing word/document.xml");
  }

  const limitations = [];
  const document = parseXml(
    documentFile.asText(),
    "word/document.xml",
    limitations,
    true
  );
  const body = getWordChildren(document.documentElement, "body")[0];
  if (!body) {
    throw new Error("Custom DOCX is missing the document body");
  }

  const paragraphOrder = { value: 0 };
  const bodyTree = {
    type: "body",
    xmlPath: getElementPath(body),
    children: parseContentChildren(body, paragraphOrder, {
      containerType: "body",
    }),
  };
  const elements = bodyTree.children.filter(
    ({ type }) => type === "paragraph" || type === "table"
  );
  const sections = [{ index: 1, startElementOrder: 1 }];
  const sectionIndexByPath = new Map();
  let sectionIndex = 1;

  elements.forEach((element, index) => {
    const order = index + 1;
    element.order = order;
    element.sectionIndex = sectionIndex;

    const sourceNode = getDescendants(body, WORD_NAMESPACE, "p").find(
      (paragraph) => getElementPath(paragraph) === element.xmlPath
    );
    const paragraphProperties =
      sourceNode && getWordChildren(sourceNode, "pPr")[0];
    const paragraphSectionProperties =
      paragraphProperties &&
      getWordChildren(paragraphProperties, "sectPr")[0];
    if (paragraphSectionProperties) {
      const currentSection = sections[sectionIndex - 1];
      currentSection.endElementOrder = order;
      currentSection.sectionPropertiesPath = getElementPath(
        paragraphSectionProperties
      );
      sectionIndexByPath.set(currentSection.sectionPropertiesPath, sectionIndex);
      currentSection.properties = parseSectionProperties(
        paragraphSectionProperties
      );
      if (order < elements.length) {
        sectionIndex += 1;
        sections.push({ index: sectionIndex, startElementOrder: order + 1 });
      }
    }
  });

  const bodySectionProperties = getWordChildren(body, "sectPr")[0];
  if (bodySectionProperties) {
    const currentSection = sections[sectionIndex - 1];
    currentSection.endElementOrder = elements.length;
    currentSection.sectionPropertiesPath =
      getElementPath(bodySectionProperties);
    sectionIndexByPath.set(currentSection.sectionPropertiesPath, sectionIndex);
    currentSection.properties = parseSectionProperties(bodySectionProperties);
  }

  const allSectionProperties = getDescendants(
    document.documentElement,
    WORD_NAMESPACE,
    "sectPr"
  ).map((sectionProperties) => {
    const xmlPath = getElementPath(sectionProperties);
    return {
      xmlPath,
      sectionIndex:
        sectionIndexByPath.get(xmlPath) ??
        getSectionIndexForPath(sections, xmlPath),
      properties: parseSectionProperties(sectionProperties),
    };
  });

  const relationships = readRelationships(
    zip,
    "word/document.xml",
    limitations
  );
  const contentTypes = readContentTypes(zip, limitations);
  const images = parseImages(
    document,
    "word/document.xml",
    relationships,
    contentTypes,
    limitations
  );
  const headerFooters = readHeaderFooterParts(
    zip,
    relationships,
    allSectionProperties,
    contentTypes,
    limitations
  );
  const layout = classifyLayout(bodyTree, sections, allSectionProperties);

  return {
    sourcePart: "word/document.xml",
    sections,
    elements,
    paragraphCount: paragraphOrder.value,
    tableCount: elements.filter(({ type }) => type === "table").length,
    bodyTree,
    sectionProperties: allSectionProperties,
    layout,
    images,
    headerFooters,
    limitations,
  };
};
