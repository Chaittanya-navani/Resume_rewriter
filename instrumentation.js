export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { initializeDefaultCustomTemplate } = await import(
    "./lib/customTemplateStorage.js"
  );
  const result = await initializeDefaultCustomTemplate();

  if (result.status === "asset-missing") {
    console.warn(
      `The configured initial default DOCX (${result.fileName}) is missing. Place it at ${result.assetPath}.`
    );
  } else if (result.status === "invalid-default") {
    console.error(
      `The configured default custom template (${result.defaultTemplateId}) is missing from metadata.`
    );
  }
}
