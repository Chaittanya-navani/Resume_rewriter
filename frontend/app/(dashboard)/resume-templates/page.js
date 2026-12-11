"use client";

import { useCallback, useEffect, useState } from "react";
import { Eye, FilePlus2, RefreshCw, Star, Trash2 } from "lucide-react";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import CustomTemplatePreview from "@/components/CustomTemplatePreview";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  getCustomTemplateFileType,
} from "@/lib/customTemplateFileTypes";
import { formatCustomTemplateDate } from "@/lib/customTemplateDate";
import { useCustomTemplates } from "@/lib/useCustomTemplates";

const MAX_TEMPLATE_SIZE = 5 * 1024 * 1024;

export default function ResumeTemplatesPage() {
  const {
    templates,
    defaultTemplateId,
    loadingTemplates,
    templateError,
    clearTemplateError,
    loadTemplates,
    uploadTemplate,
    setDefaultTemplate,
    deleteTemplate,
  } = useCustomTemplates();
  const [templateName, setTemplateName] = useState("");
  const [templateFile, setTemplateFile] = useState(null);
  const [fileError, setFileError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [settingDefaultId, setSettingDefaultId] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const [previewTemplate, setPreviewTemplate] = useState(null);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  const handleFileChange = (event) => {
    const file = event.target.files?.[0] || null;
    event.target.value = "";
    setFileError("");
    setTemplateFile(null);
    if (!file) return;

    if (!getCustomTemplateFileType(file.name, file.type)) {
      setFileError("Choose a valid DOCX or PDF template.");
      return;
    }
    if (file.size > MAX_TEMPLATE_SIZE) {
      setFileError("Template files must be 5 MB or smaller.");
      return;
    }
    setTemplateFile(file);
  };

  const handleUpload = async (event) => {
    event.preventDefault();
    clearTemplateError();
    setFileError("");
    if (!templateName.trim()) {
      setFileError("Enter a name for your template.");
      return;
    }
    if (!templateFile) {
      setFileError("Select a DOCX or PDF template file.");
      return;
    }

    setUploading(true);
    try {
      const result = await uploadTemplate(templateName.trim(), templateFile);
      setTemplateName("");
      setTemplateFile(null);
      if (result.loadedTemplates) {
        toast.success("Custom template saved.");
      }
    } catch (error) {
      setFileError(error.message || "Unable to upload the template.");
      toast.error(error.message || "Unable to upload the template.");
    } finally {
      setUploading(false);
    }
  };

  const handleSetDefault = async (template) => {
    if (template.id === defaultTemplateId || settingDefaultId) return;
    setSettingDefaultId(template.id);
    try {
      await setDefaultTemplate(template);
      toast.success(`'${template.name}' is now the default template.`);
    } catch (error) {
      toast.error(error.message || "Unable to set the default template.");
    } finally {
      setSettingDefaultId("");
    }
  };

  const handleDelete = async (template) => {
    if (template.id === defaultTemplateId || deletingId) return;
    const confirmed = window.confirm(
      `Are you sure you want to delete '${template.name}'? This action cannot be undone.`
    );
    if (!confirmed) return;

    setDeletingId(template.id);
    try {
      await deleteTemplate(template);
      toast.success(`'${template.name}' was deleted.`);
    } catch (error) {
      toast.error(error.message || "Unable to delete the template.");
    } finally {
      setDeletingId("");
    }
  };

  const closePreview = useCallback(() => setPreviewTemplate(null), []);

  return (
    <TooltipProvider>
      <section className="mx-auto w-full max-w-6xl space-y-6">
        <header className="rounded-2xl border border-indigo-100 bg-white p-6 shadow-sm sm:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-2xl font-bold text-gray-900">
                Resume Templates
              </h1>
              <p className="mt-1 text-sm text-gray-500">
                Upload, preview, and manage templates for your resume rewrites.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => loadTemplates()}
              disabled={loadingTemplates}
            >
              <RefreshCw
                aria-hidden="true"
                className={`mr-2 h-4 w-4 ${loadingTemplates ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
          </div>
        </header>

        <section className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-5 flex items-center gap-3">
            <div className="rounded-xl bg-indigo-50 p-3 text-indigo-600">
              <FilePlus2 aria-hidden="true" className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-gray-900">
                Add a template
              </h2>
              <p className="text-sm text-gray-500">DOCX or PDF, up to 5 MB.</p>
            </div>
          </div>
          <form
            className="grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end"
            onSubmit={handleUpload}
          >
            <div className="space-y-2">
              <Label htmlFor="template-name">Template name</Label>
              <input
                id="template-name"
                type="text"
                value={templateName}
                maxLength={120}
                onChange={(event) => setTemplateName(event.target.value)}
                placeholder="e.g. Modern Technical Resume"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="template-file">Template file</Label>
              <input
                id="template-file"
                type="file"
                accept=".docx,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf"
                onChange={handleFileChange}
                className="block w-full rounded-lg border border-gray-300 bg-white px-3 py-[7px] text-sm text-gray-700 file:mr-3 file:rounded-md file:border-0 file:bg-indigo-50 file:px-3 file:py-1 file:text-sm file:font-medium file:text-indigo-700"
              />
            </div>
            <Button
              type="submit"
              disabled={uploading || !templateName.trim() || !templateFile}
              className="w-full md:w-auto"
            >
              {uploading ? "Uploading..." : "Upload template"}
            </Button>
          </form>
          {templateFile && (
            <p className="mt-2 text-sm text-gray-500">
              Selected: {templateFile.name}
            </p>
          )}
          {fileError && (
            <p role="alert" className="mt-3 text-sm text-red-600">
              {fileError}
            </p>
          )}
        </section>

        <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-gray-100 px-6 py-4">
            <div>
              <h2 className="font-semibold text-gray-900">Saved templates</h2>
              <p className="mt-1 text-sm text-gray-500">
                Choose a default template or select one when rewriting.
              </p>
            </div>
            <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-medium text-gray-600">
              {templates.length} {templates.length === 1 ? "template" : "templates"}
            </span>
          </div>

          {templateError && (
            <div
              role="alert"
              className="m-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
            >
              {templateError}
            </div>
          )}

          {loadingTemplates ? (
            <p role="status" className="px-6 py-12 text-center text-sm text-gray-500">
              Loading saved templates...
            </p>
          ) : !templateError && templates.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="font-medium text-gray-700">No templates yet</p>
              <p className="mt-1 text-sm text-gray-500">
                Upload a DOCX or PDF template to get started.
              </p>
            </div>
          ) : templates.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left">
                <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                  <tr>
                    <th scope="col" className="px-6 py-3 font-semibold">
                      Template name
                    </th>
                    <th scope="col" className="px-6 py-3 font-semibold">
                      Date
                    </th>
                    <th scope="col" className="px-6 py-3 text-right font-semibold">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {templates.map((template) => {
                    const isDefault = template.id === defaultTemplateId;
                    const uploadedAt =
                      typeof template.uploadedAt === "string" &&
                      Number.isFinite(Date.parse(template.uploadedAt))
                        ? template.uploadedAt
                        : undefined;
                    return (
                      <tr
                        key={template.id}
                        className="transition-colors hover:bg-indigo-50/40"
                      >
                        <td className="px-6 py-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-gray-900">
                              {template.name}
                            </span>
                            {isDefault && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-1 text-xs font-medium text-indigo-700">
                                <Star
                                  aria-hidden="true"
                                  className="h-3 w-3 fill-current"
                                />
                                Default
                              </span>
                            )}
                          </div>
                          {!isDefault && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="mt-1 h-auto px-0 py-1 text-xs text-indigo-600 hover:bg-transparent hover:text-indigo-800"
                              disabled={Boolean(settingDefaultId) || Boolean(deletingId)}
                              onClick={() => handleSetDefault(template)}
                            >
                              {settingDefaultId === template.id
                                ? "Setting as default..."
                                : "Set as default"}
                            </Button>
                          )}
                        </td>
                        <td className="px-6 py-4 text-sm text-gray-600">
                          <time dateTime={uploadedAt}>
                            {formatCustomTemplateDate(template.uploadedAt)}
                          </time>
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex justify-end gap-2">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="icon"
                                  aria-label={`Preview ${template.name}`}
                                  title={`Preview ${template.name}`}
                                  className="h-9 w-9 border-gray-200 text-gray-600 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                                  onClick={() => setPreviewTemplate(template)}
                                >
                                  <Eye aria-hidden="true" className="h-4 w-4" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Preview template</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span
                                  tabIndex={0}
                                  aria-label={
                                    isDefault
                                      ? "Set another template as default before deleting"
                                      : `Delete ${template.name}`
                                  }
                                  className="inline-flex"
                                >
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="icon"
                                    aria-label={`Delete ${template.name}`}
                                    title={
                                      isDefault
                                        ? "Set another template as default before deleting"
                                        : `Delete ${template.name}`
                                    }
                                    disabled={
                                      isDefault ||
                                      Boolean(deletingId) ||
                                      Boolean(settingDefaultId)
                                    }
                                    className="h-9 w-9 border-gray-200 text-red-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-40"
                                    onClick={() => handleDelete(template)}
                                  >
                                    {deletingId === template.id ? (
                                      <RefreshCw
                                        aria-hidden="true"
                                        className="h-4 w-4 animate-spin"
                                      />
                                    ) : (
                                      <Trash2
                                        aria-hidden="true"
                                        className="h-4 w-4"
                                      />
                                    )}
                                  </Button>
                                </span>
                              </TooltipTrigger>
                              <TooltipContent>
                                {isDefault
                                  ? "Set another template as default before deleting"
                                  : "Delete template"}
                              </TooltipContent>
                            </Tooltip>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>

        <CustomTemplatePreview
          template={previewTemplate}
          onClose={closePreview}
        />
      </section>
    </TooltipProvider>
  );
}
