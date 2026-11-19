import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DOMParser } from "@xmldom/xmldom";
import PizZip from "pizzip";
import sharp from "sharp";
import {
  extractCandidateNameFromResumeText,
  normalizeCandidateIdentity,
} from "./getStructureData.js";
import { extractCandidateProfileImage } from "./extractCandidateProfileImage.js";
import { mapCustomTemplateSections } from "./mapCustomTemplateSections.js";
import { readCustomTemplateDocumentStructure } from "./readCustomTemplateDocumentStructure.js";
import { renderDynamicCustomTemplate } from "./renderDynamicCustomTemplate.js";

const WORD_NAMESPACE =
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WORD_2010_NAMESPACE =
  "http://schemas.microsoft.com/office/word/2010/wordml";
const DRAWING_NAMESPACE =
  "http://schemas.openxmlformats.org/drawingml/2006/main";
const PICTURE_NAMESPACE =
  "http://schemas.openxmlformats.org/drawingml/2006/picture";
const VML_NAMESPACE = "urn:schemas-microsoft-com:vml";
const PACKAGE_RELATIONSHIPS_NAMESPACE =
  "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES_NAMESPACE =
  "http://schemas.openxmlformats.org/package/2006/content-types";
const OFFICE_RELATIONSHIP_NAMESPACE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const EMU_PER_INCH = 914400;
const CANDIDATE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=",
  "base64"
);

const paragraph = (text, style = "Normal", size = 20) =>
  `<w:p><w:pPr><w:pStyle w:val="${style}"/><w:spacing w:after="80"/></w:pPr><w:r><w:rPr><w:sz w:val="${size}"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`;

const paragraphWithId = (text, id, style = "Normal", size = 20) =>
  paragraph(text, style, size).replace(
    "<w:p>",
    `<w:p w14:paraId="${id}">`
  );

const heading = (text) => paragraph(text, "Heading1", 28);

const imageParagraph = (id, name, width, height, relationshipId) =>
  `<w:p><w:pPr><w:spacing w:after="40"/></w:pPr><w:r><w:drawing><wp:inline><wp:extent cx="${Math.round(
    width * EMU_PER_INCH
  )}" cy="${Math.round(
    height * EMU_PER_INCH
  )}"/><wp:docPr id="${id}" name="${name}" descr="${name}"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${relationshipId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${Math.round(
    width * EMU_PER_INCH
  )}" cy="${Math.round(height * EMU_PER_INCH)}"/></a:xfrm></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

const documentXml = (body) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${WORD_NAMESPACE}" xmlns:w14="${WORD_2010_NAMESPACE}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><w:body>${body}<w:sectPr/></w:body></w:document>`;

const relationshipXml = (items) =>
  `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${PACKAGE_RELATIONSHIPS_NAMESPACE}">${items
    .map(
      ({ id, name }) =>
        `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/>`
    )
    .join("")}</Relationships>`;

const createDocx = (xml, images = []) => {
  const zip = new PizZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="${CONTENT_TYPES_NAMESPACE}"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/></Types>`
  );
  zip.file("word/document.xml", xml);
  if (images.length) {
    zip.file("word/_rels/document.xml.rels", relationshipXml(images));
    for (const { name, data } of images) {
      zip.file(
        `word/media/${name}`,
        data || CANDIDATE_PNG
      );
    }
  }
  return new Blob([zip.generate({ type: "nodebuffer" })], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
};

const createDocxWithHeader = async (body, headerContent) => {
  const bodyXml = documentXml(body).replace(
    "<w:sectPr/>",
    '<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/></w:sectPr>'
  );
  const documentBlob = createDocx(bodyXml);
  const zip = new PizZip(Buffer.from(await documentBlob.arrayBuffer()));
  zip.file(
    "word/header1.xml",
    `<?xml version="1.0" encoding="UTF-8"?><w:hdr xmlns:w="${WORD_NAMESPACE}" xmlns:r="${OFFICE_RELATIONSHIP_NAMESPACE}">${headerContent}</w:hdr>`
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${PACKAGE_RELATIONSHIPS_NAMESPACE}"><Relationship Id="rIdHeader" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>`
  );
  const contentTypes = zip.file("[Content_Types].xml").asText();
  zip.file(
    "[Content_Types].xml",
    contentTypes.replace(
      "</Types>",
      '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>'
    )
  );
  return new Blob([zip.generate({ type: "nodebuffer" })], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
};

const readWordPartParagraphTexts = (zip, partName) => {
  const part = new DOMParser().parseFromString(
    zip.file(partName).asText(),
    "application/xml"
  );
  return Array.from(part.getElementsByTagNameNS(WORD_NAMESPACE, "p")).map(
    (element) =>
      Array.from(element.getElementsByTagNameNS(WORD_NAMESPACE, "t"))
        .map((text) => text.textContent || "")
        .join("")
  );
};

const createRgbaPng = async (width, height, pixelAt) => {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      data.set(pixelAt(x, y), offset);
    }
  }
  return sharp(data, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
};

const createShapeMaskPng = (shape, size = 64) =>
  createRgbaPng(size, size, (x, y) => {
    const centerX = size / 2;
    const centerY = size / 2;
    const radius = size * (shape === "circle" ? 0.5 : 0.22);
    let distance;
    if (shape === "circle") {
      distance = Math.hypot(x + 0.5 - centerX, y + 0.5 - centerY);
    } else {
      const nearestX = Math.max(radius, Math.min(size - radius, x + 0.5));
      const nearestY = Math.max(radius, Math.min(size - radius, y + 0.5));
      distance = Math.hypot(x + 0.5 - nearestX, y + 0.5 - nearestY);
    }
    const alpha =
      distance <= radius
        ? 255
        : Math.max(0, Math.round((radius + 0.5 - distance) * 255));
    return [255, 255, 255, alpha];
  });

const createCandidateGradient = (size = 64) =>
  createRgbaPng(size, size, (x, y) => [x * 3, y * 3, 100, 255]);

const getImageBufferForPicture = (result) => {
  const picture = result.document.getElementsByTagNameNS(
    PICTURE_NAMESPACE,
    "pic"
  )[0];
  const blip = picture.getElementsByTagNameNS(DRAWING_NAMESPACE, "blip")[0];
  const relationshipId = blip.getAttributeNS(
    OFFICE_RELATIONSHIP_NAMESPACE,
    "embed"
  );
  const relationship = getPackageRelationships(result.zip).find(
    (item) => item.getAttribute("Id") === relationshipId
  );
  const target = relationship.getAttribute("Target");
  return result.zip.file(target.startsWith("/") ? target.slice(1) : `word/${target}`)
    .asNodeBuffer();
};

const profileImageParagraph = ({
  relationshipId,
  name = "Profile Photo",
  geometry = "rect",
  width = 1.2,
  height = 1.4,
  anchored = false,
}) => {
  const extent = (value) => Math.round(value * EMU_PER_INCH);
  const placement = anchored
    ? `<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="1" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>12345</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>67890</wp:posOffset></wp:positionV><wp:extent cx="${extent(width)}" cy="${extent(
        height
      )}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="1" name="${name}" descr="${name}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relationshipId}"/><a:srcRect l="1000" t="2000" r="3000" b="4000"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${extent(
        width
      )}" cy="${extent(
        height
      )}"/></a:xfrm><a:prstGeom prst="${geometry}"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor>`
    : `<wp:inline><wp:extent cx="${extent(width)}" cy="${extent(
        height
      )}"/><wp:docPr id="1" name="${name}" descr="${name}"/><a:graphic><a:graphicData><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relationshipId}"/><a:srcRect l="1000" t="2000" r="3000" b="4000"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${extent(
        width
      )}" cy="${extent(
        height
      )}"/></a:xfrm><a:prstGeom prst="${geometry}"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline>`;
  return `<w:p><w:pPr><w:pStyle w:val="PhotoParagraph"/><w:spacing w:after="40"/></w:pPr><w:r><w:drawing>${placement}</w:drawing></w:r></w:p>`;
};

const vmlLayoutParagraph = () =>
  `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:pict><v:group style="position:absolute;width:150pt;height:500pt" coordsize="3000,10000"><v:shape id="photo-placeholder" style="position:absolute;left:100;top:100;width:1400;height:1600"><v:imagedata r:id="rIdPhoto"/></v:shape><v:shape id="decorative-icon" title="decorative icon" style="position:absolute;left:100;top:2000;width:100;height:100"><v:imagedata r:id="rIdDecorative"/></v:shape><v:textbox><w:txbxContent>${paragraph(
    "WORK EXPERIENCE"
  )}<w:p><w:r><w:t>Company </w:t></w:r><w:r><w:t>Name</w:t></w:r></w:p><w:p><w:r><w:t>Previous Company</w:t></w:r></w:p><w:p><w:r><w:t>Project Name</w:t></w:r></w:p><w:p><w:r><w:t>University Name</w:t></w:r></w:p></w:txbxContent></v:textbox></v:group></w:pict></w:r></w:p>`;

const sectionMapping = (headingPath, name, field, headings, labels = []) => ({
  templateSectionName: name,
  candidateDataField: field,
  contentType: field,
  headings: [name, ...headings],
  labels,
  sourceElement: {
    type: "table",
    path: "/w:document[1]/w:body[1]/w:tbl[1]",
    headingPath,
    order: 1,
  },
});

const readOutput = async (buffer) => {
  const zip = new PizZip(buffer);
  const xml = zip.file("word/document.xml").asText();
  const document = new DOMParser().parseFromString(xml, "application/xml");
  for (const cell of Array.from(
    document.getElementsByTagNameNS(WORD_NAMESPACE, "tc")
  )) {
    const hasBlockContent = Array.from(cell.childNodes).some(
      (child) =>
        child.nodeType === 1 &&
        child.namespaceURI === WORD_NAMESPACE &&
        (child.localName === "p" || child.localName === "tbl")
    );
    assert.equal(
      hasBlockContent,
      true,
      "every table cell must contain a direct w:p or w:tbl child"
    );
  }
  const paragraphs = Array.from(
    document.getElementsByTagNameNS(WORD_NAMESPACE, "p")
  );
  const texts = paragraphs.map((element) =>
    Array.from(element.getElementsByTagNameNS(WORD_NAMESPACE, "t"))
      .map((text) => text.textContent || "")
      .join("")
  );
  return { zip, xml, document, paragraphs, texts };
};

const profileTemplate = (paragraphs, images) =>
  createDocx(
    documentXml(
      `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="6000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>${paragraphs}</w:tc><w:tc><w:tcPr><w:tcW w:w="6000" w:type="dxa"/></w:tcPr>${paragraph(
        "Candidate name and contact"
      )}</w:tc></w:tr></w:tbl>`
    ),
    images
  );

