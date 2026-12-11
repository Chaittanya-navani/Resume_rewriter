"use client";

import { useCallback, useState } from "react";
import {
  deleteCustomTemplate as deleteCustomTemplateRequest,
  listCustomTemplates,
  setCustomTemplateDefault,
  uploadCustomTemplate,
} from "@/lib/customTemplateApi.mjs";

export function useCustomTemplates() {
  const [templates, setTemplates] = useState([]);
  const [defaultTemplateId, setDefaultTemplateId] = useState(null);
  const [loadingTemplates, setLoadingTemplates] = useState(true);
  const [templateError, setTemplateError] = useState("");

  const loadTemplates = useCallback(async () => {
    setLoadingTemplates(true);
    setTemplateError("");
    try {
      const result = await listCustomTemplates();

      setTemplates(result.templates);
      setDefaultTemplateId(result.defaultTemplateId);
      return result.templates;
    } catch (error) {
      setTemplateError(error.message || "Unable to load saved templates");
      return null;
    } finally {
      setLoadingTemplates(false);
    }
  }, []);

  const uploadTemplate = useCallback(
    async (name, file) => {
      setTemplateError("");
      const template = await uploadCustomTemplate(name, file);
      const loadedTemplates = await loadTemplates();
      return { template, loadedTemplates };
    },
    [loadTemplates]
  );

  const setDefaultTemplate = useCallback(async (template) => {
    setTemplateError("");
    try {
      const result = await setCustomTemplateDefault(template.id);

      setDefaultTemplateId(template.id);
      setTemplates((currentTemplates) =>
        currentTemplates.map((currentTemplate) => ({
          ...currentTemplate,
          isDefault: currentTemplate.id === template.id,
        }))
      );
      return result;
    } catch (error) {
      setTemplateError(error.message || "Unable to set the default template");
      throw error;
    }
  }, []);

  const deleteTemplate = useCallback(
    async (template) => {
      if (template.id === defaultTemplateId) {
        throw new Error(
          "Set another custom template as the default before deleting this one."
        );
      }

      setTemplateError("");
      const result = await deleteCustomTemplateRequest(template.id);

      setTemplates((currentTemplates) =>
        currentTemplates.filter(({ id }) => id !== template.id)
      );
      return result;
    },
    [defaultTemplateId]
  );

  return {
    templates,
    defaultTemplateId,
    loadingTemplates,
    templateError,
    clearTemplateError: () => setTemplateError(""),
    loadTemplates,
    uploadTemplate,
    setDefaultTemplate,
    deleteTemplate,
  };
}
