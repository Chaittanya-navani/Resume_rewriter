"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useDropzone } from "react-dropzone";
import toast from "react-hot-toast";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Download,
  FileText,
  LoaderCircle,
  Minus,
  Plus,
  RotateCcw,
  UploadCloud,
  X,
} from "lucide-react";
import { Button } from "./ui/button";
import { Label } from "@/components/ui/label";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/apiClient.mjs";
import {
  createGeneratedResume,
  downloadGeneratedResume,
  renderGeneratedResumePreview,
} from "@/lib/generatedResume.mjs";
import { useCustomTemplates } from "@/lib/useCustomTemplates";
import { useModelPreference } from "@/components/ModelPreferenceProvider";

const processingLabels = [
  "Reading your resume",
  "Rewriting for clarity",
  "Formatting your document",
];
const supportedModelOptions = new Set(["gemini", "chatgpt"]);

const formatSize = (bytes = 0) =>
  bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(0)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

function observeDocxPreview(host, scrollContainer, zoom) {
  if (!host || !scrollContainer) return undefined;
  host.style.position = "relative";

  const fitToWidth = () => {
    const docxWrapper = host.querySelector(".docx-wrapper");
    const page = docxWrapper?.querySelector("section.docx");
    if (!docxWrapper || !page) return;

    const pageWidth = page.scrollWidth;
    const pageHeight = docxWrapper.scrollHeight;
    const containerWidth = scrollContainer.clientWidth;
    if (!pageWidth || !pageHeight || !containerWidth) return;

    const fitScale = Math.min(1, containerWidth / pageWidth);
    const scale = Math.min(1.5, fitScale * zoom);
    docxWrapper.style.position = "absolute";
    docxWrapper.style.top = "0";
    docxWrapper.style.left = `${Math.max(
      0,
      (containerWidth - pageWidth * scale) / 2
    )}px`;
    docxWrapper.style.width = `${pageWidth}px`;
    docxWrapper.style.height = `${pageHeight}px`;
    docxWrapper.style.transform = `scale(${scale})`;
    docxWrapper.style.transformOrigin = "top left";
    host.style.height = `${pageHeight * scale}px`;
  };

  const resizeObserver =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(fitToWidth);
  resizeObserver?.observe(scrollContainer);
  window.addEventListener("resize", fitToWidth);
  fitToWidth();

  return () => {
    resizeObserver?.disconnect();
    window.removeEventListener("resize", fitToWidth);
  };
}

function PreviewZoomControls({ prefix, zoom, onZoomChange }) {
  return (
    <div
      className="flex shrink-0 items-center gap-1"
      aria-label="Preview zoom controls"
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8"
        aria-label="Zoom out"
        title="Zoom out"
        disabled={zoom <= 0.5}
        onClick={() =>
          onZoomChange((value) =>
            Math.max(0.5, Math.round((value - 0.1) * 10) / 10)
          )
        }
        data-testid={`${prefix}-zoom-out`}
      >
        <Minus aria-hidden="true" className="size-3.5" />
      </Button>
      <span
        className="w-10 text-center text-[11px] tabular-nums text-muted-foreground"
        aria-live="polite"
      >
        {Math.round(zoom * 100)}%
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8"
        aria-label="Zoom in"
        title="Zoom in"
        disabled={zoom >= 1.5}
        onClick={() =>
          onZoomChange((value) =>
            Math.min(1.5, Math.round((value + 0.1) * 10) / 10)
          )
        }
        data-testid={`${prefix}-zoom-in`}
      >
        <Plus aria-hidden="true" className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 px-2 text-xs"
        onClick={() => onZoomChange(1)}
        data-testid={`${prefix}-fit-width`}
      >
        Fit width
      </Button>
    </div>
  );
}