const getPackageRelationships = (zip, partName = "word/document.xml") => {
  const fileName = `word/_rels/${partName.split("/").pop()}.rels`;
  const file = zip.file(fileName);
  if (!file) return [];
  const document = new DOMParser().parseFromString(
    file.asText(),
    "application/xml"
  );
  return Array.from(
    document.getElementsByTagNameNS(
      PACKAGE_RELATIONSHIPS_NAMESPACE,
      "Relationship"
    )
  );
};

const assertDocumentImageRelationshipsResolve = (result) => {
  const relationships = getPackageRelationships(result.zip);
  const getRelationship = (relationshipId) =>
    relationships.find(
      (relationship) => relationship.getAttribute("Id") === relationshipId
    );
  for (const blip of Array.from(
    result.document.getElementsByTagNameNS(DRAWING_NAMESPACE, "blip")
  )) {
    const relationshipId = blip.getAttributeNS(
      OFFICE_RELATIONSHIP_NAMESPACE,
      "embed"
    );
    if (!relationshipId) continue;
    const relationship = getRelationship(relationshipId);
    assert.ok(relationship, `missing image relationship ${relationshipId}`);
    const target = relationship.getAttribute("Target");
    const mediaPath = target.startsWith("/")
      ? target.slice(1)
      : `word/${target}`;
    assert.ok(result.zip.file(mediaPath), `missing image part ${mediaPath}`);
  }
};

const extractCandidatePhoto = (geometry) =>
  extractCandidateProfileImage(
    createDocx(
      documentXml(
        profileImageParagraph({
          relationshipId: "candidate-photo-rel",
          name: "Profile Photo",
          geometry,
          width: 0.9,
          height: 1.3,
        })
      ),
      [
        {
          id: "candidate-photo-rel",
          name: "original-candidate-photo.png",
          data: CANDIDATE_PNG,
        },
      ]
    )
  );

const renderWithoutLogs = async (...args) => {
  const originalLog = console.log;
  console.log = () => {};
  try {
    return await renderDynamicCustomTemplate(...args);
  } finally {
    console.log = originalLog;
  }
};

const renderProfileImage = async (candidateProfileImage) => {
  const template = profileTemplate(
    profileImageParagraph({
      relationshipId: "template-photo-rel",
      name: "Profile Photo Placeholder",
    }),
    [{ id: "template-photo-rel", name: "sample-photo.png" }]
  );
  const output = await renderWithoutLogs(
    template,
    {},
    { sections: [] },
    { sections: [] },
    { candidateProfileImage }
  );
  const result = await readOutput(output);
  const image = getImageBufferForPicture(result);
  const pixels = await sharp(image)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return {
    result,
    image,
    pixels,
    metadata: await sharp(image).metadata(),
  };
};

const createOrientationGrid = async () => {
  const colors = [
    [255, 0, 0, 255],
    [0, 255, 0, 255],
    [0, 0, 255, 255],
    [255, 255, 0, 255],
  ];
  return createRgbaPng(2, 2, (x, y) => colors[y * 2 + x]);
};

const getGridPixels = ({ data }) =>
  [0, 1, 2, 3].map((index) =>
    Array.from(data.subarray(index * 4, index * 4 + 4))
  );

const identityCandidate = {
  fullName: "Alex Candidate",
  professionalTitle: "Administrative Manager",
  email: "alex@example.org",
  phone: "555-010-1234",
  location: "Springfield, USA",
  linkedIn: "https://linkedin.com/in/alex",
  website: "https://alex.example.org",
  portfolio: "https://portfolio.example.org",
  github: "https://github.com/alex",
  workExperience: [{ role: "Intern", organization: "Candidate Co" }],
};

test("passes a normalized model name into the generated DOCX", async () => {
  const candidate = normalizeCandidateIdentity({
    candidateName: "Jordan Taylor",
  });
  const output = await renderWithoutLogs(
    createDocx(documentXml(paragraph("YOUR NAME"))),
    candidate,
    { sections: [] },
    { sections: [] }
  );
  const result = await readOutput(output);

  assert.ok(result.texts.includes("Jordan Taylor"));
  assert.doesNotMatch(result.texts.join("\n"), /YOUR NAME/);
});

test("replaces a name placeholder end-to-end when the resume name is split across lines", async () => {
  const resumeText =
    "OLIVIA\nSANCHEZ\nAdministrative Manager\nolivia@example.org\n";
  const candidate = normalizeCandidateIdentity(
    { fullName: "", name: "YOUR FULL NAME", workExperience: [{ role: "Intern" }] },
    resumeText
  );
  const output = await renderWithoutLogs(
    createDocx(documentXml(paragraph("YOUR NAME", "NameStyle", 32))),
    candidate,
    { sections: [] },
    { sections: [] }
  );
  const result = await readOutput(output);

  assert.equal(extractCandidateNameFromResumeText(resumeText), "OLIVIA SANCHEZ");
  assert.equal(candidate.fullName, "OLIVIA SANCHEZ");
  assert.equal(candidate.name, "OLIVIA SANCHEZ");
  assert.ok(result.texts.includes("OLIVIA SANCHEZ"));
  assert.doesNotMatch(result.xml, /YOUR NAME|YOUR FULL NAME/);
});

test("uses name when fullName is absent", async () => {
  const output = await renderWithoutLogs(
    createDocx(documentXml(paragraph("YOUR FULL NAME"))),
    { name: "Alex Candidate" },
    { sections: [] },
    { sections: [] }
  );
  const result = await readOutput(output);

  assert.ok(result.texts.includes("Alex Candidate"));
  assert.doesNotMatch(result.xml, /YOUR FULL NAME/);
});

test("replaces semantic identity placeholders and skips an unmapped experience field", async () => {
  const body = [
    `<w:p><w:pPr><w:pStyle w:val="NameStyle"/><w:spacing w:after="120"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="7F1D1D"/><w:sz w:val="36"/></w:rPr><w:t>YOUR NAME</w:t></w:r></w:p>`,
    paragraph("PROFESSIONAL TITLE", "TitleStyle", 24),
    heading("WORK EXPERIENCE"),
    paragraph("Role: Intern"),
  ].join("");
  const output = await renderWithoutLogs(
    createDocx(documentXml(body)),
    identityCandidate,
    { sections: [] },
    { sections: [] }
  );
  const result = await readOutput(output);
  const outputText = result.texts.join("\n");
  const nameNode = result.paragraphs.find((p) =>
    p.getElementsByTagNameNS(WORD_NAMESPACE, "t")[0]?.textContent?.includes(
      "Alex Candidate"
    )
  );
  const nameProperties = nameNode.getElementsByTagNameNS(
    WORD_NAMESPACE,
    "pPr"
  )[0];
  const nameRunProperties = nameNode.getElementsByTagNameNS(
    WORD_NAMESPACE,
    "rPr"
  )[0];

  assert.match(outputText, /Alex Candidate/);
  assert.match(outputText, /Administrative Manager/);
  assert.doesNotMatch(outputText, /Intern/);
  assert.doesNotMatch(outputText, /YOUR NAME|PROFESSIONAL TITLE/);
  assert.equal(
    nameProperties.getElementsByTagNameNS(WORD_NAMESPACE, "pStyle")[0]
      .getAttributeNS(WORD_NAMESPACE, "val"),
    "NameStyle"
  );
  assert.equal(
    nameRunProperties.getElementsByTagNameNS(WORD_NAMESPACE, "b").length,
    1
  );
  assert.equal(
    nameRunProperties.getElementsByTagNameNS(WORD_NAMESPACE, "color")[0]
      .getAttributeNS(WORD_NAMESPACE, "val"),
    "7F1D1D"
  );
  assert.equal(
    nameRunProperties.getElementsByTagNameNS(WORD_NAMESPACE, "sz")[0]
      .getAttributeNS(WORD_NAMESPACE, "val"),
    "36"
  );
});

test("replaces a split YOUR FULL NAME placeholder in a table and preserves formatting", async () => {
  const splitName =
    `<w:p><w:pPr><w:pStyle w:val="NameStyle"/></w:pPr>` +
    `<w:r><w:rPr><w:b/><w:color w:val="7F1D1D"/></w:rPr><w:t>YOUR </w:t></w:r>` +
    `<w:r><w:rPr><w:i/></w:rPr><w:t>FULL NAME</w:t></w:r></w:p>`;
  const body = `<w:tbl><w:tr><w:tc>${splitName}${paragraph(
    "Unrelated template heading",
    "Heading 2",
    16
  )}</w:tc></w:tr></w:tbl>`;
  const output = await renderWithoutLogs(
    createDocx(documentXml(body)),
    identityCandidate,
    { sections: [] },
    { sections: [] }
  );
  const result = await readOutput(output);

  assert.ok(result.texts.includes("Alex Candidate"));
  assert.ok(result.texts.includes("Unrelated template heading"));
  assert.doesNotMatch(result.texts.join("\n"), /YOUR FULL NAME|YOUR NAME/);
  assert.match(result.xml, /w:pStyle w:val="NameStyle"/);
  assert.match(result.xml, /<w:b\/>/);
  assert.match(result.xml, /<w:i\/>/);
  assert.match(result.xml, /w:color w:val="7F1D1D"/);
});

test("fills contact fields in header table sibling cells and keeps URLs distinct", async () => {
  const body = `<w:tbl><w:tblPr><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="5000"/></w:tblGrid><w:tr><w:tc>${paragraph(
    "YOUR NAME",
    "HeaderName",
    32
  )}${paragraph("PROFESSIONAL TITLE", "HeaderTitle", 22)}</w:tc><w:tc>${paragraph(
    "email@example.com"
  )}${paragraph("+00 000 000 0000")}${paragraph(
    "LinkedIn / Portfolio"
  )}${paragraph("Website: www.example.com")}${paragraph(
    "GitHub: https://github.com/example"
  )}</w:tc></w:tr></w:tbl>`;
  const output = await renderWithoutLogs(
    createDocx(documentXml(body)),
    identityCandidate,
    { sections: [] },
    { sections: [] }
  );
  const result = await readOutput(output);
  const outputText = result.texts.join("\n");

  for (const value of [
    "Alex Candidate",
    "Administrative Manager",
    "alex@example.org",
    "555-010-1234",
    "https://linkedin.com/in/alex",
    "https://portfolio.example.org",
    "https://alex.example.org",
    "https://github.com/alex",
  ]) {
    assert.ok(outputText.includes(value), `missing header value: ${value}`);
  }
  assert.doesNotMatch(
    outputText,
    /email@example\.com|\+00 000 000 0000|www\.example\.com|github\.com\/example/
  );
  assert.match(result.xml, /w:tblLayout w:type="fixed"/);
  assert.match(result.xml, /w:gridCol w:w="4000"/);
  assert.match(result.xml, /w:sz w:val="32"/);
});

