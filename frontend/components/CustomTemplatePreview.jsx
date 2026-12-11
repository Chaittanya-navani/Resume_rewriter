"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Minus, Plus, X } from "lucide-react";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import {
  CUSTOM_TEMPLATE_FILE_TYPES,
  getCustomTemplateFileTypeFromExtension,
} from "@/lib/customTemplateFileTypes";
import { getCustomTemplateFile } from "@/lib/customTemplateApi.mjs";

export default function CustomTemplatePreview({ template, onClose }) {
  const containerRef = useRef(null);
  const dialogRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState("");
  const [zoom, setZoom] = useState(1);
  const [downloading, setDownloading] = useState(false);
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
    setZoom(1);

    const renderPreview = async () => {
      try {
        const blob = await getCustomTemplateFile(template.id);
        if (!blob.size) {
          throw new Error("The selected template file is empty.");
        }

        const fileTypeInfo = CUSTOM_TEMPLATE_FILE_TYPES[fileType];
        if (!fileTypeInfo || blob.type !== fileTypeInfo.mimeType) {
          throw new Error("The selected template file type is invalid.");
        }
        if (cancelled) return;

        if (fileType === "pdf") {
          objectUrl = URL.createObjectURL(blob);
          setPdfPreviewUrl(objectUrl);
          return;
        }

        const { renderAsync } = await import("docx-preview");
        if (!cancelled) {
          await renderAsync(blob, container, undefined, { breakPages: true });
        }
      } catch (previewError) {
        if (!cancelled) {
          setError(
            previewError.message || "Unable to display this template preview."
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

    const previousFocus = document.activeElement;
    const focusFrame = window.requestAnimationFrame(() =>
      dialogRef.current?.querySelector("button")?.focus()
    );
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;

      const focusable = [
        ...dialogRef.current.querySelectorAll(
          'button:not([disabled]), iframe, [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ),
      ];
      if (!focusable.length) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus?.();
    };
  }, [template, onClose]);

  const downloadTemplate = async () => {
    if (!template || downloading) return;
    setDownloading(true);
    try {
      const blob = await getCustomTemplateFile(template.id);
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download =
        template.originalFileName ||
        `${template.name || "template"}.${fileType || "docx"}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      toast.success("Your template download has started.");
    } catch (downloadError) {
      toast.error(downloadError.message || "Unable to download this template.");
    } finally {
      setDownloading(false);
    }
  };

  const adjustZoom = (change) => {
    setZoom((current) =>
      Math.min(1.5, Math.max(0.5, Math.round((current + change) * 10) / 10))
    );
  };

  if (!template) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 backdrop-blur-[2px] sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="template-preview-title"
        className="flex max-h-[94dvh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
        data-testid="template-preview-modal"
      >
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-border px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <h2
              id="template-preview-title"
              className="truncate text-base font-semibold text-foreground"
            >
              {template.name || "Template preview"}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {fileType === "pdf" ? "PDF" : "DOCX"} template preview
            </p>
          </div>
          <div className="flex items-center gap-1 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => adjustZoom(-0.1)}
              aria-label="Zoom out"
              disabled={zoom <= 0.5}
              data-testid="preview-zoom-out"
            >
              <Minus aria-hidden="true" className="size-4" />
            </Button>
            <span
              className="w-12 text-center text-xs tabular-nums text-muted-foreground"
              aria-live="polite"
            >
              {Math.round(zoom * 100)}%
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => adjustZoom(0.1)}
              aria-label="Zoom in"
              disabled={zoom >= 1.5}
              data-testid="preview-zoom-in"
            >
              <Plus aria-hidden="true" className="size-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="hidden sm:inline-flex"
              onClick={() => setZoom(1)}
              data-testid="preview-fit-width"
            >
              Fit width
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={downloadTemplate}
              aria-label="Download template"
              disabled={downloading}
              data-testid="preview-download"
            >
              {downloading ? (
                <span
                  aria-hidden="true"
                  className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent"
                />
              ) : (
                <Download aria-hidden="true" className="size-4" />
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label="Close template preview"
              data-testid="close-template-preview"
            >
              <X aria-hidden="true" className="size-4" />
            </Button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-auto bg-white p-4">
          {loading && (
            <div
              role="status"
              className="mx-auto flex min-h-72 max-w-3xl flex-col gap-4 rounded-xl bg-card p-6"
            >
              <p className="text-sm text-muted-foreground">
                Loading template preview…
              </p>
              <div className="h-5 w-1/2 animate-pulse rounded bg-muted" />
              <div className="h-3 w-full animate-pulse rounded bg-muted" />
              <div className="h-3 w-5/6 animate-pulse rounded bg-muted" />
              <div className="h-3 w-4/6 animate-pulse rounded bg-muted" />
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="mx-auto max-w-xl rounded-xl border border-destructive/20 bg-card p-6 text-center"
            >
              <p className="font-medium text-foreground">Preview unavailable</p>
              <p className="mt-2 text-sm leading-5 text-muted-foreground">
                {error}
              </p>
              <Button
                type="button"
                variant="outline"
                className="mt-4"
                onClick={downloadTemplate}
                disabled={downloading}
              >
                <Download aria-hidden="true" className="mr-2 size-4" />
                Download file
              </Button>
            </div>
          )}
          {pdfPreviewUrl && !loading && !error && (
            <div
              className="mx-auto origin-top"
              style={{ width: `${100 * zoom}%` }}
            >
              <iframe
                key={pdfPreviewUrl}
                src={pdfPreviewUrl}
                title={`${template.name || "Template"} PDF preview`}
                className="h-[72dvh] w-full border-0 bg-white"
              />
            </div>
          )}
          <div
            ref={containerRef}
            className={`template-preview-document ${
              loading || error || pdfPreviewUrl
                ? "hidden"
                : "mx-auto origin-top"
            }`}
            style={
              !loading && !error && !pdfPreviewUrl
                ? { width: `${100 * zoom}%` }
                : undefined
            }
          />
        </div>
      </section>
    </div>
  );
}
