export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  if (process.env.VERCEL) {
    console.warn(
      "Legacy Next.js custom-template storage uses ephemeral /tmp storage on Vercel and is not shared across instances."
    );
  }

  const { initializeDefaultCustomTemplate } = await import(
    "./lib/customTemplateStorage.js"
  );
  let result;
  try {
    result = await initializeDefaultCustomTemplate();
  } catch (error) {
    if (!["EACCES", "EPERM", "EROFS"].includes(error?.code)) {
      throw error;
    }

    console.error(
      "Unable to initialize the default custom template because the deployment filesystem is not writable:",
      error
    );
    return;
  }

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