test("renders identity and contact fields in an actual Word header part", async () => {
  const template = await createDocxWithHeader(
    paragraph("YOUR NAME", "BodyName", 30),
    `${paragraph("YOUR NAME", "HeaderName", 30)}${paragraph(
      "PROFESSIONAL TITLE",
      "HeaderTitle",
      22
    )}${paragraph("Email: sample@example.com", "HeaderContact", 16)}${paragraph(
      "Phone: +00 000 000 0000",
      "HeaderContact",
      16
    )}`
  );
  const output = await renderWithoutLogs(
    template,
    identityCandidate,
    { sections: [] },
    { sections: [] }
  );
  const result = await readOutput(output);
  const headerTexts = readWordPartParagraphTexts(result.zip, "word/header1.xml");

  assert.ok(result.texts.includes("Alex Candidate"));
  assert.ok(headerTexts.includes("Alex Candidate"));
  assert.ok(headerTexts.includes("Administrative Manager"));
  assert.ok(headerTexts.includes("Email: alex@example.org"));
  assert.ok(headerTexts.includes("Phone: 555-010-1234"));
  assert.doesNotMatch(headerTexts.join("\n"), /sample@example\.com|\+00 000/);
  assert.equal(
    [...result.texts, ...headerTexts].filter((text) => text === "Alex Candidate").length,
    2
  );
  assert.match(result.zip.file("word/header1.xml").asText(), /HeaderName/);
  assert.match(result.zip.file("word/header1.xml").asText(), /w:sz w:val="30"/);
});

test("renders semantic contacts in a leading table with a non-empty later section mapping", async () => {
  const leadingContactTable = `<w:tbl><w:tr><w:tc>${paragraph(
    "YOUR FULL NAME",
    "HeaderName",
    32
  )}${paragraph("sample@example.com")}${paragraph(
    "+00 000 000 0000"
  )}${paragraph("Website: www.example.com")}</w:tc><w:tc><w:tbl><w:tr><w:tc>${paragraph(
    "GitHub: https://github.com/template"
  )}</w:tc></w:tr></w:tbl></w:tc></w:tr></w:tbl>`;
  const body = [
    leadingContactTable,
    heading("WORK EXPERIENCE"),
    paragraph("Role: Template role", "ExperienceStyle"),
  ].join("");
  const mapping = {
    sections: [
      {
        templateSectionName: "WORK EXPERIENCE",
        candidateDataField: "workExperience",
        contentType: "experience",
        headings: ["WORK EXPERIENCE"],
        labels: ["Role"],
        sourceElement: {
          type: "paragraph",
          path: "/w:document[1]/w:body[1]/w:p[1]",
          order: 2,
        },
        targetLocation: {
          status: "resolved",
          destination: {
            kind: "paragraphs",
            paragraphPaths: ["/w:document[1]/w:body[1]/w:p[2]"],
          },
        },
      },
    ],
  };
  const output = await renderWithoutLogs(
    createDocx(documentXml(body)),
    {
      ...identityCandidate,
      workExperience: [{ role: "Candidate role" }],
    },
    { sections: [{ name: "WORK EXPERIENCE", headings: ["WORK EXPERIENCE"] }] },
    mapping
  );
  const result = await readOutput(output);
  const outputText = result.texts.join("\n");

  for (const value of [
    "Alex Candidate",
    "alex@example.org",
    "555-010-1234",
    "https://alex.example.org",
    "https://github.com/alex",
    "Role: Candidate role",
  ]) {
    assert.ok(outputText.includes(value), `missing rendered value: ${value}`);
  }
  assert.doesNotMatch(
    result.xml,
    /YOUR FULL NAME|sample@example\.com|\+00 000 000 0000|www\.example\.com|github\.com\/template|Template role/
  );
  assert.equal((outputText.match(/alex@example\.org/g) || []).length, 1);
  assert.equal((outputText.match(/555-010-1234/g) || []).length, 1);
  assert.match(result.xml, /w:pStyle w:val="HeaderName"/);
  assert.match(result.xml, /w:pStyle w:val="ExperienceStyle"/);
});

test("renders semantic contacts in DrawingML and VML text boxes with a mapping", async () => {
  const drawingTextBox = `<w:p><w:r><w:drawing><wp:anchor><wp:txbx><w:txbxContent>${paragraph(
    "Email: sample@example.com"
  )}</w:txbxContent></wp:txbx></wp:anchor></w:drawing></w:r></w:p>`;
  const vmlTextBox = `<w:p><w:r><w:pict><v:shape><v:textbox><w:txbxContent>${paragraph(
    "Phone: +00 000 000 0000"
  )}</w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>`;
  const body = [
    drawingTextBox,
    vmlTextBox,
    heading("WORK EXPERIENCE"),
    paragraph("Role: Template role"),
  ].join("");
  const output = await renderWithoutLogs(
    createDocx(documentXml(body)),
    { ...identityCandidate, workExperience: [{ role: "Candidate role" }] },
    { sections: [] },
    {
      sections: [
        {
          templateSectionName: "WORK EXPERIENCE",
          candidateDataField: "workExperience",
          headings: ["WORK EXPERIENCE"],
          labels: ["Role"],
          sourceElement: {
            type: "paragraph",
            path: "/w:document[1]/w:body[1]/w:p[3]",
          },
          targetLocation: {
            status: "resolved",
            destination: {
              kind: "paragraphs",
              paragraphPaths: ["/w:document[1]/w:body[1]/w:p[4]"],
            },
          },
        },
      ],
    }
  );
  const result = await readOutput(output);

  assert.match(result.xml, /Email: alex@example\.org/);
  assert.match(result.xml, /Phone: 555-010-1234/);
  assert.match(result.xml, /Role: Candidate role/);
  assert.doesNotMatch(result.xml, /sample@example\.com|\+00 000 000 0000|Template role/);
});

test("replaces a split YOUR FULL NAME placeholder in a Word header", async () => {
  const headerName =
    `<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>YOUR FULL </w:t></w:r>` +
    `<w:r><w:t>NAME</w:t></w:r></w:p>`;
  const template = await createDocxWithHeader(
    paragraph("Body content"),
    headerName
  );
  const output = await renderWithoutLogs(
    template,
    identityCandidate,
    { sections: [] },
    { sections: [] }
  );
  const result = await readOutput(output);
  const headerTexts = readWordPartParagraphTexts(result.zip, "word/header1.xml");

  assert.ok(headerTexts.includes("Alex Candidate"));
  assert.doesNotMatch(headerTexts.join("\n"), /YOUR FULL NAME|YOUR NAME/);
  assert.match(result.zip.file("word/header1.xml").asText(), /<w:b\/>/);
  assert.equal(
    [...result.texts, ...headerTexts].filter((text) => text === "Alex Candidate")
      .length,
    1
  );
});

test("clears unavailable sample contacts but preserves the professional-title placeholder", async () => {
  const body = [
    paragraph("YOUR NAME"),
    paragraph("PROFESSIONAL TITLE"),
    paragraph("email@example.com"),
    paragraph("+00 000 000 0000"),
    paragraph("City, Country"),
    paragraph("LinkedIn / Portfolio"),
    paragraph("Website: www.example.com"),
  ].join("");
  const output = await renderWithoutLogs(
    createDocx(documentXml(body)),
    { fullName: "Alex Candidate" },
    { sections: [] },
    { sections: [] }
  );
  const result = await readOutput(output);
  const outputText = result.texts.join("\n");

  assert.match(outputText, /Alex Candidate/);
  assert.match(outputText, /PROFESSIONAL TITLE/);
  assert.doesNotMatch(
    outputText,
    /YOUR NAME|email@example\.com|\+00 000 000 0000|City, Country|LinkedIn \/ Portfolio|www\.example\.com/
  );
});

test("keeps the name placeholder and surrounding template text when candidate name is missing", async () => {
  const output = await renderWithoutLogs(
    createDocx(
      documentXml(
        paragraph("YOUR FULL NAME", "NameStyle", 32) +
          paragraph("Unrelated template heading", "Heading 2", 16)
      )
    ),
    { professionalTitle: "Administrative Manager" },
    { sections: [] },
    { sections: [] }
  );
  const result = await readOutput(output);

  assert.ok(result.texts.includes("YOUR FULL NAME"));
  assert.ok(result.texts.includes("Unrelated template heading"));
  assert.match(result.xml, /w:pStyle w:val="NameStyle"/);
  assert.match(result.xml, /w:sz w:val="16"/);
});

test("renders semantic identity placeholders inside DrawingML text boxes", async () => {
  const textBox =
    `<w:p><w:r><w:drawing><wp:anchor><wp:txbx><w:txbxContent>` +
    paragraph("YOUR NAME", "TextBoxName", 30) +
    paragraph("PROFESSIONAL TITLE", "TextBoxTitle", 20) +
    `</w:txbxContent></wp:txbx></wp:anchor></w:drawing></w:r></w:p>`;
  const output = await renderWithoutLogs(
    createDocx(documentXml(textBox)),
    identityCandidate,
    { sections: [] },
    { sections: [] }
  );
  const result = await readOutput(output);

  assert.match(result.xml, /Alex Candidate/);
  assert.match(result.xml, /Administrative Manager/);
  assert.doesNotMatch(result.xml, /YOUR NAME|PROFESSIONAL TITLE/);
  assert.match(result.xml, /TextBoxName/);
  assert.match(result.xml, /w:sz w:val="30"/);
});

