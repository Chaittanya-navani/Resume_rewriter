import mammoth from "mammoth";

export const extractCustomTemplateStructure = async (file) => {
  const buffer = Buffer.from(await file.arrayBuffer());
  const result = await mammoth.convertToHtml({ buffer });

  return {
    html: result.value,
    messages: result.messages,
  };
};
