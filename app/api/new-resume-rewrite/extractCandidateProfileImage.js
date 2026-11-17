import PizZip from "pizzip";
import { DOMParser } from "@xmldom/xmldom";
import { readCustomTemplateDocumentStructure } from "./readCustomTemplateDocumentStructure.js";

const EMU_PER_INCH = 914400;
const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const DRAWING_NAMESPACE =
  "http://schemas.openxmlformats.org/drawingml/2006/main";
const PICTURE_NAMESPACE =
  "http://schemas.openxmlformats.org/drawingml/2006/picture";
const VML_NAMESPACE = "urn:schemas-microsoft-com:vml";
const OFFICE_RELATIONSHIP_NAMESPACE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const IMAGE_TYPES = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/jpg", "jpg"],
  ["image/gif", "gif"],
  ["image/bmp", "bmp"],
  ["image/tiff", "tif"],
]);
const EXTENSION_TYPES = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["bmp", "image/bmp"],
  ["tif", "image/tiff"],
  ["tiff", "image/tiff"],
]);

const normalizeContentType = (contentType) =>
  String(contentType || "").split(";")[0].trim().toLowerCase();

const getImageType = (image) => {
  const contentType = normalizeContentType(image.contentType);
  if (IMAGE_TYPES.has(contentType)) {
    return { contentType: contentType === "image/jpg" ? "image/jpeg" : contentType, extension: IMAGE_TYPES.get(contentType) };
  }

  const extension = String(image.resolvedTarget || "")
    .split(".")
    .pop()
    .toLowerCase();
  const inferredType = EXTENSION_TYPES.get(extension);
  return inferredType
    ? {
        contentType: inferredType,
        extension: IMAGE_TYPES.get(inferredType),
      }
    : null;
};

const getDimensionInches = (value, unit) => {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return null;
  if (unit === "EMU") return numericValue / EMU_PER_INCH;
  return numericValue;
};

const getTopLevelElement = (structure, image) =>
  structure.elements.find(
    ({ xmlPath }) =>
      image.paragraphXmlPath === xmlPath ||
      image.paragraphXmlPath?.startsWith(`${xmlPath}/`)
  );