test("replaces sidebar/main-column content, preserves formatting and removes only portrait images", async () => {
  const sidebarParagraphs = [
    imageParagraph(1, "Profile Photo", 1.1, 1.3, "rIdPhoto"),
    imageParagraph(2, "Logo", 3.8, 0.7, "rIdLogo"),
    imageParagraph(3, "Contact Icon", 0.2, 0.2, "rIdIcon"),
    heading("CONTACT"),
    paragraph("EMAIL"),
    paragraph("sample@example.com"),
    paragraph("PHONE"),
    paragraph("+1 111 111 1111"),
    heading("SKILLS"),
    paragraph("Template Skill"),
  ];
  const mainParagraphs = [
    paragraph("Template Person", "NameStyle", 42),
    paragraph("Template Title", "Subtitle", 26),
    heading("PROFILE"),
    paragraph("Template summary"),
    heading("WORK EXPERIENCE"),
    paragraph("Role: Template Role"),
    paragraph("Organization: Company Name"),
    paragraph("Duration: Template Dates"),
    paragraph("Responsibilities: Template Task", "ListBullet", 18),
    heading("PROJECTS"),
    paragraph("Project: Project Name"),
    paragraph("Role: Template Project Role"),
    paragraph("Tools Used: Template Tools"),
    paragraph("Duration: Template Project Dates"),
    paragraph("Description: Template Project Details"),
    paragraph("Responsibilities: Template Project Task", "ListBullet", 18),
    heading("EDUCATION"),
    paragraph("Degree: Template Degree"),
    paragraph("Institution: Template School"),
    paragraph("Year: Template Year"),
    heading("CERTIFICATIONS"),
    paragraph("Certification: Template Credential"),
    paragraph("Issuer: Template Issuer"),
    paragraph("Date: Template Date"),
    heading("ACHIEVEMENTS"),
    paragraph("Template Achievement"),
  ];
  const body = `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="6000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>${sidebarParagraphs.join(
    ""
  )}</w:tc><w:tc><w:tcPr><w:tcW w:w="6000" w:type="dxa"/></w:tcPr>${mainParagraphs.join(
    ""
  )}</w:tc></w:tr></w:tbl>`;
  const xml = documentXml(body);
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const tablePath = "/w:document[1]/w:body[1]/w:tbl[1]";
  const leftPath = (index) =>
    `${tablePath}/w:tr[1]/w:tc[1]/w:p[${index}]`;
  const rightPath = (index) =>
    `${tablePath}/w:tr[1]/w:tc[2]/w:p[${index}]`;
  const mapping = {
    sections: [
      sectionMapping(leftPath(4), "CONTACT", ["name", "email", "phone"], ["CONTACT"], ["EMAIL", "PHONE"]),
      sectionMapping(leftPath(9), "SKILLS", "technicalSkills", ["SKILLS"]),
      sectionMapping(rightPath(3), "PROFILE", "professionalSummary", ["PROFILE"]),
      sectionMapping(rightPath(5), "WORK EXPERIENCE", "workExperience", ["WORK EXPERIENCE"], ["Role", "Organization", "Duration", "Responsibilities"]),
      sectionMapping(rightPath(10), "PROJECTS", "projects", ["PROJECTS"], ["Project", "Role", "Tools Used", "Duration", "Description", "Responsibilities"]),
      sectionMapping(rightPath(17), "EDUCATION", "education", ["EDUCATION"], ["Degree", "Institution", "Year"]),
      sectionMapping(rightPath(21), "CERTIFICATIONS", "certifications", ["CERTIFICATIONS"], ["Certification", "Issuer", "Date"]),
      sectionMapping(rightPath(25), "ACHIEVEMENTS", "achievements", ["ACHIEVEMENTS"]),
    ],
  };
  const analysis = {
    sections: mapping.sections.map((section) => ({
      name: section.templateSectionName,
      headings: section.headings,
      labels: section.labels,
    })),
  };
  const candidate = {
    name: "Prity Candidate",
    professionalTitle: "Data Scientist",
    email: "prity@example.com",
    phone: "+91 98765 43210",
    professionalSummary: ["Candidate summary"],
    technicalSkills: { Analytics: ["SQL", "Python"] },
    workExperience: [
      {
        role: "Senior Analyst",
        organization: "Candidate Co One",
        duration: "2021–2023",
        responsibilities: ["Built reports", "Improved data quality"],
      },
      {
        role: "Data Scientist",
        organization: "Candidate Co Two",
        duration: "2023–Present",
        responsibilities: ["Created models"],
      },
    ],
    projects: [
      {
        project: "Candidate Project One",
        role: "Lead",
        toolsUsed: ["Python"],
        duration: "2022",
        description: "Analysis",
        responsibilities: ["Delivered dashboard"],
      },
      {
        project: "Candidate Project Two",
        role: "Contributor",
        toolsUsed: ["SQL"],
        duration: "2023",
        description: "Reporting",
        responsibilities: ["Automated metrics"],
      },
    ],
    education: [
      {
        degree: "BSc Mathematics",
        institution: "Candidate University",
        year: "2020",
      },
    ],
    certifications: [
      {
        name: "Data Certificate",
        issuer: "Candidate Institute",
        date: "2024",
      },
    ],
    achievements: ["Candidate award"],
  };
  const template = createDocx(xml, [
    { id: "rIdPhoto", name: "photo.png" },
    { id: "rIdLogo", name: "logo.png" },
    { id: "rIdIcon", name: "icon.png" },
  ]);
  const output = await renderWithoutLogs(
    template,
    candidate,
    analysis,
    mapping
  );
  const result = await readOutput(output);
  const outputText = result.texts.join("\n");

  for (const sample of [
    "Template Person",
    "Template Title",
    "sample@example.com",
    "Template Skill",
    "Template summary",
    "Company Name",
    "Template Task",
    "Project Name",
    "Template Project Details",
    "Template Degree",
    "Template Credential",
    "Template Achievement",
  ]) {
    assert.equal(outputText.includes(sample), false, `sample content leaked: ${sample}`);
  }
  for (const value of [
    "Prity Candidate",
    "Data Scientist",
    "prity@example.com",
    "+91 98765 43210",
    "Candidate Co One",
    "Candidate Co Two",
    "Candidate Project One",
    "Candidate Project Two",
    "Candidate University",
    "Candidate Institute",
    "Candidate award",
  ]) {
    assert.equal(
      outputText.includes(value),
      true,
      `candidate value missing: ${value}\n${outputText}`
    );
  }
  assert.equal((outputText.match(/Senior Analyst/g) || []).length, 1);
  assert.equal((outputText.match(/Candidate Project One/g) || []).length, 1);
  assert.equal((outputText.match(/Role:/g) || []).length, 4);
  assert.equal((outputText.match(/Organization:/g) || []).length, 2);
  assert.equal((outputText.match(/Tools Used:/g) || []).length, 2);
  assert.equal((outputText.match(/Duration:/g) || []).length, 4);
  assert.match(result.xml, /w:tblLayout w:type="fixed"/);
  assert.match(result.xml, /w:gridCol w:w="3000"/);
  assert.match(result.xml, /w:sz w:val="42"/);
  assert.match(result.xml, /w:sz w:val="18"/);

  const outputRelationships = result.zip
    .file("word/_rels/document.xml.rels")
    .asText();
  assert.equal(outputRelationships.includes("rIdPhoto"), false);
  assert.equal(outputRelationships.includes("rIdLogo"), true);
  assert.equal(outputRelationships.includes("rIdIcon"), true);
  assert.equal(result.zip.file("word/media/photo.png"), null);
  assert.ok(result.zip.file("word/media/logo.png"));
  assert.ok(result.zip.file("word/media/icon.png"));
  assert.doesNotMatch(result.xml, /cx="1005840" cy="1188720"/);
  assert.match(result.xml, /cx="3474720" cy="640080"/);
  assert.match(result.xml, /r:embed="rIdLogo"/);
  assert.match(result.xml, /r:embed="rIdIcon"/);
  const pictures = Array.from(
    result.document.getElementsByTagNameNS(PICTURE_NAMESPACE, "pic")
  );
  assert.equal(pictures.length, 2);
  assert.equal(
    result.document.getElementsByTagNameNS(PICTURE_NAMESPACE, "blipFill")
      .length,
    pictures.length
  );
  for (const picture of pictures) {
    const blipFills = Array.from(
      picture.getElementsByTagNameNS(PICTURE_NAMESPACE, "blipFill")
    );
    assert.equal(blipFills.length, 1);
    assert.equal(
      blipFills[0].getElementsByTagNameNS(DRAWING_NAMESPACE, "blip").length,
      1
    );
  }
  assert.equal(
    result.document.getElementsByTagNameNS(WORD_NAMESPACE, "drawing").length,
    2
  );
  const cells = Array.from(
    result.document.getElementsByTagNameNS(WORD_NAMESPACE, "tc")
  );
  const portraitParagraph = cells[0].getElementsByTagNameNS(
    WORD_NAMESPACE,
    "p"
  )[0];
  assert.ok(portraitParagraph.getElementsByTagNameNS(WORD_NAMESPACE, "pPr").length);
  assert.equal(
    portraitParagraph.getElementsByTagNameNS(WORD_NAMESPACE, "drawing").length,
    0
  );
  assert.match(result.xml, /w:spacing w:after="40"/);
});

for (const {
  candidateGeometry,
  templateGeometry,
  description,
} of [
  {
    candidateGeometry: "ellipse",
    templateGeometry: "rect",
    description: "circular source photo in a square template shape",
  },
  {
    candidateGeometry: "rect",
    templateGeometry: "ellipse",
    description: "square source photo in a circular template shape",
  },
  {
    candidateGeometry: "rect",
    templateGeometry: "roundRect",
    description: "rectangular source photo in a rounded template shape",
  },
  {
    candidateGeometry: "rect",
    templateGeometry: "ellipse",
    description: "rectangular source photo in an elliptical template shape",
  },
]) {
  test(`preserves ${description}`, async () => {
    const candidateProfileImage = await extractCandidatePhoto(
      candidateGeometry
    );
    assert.ok(candidateProfileImage);
    assert.equal("geometry" in candidateProfileImage, false);

    const template = profileTemplate(
      profileImageParagraph({
        relationshipId: "template-photo-rel",
        name: "Profile Photo Placeholder",
        geometry: templateGeometry,
        width: 1.55,
        height: 1.8,
        anchored: true,
      }),
      [{ id: "template-photo-rel", name: "sample-photo.png" }]
    );
    const output = await renderWithoutLogs(
      template,
      {},
      { sections: [] },
      { sections: [] },
      { candidateProfileImage }
    );
    const result = await readOutput(output);
    const picture = result.document.getElementsByTagNameNS(
      PICTURE_NAMESPACE,
      "pic"
    )[0];
    const geometry = picture.getElementsByTagNameNS(
      DRAWING_NAMESPACE,
      "prstGeom"
    )[0];
    const blip = picture.getElementsByTagNameNS(
      DRAWING_NAMESPACE,
      "blip"
    )[0];
    const relationshipId = blip.getAttributeNS(
      OFFICE_RELATIONSHIP_NAMESPACE,
      "embed"
    );
    const relationship = getPackageRelationships(result.zip).find(
      (item) => item.getAttribute("Id") === relationshipId
    );
    const candidateMediaPath = `word/${relationship.getAttribute("Target")}`;

    assert.equal(geometry.getAttribute("prst"), templateGeometry);
    assert.match(result.xml, /cx="1417320" cy="1645920"/);
    assert.match(result.xml, /a:srcRect l="1000" t="2000" r="3000" b="4000"/);
    assert.match(result.xml, /wp:positionH relativeFrom="column"/);
    assert.match(result.xml, /<wp:posOffset>12345<\/wp:posOffset>/);
    assert.match(result.xml, /<wp:posOffset>67890<\/wp:posOffset>/);
    assert.match(result.xml, /w:tblW w:w="9000" w:type="dxa"/);
    assert.match(result.xml, /w:tblLayout w:type="fixed"/);
    assert.ok(relationship);
    assert.match(
      relationship.getAttribute("Target"),
      /^media\/candidate-profile-[0-9a-f]+\.png$/
    );
    assert.deepEqual(
      result.zip.file(candidateMediaPath).asNodeBuffer(),
      candidateProfileImage.data
    );
    assert.equal(result.zip.file("word/media/sample-photo.png"), null);
    assertDocumentImageRelationshipsResolve(result);
  });
}

