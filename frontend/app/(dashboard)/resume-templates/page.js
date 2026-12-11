"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Download,
  Eye,
  FilePlus2,
  FileText,
  LoaderCircle,
  RefreshCw,
  Search,
  Star,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import toast from "react-hot-toast";
import CustomTemplatePreview from "@/components/CustomTemplatePreview";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { getCustomTemplateFile } from "@/lib/customTemplateApi.mjs";
import {
  getCustomTemplateFileType,
  getCustomTemplateFileTypeFromExtension,
} from "@/lib/customTemplateFileTypes";
import { formatCustomTemplateDate } from "@/lib/customTemplateDate";
import { useCustomTemplates } from "@/lib/useCustomTemplates";

const MAX_TEMPLATE_SIZE = 5 * 1024 * 1024;

const formatBytes = (value) => {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes === 0) return "0 B";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const getUploadTime = (template) => {
  const timestamp = Date.parse(template.uploadedAt || "");
  return Number.isFinite(timestamp) ? timestamp : 0;
};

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
  const [deletingTemplate, setDeletingTemplate] = useState(null);
  const [deletingId, setDeletingId] = useState("");
  const [downloadId, setDownloadId] = useState("");
  const [previewTemplate, setPreviewTemplate] = useState(null);
  const [search, setSearch] = useState("");
  const [sortMode, setSortMode] = useState("recent");
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef(null);
  const deleteCancelRef = useRef(null);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    if (!deletingTemplate) return undefined;
    deleteCancelRef.current?.focus();
    const handleKeyDown = (event) => {
      if (event.key === "Escape" && !deletingId) {
        setDeletingTemplate(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [deletingTemplate, deletingId]);

  const visibleTemplates = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return templates
      .filter((template) =>
        String(template.name || "").toLocaleLowerCase().includes(query)
      )
      .slice()
      .sort((left, right) =>
        sortMode === "name"
          ? String(left.name || "").localeCompare(String(right.name || ""), undefined, {
              sensitivity: "base",
            })
          : getUploadTime(right) - getUploadTime(left)
      );
  }, [templates, search, sortMode]);

  const selectFile = (file) => {
    setFileError("");
    setTemplateFile(null);
    if (!file) return;

    if (!getCustomTemplateFileType(file.name, file.type)) {
      setFileError("Choose a DOCX or PDF template file.");
      return;
    }
    if (file.size > MAX_TEMPLATE_SIZE) {
      setFileError("Template files must be 5 MB or smaller.");
      return;
    }
    setTemplateFile(file);
  };

  const clearSelectedFile = () => {
    setTemplateFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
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
      setFileError("Choose a DOCX or PDF file to upload.");
      return;
    }

    setUploading(true);
    try {
      const result = await uploadTemplate(templateName.trim(), templateFile);
      setTemplateName("");
      clearSelectedFile();
      if (result.loadedTemplates) {
        toast.success("Template uploaded successfully.");
      } else {
        toast.error("Template uploaded, but the list could not refresh. Try Refresh.");
      }
    } catch (uploadError) {
      const message =
        uploadError.message || "Unable to upload the selected template.";
      setFileError(message);
      toast.error(message);
    } finally {
      setUploading(false);
    }
  };

  const handleSetDefault = async (template) => {
    if (template.id === defaultTemplateId || settingDefaultId) return;
    setSettingDefaultId(template.id);
    try {
      await setDefaultTemplate(template);
      toast.success(`${template.name} is now your default template.`);
    } catch (actionError) {
      toast.error(actionError.message || "Unable to change the default template.");
    } finally {
      setSettingDefaultId("");
    }
  };

  const handleDelete = async () => {
    if (!deletingTemplate || deletingId) return;
    const template = deletingTemplate;
    setDeletingId(template.id);
    try {
      await deleteTemplate(template);
      toast.success(`${template.name} was deleted.`);
      setDeletingTemplate(null);
    } catch (actionError) {
      toast.error(actionError.message || "Unable to delete this template.");
    } finally {
      setDeletingId("");
    }
  };

  const handleDownload = async (template) => {
    if (downloadId) return;
    setDownloadId(template.id);
    try {
      const blob = await getCustomTemplateFile(template.id);
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const fileType =
        template.fileType ||
        getCustomTemplateFileTypeFromExtension(template.originalFileName) ||
        "docx";
      anchor.href = objectUrl;
      anchor.download =
        template.originalFileName || `${template.name}.${fileType}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      toast.success("Your template download has started.");
    } catch (downloadError) {
      toast.error(downloadError.message || "Unable to download this template.");
    } finally {
      setDownloadId("");
    }
  };

  const closePreview = useCallback(() => setPreviewTemplate(null), []);

  return (
    <section
      className="mx-auto flex w-full max-w-7xl flex-col gap-6"
      data-testid="templates-page"
    >
      <form
        onSubmit={handleUpload}
        className="rounded-xl border border-border bg-card p-5 shadow-card sm:p-6"
        data-testid="template-upload-form"
      >
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-primary">
            <FilePlus2 aria-hidden="true" className="size-5" />
          </span>
          <div>
            <h2 className="font-semibold">Add a template</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              DOCX or PDF, up to 5 MB.
            </p>
          </div>
        </div>

        <div className="mt-5">
          <Label htmlFor="template-name" className="text-sm font-medium">
            Template name
          </Label>
          <input
            id="template-name"
            type="text"
            value={templateName}
            maxLength={120}
            onChange={(event) => setTemplateName(event.target.value)}
            placeholder="e.g. Product designer"
            data-testid="template-name-input"
            className="mt-2 h-11 w-full rounded-xl border border-input bg-card px-3 text-sm outline-none transition placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/10"
          />
        </div>

        <div
          role="button"
          tabIndex={0}
          aria-label="Choose or drop a resume template file"
          data-testid="template-dropzone"
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onDragOver={(event) => {
            event.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setIsDragging(false);
            selectFile(event.dataTransfer.files?.[0]);
          }}
          className={`mt-4 flex min-h-36 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-5 text-center transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            isDragging
              ? "border-primary bg-accent"
              : "border-slate-300 bg-muted/30 hover:border-primary/50 hover:bg-accent/40"
          }`}
        >
          <input
            ref={fileInputRef}
            id="template-file"
            type="file"
            accept=".docx,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf"
            onChange={(event) => {
              selectFile(event.target.files?.[0]);
              event.target.value = "";
            }}
            className="sr-only"
            data-testid="template-file-input"
          />
          <span className="grid size-10 place-items-center rounded-xl bg-card text-primary shadow-sm">
            {templateFile ? (
              <FileText aria-hidden="true" className="size-5" />
            ) : (
              <UploadCloud aria-hidden="true" className="size-5" />
            )}
          </span>
          <p className="mt-3 text-sm font-medium text-foreground">
            {templateFile
              ? templateFile.name
              : isDragging
                ? "Drop your file to upload"
                : "Drop your file here or browse"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {templateFile
              ? `${formatBytes(templateFile.size)} · Ready to upload`
              : "DOCX or PDF · Maximum 5 MB"}
          </p>
        </div>

        {fileError && (
          <p
            role="alert"
            className="mt-3 text-sm text-destructive"
            data-testid="template-upload-error"
          >
            {fileError}
          </p>
        )}

        <div className="mt-4 flex flex-col items-stretch justify-between gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          {templateFile ? (
            <Button
              type="button"
              variant="ghost"
              onClick={clearSelectedFile}
              className="min-h-10 w-full justify-start whitespace-nowrap sm:w-auto"
              data-testid="remove-template-file"
            >
              <X aria-hidden="true" className="mr-2 size-4" />
              Remove file
            </Button>
          ) : (
            <span aria-hidden="true" />
          )}
          <Button
            type="submit"
            disabled={uploading || !templateName.trim() || !templateFile}
            className="min-h-10 w-full whitespace-nowrap sm:w-auto"
            data-testid="upload-template-button"
          >
            {uploading ? (
              <>
                <LoaderCircle
                  aria-hidden="true"
                  className="mr-2 size-4 animate-spin"
                />
                Uploading...
              </>
            ) : (
              <>
                <FilePlus2 aria-hidden="true" className="mr-2 size-4" />
                Upload template
              </>
            )}
          </Button>
        </div>
      </form>

      <section className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
        <header className="flex flex-col gap-4 border-b border-border p-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-semibold">Saved templates</h2>
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                {templates.length}
              </span>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Set a default or select a template when rewriting.
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="relative">
              <span className="sr-only">Search templates</span>
              <Search
                aria-hidden="true"
                className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search templates"
                aria-label="Search templates"
                data-testid="template-search"
                className="h-10 w-full rounded-lg border border-input bg-card pl-9 pr-3 text-sm outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 sm:w-52"
              />
            </label>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => loadTemplates()}
              disabled={loadingTemplates}
              aria-label="Refresh templates"
              title="Refresh templates"
              data-testid="refresh-templates"
            >
              <RefreshCw
                aria-hidden="true"
                className={`size-4 ${loadingTemplates ? "animate-spin" : ""}`}
              />
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setSortMode((mode) => (mode === "recent" ? "name" : "recent"))
              }
              aria-label={`Sort templates by ${
                sortMode === "recent" ? "name" : "most recent"
              }`}
              data-testid="template-sort"
            >
              Sort: {sortMode === "recent" ? "Recent" : "Name"}
            </Button>
          </div>
        </header>

        {templateError ? (
          <div
            className="m-5 rounded-xl border border-destructive/20 bg-destructive/5 p-5"
            role="alert"
            data-testid="template-load-error"
          >
            <p className="text-sm font-medium text-destructive">
              {templateError}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => loadTemplates()}
              data-testid="retry-templates"
            >
              Try again
            </Button>
          </div>
        ) : loadingTemplates ? (
          <div
            role="status"
            aria-label="Loading templates"
            className="flex flex-col gap-3 p-6"
          >
            {[0, 1, 2].map((item) => (
              <div
                key={item}
                className="h-14 animate-pulse rounded-lg bg-muted"
              />
            ))}
          </div>
        ) : templates.length === 0 ? (
          <div
            className="flex flex-col items-center px-6 py-14 text-center"
            data-testid="templates-empty-state"
          >
            <span className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <FileText aria-hidden="true" className="size-6" />
            </span>
            <h3 className="mt-4 font-semibold">No templates yet</h3>
            <p className="mt-1 max-w-sm text-sm leading-5 text-muted-foreground">
              Upload a DOCX or PDF above and your saved templates will appear
              here.
            </p>
          </div>
        ) : visibleTemplates.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm text-muted-foreground">
            No templates match “{search}”.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table
              className="w-full min-w-[850px] text-left"
              data-testid="template-table"
            >
              <thead className="bg-muted/50 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                <tr>
                  <th scope="col" className="px-6 py-3">
                    Template
                  </th>
                  <th scope="col" className="px-6 py-3">
                    Type
                  </th>
                  <th scope="col" className="px-6 py-3">
                    Added
                  </th>
                  <th scope="col" className="px-6 py-3">
                    Size
                  </th>
                  <th scope="col" className="px-6 py-3 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visibleTemplates.map((template) => {
                  const isDefault = template.id === defaultTemplateId;
                  const type =
                    template.fileType ||
                    getCustomTemplateFileTypeFromExtension(
                      template.originalFileName
                    ) ||
                    "docx";
                  return (
                    <tr
                      key={template.id}
                      className="transition-colors hover:bg-muted/30"
                      data-testid={`template-row-${template.id}`}
                    >
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-primary">
                            <FileText
                              aria-hidden="true"
                              className="size-4"
                            />
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">
                              {template.name}
                            </p>
                            {isDefault && (
                              <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                                <Star
                                  aria-hidden="true"
                                  className="size-3 fill-current"
                                />
                                Default
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium uppercase text-muted-foreground">
                          {type}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-sm text-muted-foreground">
                        <time dateTime={template.uploadedAt}>
                          {formatCustomTemplateDate(template.uploadedAt)}
                        </time>
                      </td>
                      <td className="px-6 py-4 text-sm text-muted-foreground">
                        {formatBytes(template.size ?? template.fileSize)}
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex justify-end gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Preview ${template.name}`}
                            title="Preview"
                            onClick={() => setPreviewTemplate(template)}
                            data-testid={`preview-${template.id}`}
                          >
                            <Eye aria-hidden="true" className="size-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Download ${template.name}`}
                            title="Download"
                            disabled={Boolean(downloadId)}
                            onClick={() => handleDownload(template)}
                            data-testid={`download-${template.id}`}
                          >
                            {downloadId === template.id ? (
                              <LoaderCircle
                                aria-hidden="true"
                                className="size-4 animate-spin"
                              />
                            ) : (
                              <Download
                                aria-hidden="true"
                                className="size-4"
                              />
                            )}
                          </Button>
                          {!isDefault && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={
                                Boolean(settingDefaultId) ||
                                Boolean(deletingId)
                              }
                              onClick={() => handleSetDefault(template)}
                              data-testid={`set-default-${template.id}`}
                            >
                              {settingDefaultId === template.id
                                ? "Saving…"
                                : "Set default"}
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Delete ${template.name}`}
                            title={
                              isDefault
                                ? "Set another default before deleting"
                                : "Delete"
                            }
                            disabled={
                              isDefault ||
                              Boolean(deletingId) ||
                              Boolean(settingDefaultId)
                            }
                            onClick={() => setDeletingTemplate(template)}
                            className="text-destructive hover:bg-destructive/5 hover:text-destructive"
                            data-testid={`delete-${template.id}`}
                          >
                            <Trash2 aria-hidden="true" className="size-4" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <CustomTemplatePreview
        template={previewTemplate}
        onClose={closePreview}
      />

      {deletingTemplate && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !deletingId) {
              setDeletingTemplate(null);
            }
          }}
        >
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-template-title"
            aria-describedby="delete-template-description"
            className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-xl"
            data-testid="delete-template-dialog"
          >
            <div className="grid size-10 place-items-center rounded-xl bg-destructive/10 text-destructive">
              <Trash2 aria-hidden="true" className="size-5" />
            </div>
            <h2
              id="delete-template-title"
              className="mt-4 text-lg font-semibold"
            >
              Delete this template?
            </h2>
            <p
              id="delete-template-description"
              className="mt-2 text-sm leading-6 text-muted-foreground"
            >
              You’re about to delete{" "}
              <strong className="font-semibold text-foreground">
                {deletingTemplate.name}
              </strong>
              . This can’t be undone.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <Button
                ref={deleteCancelRef}
                type="button"
                variant="outline"
                onClick={() => setDeletingTemplate(null)}
                disabled={Boolean(deletingId)}
                data-testid="cancel-delete-template"
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={handleDelete}
                disabled={Boolean(deletingId)}
                data-testid="confirm-delete-template"
              >
                {deletingId ? "Deleting…" : "Delete template"}
              </Button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
