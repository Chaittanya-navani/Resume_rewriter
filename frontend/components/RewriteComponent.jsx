"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import { Label } from "@/components/ui/label";
import { toast } from "react-toastify";
import LoadingComponent from "./LoadingComponent";
import { useDropzone } from "react-dropzone";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { motion } from "framer-motion";
import {
  FileText,
  Upload,
  CheckCircle,
  AlertCircle,
  Eye,
  ArrowLeft,
  Download,
} from "lucide-react";
import {
  createGeneratedResume,
  downloadGeneratedResume,
  renderGeneratedResumePreview,
} from "@/lib/generatedResume.mjs";
import { apiRequest } from "@/lib/apiClient.mjs";
import { useCustomTemplates } from "@/lib/useCustomTemplates";
import { useModelPreference } from "@/components/ModelPreferenceProvider";

export default function RewriteComponent() {
  const [file, setFile] = useState(null);
  const {
    templates: customTemplates,
    defaultTemplateId,
    loadingTemplates,
    templateError,
    loadTemplates,
  } = useCustomTemplates();
  const [selectedCustomTemplateId, setSelectedCustomTemplateId] = useState("");
  const [generatedResume, setGeneratedResume] = useState(null);
  const [showResultPreview, setShowResultPreview] = useState(false);
  const [resultPreviewLoading, setResultPreviewLoading] = useState(false);
  const [resultPreviewError, setResultPreviewError] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [templateOption, setTemplateOption] = useState("custom");
  const {
    modelPreference: modelOption,
    preferenceReady,
    preferenceError,
    retryPreferenceLoad,
  } = useModelPreference();
  const [inputTab, setInputTab] = useState("file");
  const [resumeText, setResumeText] = useState("");
  const resultPreviewContainerRef = useRef(null);
  const templateSelectionValue =
    templateOption === "custom"
      ? `custom:${selectedCustomTemplateId}`
      : templateOption;
  const onDrop = (acceptedFiles) => {
    if (acceptedFiles.length) {
      setError(null);
      setFile(acceptedFiles[0]);
    } else {
      setError("Please select a valid PDF or DOC file.");
    }
  };

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      "application/pdf": [".pdf"],
      "application/msword": [".doc"],
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
        [".docx"],
    },
    maxFiles: 1,
  });

  useEffect(() => {
    let active = true;
    loadTemplates().then((templates) => {
      if (!active || !templates?.length) return;
      setSelectedCustomTemplateId((currentTemplateId) =>
        templates.some(({ id }) => id === currentTemplateId)
          ? currentTemplateId
          : (templates.find(({ isDefault }) => isDefault) || templates[0]).id
      );
    });
    return () => {
      active = false;
    };
  }, [loadTemplates]);

  useEffect(() => {
    if (!showResultPreview || !generatedResume) return undefined;

    const container = resultPreviewContainerRef.current;
    if (!container) return undefined;

    let cancelled = false;
    container.replaceChildren();
    setResultPreviewLoading(true);
    setResultPreviewError("");

    const renderPreview = async () => {
      try {
        const { renderAsync } = await import("docx-preview");
        if (cancelled) return;
        await renderGeneratedResumePreview(
          generatedResume.blob,
          container,
          renderAsync
        );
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
  }, [showResultPreview, generatedResume]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError(null);

    if (!defaultTemplateId) {
      setError(
        "Set a default custom template from Resume Templates before transforming a resume."
      );
      return;
    }

    if (templateOption === "custom" && !selectedCustomTemplateId) {
      setError(
        "Select a saved template. Upload new templates from Resume Templates."
      );
      return;
    }

    if (inputTab === "file" && !file) {
      setError("Please upload your resume file first.");
      return;
    }

    if (inputTab === "text" && !resumeText.trim()) {
      setError("Please enter your resume text.");
      return;
    }

    setLoading(true);
    const formData = new FormData();

    if (inputTab === "file") {
      formData.append("file", file);
    } else {
      formData.append("text", resumeText);
    }

    formData.append("inputType", inputTab);
    formData.append("templateOption", templateOption);
    formData.append("modelOption", modelOption);

    try {
      if (templateOption === "custom") {
        formData.append("customTemplateId", selectedCustomTemplateId);
      }

      const responseResult = await apiRequest("/api/new-resume-rewrite", {
        method: "POST",
        body: formData,
      });
      const generatedResume = {
        ...createGeneratedResume(responseResult),
        fallbackUsed: responseResult.fallbackUsed === true,
        requestedTemplate: responseResult.requestedTemplate || null,
        usedTemplate: responseResult.usedTemplate || null,
        fallbackReason: responseResult.fallbackReason ?? null,
      };
      setGeneratedResume(generatedResume);
      setShowResultPreview(true);
      toast.success(
        generatedResume.fallbackUsed
          ? `The selected template could not be processed. Your resume is ready using the default template: ${generatedResume.usedTemplate?.name || "Default template"}.`
          : "Your rewritten resume is ready to preview."
      );
    } catch (error) {
      console.error("Error:", error);
      setError(
        error.message || "An error occurred while processing your resume."
      );
      toast.error(
        error.message || "An error occurred while processing your resume."
      );
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadResume = () => {
    if (!generatedResume) return;

    try {
      downloadGeneratedResume(generatedResume);
      toast.success("Your rewritten resume has been downloaded.");
    } catch (downloadError) {
      console.error("Error downloading rewritten resume:", downloadError);
      toast.error("Unable to download the generated resume. Please try again.");
    }
  };

  const handleTabChange = (value) => {
    setInputTab(value);
    setError(null);
  };

  if (showResultPreview && generatedResume) {
    return (
      <section className="mx-auto flex h-[calc(100dvh-2rem)] min-h-0 w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-indigo-100 bg-white shadow-xl md:h-[calc(100dvh-3rem)] lg:h-[calc(100dvh-4rem)]">
        <header className="flex shrink-0 flex-col gap-4 border-b border-gray-200 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-start gap-3">
            <CheckCircle
              aria-hidden="true"
              className="mt-1 h-6 w-6 shrink-0 text-green-600"
            />
            <div>
              <h2 className="text-xl font-semibold text-gray-900">
                Resume transformation complete
              </h2>
              <p className="mt-1 break-all text-sm text-gray-500">
                Previewing {generatedResume.fileName}
              </p>
              {generatedResume.fallbackUsed && (
                <p
                  role="status"
                  className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800"
                >
                  Your selected template couldn&apos;t be processed. This resume
                  was generated using the default template:{" "}
                  <strong>
                    {generatedResume.usedTemplate?.name || "Default template"}
                  </strong>
                  .
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowResultPreview(false)}
              className="w-full sm:w-auto"
            >
              <ArrowLeft size={16} className="mr-2" />
              Back to editing
            </Button>
            <Button
              type="button"
              onClick={handleDownloadResume}
              className="w-full bg-indigo-600 hover:bg-indigo-700 sm:w-auto"
            >
              <Download size={16} className="mr-2" />
              Download Resume
            </Button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-x-auto overflow-y-auto overscroll-contain bg-gray-100 p-3 sm:p-6">
          {resultPreviewLoading && (
            <p role="status" className="py-8 text-center text-sm text-gray-600">
              Preparing resume preview...
            </p>
          )}
          {resultPreviewError && (
            <div
              role="alert"
              className="mx-auto max-w-xl rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
            >
              Unable to preview the generated resume: {resultPreviewError}
            </div>
          )}
          <div
            ref={resultPreviewContainerRef}
            className={resultPreviewLoading || resultPreviewError ? "hidden" : ""}
          />
        </div>
      </section>
    );
  }

  return (
    <div className="flex w-full flex-col items-center justify-center">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="bg-white shadow-xl rounded-3xl p-6 md:p-8 w-full max-w-6xl border border-indigo-100 lg:w-[84%]"
      >
        <div className="text-center mb-8">
          <h2 className="text-3xl md:text-4xl font-bold text-indigo-700 mb-2">
            Resume Rewrite
          </h2>
          <p className="text-gray-500">
            Transform your resume with AI assistance
          </p>
          {generatedResume && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowResultPreview(true)}
              className="mt-4"
            >
              <Eye size={16} className="mr-2" />
              Return to generated resume
            </Button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-6">
          <Tabs
            defaultValue="file"
            value={inputTab}
            onValueChange={handleTabChange}
            className="w-full"
          >
            <TabsList className="grid grid-cols-2 mb-6">
              <TabsTrigger
                value="file"
                className="flex items-center justify-center gap-2"
              >
                <Upload size={18} />
                <span>Upload File</span>
              </TabsTrigger>
              <TabsTrigger
                value="text"
                className="flex items-center justify-center gap-2"
              >
                <FileText size={18} />
                <span>Paste Text</span>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="file" className="space-y-4">
              <div
                {...getRootProps()}
                className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-all hover:bg-indigo-50 ${
                  isDragActive
                    ? "border-indigo-500 bg-indigo-50"
                    : file
                    ? "border-green-400 bg-green-50"
                    : "border-gray-300 bg-gray-50"
                }`}
              >
                <input {...getInputProps()} />
                <div className="flex flex-col items-center justify-center gap-3">
                  {file ? (
                    <>
                      <CheckCircle className="h-12 w-12 text-green-500" />
                      <div>
                        <p className="font-medium text-gray-800">
                          Ready to process:
                        </p>
                        <p className="text-sm text-gray-600 mt-1">
                          <strong>{file.name}</strong> (
                          {(file.size / 1024).toFixed(1)} KB)
                        </p>
                      </div>
                    </>
                  ) : (
                    <>
                      <Upload className="h-12 w-12 text-indigo-500" />
                      <div>
                        <p className="font-medium text-gray-800">
                          {isDragActive
                            ? "Drop your file here"
                            : "Upload your resume"}
                        </p>
                        <p className="text-sm text-gray-500 mt-1">
                          Drag & drop or click to browse (PDF, DOC, DOCX)
                        </p>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </TabsContent>

            <TabsContent value="text" className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="resume-text" className="text-gray-700">
                  Paste your resume text
                </Label>
                <Textarea
                  id="resume-text"
                  placeholder="Copy and paste your resume content here..."
                  value={resumeText}
                  onChange={(e) => setResumeText(e.target.value)}
                  className="min-h-64 text-gray-800 border-gray-300 focus:border-indigo-500 focus:ring-indigo-500"
                />
              </div>
            </TabsContent>
          </Tabs>

          {(error || templateError || preferenceError) && (
            <div className="flex items-center gap-2 text-red-500 text-sm p-3 bg-red-50 rounded-lg border border-red-200">
              <AlertCircle size={16} />
              <span>{error || templateError || preferenceError}</span>
              {preferenceError && (
                <button
                  type="button"
                  onClick={retryPreferenceLoad}
                  className="ml-auto font-semibold underline"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {!loadingTemplates && !defaultTemplateId && (
            <div
              role="alert"
              className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"
            >
              No default custom template is configured. Set one in Resume
              Templates before transforming a resume.
            </div>
          )}

          <div className="space-y-4 mt-2">
            <div>
              <Label
                htmlFor="resume-template"
                className="mb-2 block font-medium text-gray-700"
              >
                Choose Resume Template
              </Label>
              <select
                id="resume-template"
                value={templateSelectionValue}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value.startsWith("custom:")) {
                    setTemplateOption("custom");
                    setSelectedCustomTemplateId(value.slice("custom:".length));
                  } else {
                    setTemplateOption(value);
                  }
                  setError(null);
                }}
                disabled={loadingTemplates || !customTemplates.length}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-gray-800 shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
              >
                {customTemplates.length > 0 ? (
                  customTemplates.map((template) => (
                    <option
                      key={template.id}
                      value={`custom:${template.id}`}
                    >
                      {template.name}
                      {template.id === defaultTemplateId ? " (Default)" : ""}
                    </option>
                  ))
                ) : (
                  <option value="custom:" disabled>
                    {loadingTemplates
                      ? "Loading saved templates..."
                      : "No saved custom templates"}
                  </option>
                )}
              </select>
            </div>

            {templateOption === "custom" && (
              <p className="text-sm text-gray-500">
                {customTemplates.find(
                  ({ id }) => id === selectedCustomTemplateId
                )?.name || "Select a saved custom template above."}
              </p>
            )}

            <Button
              type="submit"
              disabled={
                loading ||
                loadingTemplates ||
                !defaultTemplateId ||
                !preferenceReady
              }
              className={`w-full py-6 text-lg font-medium rounded-xl transition duration-300 ${
                loading
                  ? "bg-indigo-400"
                  : "bg-indigo-600 hover:bg-indigo-700 active:scale-98"
              }`}
            >
              {loading ? (
                <div className="flex items-center justify-center gap-2">
                  <LoadingComponent />
                </div>
              ) : (
                "Transform My Resume"
              )}
            </Button>
          </div>
        </form>
      </motion.div>

    </div>
  );
}