test("bakes a source DOCX 180-degree image transform into candidate pixels", async () => {
  const sourcePixels = await createOrientationGrid();
  const { pixels } = await renderProfileImage({
    data: sourcePixels,
    contentType: "image/png",
    extension: "png",
    sourceTransform: { rotation: 180, flipH: false, flipV: false },
  });

  assert.equal(pixels.info.width, 2);
  assert.equal(pixels.info.height, 2);
  assert.deepEqual(getGridPixels(pixels), [
    [255, 255, 0, 255],
    [0, 0, 255, 255],
    [0, 255, 0, 255],
    [255, 0, 0, 255],
  ]);
});

for (const { description, sourceTransform, expected } of [
  {
    description: "horizontal flip",
    sourceTransform: { rotation: 0, flipH: true, flipV: false },
    expected: [
      [0, 255, 0, 255],
      [255, 0, 0, 255],
      [255, 255, 0, 255],
      [0, 0, 255, 255],
    ],
  },
  {
    description: "vertical flip",
    sourceTransform: { rotation: 0, flipH: false, flipV: true },
    expected: [
      [0, 0, 255, 255],
      [255, 255, 0, 255],
      [255, 0, 0, 255],
      [0, 255, 0, 255],
    ],
  },
  {
    description: "combined rotation and flips",
    sourceTransform: { rotation: 90, flipH: true, flipV: true },
    expected: [
      [0, 255, 0, 255],
      [255, 255, 0, 255],
      [255, 0, 0, 255],
      [0, 0, 255, 255],
    ],
  },
]) {
  test(`applies a source ${description} exactly once`, async () => {
    const { pixels, metadata } = await renderProfileImage({
      data: await createOrientationGrid(),
      contentType: "image/png",
      extension: "png",
      sourceTransform,
    });

    assert.deepEqual(getGridPixels(pixels), expected);
    assert.equal(metadata.orientation, undefined);
  });
}

test("keeps an upright untransformed candidate image unchanged", async () => {
  const original = await createOrientationGrid();
  const { image, pixels, metadata } = await renderProfileImage({
    data: original,
    contentType: "image/png",
    extension: "png",
  });

  assert.deepEqual(image, original);
  assert.deepEqual(getGridPixels(pixels), [
    [255, 0, 0, 255],
    [0, 255, 0, 255],
    [0, 0, 255, 255],
    [255, 255, 0, 255],
  ]);
  assert.equal(metadata.orientation, undefined);
});

test("applies EXIF orientation once and removes stale orientation metadata", async () => {
  const colors = [
    [255, 0, 0, 255],
    [0, 255, 0, 255],
    [0, 0, 255, 255],
    [255, 255, 0, 255],
  ];
  const width = 80;
  const height = 40;
  const raw = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const color = colors[(y >= height / 2 ? 2 : 0) + (x >= width / 2 ? 1 : 0)];
      raw.set(color, (y * width + x) * 4);
    }
  }
  const source = await sharp(
    raw,
    { raw: { width, height, channels: 4 } }
  )
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 100, chromaSubsampling: "4:4:4" })
    .toBuffer();
  assert.equal((await sharp(source).metadata()).orientation, 6);

  const { pixels, metadata } = await renderProfileImage({
    data: source,
    contentType: "image/jpeg",
    extension: "jpg",
  });

  assert.equal(metadata.width, height);
  assert.equal(metadata.height, width);
  assert.equal(metadata.orientation, undefined);
  const expected = [
    [0, 0, 255],
    [255, 0, 0],
    [255, 255, 0],
    [0, 255, 0],
  ];
  const samplePoints = [
    [10, 20],
    [30, 20],
    [10, 60],
    [30, 60],
  ];
  samplePoints.forEach(([x, y], index) => {
    const offset = (y * pixels.info.width + x) * 4;
    for (let channel = 0; channel < 3; channel += 1) {
      assert.ok(
        Math.abs(pixels.data[offset + channel] - expected[index][channel]) < 25,
        `EXIF orientation pixel ${index}, channel ${channel} was not rotated correctly`
      );
    }
  });
});

test("extracts a VML-rotated candidate image and renders the transformed pixels once", async () => {
  const colors = [
    [255, 0, 0, 255],
    [0, 255, 0, 255],
    [0, 0, 255, 255],
    [255, 255, 0, 255],
  ];
  const sourcePixels = await createRgbaPng(2, 2, (x, y) => colors[y * 2 + x]);
  const candidateDocx = createDocx(
    documentXml(
      `<w:p><w:r><w:pict><v:shape title="Profile Photo" style="width:1in;height:1.2in;rotation:180"><v:imagedata r:id="candidate-photo-rel"/></v:shape></w:pict></w:r></w:p>`
    ),
    [
      {
        id: "candidate-photo-rel",
        name: "candidate-photo.png",
        data: sourcePixels,
      },
    ]
  );
  const extracted = await extractCandidateProfileImage(candidateDocx);
  assert.deepEqual(extracted.sourceTransform, {
    rotation: 180,
    flipH: false,
    flipV: false,
  });

  const { pixels, metadata } = await renderProfileImage(extracted);

  assert.deepEqual(getGridPixels(pixels), [
    [255, 255, 0, 255],
    [0, 0, 255, 255],
    [0, 255, 0, 255],
    [255, 0, 0, 255],
  ]);
  assert.equal(metadata.orientation, undefined);
});

test("applies a circular transparent template mask to the original candidate pixels", async () => {
  const candidateData = await createCandidateGradient();
  const maskData = await createShapeMaskPng("circle");
  const template = profileTemplate(
    profileImageParagraph({
      relationshipId: "template-mask",
      name: "Profile Photo Placeholder",
      geometry: "rect",
      width: 1.55,
      height: 1.8,
      anchored: true,
    }),
    [{ id: "template-mask", name: "circular-mask.png", data: maskData }]
  );
  const output = await renderWithoutLogs(
    template,
    {},
    { sections: [] },
    { sections: [] },
    {
      candidateProfileImage: {
        data: candidateData,
        contentType: "image/png",
        extension: "png",
      },
    }
  );
  const result = await readOutput(output);
  const image = getImageBufferForPicture(result);
  const { data, info } = await sharp(image)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  assert.equal(info.width, 64);
  assert.equal(info.height, 64);
  assert.equal(data[3], 0);
  assert.equal(data[(32 * info.width + 32) * 4 + 3], 255);
  assert.deepEqual(
    Array.from(data.subarray((32 * info.width + 32) * 4, (32 * info.width + 32) * 4 + 3)),
    [96, 96, 100]
  );
  assert.match(result.xml, /cx="1417320" cy="1645920"/);
  assert.match(result.xml, /a:srcRect l="1000" t="2000" r="3000" b="4000"/);
  assert.match(result.xml, /wp:positionH relativeFrom="column"/);
  assertDocumentImageRelationshipsResolve(result);
});

test("preserves a rounded-rectangle transparent template mask", async () => {
  const template = profileTemplate(
    profileImageParagraph({
      relationshipId: "rounded-mask",
      name: "Profile Photo Placeholder",
      geometry: "rect",
    }),
    [
      {
        id: "rounded-mask",
        name: "rounded-mask.png",
        data: await createShapeMaskPng("rounded-rectangle"),
      },
    ]
  );
  const output = await renderWithoutLogs(
    template,
    {},
    { sections: [] },
    { sections: [] },
    {
      candidateProfileImage: {
        data: await createCandidateGradient(),
        contentType: "image/png",
        extension: "png",
      },
    }
  );
  const result = await readOutput(output);
  const { data, info } = await sharp(getImageBufferForPicture(result))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  assert.equal(data[3], 0);
  assert.equal(data[(32 * info.width) * 4 + 3], 255);
  assert.equal(data[(32 * info.width + 32) * 4 + 3], 255);
  assertDocumentImageRelationshipsResolve(result);
});

test("uses a square template instead of the candidate image's circular alpha", async () => {
  const candidateData = await createRgbaPng(64, 64, (x, y) => {
    const distance = Math.hypot(x + 0.5 - 32, y + 0.5 - 32);
    return [x * 3, y * 3, 100, distance < 30 ? 255 : 0];
  });
  const template = profileTemplate(
    profileImageParagraph({
      relationshipId: "square-template",
      name: "Profile Photo Placeholder",
      geometry: "rect",
    }),
    [
      {
        id: "square-template",
        name: "square-placeholder.png",
        data: await createRgbaPng(64, 64, () => [255, 255, 255, 255]),
      },
    ]
  );
  const output = await renderWithoutLogs(
    template,
    {},
    { sections: [] },
    { sections: [] },
    {
      candidateProfileImage: {
        data: candidateData,
        contentType: "image/png",
        extension: "png",
      },
    }
  );
  const result = await readOutput(output);
  const { data, info } = await sharp(getImageBufferForPicture(result))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  assert.equal(data[3], 255);
  assert.equal(data[(32 * info.width + 32) * 4 + 3], 255);
  assert.deepEqual(
    Array.from(data.subarray((32 * info.width + 32) * 4, (32 * info.width + 32) * 4 + 3)),
    [96, 96, 100]
  );
  assertDocumentImageRelationshipsResolve(result);
});

test("preserves the alpha mask in the stored maroon template fixture", async (t) => {
  const metadataUrl = new URL(
    "../../../../storage/custom-templates/metadata.json",
    import.meta.url
  );
  let templateFile;
  try {
    const metadata = JSON.parse(await readFile(metadataUrl, "utf8"));
    const templates = Array.isArray(metadata) ? metadata : metadata.templates;
    const templateMetadata = templates.find(
      ({ originalFileName }) =>
        originalFileName === "Resume_4_Maroon_Sections.docx"
    );
    if (!templateMetadata) {
      t.skip("stored maroon template fixture is unavailable");
      return;
    }
    templateFile = await readFile(
      new URL(`../../../../${templateMetadata.storedPath}`, import.meta.url)
    );
  } catch (error) {
    if (error.code === "ENOENT") {
      t.skip("stored maroon template fixture is unavailable");
      return;
    }
    throw error;
  }

  const output = await renderWithoutLogs(
    new Blob([templateFile], {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    }),
    {},
    { sections: [] },
    { sections: [] },
    {
      candidateProfileImage: {
        data: await createCandidateGradient(),
        contentType: "image/png",
        extension: "png",
      },
    }
  );
  const result = await readOutput(output);
  const { data, info } = await sharp(getImageBufferForPicture(result))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  assert.equal(info.width, 600);
  assert.equal(info.height, 600);
  assert.equal(data[3], 0);
  assert.equal(data[(300 * info.width + 300) * 4 + 3], 255);
  assertDocumentImageRelationshipsResolve(result);
});