const getCandidatePhotoScore = (image, structure, sourcePart) => {
  const clues = [
    image.altText,
    image.title,
    ...(image.nearbyParagraphText || []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (/\b(logo|icon|decorative|background|watermark|banner|brand)\b/.test(clues)) {
    return 0;
  }
  if (
    image.classification === "possible_profile_photo" ||
    /\b(photo|photograph|profile\s*(?:photo|picture|image)|passport(?:\s+size)?|headshot|portrait|avatar)\b/.test(
      clues
    )
  ) {
    return 100;
  }

  const dimensions = image.dimensions || {};
  const width = getDimensionInches(dimensions.width, dimensions.unit);
  const height = getDimensionInches(dimensions.height, dimensions.unit);
  if (
    width === null ||
    height === null ||
    width < 0.5 ||
    height < 0.5 ||
    width > 4 ||
    height > 4
  ) {
    return 0;
  }
  const aspectRatio = width / height;
  if (aspectRatio < 0.55 || aspectRatio > 1.85) return 0;

  const topLevelElement = getTopLevelElement(structure, image);
  const isEarlyLayoutImage =
    sourcePart === "word/document.xml" &&
    topLevelElement?.order <= 2 &&
    (/\/w:tr\[1\]\/w:tc\[\d+\]\/w:p\[1\]$/.test(
      image.paragraphXmlPath || ""
    ) ||
      /^paragraph$/.test(topLevelElement?.type || ""));
  const nearbyContactInfo = (image.nearbyParagraphText || []).some((text) =>
    /@|linkedin|e-?mail|(?:\+?\d[\d ().-]{6,}\d)/i.test(text)
  );
  return isEarlyLayoutImage || nearbyContactInfo
    ? nearbyContactInfo
      ? 60
      : 50
    : 0;
};

const getImageRecords = (structure) => [
  ...structure.images.map((image) => ({
    image,
    sourcePart: "word/document.xml",
  })),
  ...structure.headerFooters.flatMap((part) =>
    (part.images || []).map((image) => ({
      image,
      sourcePart: part.sourcePart,
    }))
  ),
];

const getAllDescendants = (node, namespaceURI, localName) => {
  const matches = [];
  const visit = (current) => {
    for (let index = 0; index < (current?.childNodes?.length || 0); index += 1) {
      const child = current.childNodes[index];
      if (child.nodeType !== 1) continue;
      if (
        (!namespaceURI || child.namespaceURI === namespaceURI) &&
        (!localName || child.localName === localName)
      ) {
        matches.push(child);
      }
      visit(child);
    }
  };
  visit(node);
  return matches;
};

const getAncestor = (node, namespaceURI, localName) => {
  let current = node?.parentNode;
  while (current?.nodeType === 1) {
    if (
      (!namespaceURI || current.namespaceURI === namespaceURI) &&
      (!localName || current.localName === localName)
    ) {
      return current;
    }
    current = current.parentNode;
  }
  return null;
};

const getRelationshipId = (element, name) =>
  element.getAttributeNS(OFFICE_RELATIONSHIP_NAMESPACE, name) ||
  element.getAttribute(`r:${name}`) ||
  null;

const isOn = (value) => /^(?:1|true|on)$/i.test(String(value || ""));

const getDrawingTransform = (blip) => {
  const picture = getAncestor(blip, PICTURE_NAMESPACE, "pic");
  const transform = picture
    ? getAllDescendants(picture, DRAWING_NAMESPACE, "xfrm")[0]
    : null;
  if (!transform) return null;
  const rotation = Number(transform.getAttribute("rot") || 0) / 60000;
  const flipH = isOn(transform.getAttribute("flipH"));
  const flipV = isOn(transform.getAttribute("flipV"));
  return rotation || flipH || flipV ? { rotation, flipH, flipV } : null;
};

const getVmlTransform = (imageData) => {
  const shape = getAncestor(imageData, VML_NAMESPACE, "shape");
  if (!shape) return null;
  const style = shape.getAttribute("style") || "";
  const readStyle = (name) =>
    style.match(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, "i"))?.[1]
      ?.trim() || "";
  const rotation = Number(readStyle("rotation")) || 0;
  const flipAxes = new Set(readStyle("flip").toLowerCase().split(/\s+/));
  const flipH = flipAxes.has("x");
  const flipV = flipAxes.has("y");
  return rotation || flipH || flipV ? { rotation, flipH, flipV } : null;
};

const getSourceImageTransform = (zip, sourcePart, relationshipId) => {
  const part = zip.file(sourcePart);
  if (!part || !relationshipId) return null;
  const document = new DOMParser().parseFromString(
    part.asText(),
    "application/xml"
  );
  const blip = getAllDescendants(document, DRAWING_NAMESPACE, "blip").find(
    (element) =>
      getRelationshipId(element, "embed") === relationshipId ||
      getRelationshipId(element, "link") === relationshipId
  );
  if (blip) return getDrawingTransform(blip);
  const imageData = getAllDescendants(document, VML_NAMESPACE, "imagedata").find(
    (element) => getRelationshipId(element, "id") === relationshipId
  );
  return imageData ? getVmlTransform(imageData) : null;
};

const extractFromDocx = async (file) => {
  const structure = await readCustomTemplateDocumentStructure(file);
  const candidates = getImageRecords(structure)
    .filter(({ image }) => image.relationshipId && image.resolvedTarget)
    .map(({ image, sourcePart }) => ({
      image,
      sourcePart,
      imageType: getImageType(image),
      score: getCandidatePhotoScore(image, structure, sourcePart),
    }))
    .filter(({ imageType, score }) => imageType && score > 0);

  if (!candidates.length) return null;

  const uniqueCandidates = [
    ...new Map(
      candidates.map((candidate) => [
        `${candidate.sourcePart}:${candidate.image.resolvedTarget}`,
        candidate,
      ])
    ).values(),
  ];
  const highestScore = Math.max(...uniqueCandidates.map(({ score }) => score));
  const bestCandidates = uniqueCandidates.filter(
    ({ score }) => score === highestScore
  );
  if (bestCandidates.length !== 1) return null;

  const [{ image, imageType, sourcePart }] = bestCandidates;
  const zip = new PizZip(Buffer.from(await file.arrayBuffer()));
  const mediaFile = zip.file(image.resolvedTarget);
  if (!mediaFile) return null;

  const data = Buffer.from(mediaFile.asNodeBuffer());
  if (!data.length) return null;
  return {
    data,
    contentType: imageType.contentType,
    extension: imageType.extension,
    sourceTransform: getSourceImageTransform(
      zip,
      sourcePart,
      image.relationshipId
    ),
  };
};

export const extractCandidateProfileImage = async (file) => {
  if (file?.type !== DOCX_MIME_TYPE && !/\.docx$/i.test(file?.name || "")) {
    return null;
  }

  return extractFromDocx(file);
};
