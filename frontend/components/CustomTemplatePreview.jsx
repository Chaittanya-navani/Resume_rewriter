"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  CUSTOM_TEMPLATE_FILE_TYPES,
  getCustomTemplateFileTypeFromExtension,
} from "@/lib/customTemplateFileTypes";
import { getCustomTemplateFile } from "@/lib/customTemplateApi.mjs";

export default function CustomTemplatePreview({ template, onClose }) {
  const containerRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState("");
  const fileType =
    template?.fileType ||
    getCustomTemplateFileTypeFromExtension(template?.originalFileName);

  useEffect(() => {
    if (!template) return undefined;

    const container = containerRef.current;
    let cancelled = false;
    let objectUrl = null;
    container?.replaceChildren();
    setLoading(true);
    setError("");
    setPdfPreviewUrl("");

    const renderPreview = async () => {
      try {
        const templateBlob = await getCustomTemplateFile(template.id);
        if (!templateBlob.size) {
          throw new Error("The selected template file is empty");
        }

        const fileTypeInfo = CUSTOM_TEMPLATE_FILE_TYPES[fileType];
        if (!fileTypeInfo || templateBlob.type !== fileTypeInfo.mimeType) {
          throw new Error("The selected template file type is invalid");
        }
        if (cancelled) return;

        if (fileType === "pdf") {
          objectUrl = URL.createObjectURL(templateBlob);
          setPdfPreviewUrl(objectUrl);
          return;
        }

        const { renderAsync } = await import("docx-preview");
        if (cancelled) return;
        await renderAsync(templateBlob, container, undefined, {
          breakPages: true,
        });
      } catch (previewError) {
        if (!cancelled) {
          setError(
            previewError.message || "Unable to display the template preview"
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    renderPreview();
    return () => {
      cancelled = true;
      container?.replaceChildren();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [template, fileType]);

  useEffect(() => {
    if (!template) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [template, onClose]);

  if (!template) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="template-preview-title"
        className="flex max-h-[92vh] w-full max-w-7xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-4 border-b border-gray-200 px-5 py-4">
          <div className="min-w-0">
            <h2
              id="template-preview-title"
              className="truncate text-lg font-semibold text-gray-900"
            >
              {template.name || "Template Preview"}
            </h2>
            <p className="text-sm text-gray-500">
              Original {fileType === "pdf" ? "PDF" : "DOCX"} template
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            aria-label="Close template preview"
          >
            <X size={18} />
            <span className="ml-2">Close</span>
          </Button>
        </header>
        <div className="min-h-0 flex-1 overflow-auto bg-gray-100 p-4">
          {loading && (
            <p role="status" className="py-8 text-center text-sm text-gray-600">
              Loading template preview...
            </p>
          )}
          {error && (
            <div
              role="alert"
              className="mx-auto max-w-xl rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
            >
              {error}
            </div>
          )}
          {pdfPreviewUrl && !loading && !error && (
            <iframe
              key={pdfPreviewUrl}
              src={pdfPreviewUrl}
              title={`${template.name || "Template"} PDF preview`}
              className="h-[75vh] w-full border-0 bg-white"
            />
          )}
          <div
            ref={containerRef}
            className={loading || error || pdfPreviewUrl ? "hidden" : ""}
          />
        </div>
      </section>
    </div>
  );
}