test("chooses the explicitly labeled profile placeholder and keeps unrelated graphics", async () => {
  const candidateProfileImage = await extractCandidatePhoto("ellipse");
  const template = profileTemplate(
    [
      profileImageParagraph({
        relationshipId: "rIdExplicitPhoto",
        name: "Profile Photo",
        geometry: "roundRect",
      }),
      profileImageParagraph({
        relationshipId: "rIdGenericPhoto",
        name: "Picture 2",
        geometry: "rect",
      }),
      imageParagraph(3, "Company Logo", 3.8, 0.7, "rIdCompanyLogo"),
    ].join(""),
    [
      { id: "rIdExplicitPhoto", name: "template-photo.png" },
      { id: "rIdGenericPhoto", name: "generic-placeholder.png" },
      { id: "rIdCompanyLogo", name: "company-logo.png" },
    ]
  );
  const output = await renderWithoutLogs(
    template,
    {},
    { sections: [] },
    { sections: [] },
    { candidateProfileImage }
  );
  const result = await readOutput(output);
  const pictures = Array.from(
    result.document.getElementsByTagNameNS(PICTURE_NAMESPACE, "pic")
  );
  const relationships = getPackageRelationships(result.zip);
  const pictureRelationships = pictures.map((picture) => {
    const blip = picture.getElementsByTagNameNS(
      DRAWING_NAMESPACE,
      "blip"
    )[0];
    const relationshipId = blip.getAttributeNS(
      OFFICE_RELATIONSHIP_NAMESPACE,
      "embed"
    );
    const relationship = relationships.find(
      (item) => item.getAttribute("Id") === relationshipId
    );
    return {
      relationshipId,
      target: relationship?.getAttribute("Target"),
      geometry: picture
        .getElementsByTagNameNS(DRAWING_NAMESPACE, "prstGeom")[0]
        ?.getAttribute("prst"),
    };
  });

  assert.equal(pictureRelationships.length, 2);
  assert.ok(
    pictureRelationships.some(
      ({ target, geometry }) =>
        /^media\/candidate-profile-[0-9a-f]+\.png$/.test(target || "") &&
        geometry === "roundRect"
    )
  );
  assert.ok(
    pictureRelationships.some(
      ({ relationshipId }) => relationshipId === "rIdCompanyLogo"
    )
  );
  assert.ok(
    relationships.some(
      (relationship) =>
        relationship.getAttribute("Id") === "rIdCompanyLogo"
    )
  );
  assert.equal(
    relationships.some(
      (relationship) =>
        relationship.getAttribute("Id") === "rIdGenericPhoto"
    ),
    false
  );
  assert.ok(result.zip.file("word/media/company-logo.png"));
  assert.equal(result.zip.file("word/media/generic-placeholder.png"), null);
  assertDocumentImageRelationshipsResolve(result);
});

test("removes a template photo placeholder when no candidate image is available", async () => {
  const template = profileTemplate(
    profileImageParagraph({
      relationshipId: "rIdTemplatePhoto",
      name: "Profile Photo",
      geometry: "ellipse",
    }),
    [{ id: "rIdTemplatePhoto", name: "sample-profile.png" }]
  );
  const output = await renderWithoutLogs(
    template,
    {},
    { sections: [] },
    { sections: [] }
  );
  const result = await readOutput(output);
  const cells = Array.from(
    result.document.getElementsByTagNameNS(WORD_NAMESPACE, "tc")
  );

  assert.equal(
    result.document.getElementsByTagNameNS(WORD_NAMESPACE, "drawing").length,
    0
  );
  assert.equal(
    cells[0].getElementsByTagNameNS(WORD_NAMESPACE, "p").length,
    1
  );
  assert.equal(
    result.zip.file("word/media/sample-profile.png"),
    null
  );
  assert.equal(
    getPackageRelationships(result.zip).some(
      (relationship) =>
        relationship.getAttribute("Id") === "rIdTemplatePhoto"
    ),
    false
  );
});

test("does not add the candidate photo when the template has no profile placeholder", async () => {
  const candidateProfileImage = await extractCandidatePhoto("ellipse");
  const template = profileTemplate(
    imageParagraph(3, "Company Logo", 3.8, 0.7, "rIdCompanyLogo"),
    [{ id: "rIdCompanyLogo", name: "company-logo.png" }]
  );
  const output = await renderWithoutLogs(
    template,
    {},
    { sections: [] },
    { sections: [] },
    { candidateProfileImage }
  );
  const result = await readOutput(output);

  assert.equal(
    Object.keys(result.zip.files).some((name) =>
      /candidate-profile-[0-9a-f]+\.png$/.test(name)
    ),
    false
  );
  assert.ok(result.zip.file("word/media/company-logo.png"));
  assertDocumentImageRelationshipsResolve(result);
});

test("renders a single-column template without images and retains its paragraph style", async () => {
  const body = [
    paragraph("Sample Name", "NameStyle", 36),
    heading("SUMMARY"),
    paragraph("Sample summary", "SummaryStyle", 22),
    heading("PROJECTS"),
    paragraph("Sample project point", "ListBullet", 18),
  ].join("");
  const xml = documentXml(body);
  const path = (index) => `/w:document[1]/w:body[1]/w:p[${index}]`;
  const mapping = {
    sections: [
      {
        ...sectionMapping(path(2), "SUMMARY", "professionalSummary", ["SUMMARY"]),
        sourceElement: {
          type: "paragraph",
          path: path(2),
          order: 2,
        },
      },
      {
        ...sectionMapping(path(4), "PROJECTS", "projects", ["PROJECTS"], ["Project", "Description"]),
        sourceElement: {
          type: "paragraph",
          path: path(4),
          order: 4,
        },
      },
    ],
  };
  const candidate = {
    name: "Alex Rivera",
    professionalSummary: ["Concise candidate summary"],
    projects: [
      {
        project: "Real Project",
        role: "Analyst",
        duration: "2025",
        toolsUsed: ["Python"],
        description: "Real project detail",
        responsibilities: ["Built reports"],
      },
    ],
  };
  const output = await renderWithoutLogs(
    createDocx(xml),
    candidate,
    { sections: [] },
    mapping
  );
  const result = await readOutput(output);
  const outputText = result.texts.join("\n");
  assert.equal(outputText.includes("Sample"), false);
  assert.equal(outputText.includes("Alex Rivera"), true);
  assert.equal(outputText.includes("Real Project"), true);
  assert.equal(/(?:Role|Organization|Tools Used|Duration|Responsibilities):/.test(outputText), false);
  assert.match(result.xml, /w:sz w:val="22"/);
  assert.match(result.xml, /w:sz w:val="18"/);
  assert.equal(Object.keys(result.zip.files).some((name) => name.includes("media/")), false);
});

test("keeps a true data table header and uses its row prototype", async () => {
  const table = `<w:tbl><w:tblPr><w:tblStyle w:val="ResumeTable"/><w:tblW w:w="9000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="2250"/><w:gridCol w:w="2250"/><w:gridCol w:w="2250"/><w:gridCol w:w="2250"/></w:tblGrid><w:tr><w:tc>${paragraph("WORK EXPERIENCE", "Heading2", 28)}</w:tc></w:tr><w:tr>${["Role", "Organization", "Duration", "Responsibilities"]
    .map((value) => `<w:tc>${paragraph(value, "TableHeader", 20)}</w:tc>`)
    .join("")}</w:tr><w:tr><w:trPr><w:cantSplit/></w:trPr>${[
    "Sample Role",
    "Sample Company",
    "Sample Dates",
    "Sample Duties",
  ]
    .map((value) => `<w:tc>${paragraph(value, "TableBody", 18)}</w:tc>`)
    .join("")}</w:tr></w:tbl>`;
  const xml = documentXml(`${heading("WORK EXPERIENCE")}${table}`);
  const mapping = {
    sections: [
      {
        templateSectionName: "WORK EXPERIENCE",
        candidateDataField: "workExperience",
        contentType: "experience",
        headings: ["WORK EXPERIENCE"],
        labels: [],
        sourceElement: {
          type: "paragraph",
          path: "/w:document[1]/w:body[1]/w:p[1]",
          order: 1,
        },
      },
    ],
  };
  const candidate = {
    workExperience: [
      {
        role: "Engineer One",
        organization: "Org One",
        duration: "2021–2023",
        responsibilities: ["Built services"],
      },
      {
        role: "Engineer Two",
        organization: "Org Two",
        duration: "2023–Present",
        responsibilities: ["Maintained systems"],
      },
    ],
  };
  const output = await renderWithoutLogs(
    createDocx(xml),
    candidate,
    {
      sections: [
        { name: "WORK EXPERIENCE", headings: ["WORK EXPERIENCE"] },
      ],
    },
    mapping
  );
  const result = await readOutput(output);
  const text = result.texts.join("\n");
  assert.equal(text.includes("Sample"), false);
  assert.equal((text.match(/Engineer One/g) || []).length, 1);
  assert.equal((text.match(/Engineer Two/g) || []).length, 1);
  assert.equal((text.match(/WORK EXPERIENCE/g) || []).length, 2);
  assert.match(result.xml, /w:tblStyle w:val="ResumeTable"/);
  assert.match(result.xml, /w:cantSplit/);
  assert.equal(result.document.getElementsByTagNameNS(WORD_NAMESPACE, "tr").length, 4);
});