export default function RewriteComponent() {
  const [file, setFile] = useState(null);
  const [inputTab, setInputTab] = useState("file");
  const [resumeText, setResumeText] = useState("");
  const [selectedCustomTemplateId, setSelectedCustomTemplateId] = useState("");
  const [generatedResume, setGeneratedResume] = useState(null);
  const [showResultPreview, setShowResultPreview] = useState(false);
  const [resultPreviewLoading, setResultPreviewLoading] = useState(false);
  const [resultPreviewError, setResultPreviewError] = useState("");
  const [resultPreviewAttempt, setResultPreviewAttempt] = useState(0);
  const [resultZoom, setResultZoom] = useState(1);
  const [sourcePreviewUrl, setSourcePreviewUrl] = useState("");
  const [sourcePreviewLoading, setSourcePreviewLoading] = useState(false);
  const [sourcePreviewError, setSourcePreviewError] = useState("");
  const [sourcePreviewAttempt, setSourcePreviewAttempt] = useState(0);
  const [sourceZoom, setSourceZoom] = useState(1);
  const [loading, setLoading] = useState(false);
  const [processingStep, setProcessingStep] = useState(0);
  const [error, setError] = useState("");
  const [fileError, setFileError] = useState("");
  const sourcePreviewContainerRef = useRef(null);
  const sourcePreviewScrollRef = useRef(null);
  const resultPreviewContainerRef = useRef(null);
  const resultPreviewScrollRef = useRef(null);
  const abortControllerRef = useRef(null);
  const {
    templates: customTemplates,
    defaultTemplateId,
    loadingTemplates,
    templateError,
    loadTemplates,
  } = useCustomTemplates();
  const {
    modelPreference: modelOption,
    preferenceReady,
    preferenceError,
    retryPreferenceLoad,
  } = useModelPreference();

  const selectedTemplate = useMemo(
    () =>
      customTemplates.find(
        ({ id }) => id === selectedCustomTemplateId
      ) || null,
    [customTemplates, selectedCustomTemplateId]
  );
  const canTransform =
    !loading &&
    !loadingTemplates &&
    preferenceReady &&
    Boolean(defaultTemplateId) &&
    Boolean(selectedTemplate) &&
    (inputTab === "file" ? Boolean(file) : Boolean(resumeText.trim()));

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    if (!customTemplates.length) {
      setSelectedCustomTemplateId("");
      return;
    }

    setSelectedCustomTemplateId((currentId) => {
      if (customTemplates.some(({ id }) => id === currentId)) return currentId;
      const preferredTemplate =
        customTemplates.find(({ id }) => id === defaultTemplateId) ||
        customTemplates.find(({ isDefault }) => isDefault) ||
        customTemplates[0];
      return preferredTemplate.id;
    });
  }, [customTemplates, defaultTemplateId]);

  useEffect(
    () => () => abortControllerRef.current?.abort(),
    []
  );

  useEffect(() => {
    if (!file || inputTab !== "file" || file.type !== "application/pdf") {
      setSourcePreviewUrl("");
      return undefined;
    }

    const objectUrl = URL.createObjectURL(file);
    setSourcePreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file, inputTab]);

  useEffect(() => {
    if (
      !showResultPreview ||
      inputTab !== "file" ||
      file?.type !==
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
      !sourcePreviewContainerRef.current
    ) {
      return undefined;
    }

    const container = sourcePreviewContainerRef.current;
    let cancelled = false;
    container.replaceChildren();
    setSourcePreviewLoading(true);
    setSourcePreviewError("");

    const renderSource = async () => {
      try {
        const { renderAsync } = await import("docx-preview");
        if (!cancelled) {
          await renderAsync(file, container, undefined, { breakPages: true });
        }
      } catch (previewError) {
        if (!cancelled) {
          setSourcePreviewError(
            previewError.message || "Unable to display the original document."
          );
        }
      } finally {
        if (!cancelled) setSourcePreviewLoading(false);
      }
    };

    renderSource();
    return () => {
      cancelled = true;
      container.replaceChildren();
    };
  }, [showResultPreview, inputTab, file, sourcePreviewAttempt]);

  useEffect(() => {
    if (
      !showResultPreview ||
      !generatedResume ||
      !resultPreviewContainerRef.current
    ) {
      return undefined;
    }

    const container = resultPreviewContainerRef.current;
    let cancelled = false;
    container.replaceChildren();
    setResultPreviewLoading(true);
    setResultPreviewError("");

    const renderPreview = async () => {
      try {
        const { renderAsync } = await import("docx-preview");
        if (!cancelled) {
          await renderGeneratedResumePreview(
            generatedResume.blob,
            container,
            renderAsync
          );
        }
      } catch (previewError) {
        if (!cancelled) {
          setResultPreviewError(
            previewError.message || "Unable to display the generated resume."
          );
        }
      } finally {
        if (!cancelled) setResultPreviewLoading(false);
      }
    };

    renderPreview();
    return () => {
      cancelled = true;
      container.replaceChildren();
    };
  }, [showResultPreview, generatedResume, resultPreviewAttempt]);

  useEffect(
    () =>
      observeDocxPreview(
        sourcePreviewContainerRef.current,
        sourcePreviewScrollRef.current,
        sourceZoom
      ),
    [
      showResultPreview,
      inputTab,
      file,
      sourcePreviewLoading,
      sourcePreviewError,
      sourceZoom,
    ]
  );

  useEffect(
    () =>
      observeDocxPreview(
        resultPreviewContainerRef.current,
        resultPreviewScrollRef.current,
        resultZoom
      ),
    [
      showResultPreview,
      generatedResume,
      resultPreviewLoading,
      resultPreviewError,
      resultZoom,
    ]
  );

  const onDrop = useCallback((acceptedFiles, rejectedFiles) => {
    setFileError("");
    setError("");

    if (rejectedFiles.length) {
      setFileError("Choose a PDF, DOC, or DOCX file.");
      return;
    }

    if (acceptedFiles[0]) setFile(acceptedFiles[0]);
  }, []);

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    onDrop,
    accept: {
      "application/pdf": [".pdf"],
      "application/msword": [".doc"],
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
        [".docx"],
    },
    maxFiles: 1,
    multiple: false,
    noClick: true,
  });

  const cancelTransform = () => {
    const controller = abortControllerRef.current;
    if (!controller) return;
    abortControllerRef.current = null;
    controller.abort();
    setLoading(false);
    setError("Rewrite cancelled. Your resume is still here when you are ready.");
    toast("Rewrite cancelled. Your resume is still here when you are ready.");
  };

  const runTransform = async () => {
    setError("");
    setFileError("");

    if (!preferenceReady) {
      setError(preferenceError || "Your AI preference is still loading.");
      return;
    }
    if (!supportedModelOptions.has(modelOption)) {
      setError("Your saved AI provider is invalid. Update it in Settings.");
      return;
    }
    if (!defaultTemplateId) {
      setError(
        "Set a default custom template from Resume Templates before transforming a resume."
      );
      return;
    }
    if (!selectedTemplate) {
      setError("Select an available custom template before continuing.");
      return;
    }
    if (inputTab === "file" && !file) {
      setFileError("Upload a resume to continue.");
      return;
    }
    if (inputTab === "text" && !resumeText.trim()) {
      setFileError("Paste your resume text to continue.");
      return;
    }

    setLoading(true);
    setProcessingStep(0);
    let controller = null;
    let progressTimer = null;
    let succeeded = false;

    try {
      controller = new AbortController();
      abortControllerRef.current = controller;
      progressTimer = window.setInterval(
        () =>
          setProcessingStep((step) =>
            Math.min(step + 1, processingLabels.length - 1)
          ),
        3000
      );

      const formData = new FormData();
      if (inputTab === "file") {
        formData.append("file", file);
      } else {
        formData.append("text", resumeText);
      }
      formData.append("inputType", inputTab);
      formData.append("templateOption", "custom");
      formData.append("customTemplateId", selectedCustomTemplateId);
      formData.append("modelOption", modelOption);

      const responseResult = await apiRequest("/api/new-resume-rewrite", {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });
      const readyResume = {
        ...createGeneratedResume(responseResult),
        fallbackUsed: responseResult.fallbackUsed === true,
        requestedTemplate: responseResult.requestedTemplate || null,
        usedTemplate: responseResult.usedTemplate || null,
        fallbackReason: responseResult.fallbackReason ?? null,
      };

      setGeneratedResume(readyResume);
      setResultPreviewAttempt(0);
      setShowResultPreview(true);
      succeeded = true;
      toast.success(
        readyResume.fallbackUsed
          ? `The selected template could not be processed. Your resume is ready using the default template: ${
              readyResume.usedTemplate?.name || "Default template"
            }.`
          : "Your rewritten resume is ready to preview."
      );
    } catch (requestError) {
      if (requestError.name !== "AbortError") {
        console.error("Error rewriting resume:", requestError);
        const message =
          requestError.message ||
          "An error occurred while processing your resume.";
        setError(message);
        toast.error(message);
      }
    } finally {
      if (progressTimer !== null) window.clearInterval(progressTimer);
      if (controller && abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setLoading(false);
      if (!succeeded) setProcessingStep(0);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    await runTransform();
  };

  const downloadResume = () => {
    if (!generatedResume) return;
    try {
      downloadGeneratedResume(generatedResume);
      toast.success("Your rewritten resume has been downloaded.");
    } catch (downloadError) {
      console.error("Error downloading rewritten resume:", downloadError);
      toast.error("Unable to download the generated resume. Please try again.");
    }
  };

  const handleInputTabChange = (value) => {
    setInputTab(value);
    setError("");
    setFileError("");
  };

  const resetForAnotherResume = () => {
    setShowResultPreview(false);
    setGeneratedResume(null);
    setFile(null);
    setResumeText("");
    setError("");
    setFileError("");
    setResultPreviewError("");
    setSourcePreviewError("");
  };

  if (showResultPreview && generatedResume) {
    return (
      <section
        className="mx-auto flex w-full max-w-7xl flex-col gap-6"
        data-testid="rewrite-result"
      >
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <button
              type="button"
              onClick={() => setShowResultPreview(false)}
              className="mb-3 inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              Back to editing
            </button>
            <h2 className="text-3xl font-semibold tracking-tight">
              Review your rewrite
            </h2>
          </div>
          <Button onClick={downloadResume} data-testid="download-resume">
            <Download aria-hidden="true" className="mr-2 size-4" />
            Download DOCX
          </Button>
        </header>

        {generatedResume.fallbackUsed && (
          <div
            role="status"
            className="rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-foreground"
          >
            The selected template
            {generatedResume.requestedTemplate?.name
              ? ` (${generatedResume.requestedTemplate.name})`
              : ""}{" "}
            could not be processed. The resume was generated using{" "}
            <strong>
              {generatedResume.usedTemplate?.name || "the default template"}
            </strong>
            .
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <article
            className="min-w-0 overflow-hidden rounded-xl border border-border bg-card shadow-card"
            data-testid="original-preview-card"
          >
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Original
                </p>
                <h3 className="truncate text-sm font-semibold">
                  {file ? file.name : "Pasted resume"}
                </h3>
              </div>
              <PreviewZoomControls
                prefix="original-preview"
                zoom={sourceZoom}
                onZoomChange={setSourceZoom}
              />
            </header>
            <div
              ref={sourcePreviewScrollRef}
              className="max-h-[calc(100vh-260px)] min-w-0 overflow-auto bg-white"
            >
              {inputTab === "text" ? (
                <pre
                  className="whitespace-pre-wrap p-5 font-sans text-foreground"
                  style={{
                    fontSize: `${14 * sourceZoom}px`,
                    lineHeight: `${24 * sourceZoom}px`,
                  }}
                >
                  {resumeText}
                </pre>
              ) : file?.type === "application/pdf" ? (
                <div
                  className="mx-auto origin-top"
                  style={{ width: `${100 * sourceZoom}%` }}
                >
                  <iframe
                    src={sourcePreviewUrl}
                    title="Original resume preview"
                    className="h-[560px] max-h-[calc(100vh-260px)] w-full border-0 bg-white"
                  />
                </div>
              ) : file?.type ===
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ? (
                <>
                  {sourcePreviewLoading && (
                    <div
                      role="status"
                      className="animate-pulse space-y-3 p-5"
                    >
                      <div className="h-5 w-1/2 rounded bg-slate-200" />
                      <div className="h-3 w-full rounded bg-slate-200" />
                      <div className="h-3 w-5/6 rounded bg-slate-200" />
                      <div className="h-3 w-4/6 rounded bg-slate-200" />
                    </div>
                  )}
                  {sourcePreviewError && (
                    <div
                      role="alert"
                      className="m-4 rounded-lg border border-destructive/20 p-4 text-sm text-destructive"
                    >
                      {sourcePreviewError}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="ml-3 mt-2"
                        onClick={() =>
                          setSourcePreviewAttempt((value) => value + 1)
                        }
                      >
                        Retry
                      </Button>
                    </div>
                  )}
                  <div
                    ref={sourcePreviewContainerRef}
                    className={`resume-docx-preview ${
                      sourcePreviewLoading || sourcePreviewError ? "hidden" : ""
                    }`}
                  />
                </>
              ) : (
                <div className="flex min-h-[320px] flex-col items-center justify-center p-6 text-center">
                  <span className="grid size-14 place-items-center rounded-2xl bg-accent text-primary">
                    <FileText aria-hidden="true" className="size-7" />
                  </span>
                  <p className="mt-4 font-medium">{file?.name}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {formatSize(file?.size || 0)} · Original DOC file
                  </p>
                  <p className="mt-4 max-w-xs text-xs leading-5 text-muted-foreground">
                    The original document is preserved here. DOC preview is not
                    available in this browser.
                  </p>
                </div>
              )}
            </div>
          </article>

          <article
            className="min-w-0 overflow-hidden rounded-xl border border-primary/20 bg-card shadow-card"
            data-testid="rewritten-preview-card"
          >
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-primary">
                  Rewritten resume
                </p>
                <h3 className="truncate text-sm font-semibold">
                  {generatedResume.fileName}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <PreviewZoomControls
                  prefix="rewritten-preview"
                  zoom={resultZoom}
                  onZoomChange={setResultZoom}
                />
                <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-1 text-[11px] font-medium text-success">
                  <CheckCircle2 aria-hidden="true" className="size-3" />
                  Ready
                </span>
              </div>
            </header>
            <div
              ref={resultPreviewScrollRef}
              className="max-h-[calc(100vh-260px)] min-w-0 overflow-auto bg-white"
            >
              {resultPreviewLoading && (
                <div
                  role="status"
                  className="min-h-[320px] animate-pulse space-y-3 p-5"
                >
                  <div className="h-5 w-1/2 rounded bg-slate-200" />
                  <div className="h-3 w-full rounded bg-slate-200" />
                  <div className="h-3 w-5/6 rounded bg-slate-200" />
                  <div className="h-3 w-4/6 rounded bg-slate-200" />
                </div>
              )}
              {resultPreviewError && (
                <div
                  role="alert"
                  className="m-4 rounded-lg border border-destructive/20 p-4 text-sm text-destructive"
                >
                  {resultPreviewError}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="ml-3 mt-2"
                    onClick={() =>
                      setResultPreviewAttempt((value) => value + 1)
                    }
                  >
                    Retry
                  </Button>
                </div>
              )}
              <div
                ref={resultPreviewContainerRef}
                className={`resume-docx-preview ${
                  resultPreviewLoading || resultPreviewError ? "hidden" : ""
                }`}
              />
            </div>
          </article>
        </div>

        <div className="flex justify-end">
          <Button
            type="button"
            variant="ghost"
            onClick={resetForAnotherResume}
            data-testid="rewrite-again"
          >
            <RotateCcw aria-hidden="true" className="mr-2 size-4" />
            Rewrite another resume
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section
      className="mx-auto mt-2 w-full max-w-xl sm:mt-0"
      data-testid="resume-rewrite-page"
    >
      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-border bg-card p-5 shadow-card sm:p-6"
      >
        <header className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">
              Upload your resume
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              We&apos;ll rewrite it using your selected template.
            </p>
          </div>
          {generatedResume && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowResultPreview(true)}
              data-testid="return-to-generated-resume"
            >
              Return to result
            </Button>
          )}
        </header>

        <Tabs
          value={inputTab}
          onValueChange={handleInputTabChange}
          className="mt-6 w-full"
          data-testid="resume-input-tabs"
        >
          <TabsList className="grid h-11 w-full grid-cols-2 rounded-lg bg-muted p-1">
            <TabsTrigger
              value="file"
              data-testid="upload-tab"
              className="rounded-md"
            >
              Upload file
            </TabsTrigger>
            <TabsTrigger
              value="text"
              data-testid="paste-tab"
              className="rounded-md"
            >
              Paste text
            </TabsTrigger>
          </TabsList>

          <TabsContent value="file" className="mt-4">
            <div
              {...getRootProps()}
              data-testid="resume-dropzone"
              className={`flex min-h-52 flex-col items-center justify-center rounded-lg border border-dashed px-4 py-6 text-center transition-colors duration-150 focus-within:ring-2 focus-within:ring-ring ${
                isDragActive
                  ? "border-primary bg-accent"
                  : file
                    ? "border-success/50 bg-success/5"
                    : "border-slate-300 bg-muted/30 hover:border-primary hover:bg-accent/40"
              }`}
            >
              <input {...getInputProps()} data-testid="resume-file-input" />
              {file ? (
                <>
                  <span className="grid size-10 place-items-center rounded-lg bg-success/10 text-success">
                    <CheckCircle2 aria-hidden="true" className="size-5" />
                  </span>
                  <p className="mt-3 max-w-full truncate text-sm font-medium">
                    {file.name}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {formatSize(file.size)}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setFile(null);
                      setFileError("");
                    }}
                    className="mt-2 rounded px-2 py-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                    aria-label="Remove uploaded resume"
                  >
                    <X aria-hidden="true" className="mr-1 inline size-3.5" />
                    Remove
                  </button>
                </>
              ) : (
                <>
                  <UploadCloud
                    className={`size-8 ${
                      isDragActive ? "text-primary" : "text-slate-500"
                    }`}
                    aria-hidden="true"
                  />
                  <p className="mt-3 text-sm font-medium">
                    {isDragActive
                      ? "Drop your resume here"
                      : "Drag your resume here"}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    onClick={open}
                  >
                    Browse files
                  </Button>
                  <p className="mt-3 text-xs text-muted-foreground">
                    PDF, DOC or DOCX
                  </p>
                </>
              )}
            </div>
          </TabsContent>

          <TabsContent value="text" className="mt-4">
            <div className="flex items-center justify-between">
              <Label htmlFor="resume-text" className="text-sm font-medium">
                Resume text
              </Label>
              <span
                aria-live="polite"
                className="text-xs text-muted-foreground"
              >
                {resumeText.length.toLocaleString()} characters
              </span>
            </div>
            <Textarea
              id="resume-text"
              value={resumeText}
              onChange={(event) => setResumeText(event.target.value)}
              placeholder="Paste your resume text here"
              className="mt-2 min-h-52 resize-y rounded-lg text-sm leading-6"
              data-testid="resume-text-input"
            />
          </TabsContent>
        </Tabs>

        {(fileError || error || templateError || preferenceError) && (
          <div
            role="alert"
            aria-live="polite"
            data-testid="rewrite-alert"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"
          >
            <span className="flex min-w-0 items-center gap-2">
              <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
              {fileError || error || templateError || preferenceError}
            </span>
            {preferenceError && (
              <Button
                type="button"
                variant="link"
                onClick={retryPreferenceLoad}
                className="min-h-10 whitespace-nowrap px-2 text-sm font-semibold text-primary"
              >
                Retry preference
              </Button>
            )}
            {templateError && (
              <Button
                type="button"
                variant="link"
                onClick={() => loadTemplates()}
                className="min-h-10 whitespace-nowrap px-2 text-sm font-semibold text-primary"
              >
                Retry templates
              </Button>
            )}
            {error && !loading && (
              <Button
                type="button"
                variant="link"
                onClick={runTransform}
                className="min-h-10 whitespace-nowrap px-2 text-sm font-semibold text-primary"
                data-testid="retry-rewrite"
              >
                Retry rewrite
              </Button>
            )}
          </div>
        )}

        {!loadingTemplates && !templateError && !defaultTemplateId && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm text-foreground"
          >
            No default custom template is configured. Set one in{" "}
            <Link
              href="/resume-templates"
              className="font-semibold text-primary underline-offset-4 hover:underline"
            >
              Resume Templates
            </Link>{" "}
            before transforming a resume.
          </div>
        )}

        <section
          className="mt-5 space-y-4 border-t border-border pt-4"
          aria-label="Rewrite options"
        >
          <div>
            <div className="flex items-center justify-between gap-3">
              <Label
                htmlFor="resume-template"
                className="block font-medium text-foreground"
              >
                Choose resume template
              </Label>
              <Link
                href="/resume-templates"
                data-testid="change-template-link"
                className="shrink-0 rounded text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Manage templates
              </Link>
            </div>
            <select
              id="resume-template"
              value={selectedCustomTemplateId}
              onChange={(event) => {
                setSelectedCustomTemplateId(event.target.value);
                setError("");
              }}
              disabled={loadingTemplates || !customTemplates.length || loading}
              className="mt-2 h-11 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/10 disabled:cursor-not-allowed disabled:opacity-70"
              data-testid="resume-template-select"
            >
              {customTemplates.length ? (
                customTemplates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                    {template.id === defaultTemplateId ? " (Default)" : ""}
                  </option>
                ))
              ) : (
                <option value="">
                  {loadingTemplates
                    ? "Loading saved templates..."
                    : "No saved custom templates"}
                </option>
              )}
            </select>
            <p className="mt-2 text-xs text-muted-foreground">
              {selectedTemplate
                ? `Selected: ${selectedTemplate.name}`
                : "Choose a saved custom template to continue."}
            </p>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2.5 text-sm">
            <span className="text-muted-foreground">AI writing model</span>
            <span className="font-medium text-foreground">
              {!preferenceReady
                ? "Loading saved preference..."
                : modelOption === "gemini"
                  ? "Google Gemini"
                  : "ChatGPT"}
            </span>
          </div>
        </section>

        {loading ? (
          <div
            className="mt-5 rounded-lg border border-border p-4"
            role="status"
            aria-live="polite"
            data-testid="rewrite-progress"
          >
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium">
                {processingLabels[processingStep]}
              </p>
              <LoaderCircle
                aria-hidden="true"
                className="size-4 animate-spin text-primary"
              />
            </div>
            <ol className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              {["Reading", "Rewriting", "Formatting"].map((label, index) => (
                <li
                  key={label}
                  className={`flex items-center gap-1 ${
                    index <= processingStep
                      ? "text-primary"
                      : "text-muted-foreground"
                  }`}
                >
                  {index < processingStep && (
                    <Check aria-hidden="true" className="size-3.5" />
                  )}
                  {label}
                  {index < 2 && (
                    <span
                      aria-hidden="true"
                      className="ml-1 text-border"
                    >
                      &gt;
                    </span>
                  )}
                </li>
              ))}
            </ol>
            <Button
              type="button"
              variant="outline"
              className="mt-4 w-full"
              onClick={cancelTransform}
              data-testid="cancel-rewrite"
            >
              Cancel
            </Button>
          </div>
        ) : (
          <Button
            type="submit"
            disabled={!canTransform}
            title={
              !canTransform
                ? !preferenceReady
                  ? "Wait for your saved AI preference to load"
                  : loadingTemplates
                    ? "Loading saved templates"
                    : !defaultTemplateId
                      ? "Set a default template to continue"
                      : !selectedTemplate
                        ? "Choose a template to continue"
                        : inputTab === "file"
                          ? "Upload a resume to continue"
                          : "Paste resume text to continue"
                : undefined
            }
            className="mt-5 h-11 w-full rounded-lg bg-[#4F46E5] text-sm font-semibold text-white hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-60"
            data-testid="transform-resume"
          >
            Transform my resume
            <ArrowRight aria-hidden="true" className="ml-2 size-4" />
          </Button>
        )}
      </form>
    </section>
  );
}
