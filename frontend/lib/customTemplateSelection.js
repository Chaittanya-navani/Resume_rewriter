export const removeCustomTemplateFromSelection = (
  templates,
  deletedTemplateId,
  selectedTemplateId
) => {
  const deletedTemplateWasSelected =
    selectedTemplateId === deletedTemplateId;
  return {
    templates: templates.filter(({ id }) => id !== deletedTemplateId),
    selectedTemplateId: deletedTemplateWasSelected ? "" : selectedTemplateId,
    resetToDefault: deletedTemplateWasSelected,
  };
};