test("renders mapped sections into their own sibling cells without changing the table layout", async () => {
  const table = `<w:tbl><w:tblPr><w:tblW w:w="8000" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="single" w:sz="8"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="6000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/><w:shd w:fill="DDEEFF"/></w:tcPr>${heading(
    "PROFILE"
  )}</w:tc><w:tc><w:tcPr><w:tcW w:w="6000" w:type="dxa"/></w:tcPr>${paragraph(
    "Template summary",
    "SummaryStyle",
    22
  )}</w:tc></w:tr><w:tr><w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/><w:shd w:fill="DDEEFF"/></w:tcPr>${heading(
    "PROJECTS"
  )}</w:tc><w:tc><w:tcPr><w:tcW w:w="6000" w:type="dxa"/></w:tcPr>${[
    paragraph("Project: Template project", "ProjectStyle", 18),
    paragraph("Role: Template role", "RoleStyle", 18),
    paragraph("Tools Used: Template tools", "ToolsStyle", 18),
    paragraph("Duration: Template dates", "DurationStyle", 18),
    paragraph("Description: Template description", "DescriptionStyle", 18),
    paragraph("Responsibilities: Template duties", "ListBullet", 18),
  ].join("")}</w:tc></w:tr></w:tbl>`;
  const xml = documentXml(table);
  const template = createDocx(xml);
  const structure = await readCustomTemplateDocumentStructure(template);
  const mapping = mapCustomTemplateSections(
    {
      sections: [
        {
          name: "PROFILE",
          headings: ["PROFILE"],
          contentType: "summary",
        },
        {
          name: "PROJECTS",
          headings: ["PROJECTS"],
          contentType: "projects",
          labels: [
            "Project",
            "Role",
            "Tools Used",
            "Duration",
            "Description",
            "Responsibilities",
          ],
        },
      ],
    },
    structure
  );
  const [profile, projects] = mapping.sections;
  assert.equal(profile.targetLocation.status, "resolved");
  assert.equal(projects.targetLocation.status, "resolved");
  assert.notEqual(
    profile.targetLocation.destination.cellPaths[0],
    profile.targetLocation.source.cellPath
  );
  assert.notEqual(
    projects.targetLocation.destination.cellPaths[0],
    projects.targetLocation.source.cellPath
  );

  const output = await renderWithoutLogs(
    template,
    {
      professionalSummary: ["Candidate summary"],
      projects: [
        {
          project: "Candidate project",
          role: "Candidate role",
          toolsUsed: ["Candidate tools"],
          duration: "Candidate dates",
          description: "Candidate description",
          responsibilities: ["Candidate duties"],
        },
      ],
    },
    { sections: [] },
    mapping
  );
  const result = await readOutput(output);
  const cells = Array.from(
    result.document.getElementsByTagNameNS(WORD_NAMESPACE, "tc")
  );
  const getCellText = (cell) =>
    Array.from(cell.getElementsByTagNameNS(WORD_NAMESPACE, "t"))
      .map((text) => text.textContent || "")
      .join("");

  assert.equal(getCellText(cells[0]), "PROFILE");
  assert.equal(getCellText(cells[1]), "Candidate summary");
  assert.equal(getCellText(cells[2]), "PROJECTS");
  assert.match(getCellText(cells[3]), /Project: Candidate project/);
  assert.match(getCellText(cells[3]), /Role: Candidate role/);
  assert.match(getCellText(cells[3]), /Tools Used: Candidate tools/);
  assert.match(getCellText(cells[3]), /Duration: Candidate dates/);
  assert.match(getCellText(cells[3]), /Description: Candidate description/);
  assert.match(getCellText(cells[3]), /Responsibilities: Candidate duties/);
  for (const sample of [
    "Template summary",
    "Template project",
    "Template role",
    "Template tools",
    "Template dates",
    "Template description",
    "Template duties",
  ]) {
    assert.equal(result.xml.includes(sample), false, `sample content leaked: ${sample}`);
  }
  assert.equal(result.document.getElementsByTagNameNS(WORD_NAMESPACE, "tr").length, 2);
  assert.equal(cells.length, 4);
  assert.match(result.xml, /w:tblW w:w="8000" w:type="dxa"/);
  assert.match(result.xml, /w:tblLayout w:type="fixed"/);
  assert.match(result.xml, /w:gridCol w:w="2000"/);
  assert.match(result.xml, /w:gridCol w:w="6000"/);
  assert.match(result.xml, /w:shd w:fill="DDEEFF"/);
  assert.match(result.xml, /w:top w:val="single" w:sz="8"/);
});

test("keeps multiple empty mapped cells valid and preserves their paragraph formatting", async () => {
  const table = `<w:tbl><w:tblPr><w:tblW w:w="8000" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="single" w:sz="8"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="6000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/><w:shd w:fill="DDEEFF"/></w:tcPr>${heading(
    "PROJECTS"
  )}</w:tc><w:tc><w:tcPr><w:tcW w:w="6000" w:type="dxa"/></w:tcPr>${[
    paragraph("Project: Template project", "ProjectStyle", 18),
    paragraph("Description: Template description", "DescriptionStyle", 18),
  ].join("")}</w:tc></w:tr><w:tr><w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/><w:shd w:fill="DDEEFF"/></w:tcPr>${heading(
    "EDUCATION"
  )}</w:tc><w:tc><w:tcPr><w:tcW w:w="6000" w:type="dxa"/></w:tcPr>${[
    paragraph("Degree: Template degree", "DegreeStyle", 18),
    paragraph("Institution: Template school", "InstitutionStyle", 18),
  ].join("")}</w:tc></w:tr></w:tbl>`;
  const template = createDocx(documentXml(table));
  const structure = await readCustomTemplateDocumentStructure(template);
  const mapping = mapCustomTemplateSections(
    {
      sections: [
        {
          name: "PROJECTS",
          headings: ["PROJECTS"],
          contentType: "projects",
          labels: ["Project", "Description"],
        },
        {
          name: "EDUCATION",
          headings: ["EDUCATION"],
          contentType: "education",
          labels: ["Degree", "Institution"],
        },
      ],
    },
    structure
  );
  const output = await renderWithoutLogs(
    template,
    { projects: [], education: [] },
    { sections: [] },
    mapping
  );
  const result = await readOutput(output);
  const cells = Array.from(
    result.document.getElementsByTagNameNS(WORD_NAMESPACE, "tc")
  );
  const getCellText = (cell) =>
    Array.from(cell.getElementsByTagNameNS(WORD_NAMESPACE, "t"))
      .map((text) => text.textContent || "")
      .join("");

  assert.equal(getCellText(cells[0]), "PROJECTS");
  assert.equal(getCellText(cells[2]), "EDUCATION");
  assert.equal(getCellText(cells[1]).trim(), "");
  assert.equal(getCellText(cells[3]).trim(), "");
  for (const sample of [
    "Template project",
    "Template description",
    "Template degree",
    "Template school",
  ]) {
    assert.equal(result.xml.includes(sample), false, `sample content leaked: ${sample}`);
  }
  assert.match(result.xml, /w:tblW w:w="8000" w:type="dxa"/);
  assert.match(result.xml, /w:tblLayout w:type="fixed"/);
  assert.match(result.xml, /w:gridCol w:w="2000"/);
  assert.match(result.xml, /w:gridCol w:w="6000"/);
  assert.match(result.xml, /w:shd w:fill="DDEEFF"/);
  assert.match(result.xml, /w:top w:val="single" w:sz="8"/);
  assert.match(getCellText(cells[1]), /^$/);
  assert.equal(
    cells[1].getElementsByTagNameNS(WORD_NAMESPACE, "p")[0]
      .getElementsByTagNameNS(WORD_NAMESPACE, "pStyle")[0]
      .getAttributeNS(WORD_NAMESPACE, "val"),
    "ProjectStyle"
  );
  assert.equal(
    cells[3].getElementsByTagNameNS(WORD_NAMESPACE, "p")[0]
      .getElementsByTagNameNS(WORD_NAMESPACE, "pStyle")[0]
      .getAttributeNS(WORD_NAMESPACE, "val"),
    "DegreeStyle"
  );
});

test("renders targetLocation paragraph destinations without changing paragraph templates", async () => {
  const xml = documentXml(
    [
      heading("SUMMARY"),
      paragraph("Template summary", "SummaryStyle", 22),
      heading("PROJECTS"),
      paragraph("Project: Template project", "ProjectStyle", 18),
    ].join("")
  );
  const structure = await readCustomTemplateDocumentStructure(createDocx(xml));
  const mapping = mapCustomTemplateSections(
    {
      sections: [
        {
          name: "SUMMARY",
          headings: ["SUMMARY"],
          contentType: "summary",
        },
        {
          name: "PROJECTS",
          headings: ["PROJECTS"],
          contentType: "projects",
          labels: ["Project"],
        },
      ],
    },
    structure
  );
  const output = await renderWithoutLogs(
    createDocx(xml),
    {
      professionalSummary: ["Candidate summary"],
      projects: [{ project: "Candidate project" }],
    },
    { sections: [] },
    mapping
  );
  const result = await readOutput(output);
  const text = result.texts.join("\n");

  assert.equal(text.includes("Template summary"), false);
  assert.equal(text.includes("Template project"), false);
  assert.equal((text.match(/Candidate summary/g) || []).length, 1);
  assert.equal((text.match(/Candidate project/g) || []).length, 1);
  assert.equal(text.includes("SUMMARY"), true);
  assert.equal(text.includes("PROJECTS"), true);
});

test("does not add headings or content for candidate fields absent from the template", async () => {
  const xml = documentXml(
    [
      heading("EDUCATION"),
      paragraph("Template education content", "EducationStyle", 18),
    ].join("")
  );
  const output = await renderWithoutLogs(
    createDocx(xml),
    {
      projects: [{ project: "Candidate Project" }],
      certifications: [{ name: "Candidate Certification" }],
    },
    {
      sections: [{ name: "EDUCATION", headings: ["EDUCATION"] }],
    },
    { sections: [] }
  );
  const result = await readOutput(output);
  const text = result.texts.join("\n");

  assert.equal(text.includes("EDUCATION"), true);
  assert.equal(text.includes("Candidate Project"), false);
  assert.equal(text.includes("Candidate Certification"), false);
  assert.equal(text.includes("PROJECTS"), false);
  assert.equal(text.includes("CERTIFICATIONS"), false);
});

test("does not fall back to arbitrary locations for unresolved or ambiguous destinations", async () => {
  const xml = documentXml(
    [
      paragraph("PROJECTS", "BodyStyle"),
      paragraph("Template project", "ProjectStyle", 18),
      paragraph("EDUCATION", "BodyStyle"),
      paragraph("Template degree", "EducationStyle", 18),
    ].join("")
  );
  const projectHeadingPath = "/w:document[1]/w:body[1]/w:p[1]";
  const educationHeadingPath = "/w:document[1]/w:body[1]/w:p[3]";
  const mapping = {
    sections: [
      {
        templateSectionName: "PROJECTS",
        candidateDataField: "projects",
        contentType: "projects",
        headings: ["PROJECTS"],
        labels: [],
        targetLocation: {
          status: "ambiguous",
          reason: "Multiple candidate cells",
          destination: {
            kind: "ambiguous",
            cellPaths: [],
            paragraphPaths: [],
            candidates: [projectHeadingPath],
          },
        },
      },
      {
        templateSectionName: "EDUCATION",
        candidateDataField: "education",
        contentType: "education",
        headings: ["EDUCATION"],
        labels: [],
        sourceElement: {
          type: "paragraph",
          path: educationHeadingPath,
          order: 3,
        },
        targetLocation: {
          status: "unresolved",
          reason: "No destination found",
          destination: {
            kind: "unresolved",
            cellPaths: [],
            paragraphPaths: [],
          },
        },
      },
    ],
  };
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  let output;
  try {
    output = await renderWithoutLogs(
      createDocx(xml),
      {
        projects: [{ project: "Candidate project" }],
        education: [{ degree: "Candidate degree" }],
      },
      { sections: [] },
      mapping
    );
  } finally {
    console.warn = originalWarn;
  }
  const result = await readOutput(output);
  const text = result.texts.join("\n");

  assert.equal(text.includes("Candidate project"), false);
  assert.equal(text.includes("Candidate degree"), false);
  assert.equal(text.includes("PROJECTS"), true);
  assert.equal(text.includes("EDUCATION"), true);
  assert.equal(
    warnings.some((warning) => warning.includes("Multiple candidate cells")),
    true,
    JSON.stringify(warnings)
  );
  assert.equal(
    warnings.some((warning) => warning.includes("No destination found")),
    true,
    JSON.stringify(warnings)
  );
});

