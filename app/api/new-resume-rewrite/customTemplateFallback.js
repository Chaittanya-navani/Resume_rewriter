export class TemplateProcessingError extends Error {
  constructor(stage, code, cause) {
    super(`Custom template processing failed during ${stage}`, { cause });
    this.name = "TemplateProcessingError";
    this.stage = stage;
    this.code = code;
  }
}

export const isEligibleTemplateFailure = (error) =>
  error instanceof TemplateProcessingError;

export const getTemplateSourceFileType = (templateSource) =>
  templateSource?.fileType ?? templateSource?.template?.fileType ?? null;

export const withTemplateFailure = async (stage, code, operation) => {
  try {
    return await operation();
  } catch (error) {
    if (isEligibleTemplateFailure(error)) throw error;
    throw new TemplateProcessingError(stage, code, error);
  }
};

const isSameTemplate = (requestedTemplate, defaultTemplate) => {
  if (!defaultTemplate) return false;
  if (requestedTemplate.template?.id && defaultTemplate.template?.id) {
    return requestedTemplate.template.id === defaultTemplate.template.id;
  }
  return (
    requestedTemplate.fileBuffer?.equals(defaultTemplate.fileBuffer) || false
  );
};

export const transformWithTemplateFallback = async ({
  requestedTemplate,
  defaultTemplate,
  prepareTemplate,
  getCandidateData,
  renderTemplate,
  onFallback,
}) => {
  let candidateDataPromise;
  const getCandidateDataOnce = () => {
    if (!candidateDataPromise) {
      candidateDataPromise = Promise.resolve().then(getCandidateData);
    }
    return candidateDataPromise;
  };
  let preparedTemplate;

  try {
    preparedTemplate = await prepareTemplate(requestedTemplate);
    const candidateData = await getCandidateDataOnce();
    return {
      docBuffer: await renderTemplate(
        requestedTemplate,
        preparedTemplate,
        candidateData
      ),
      fallbackUsed: false,
      requestedTemplate: requestedTemplate.template || null,
      usedTemplate: requestedTemplate.template || null,
      fallbackReason: null,
    };
  } catch (error) {
    if (!isEligibleTemplateFailure(error)) throw error;
    if (isSameTemplate(requestedTemplate, defaultTemplate)) throw error;
    if (!defaultTemplate?.fileBuffer || !defaultTemplate?.template) {
      const unavailableError = new Error(
        "The selected custom template could not be processed, and no usable default custom template is configured."
      );
      unavailableError.code = "default_template_unavailable";
      throw unavailableError;
    }

    onFallback?.(error, defaultTemplate);
    try {
      preparedTemplate = await prepareTemplate(defaultTemplate);
    } catch (fallbackError) {
      const failedFallbackError = new Error(
        "The selected custom template could not be processed, and the configured default template could not be used."
      );
      failedFallbackError.code = "default_template_fallback_failed";
      failedFallbackError.cause = fallbackError;
      throw failedFallbackError;
    }

    const candidateData = await getCandidateDataOnce();
    try {
      return {
        docBuffer: await renderTemplate(
          defaultTemplate,
          preparedTemplate,
          candidateData
        ),
        fallbackUsed: true,
        requestedTemplate: requestedTemplate.template || null,
        usedTemplate: defaultTemplate.template,
        fallbackReason: error.code,
      };
    } catch (fallbackError) {
      const failedFallbackError = new Error(
        "The selected custom template could not be processed, and the configured default template could not be used."
      );
      failedFallbackError.code = "default_template_fallback_failed";
      failedFallbackError.cause = fallbackError;
      throw failedFallbackError;
    }
  }
};

export const isKnownTemplateRenderFailure = (error) =>
  error instanceof Error &&
  /^(?:Custom DOCX|Custom template|Generated custom DOCX|Unable to parse custom DOCX|Missing image relationships|Unsupported custom template section anchor)/i.test(
    error.message
  );
