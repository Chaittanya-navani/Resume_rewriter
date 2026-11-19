import path from "node:path";
import {
  CUSTOM_TEMPLATE_FILE_TYPES,
  getCustomTemplateFileType,
} from "../utils/customTemplateFileTypes.js";
import { isUsableCustomTemplate } from "../utils/customTemplateValidation.js";

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const getSafeOriginalFileName = (fileName) => {
  const normalizedPath = String(fileName || "").replace(/\\/g, "/");
  const baseName = path.posix.basename(normalizedPath);
  const safeName = baseName.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return safeName || "template";
};

const logStorageError = (message, error) => {
  console.error(message, {
    name: error?.name,
    code: error?.code,
  });
};

export function createCustomTemplateController(storage) {
  return {
    async list(request, response) {
      try {
        await storage.initializeDefaultCustomTemplate();
        const catalog = await storage.getCustomTemplateCatalog();
        return response.json({
          ...catalog,
          templates: catalog.templates.map((template) => ({
            ...template,
            isDefault: template.id === catalog.defaultTemplateId,
          })),
        });
      } catch (error) {
        logStorageError("Unable to list custom templates", error);
        return response
          .status(500)
          .json({ error: "Unable to read saved custom templates" });
      }
    },

    async upload(request, response) {
      const { name } = request.body ?? {};
      const file = request.file;
      if (typeof name !== "string" || !name.trim()) {
        return response
          .status(400)
          .json({ error: "A template name is required" });
      }
      if (name.trim().length > 120) {
        return response
          .status(400)
          .json({ error: "Template name must be 120 characters or fewer" });
      }
      if (!file) {
        return response
          .status(400)
          .json({ error: "A DOCX or PDF template file is required" });
      }

      const fileType = getCustomTemplateFileType(
        file.originalname,
        file.mimetype
      );
      if (!fileType) {
        return response.status(415).json({
          error: "Template file must be a valid DOCX or PDF document",
        });
      }
      if (!file.size) {
        return response
          .status(400)
          .json({ error: "Template file cannot be empty" });
      }
      if (file.size > MAX_FILE_SIZE) {
        return response
          .status(413)
          .json({ error: "Template file exceeds the 5 MB limit" });
      }
      if (!isUsableCustomTemplate(fileType, file.buffer)) {
        return response.status(400).json({
          error:
            fileType === "pdf"
              ? "Uploaded file is not a valid PDF document"
              : "Uploaded file is not a valid DOCX document",
        });
      }

      try {
        const template = await storage.saveCustomTemplate({
          name: name.trim(),
          originalFileName: getSafeOriginalFileName(file.originalname),
          fileBuffer: file.buffer,
          fileType,
        });
        return response.status(201).json({ template });
      } catch (error) {
        logStorageError("Unable to save custom template", error);
        return response
          .status(500)
          .json({ error: "Unable to save custom template due to a storage error" });
      }
    },

    async getFile(request, response) {
      const { templateId } = request.params;
      if (!UUID_PATTERN.test(templateId)) {
        return response
          .status(400)
          .json({ error: "Invalid custom template ID" });
      }

      try {
        const savedTemplate = await storage.getCustomTemplateFile(templateId);
        if (!savedTemplate) {
          return response
            .status(404)
            .json({ error: "Custom template not found" });
        }

        const fileTypeInfo =
          CUSTOM_TEMPLATE_FILE_TYPES[savedTemplate.template.fileType];
        if (!fileTypeInfo) {
          throw new Error("Custom template metadata contains an invalid file type");
        }

        return response
          .status(200)
          .set({
            "Content-Type": fileTypeInfo.mimeType,
            "Content-Disposition": `attachment; filename="${savedTemplate.template.storedFileName}"`,
            "Content-Length": String(savedTemplate.fileBuffer.length),
            "Cache-Control": "no-store",
          })
          .send(savedTemplate.fileBuffer);
      } catch (error) {
        if (error.code === "ENOENT") {
          return response
            .status(404)
            .json({ error: "Saved custom template file is missing" });
        }
        logStorageError("Unable to retrieve custom template", error);
        return response
          .status(500)
          .json({ error: "Unable to retrieve custom template due to a storage error" });
      }
    },

    async delete(request, response) {
      const { templateId } = request.params;
      if (!UUID_PATTERN.test(templateId)) {
        return response
          .status(400)
          .json({ error: "Invalid custom template ID" });
      }

      try {
        const template = await storage.deleteCustomTemplate(templateId);
        if (!template) {
          return response
            .status(404)
            .json({ error: "Custom template not found" });
        }

        return response.json({
          message: "Custom template deleted successfully",
          template: { id: template.id, name: template.name },
        });
      } catch (error) {
        if (error.code === "DEFAULT_TEMPLATE_CANNOT_DELETE") {
          return response.status(409).json({ error: error.message });
        }
        if (error.code === "ENOENT") {
          return response.status(404).json({
            error:
              "Saved custom template file is missing; template was not deleted",
          });
        }
        logStorageError("Unable to delete custom template", error);
        return response
          .status(500)
          .json({ error: "Unable to delete custom template due to a storage error" });
      }
    },

    async setDefault(request, response) {
      const { templateId } = request.body ?? {};
      if (
        typeof templateId !== "string" ||
        !UUID_PATTERN.test(templateId)
      ) {
        return response
          .status(400)
          .json({ error: "A valid custom template ID is required" });
      }

      try {
        const template = await storage.setDefaultCustomTemplate(templateId);
        if (!template) {
          return response
            .status(404)
            .json({ error: "Custom template not found" });
        }

        return response.json({
          defaultTemplateId: template.id,
          template: { id: template.id, name: template.name },
        });
      } catch (error) {
        if (error.code === "CUSTOM_TEMPLATE_UNUSABLE") {
          return response
            .status(422)
            .json({ error: "Custom template file is not usable" });
        }
        logStorageError("Unable to set default custom template", error);
        return response
          .status(500)
          .json({ error: "Unable to set the default custom template" });
      }
    },
  };
}