test("maps headings found in nested template tables", () => {
  const nestedHeading = {
    text: "Nested Portfolio",
    xmlPath:
      "/w:document[1]/w:body[1]/w:tbl[1]/w:tr[1]/w:tc[1]/w:tbl[1]/w:tr[1]/w:tc[1]/w:p[1]",
  };
  const structure = {
    elements: [
      {
        type: "table",
        order: 1,
        xmlPath: "/w:document[1]/w:body[1]/w:tbl[1]",
        rows: [
          {
            cells: [
              {
                text: "Nested Portfolio",
                paragraphs: [],
                tables: [
                  {
                    rows: [
                      {
                        cells: [
                          {
                            text: "Nested Portfolio",
                            paragraphs: [nestedHeading],
                            tables: [],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  const mapping = mapCustomTemplateSections(
    {
      sections: [
        {
          name: "Nested Portfolio",
          contentType: "projects",
          headings: ["Nested Portfolio"],
        },
      ],
    },
    structure
  );
  assert.equal(mapping.sections[0].candidateDataField, "projects");
  assert.equal(mapping.sections[0].sourceElement.path, structure.elements[0].xmlPath);
});

test("clears VML photo references without adding unmapped candidate sections", async () => {
  const xml = documentXml(vmlLayoutParagraph());
  const candidate = {
    workExperience: [
      {
        role: "Engineer",
        organization: "Candidate Corp",
        duration: "2020-2022",
        responsibilities: ["Built tools"],
      },
    ],
    projects: [
      {
        project: "Candidate Project",
        role: "Analyst",
        duration: "2021",
        description: "Project detail",
        toolsUsed: ["SQL"],
        responsibilities: ["Delivered report"],
      },
    ],
    education: [
      {
        degree: "Candidate Degree",
        institution: "Candidate School",
        year: "2022",
      },
    ],
  };
  const output = await renderWithoutLogs(
    createDocx(xml, [
      { id: "rIdPhoto", name: "photo.png" },
      { id: "rIdDecorative", name: "decorative.png" },
    ]),
    candidate,
    {
      sections: [
        {
          name: "WORK EXPERIENCE",
          headings: ["WORK EXPERIENCE"],
          labels: [],
        },
      ],
    },
    { sections: [] }
  );
  const result = await readOutput(output);
  const text = result.texts.join("\n");
  assert.equal(text.includes("Candidate Corp"), false);
  assert.equal(text.includes("Candidate Project"), false);
  assert.equal(text.includes("Candidate School"), false);
  assert.equal(text.includes("PROJECTS"), false);
  assert.equal(text.includes("EDUCATION"), false);
  for (const sample of [
    "Company Name",
    "Previous Company",
    "Project Name",
    "University Name",
  ]) {
    assert.equal(text.includes(sample), false, `nested sample leaked: ${sample}`);
  }
  assert.equal(
    /(?:Role|Organization|Duration|Responsibilities):/.test(text),
    false
  );
  assert.equal(result.document.getElementsByTagNameNS(WORD_NAMESPACE, "pict").length, 1);
  assert.equal(
    result.document.getElementsByTagNameNS(VML_NAMESPACE, "shape").length,
    1
  );
  assert.equal(
    result.xml.includes("rIdPhoto"),
    false,
    result.xml.match(/.{0,80}rIdPhoto.{0,80}/)?.[0]
  );
  assert.equal(result.xml.includes("rIdDecorative"), true);
  assert.equal(
    result.zip.file("word/_rels/document.xml.rels").asText().includes("rIdPhoto"),
    false
  );
  assert.ok(result.zip.file("word/media/decorative.png"));
  assert.equal(result.zip.file("word/media/photo.png"), null);
  assert.match(result.xml, /width:100;height:100/);
  assert.doesNotMatch(result.xml, /width:1400;height:1600/);
});

test("does not copy drawings from a project paragraph prototype across records", async () => {
  const xml = documentXml(
    [
      heading("PROJECTS"),
      imageParagraph(1, "Decorative Icon", 0.2, 0.2, "rIdIcon"),
      paragraph("Sample project prototype", "ListBullet", 18),
    ].join("")
  );
  const mapping = {
    sections: [
      {
        ...sectionMapping(
          "/w:document[1]/w:body[1]/w:p[1]",
          "PROJECTS",
          "projects",
          ["PROJECTS"]
        ),
        sourceElement: {
          type: "paragraph",
          path: "/w:document[1]/w:body[1]/w:p[1]",
          order: 1,
        },
      },
    ],
  };
  const output = await renderWithoutLogs(
    createDocx(xml, [{ id: "rIdIcon", name: "icon.png" }]),
    {
      projects: [
        { project: "First Candidate Project", description: "First detail" },
        { project: "Second Candidate Project", description: "Second detail" },
      ],
    },
    { sections: [{ name: "PROJECTS", headings: ["PROJECTS"], labels: [] }] },
    mapping
  );
  const result = await readOutput(output);
  const text = result.texts.join("\n");
  assert.equal((text.match(/First Candidate Project/g) || []).length, 1);
  assert.equal((text.match(/Second Candidate Project/g) || []).length, 1);
  assert.equal(text.includes("Sample project prototype"), false);
  assert.equal(result.document.getElementsByTagNameNS(WORD_NAMESPACE, "drawing").length, 1);
  assert.equal(result.zip.file("word/media/icon.png") !== null, true);
  assert.equal(
    /(?:Role|Organization|Duration|Responsibilities):/.test(text),
    false
  );
});

test("regenerates cloned paragraph IDs recursively through nested table rows", async () => {
  const originalIds = [
    "A0000001",
    "A0000002",
    "A0000003",
    "A0000004",
    "A0000005",
    "A0000006",
    "A0000007",
    "A0000008",
    "A0000009",
    "A000000A",
    "A000000B",
  ];
  const table = `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="2250"/><w:gridCol w:w="2250"/><w:gridCol w:w="2250"/><w:gridCol w:w="2250"/></w:tblGrid><w:tr>${["Role", "Organization", "Duration", "Responsibilities"]
    .map(
      (value, index) =>
        `<w:tc>${paragraphWithId(value, originalIds[index + 2], "TableHeader", 20)}</w:tc>`
    )
    .join("")}</w:tr><w:tr>${[
    "Sample Role",
    "Sample Organization",
    "Sample Duration",
    "Sample Responsibilities",
  ]
    .map(
      (value, index) =>
        `<w:tc>${paragraphWithId(value, originalIds[index + 6], "TableBody", 18)}${
          index === 3
            ? `<w:tbl><w:tr><w:tc>${paragraphWithId(
                "Nested sample",
                originalIds[10],
                "NestedStyle",
                16
              )}</w:tc></w:tr></w:tbl>`
            : ""
        }</w:tc>`
    )
    .join("")}</w:tr></w:tbl>`;
  const xml = documentXml(
    `${paragraphWithId("Unchanged template paragraph", originalIds[0])}${paragraphWithId(
      "WORK EXPERIENCE",
      originalIds[1],
      "Heading1",
      28
    )}${table}`
  );
  const mapping = {
    sections: [
      {
        templateSectionName: "WORK EXPERIENCE",
        candidateDataField: "workExperience",
        contentType: "experience",
        headings: ["WORK EXPERIENCE"],
        labels: [],
        sourceElement: {
          type: "paragraph",
          path: "/w:document[1]/w:body[1]/w:p[2]",
          order: 2,
        },
      },
    ],
  };
  const output = await renderWithoutLogs(
    createDocx(xml),
    {
      workExperience: [
        {
          role: "Engineer One",
          organization: "Candidate Org One",
          duration: "2020-2022",
          responsibilities: ["Built services"],
        },
        {
          role: "Engineer Two",
          organization: "Candidate Org Two",
          duration: "2022-2024",
          responsibilities: ["Maintained services"],
        },
      ],
    },
    {
      sections: [
        { name: "WORK EXPERIENCE", headings: ["WORK EXPERIENCE"], labels: [] },
      ],
    },
    mapping
  );
  const result = await readOutput(output);
  const paragraphIds = result.paragraphs
    .map((element) => element.getAttributeNS(WORD_2010_NAMESPACE, "paraId"))
    .filter(Boolean);

  assert.equal(new Set(paragraphIds).size, paragraphIds.length);
  assert.ok(paragraphIds.every((id) => /^[A-F0-9]{8}$/.test(id)));
  assert.equal(paragraphIds.length, originalIds.length + 5);
  for (const id of originalIds) {
    assert.ok(paragraphIds.includes(id), `original paragraph ID changed: ${id}`);
  }
  assert.equal(
    (result.texts.join("\n").match(/Candidate Org One/g) || []).length,
    1
  );
  assert.equal(
    (result.texts.join("\n").match(/Candidate Org Two/g) || []).length,
    1
  );

  const outputZip = new PizZip(output);
  for (const fileName of Object.keys(outputZip.files).filter((name) =>
    /\.(?:xml|rels)$/.test(name)
  )) {
    const errors = [];
    new DOMParser({
      errorHandler: {
        warning: (message) => errors.push(message),
        error: (message) => errors.push(message),
        fatalError: (message) => errors.push(message),
      },
    }).parseFromString(outputZip.file(fileName).asText(), "application/xml");
    assert.deepEqual(errors, [], `invalid XML part: ${fileName}`);
  }
});

test("fails with a clear diagnostic when original paragraph IDs are duplicated", async () => {
  const xml = documentXml(
    `${paragraphWithId("First paragraph", "ABCDEF01")}${paragraphWithId(
      "Second paragraph",
      "ABCDEF01"
    )}`
  );
  await assert.rejects(
    () =>
      renderWithoutLogs(
        createDocx(xml),
        {},
        { sections: [] },
        { sections: [] }
      ),
    /duplicate w14:paraId values in word\/document\.xml: ABCDEF01/
  );
});

test("renderer diagnostics do not log candidate or template text", async () => {
  const privateCandidateText = "Sensitive candidate summary";
  const privateTemplateHeading = "Private template section";
  const file = createDocx(
    documentXml(
      `${heading(privateTemplateHeading)}${paragraph("Template sample text")}`
    )
  );
  const candidate = {
    professionalSummary: [privateCandidateText],
  };
  const analysis = {
    sections: [
      {
        name: privateTemplateHeading,
        headings: [privateTemplateHeading],
        contentType: "summary",
      },
    ],
  };
  const structure = await readCustomTemplateDocumentStructure(file);
  const mapping = mapCustomTemplateSections(analysis, structure);
  const logs = [];
  const originalLog = console.log;
  const originalWarn = console.warn;
  console.log = (...values) =>
    logs.push(
      values
        .map((value) =>
          typeof value === "string" ? value : JSON.stringify(value)
        )
        .join(" ")
    );
  console.warn = (...values) =>
    logs.push(
      values
        .map((value) =>
          typeof value === "string" ? value : JSON.stringify(value)
        )
        .join(" ")
    );

  try {
    await renderDynamicCustomTemplate(file, candidate, analysis, mapping);
  } finally {
    console.log = originalLog;
    console.warn = originalWarn;
  }

  const serializedLogs = logs.join("\n");
  assert.equal(serializedLogs.includes(privateCandidateText), false);
  assert.equal(serializedLogs.includes(privateTemplateHeading), false);
  assert.match(serializedLogs, /professionalSummary_item_1/);
});
