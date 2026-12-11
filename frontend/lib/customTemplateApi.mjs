import { apiRequest } from "./apiClient.mjs";

const isValidTemplateCatalog = (result) =>
  Array.isArray(result?.templates) &&
  (result.defaultTemplateId === null ||
    typeof result.defaultTemplateId === "string");

export async function listCustomTemplates() {
  const result = await apiRequest("/api/custom-templates");
  if (!isValidTemplateCatalog(result)) {
    throw new Error("Saved templates response is invalid");
  }
  return result;
}

export async function uploadCustomTemplate(name, file) {
  const formData = new FormData();
  formData.append("name", name);
  formData.append("file", file);
  const result = await apiRequest("/api/custom-templates", {
    method: "POST",
    body: formData,
  });
  if (!result?.template?.id) {
    throw new Error("Template upload response is invalid");
  }
  return result.template;
}

export async function setCustomTemplateDefault(templateId) {
  const result = await apiRequest("/api/custom-templates/default", {
    method: "PUT",
    body: { templateId },
  });
  if (
    result?.defaultTemplateId !== templateId ||
    result?.template?.id !== templateId
  ) {
    throw new Error("Default template update response is invalid");
  }
  return result;
}

export async function deleteCustomTemplate(templateId) {
  const result = await apiRequest(
    `/api/custom-templates/${encodeURIComponent(templateId)}`,
    { method: "DELETE" }
  );
  if (result?.template?.id !== templateId) {
    throw new Error("Custom template deletion response is invalid");
  }
  return result;
}

export function getCustomTemplateFile(templateId) {
  return apiRequest(
    `/api/custom-templates/${encodeURIComponent(templateId)}`,
    { responseType: "blob" }
  );
}
