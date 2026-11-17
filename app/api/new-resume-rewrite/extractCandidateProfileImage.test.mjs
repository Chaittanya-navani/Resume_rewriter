import assert from "node:assert/strict";
import test from "node:test";
import PizZip from "pizzip";
import { extractCandidateProfileImage } from "./extractCandidateProfileImage.js";

const WORD_NAMESPACE =
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const PACKAGE_RELATIONSHIPS_NAMESPACE =
  "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES_NAMESPACE =
  "http://schemas.openxmlformats.org/package/2006/content-types";
const IMAGE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=",
  "base64"
);
const IMAGE_LOGO = Buffer.from("logo image bytes");

const imageParagraph = ({
  relationshipId,
  name,
  geometry = "rect",
  width = "914400",
  height = "1219200",
  rotation = null,
  flipH = false,
  flipV = false,
}) =>
  `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="${width}" cy="${height}"/><wp:docPr id="1" name="${name}" descr="${name}"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${relationshipId}"/></pic:blipFill><pic:spPr><a:xfrm${rotation === null ? "" : ` rot="${rotation}"`}${flipH ? ' flipH="1"' : ""}${flipV ? ' flipV="1"' : ""}><a:off x="0" y="0"/><a:ext cx="${width}" cy="${height}"/></a:xfrm><a:prstGeom prst="${geometry}"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

const makeResumeDocx = (images) => {
  const zip = new PizZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="${CONTENT_TYPES_NAMESPACE}"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/></Types>`
  );
  const relationships = images
    .map(
      ({ relationshipId, target }) =>
        `<Relationship Id="${relationshipId}" Type="${PACKAGE_RELATIONSHIPS_NAMESPACE}/image" Target="${target}"/>`
    )
    .join("");
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${PACKAGE_RELATIONSHIPS_NAMESPACE}">${relationships}</Relationships>`
  );
  const paragraphs = images
    .map(({ relationshipId, name, geometry, width, height, rotation, flipH, flipV }) =>
      imageParagraph({ relationshipId, name, geometry, width, height, rotation, flipH, flipV })
    )
    .join("");
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${WORD_NAMESPACE}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${paragraphs}<w:sectPr/></w:body></w:document>`
  );
  for (const { target, data } of images) {
    zip.file(`word/${target}`, data);
  }
  return new Blob([zip.generate({ type: "nodebuffer" })], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
};

const makeVmlResumeDocx = (style, data = IMAGE_PNG) => {
  const zip = new PizZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="${CONTENT_TYPES_NAMESPACE}"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/></Types>`
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${PACKAGE_RELATIONSHIPS_NAMESPACE}"><Relationship Id="rIdCandidatePortrait" Type="${PACKAGE_RELATIONSHIPS_NAMESPACE}/image" Target="media/candidate-portrait.png"/></Relationships>`
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${WORD_NAMESPACE}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:v="urn:schemas-microsoft-com:vml"><w:body><w:p><w:r><w:pict><v:shape title="Profile Photo" style="${style}"><v:imagedata r:id="rIdCandidatePortrait"/></v:shape></w:pict></w:r></w:p></w:body></w:document>`
  );
  zip.file("word/media/candidate-portrait.png", data);
  return new Blob([zip.generate({ type: "nodebuffer" })], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
};

test("extracts a labeled candidate portrait instead of an embedded logo", async () => {
  const file = makeResumeDocx([
    {
      relationshipId: "rIdBrandMark",
      target: "media/company-brand.png",
      name: "Company Logo",
      geometry: "rect",
      width: "3000000",
      height: "600000",
      data: IMAGE_LOGO,
    },
    {
      relationshipId: "rIdCandidatePortrait",
      target: "media/candidate-portrait.png",
      name: "Profile Photo",
      geometry: "ellipse",
      data: IMAGE_PNG,
    },
  ]);

  const profileImage = await extractCandidateProfileImage(file);

  assert.deepEqual(profileImage.data, IMAGE_PNG);
  assert.equal(profileImage.contentType, "image/png");
  assert.equal(profileImage.extension, "png");
  assert.equal("geometry" in profileImage, false);
});

test("captures the selected DrawingML image transform", async () => {
  const file = makeResumeDocx([
    {
      relationshipId: "rIdCandidatePortrait",
      target: "media/candidate-portrait.png",
      name: "Profile Photo",
      rotation: "10800000",
      flipH: true,
      data: IMAGE_PNG,
    },
  ]);

  const profileImage = await extractCandidateProfileImage(file);

  assert.deepEqual(profileImage.sourceTransform, {
    rotation: 180,
    flipH: true,
    flipV: false,
  });
});

for (const { description, rotation, flipH, flipV, expected } of [
  {
    description: "180-degree rotation",
    rotation: "10800000",
    expected: { rotation: 180, flipH: false, flipV: false },
  },
  {
    description: "horizontal flip",
    flipH: true,
    expected: { rotation: 0, flipH: true, flipV: false },
  },
  {
    description: "vertical flip",
    flipV: true,
    expected: { rotation: 0, flipH: false, flipV: true },
  },
  {
    description: "rotation with horizontal and vertical flips",
    rotation: "5400000",
    flipH: true,
    flipV: true,
    expected: { rotation: 90, flipH: true, flipV: true },
  },
]) {
  test(`captures DrawingML ${description}`, async () => {
    const file = makeResumeDocx([
      {
        relationshipId: "rIdCandidatePortrait",
        target: "media/candidate-portrait.png",
        name: "Profile Photo",
        rotation,
        flipH,
        flipV,
        data: IMAGE_PNG,
      },
    ]);

    const profileImage = await extractCandidateProfileImage(file);

    assert.deepEqual(profileImage.sourceTransform, expected);
  });
}

for (const { description, style, expected } of [
  {
    description: "VML rotation",
    style: "width:1in;height:1.2in;rotation:90",
    expected: { rotation: 90, flipH: false, flipV: false },
  },
  {
    description: "VML horizontal flip",
    style: "width:1in;height:1.2in;flip:x",
    expected: { rotation: 0, flipH: true, flipV: false },
  },
  {
    description: "VML vertical flip",
    style: "width:1in;height:1.2in;flip:y",
    expected: { rotation: 0, flipH: false, flipV: true },
  },
  {
    description: "VML combined horizontal and vertical flip",
    style: "width:1in;height:1.2in;flip:x y",
    expected: { rotation: 0, flipH: true, flipV: true },
  },
  {
    description: "VML reversed combined flip with rotation",
    style: " width : 1in ; height : 1.2in ; rotation : 270 ; flip : y   x ",
    expected: { rotation: 270, flipH: true, flipV: true },
  },
  {
    description: "VML whitespace-separated combined flip",
    style: "width:1in;height:1.2in;rotation: 45;flip:\tx\n y",
    expected: { rotation: 45, flipH: true, flipV: true },
  },
]) {
  test(`extracts ${description}`, async () => {
    const file = makeVmlResumeDocx(style);
    const profileImage = await extractCandidateProfileImage(file);

    assert.deepEqual(profileImage.sourceTransform, expected);
  });
}

test("does not choose a decorative image when no profile photo is identifiable", async () => {
  const file = makeResumeDocx([
    {
      relationshipId: "unpredictableLogoRelationship",
      target: "media/branding.png",
      name: "Decorative Logo",
      geometry: "rect",
      width: "3000000",
      height: "600000",
      data: IMAGE_LOGO,
    },
  ]);

  assert.equal(await extractCandidateProfileImage(file), null);
});

test("does not select arbitrarily between multiple explicit candidate portraits", async () => {
  const file = makeResumeDocx([
    {
      relationshipId: "rIdPortraitFront",
      target: "media/front.png",
      name: "Candidate Portrait",
      geometry: "ellipse",
      data: IMAGE_PNG,
    },
    {
      relationshipId: "rIdPortraitSecond",
      target: "media/second.png",
      name: "Profile Photo",
      geometry: "rect",
      data: Buffer.from("second photo bytes"),
    },
  ]);

  assert.equal(await extractCandidateProfileImage(file), null);
});

test("returns no photo for unsupported legacy DOC input", async () => {
  const file = new Blob(["legacy document"], { type: "application/msword" });
  Object.defineProperty(file, "name", { value: "candidate.doc" });

  assert.equal(await extractCandidateProfileImage(file), null);
});
