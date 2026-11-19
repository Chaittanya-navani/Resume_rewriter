import mammoth from "mammoth";

export const extractCustomTemplateStructure = async (file) => {
  const buffer = Buffer.from(await file.arrayBuffer());
  let imageIndex = 0;
  const imageConverter = mammoth.images.imgElement((image) => {
    imageIndex += 1;
    return {
      src: `template-image-placeholder:${imageIndex}`,
      "data-template-image-index": String(imageIndex),
      "data-template-image-content-type": image.contentType,
    };
  });
  const result = await mammoth.convertToHtml(
    { buffer },
    { convertImage: imageConverter }
  );

  return {
    html: result.value,
    messages: result.messages,
    imageCount: imageIndex,
  };
};
