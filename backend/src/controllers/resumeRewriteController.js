import { TemplateProcessingError } from "../services/resumeRewrite/customTemplateFallback.js";

const getStatus = (error) => {
  if (Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599) {
    return error.status;
  }
  if (
    error instanceof TemplateProcessingError ||
    error?.code === "default_template_unavailable" ||
    error?.code === "default_template_fallback_failed"
  ) {
    return 422;
  }
  return 500;
};

const getPublicErrorMessage = (error) => {
  const stage = error?.rewriteStage;
  if (
    error?.code === "default_template_unavailable" ||
    error?.code === "default_template_fallback_failed"
  ) {
    return error.message;
  }
  if (error instanceof TemplateProcessingError) {
    return "The selected custom template could not be processed.";
  }
  if (error?.status === 404) {
    return error.message || "The request could not be completed.";
  }
  if (stage === "template_lookup") {
    return "Unable to load the selected or default custom template.";
  }
  if (
    stage === "template_analysis" ||
    stage === "candidate_parsing" ||
    error?.name === "InsufficientQuotaError"
  ) {
    return "The AI provider could not process the request. Please try again later.";
  }
  return error?.message || "Internal server error";
};

export function createResumeRewriteController(service) {
  return async function rewrite(request, response) {
    try {
      const body = await service.rewrite({
        fields: request.body || {},
        files: request.files || {},
      });
      const headerFileName = body.fileName.replace(/[\r\n"]/g, "_");
      response.set(
        "Content-Disposition",
        `attachment; filename="${headerFileName}"`
      );
      return response.status(200).json(body);
    } catch (error) {
      console.error("Resume rewrite failed:", {
        errorName: error?.name || "Error",
        stage: error?.rewriteStage || "request",
        status: error?.status || null,
        code: error?.code || null,
      });
      return response.status(getStatus(error)).json({
        error: getPublicErrorMessage(error),
      });
    }
  };
}
