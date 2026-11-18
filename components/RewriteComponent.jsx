"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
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
  X,
  Trash2,
  ArrowLeft,
  Download,
} from "lucide-react";
import {
  CUSTOM_TEMPLATE_FILE_TYPES,
  getCustomTemplateFileType,
  getCustomTemplateFileTypeFromExtension,
} from "@/lib/customTemplateFileTypes";
import { removeCustomTemplateFromSelection } from "@/lib/customTemplateSelection";
import {
  createGeneratedResume,
  downloadGeneratedResume,
  renderGeneratedResumePreview,
} from "@/lib/generatedResume.mjs";

export default function RewriteComponent() {
  const [file, setFile] = useState(null);
  const [customTemplates, setCustomTemplates] = useState([]);
  const [selectedCustomTemplateId, setSelectedCustomTemplateId] = useState("");
  const [defaultTemplateId, setDefaultTemplateId] = useState(null);
  const [loadingTemplates, setLoadingTemplates] = useState(true);
  const [showTemplateUpload, setShowTemplateUpload] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState("");
  const [newTemplateFile, setNewTemplateFile] = useState(null);
  const [uploadingTemplate, setUploadingTemplate] = useState(false);
  const [settingDefaultTemplateId, setSettingDefaultTemplateId] = useState("");
  const [deletingCustomTemplateId, setDeletingCustomTemplateId] = useState("");
  const deletingCustomTemplateRef = useRef(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState("");
  const [generatedResume, setGeneratedResume] = useState(null);
  const [showResultPreview, setShowResultPreview] = useState(false);
  const [resultPreviewLoading, setResultPreviewLoading] = useState(false);
  const [resultPreviewError, setResultPreviewError] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [templateOption, setTemplateOption] = useState("1");
  const [modelOption, setModelOption] = useState("gemini");
  const [inputTab, setInputTab] = useState("file");
  const [resumeText, setResumeText] = useState("");
  const previewContainerRef = useRef(null);
  const resultPreviewContainerRef = useRef(null);
  const selectedCustomTemplate = customTemplates.find(
    ({ id }) => id === selectedCustomTemplateId
  );
  const selectedCustomTemplateFileType =
    selectedCustomTemplate?.fileType ||
    getCustomTemplateFileTypeFromExtension(
      selectedCustomTemplate?.originalFileName
    );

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

  const loadCustomTemplates = useCallback(async (preferredTemplateId) => {
    setLoadingTemplates(true);
    setError(null);
    try {
      const token = localStorage.getItem("token");
      const response = await fetch("/api/custom-templates", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Unable to load saved templates");
      }
      if (
        !Array.isArray(result.templates) ||
        !(
          result.defaultTemplateId === null ||
          typeof result.defaultTemplateId === "string"
        )
      ) {
        throw new Error("Saved templates response is invalid");
      }

      setCustomTemplates(result.templates);
      setDefaultTemplateId(result.defaultTemplateId);
      setSelectedCustomTemplateId((currentTemplateId) => {
        const templateId = preferredTemplateId || currentTemplateId;
        return result.templates.some(({ id }) => id === templateId)
          ? templateId
          : result.templates[0]?.id || "";
      });
      return result.templates;
    } catch (loadError) {
      setError(loadError.message || "Unable to load saved templates");
      return null;
    } finally {
      setLoadingTemplates(false);
    }
  }, []);

  useEffect(() => {
    loadCustomTemplates();
  }, [loadCustomTemplates]);

  useEffect(() => {
    if (!previewOpen || !selectedCustomTemplateId) return undefined;

    const container = previewContainerRef.current;
    if (!container) return undefined;

    let cancelled = false;
    let objectUrl = null;
    container.replaceChildren();
    setPreviewLoading(true);
    setPreviewError("");
    setPdfPreviewUrl("");

    const renderPreview = async () => {
      try {
        const token = localStorage.getItem("token");
        const response = await fetch(
          `/api/custom-templates/${encodeURIComponent(
            selectedCustomTemplateId
          )}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );
        if (!response.ok) {
          const result = await response.json().catch(() => null);
          throw new Error(
            result?.error || "Unable to load the selected template preview"
          );
        }

        const templateBlob = await response.blob();
        if (!templateBlob.size) {
          throw new Error("The selected template file is empty");
        }

        const fileType = selectedCustomTemplateFileType;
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
      } catch (previewLoadError) {
        if (!cancelled) {
          setPreviewError(
            previewLoadError.message ||
              "Unable to display the selected template preview"
          );
        }
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    };

    renderPreview();
    return () => {
      cancelled = true;
      container.replaceChildren();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [
    previewOpen,
    selectedCustomTemplateId,
    selectedCustomTemplateFileType,
  ]);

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

  useEffect(() => {
    if (!previewOpen) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === "Escape") setPreviewOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [previewOpen]);

  const handleTemplateFileChange = (event) => {
    const selectedFile = event.target.files?.[0] || null;
    event.target.value = "";
    if (!selectedFile) {
      setNewTemplateFile(null);
      return;
    }
    if (!getCustomTemplateFileType(selectedFile.name, selectedFile.type)) {
      setNewTemplateFile(null);
      setError("Please select a valid DOCX or PDF template file.");
      return;
    }
    if (selectedFile.size > 5 * 1024 * 1024) {
      setNewTemplateFile(null);
      setError("Template file must be 5 MB or smaller.");
      return;
    }

    setError(null);
    setNewTemplateFile(selectedFile);
  };

  const handleDeleteCustomTemplate = async (template) => {
    if (template.id === defaultTemplateId) {
      const message =
        "Set another custom template as the default before deleting this one.";
      setError(message);
      toast.error(message);
      return;
    }
    if (deletingCustomTemplateRef.current) return;

    const confirmed = window.confirm(
      `Are you sure you want to delete the custom template '${template.name}'? This action cannot be undone.`
    );
    if (!confirmed) return;

    deletingCustomTemplateRef.current = true;
    setDeletingCustomTemplateId(template.id);
    setError(null);
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(
        `/api/custom-templates/${encodeURIComponent(template.id)}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(result?.error || "Unable to delete custom template");
      }
      if (result?.template?.id !== template.id) {
        throw new Error("Custom template deletion response is invalid");
      }

      const nextSelection = removeCustomTemplateFromSelection(
        customTemplates,
        template.id,
        selectedCustomTemplateId
      );
      setCustomTemplates((currentTemplates) =>
        removeCustomTemplateFromSelection(
          currentTemplates,
          template.id,
          selectedCustomTemplateId
        ).templates
      );
      if (nextSelection.resetToDefault) {
        setSelectedCustomTemplateId(nextSelection.selectedTemplateId);
        setTemplateOption("1");
        setPreviewOpen(false);
        setPdfPreviewUrl("");
      }
      toast.success(`Custom template '${template.name}' deleted.`);
    } catch (deleteError) {
      const message =
        deleteError.message || "Unable to delete custom template";
      setError(message);
      toast.error(message);
    } finally {
      deletingCustomTemplateRef.current = false;
      setDeletingCustomTemplateId("");
    }
  };

  const handleSetDefaultTemplate = async (template) => {
    if (template.id === defaultTemplateId || settingDefaultTemplateId) return;

    setSettingDefaultTemplateId(template.id);
    setError(null);
    try {
      const token = localStorage.getItem("token");
      const response = await fetch("/api/custom-templates/default", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ templateId: template.id }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(result?.error || "Unable to set the default template");
      }
      if (
        result?.defaultTemplateId !== template.id ||
        result?.template?.id !== template.id
      ) {
        throw new Error("Default template update response is invalid");
      }

      setDefaultTemplateId(template.id);
      setCustomTemplates((currentTemplates) =>
        currentTemplates.map((currentTemplate) => ({
          ...currentTemplate,
          isDefault: currentTemplate.id === template.id,
        }))
      );
      toast.success(`'${template.name}' is now the default template.`);
    } catch (defaultError) {
      const message =
        defaultError.message || "Unable to set the default template";
      setError(message);
      toast.error(message);
    } finally {
      setSettingDefaultTemplateId("");
    }
  };

  const handleUploadTemplate = async () => {
    if (!newTemplateName.trim()) {
      setError("Please enter a name for your template.");
      return;
    }
    if (!newTemplateFile) {
      setError("Please select a DOCX or PDF template file.");
      return;
    }

    setUploadingTemplate(true);
    setError(null);
    const formData = new FormData();
    formData.append("name", newTemplateName.trim());
    formData.append("file", newTemplateFile);

    try {
      const token = localStorage.getItem("token");
      const response = await fetch("/api/custom-templates", {
        method: "POST",
        body: formData,
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Unable to upload template");
      }
      if (!result.template?.id) {
        throw new Error("Template upload response is invalid");
      }

      const templates = await loadCustomTemplates(result.template.id);
      setNewTemplateName("");
      setNewTemplateFile(null);
      setShowTemplateUpload(false);
      if (templates) {
        toast.success("Custom template saved.");
      }
    } catch (uploadError) {
      setError(uploadError.message || "Unable to upload template");
      toast.error(uploadError.message || "Unable to upload template");
    } finally {
      setUploadingTemplate(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError(null);

    if (!defaultTemplateId) {
      setError(
        "Set a default custom template before transforming a resume. Choose Custom Template to upload and designate one."
      );
      return;
    }

    if (templateOption === "custom" && !selectedCustomTemplateId) {
      setError("Please select a saved template or upload a new one.");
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
    const token = localStorage.getItem("token");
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

      const response = await fetch("/api/new-resume-rewrite", {
        method: "POST",
        body: formData,
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (!response.ok) {
        const errorResult = await response.json().catch(() => null);
        throw new Error(
          errorResult?.error || "Failed to process your resume."
        );
      }

      const responseResult = await response.json();
      const generatedResume = {
        ...createGeneratedResume(responseResult),
        fallbackUsed: responseResult.fallbackUsed === true,
        requestedTemplate: responseResult.requestedTemplate || null,
        usedTemplate: responseResult.usedTemplate || null,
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

          {error && (
            <div className="flex items-center gap-2 text-red-500 text-sm p-3 bg-red-50 rounded-lg border border-red-200">
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          {!loadingTemplates && !defaultTemplateId && (
            <div
              role="alert"
              className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"
            >
              No default custom template is configured. Choose Custom Template,
              then set a saved template as default before transforming a resume.
            </div>
          )}

          <div className="space-y-4 mt-2">
            <div>
              <Label className="block text-gray-700 font-medium mb-2">
                Choose AI Model
              </Label>
              <RadioGroup
                value={modelOption}
                onValueChange={setModelOption}
                className="flex flex-col sm:flex-row gap-4"
              >
                <div className="flex items-center space-x-2 bg-white border border-gray-200 rounded-lg p-3 transition-colors hover:bg-gray-50 cursor-pointer flex-1">
                  <RadioGroupItem value="gemini" id="gemini" />
                  <Label htmlFor="gemini" className="cursor-pointer flex-1">
                    <div className="font-medium">Google Gemini</div>
                    <div className="text-xs text-gray-500">
                      Recommended for best results
                    </div>
                  </Label>
                </div>
                <div className="flex items-center space-x-2 bg-white border border-gray-200 rounded-lg p-3 transition-colors hover:bg-gray-50 cursor-pointer flex-1">
                  <RadioGroupItem value="chatgpt" id="chatgpt" />
                  <Label
                    htmlFor="chatgpt"
                    className="cursor-pointer flex-1"
                  >
                    <div className="font-medium">ChatGPT</div>
                    <div className="text-xs text-gray-500">
                      OpenAI GPT-4o
                    </div>
                  </Label>
                </div>
              </RadioGroup>
            </div>

            <div>
              <Label className="block text-gray-700 font-medium mb-2">
                Choose Resume Template
              </Label>
              <RadioGroup
                value={templateOption}
                disabled={Boolean(deletingCustomTemplateId)}
                onValueChange={(value) => {
                  setTemplateOption(value);
                  setError(null);
                }}
                className="flex flex-col sm:flex-row gap-4"
              >
                <div className="flex items-center space-x-2 bg-white border border-gray-200 rounded-lg p-3 transition-colors hover:bg-gray-50 cursor-pointer flex-1">
                  <RadioGroupItem value="1" id="template-1" />
                  <Label htmlFor="template-1" className="cursor-pointer flex-1">
                    <div className="font-medium">Template 1</div>
                    <div className="text-xs text-gray-500">
                      Classic professional resume layout
                    </div>
                  </Label>
                </div>
                <div className="flex items-center space-x-2 bg-white border border-gray-200 rounded-lg p-3 transition-colors hover:bg-gray-50 cursor-pointer flex-1">
                  <RadioGroupItem value="2" id="template-2" />
                  <Label htmlFor="template-2" className="cursor-pointer flex-1">
                    <div className="font-medium">Template 2</div>
                    <div className="text-xs text-gray-500">
                      Modern professional resume layout
                    </div>
                  </Label>
                </div>
                <div className="flex items-center space-x-2 bg-white border border-gray-200 rounded-lg p-3 transition-colors hover:bg-gray-50 cursor-pointer flex-1">
                  <RadioGroupItem value="custom" id="template-custom" />
                  <Label
                    htmlFor="template-custom"
                    className="cursor-pointer flex-1"
                  >
                    <div className="font-medium">Custom Template</div>
                    <div className="text-xs text-gray-500">
                      Save and reuse your own DOCX or PDF templates
                    </div>
                  </Label>
                </div>
              </RadioGroup>
            </div>

            {templateOption === "custom" && (
              <div className="space-y-4 rounded-xl border border-gray-200 bg-gray-50 p-4">
                <div className="space-y-2">
                  <Label
                    htmlFor="saved-custom-template"
                    className="text-gray-700"
                  >
                    Select a saved template
                  </Label>
                  <select
                    id="saved-custom-template"
                    value={selectedCustomTemplateId}
                    onChange={(event) =>
                      setSelectedCustomTemplateId(event.target.value)
                    }
                    disabled={
                      loadingTemplates ||
                      !customTemplates.length ||
                      Boolean(deletingCustomTemplateId)
                    }
                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-800 disabled:bg-gray-100"
                  >
                    <option value="">
                      {loadingTemplates
                        ? "Loading saved templates..."
                        : "Select a template"}
                    </option>
                    {customTemplates.map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.name}
                      </option>
                    ))}
                  </select>
                  {!loadingTemplates && !customTemplates.length && (
                    <p className="text-sm text-gray-500">
                      No saved templates yet. Upload a DOCX or PDF template to
                      get started.
                    </p>
                  )}
                  {loadingTemplates && (
                    <p className="text-sm text-gray-500">
                      Loading saved templates...
                    </p>
                  )}
                  {customTemplates.length > 0 && (
                    <ul
                      aria-label="Manage saved custom templates"
                      className="max-h-56 space-y-2 overflow-y-auto"
                    >
                      {customTemplates.map((template) => {
                        const isDefault = template.id === defaultTemplateId;
                        return (
                          <li
                            key={template.id}
                            className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-white px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                              <span className="min-w-0 break-words text-sm text-gray-700">
                                {template.name}
                              </span>
                              {isDefault && (
                                <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-medium text-indigo-700">
                                  Default
                                </span>
                              )}
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-2">
                              {!isDefault && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  disabled={
                                    Boolean(settingDefaultTemplateId) ||
                                    Boolean(deletingCustomTemplateId)
                                  }
                                  onClick={() =>
                                    handleSetDefaultTemplate(template)
                                  }
                                  className="text-sm"
                                >
                                  {settingDefaultTemplateId === template.id
                                    ? "Setting..."
                                    : "Set as Default"}
                                </Button>
                              )}
                              <Button
                                type="button"
                                variant="outline"
                                aria-label={`Delete custom template ${template.name}`}
                                title={
                                  isDefault
                                    ? "Set another template as default before deleting this one"
                                    : `Delete ${template.name}`
                                }
                                disabled={
                                  Boolean(deletingCustomTemplateId) ||
                                  Boolean(settingDefaultTemplateId)
                                }
                                onClick={() =>
                                  handleDeleteCustomTemplate(template)
                                }
                                className="text-red-600 hover:bg-red-50 hover:text-red-700"
                              >
                                {deletingCustomTemplateId === template.id
                                  ? "Deleting..."
                                  : <Trash2 size={16} aria-hidden="true" />}
                              </Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {selectedCustomTemplate && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setPdfPreviewUrl("");
                      setPreviewOpen(true);
                    }}
                    disabled={loadingTemplates}
                    className="w-full"
                  >
                    <Eye size={16} className="mr-2" />
                    Preview Template
                  </Button>
                )}

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setShowTemplateUpload((show) => !show);
                    setError(null);
                  }}
                  className="w-full"
                >
                  {showTemplateUpload
                    ? "Cancel Upload"
                    : "Upload New Template"}
                </Button>

                {showTemplateUpload && (
                  <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
                    <div className="space-y-2">
                      <Label htmlFor="new-template-name">Template name</Label>
                      <input
                        id="new-template-name"
                        type="text"
                        value={newTemplateName}
                        maxLength={120}
                        onChange={(event) =>
                          setNewTemplateName(event.target.value)
                        }
                        placeholder="e.g. Modern Technical Resume"
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-800"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="new-template-file">
                        DOCX or PDF file
                      </Label>
                      <input
                        id="new-template-file"
                        type="file"
                        accept=".docx,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf"
                        onChange={handleTemplateFileChange}
                        className="w-full text-sm text-gray-700"
                      />
                      {newTemplateFile && (
                        <p className="text-sm text-gray-500">
                          Selected: {newTemplateFile.name}
                        </p>
                      )}
                    </div>
                    <Button
                      type="button"
                      onClick={handleUploadTemplate}
                      disabled={
                        uploadingTemplate ||
                        !newTemplateName.trim() ||
                        !newTemplateFile
                      }
                      className="w-full"
                    >
                      {uploadingTemplate ? "Saving Template..." : "Save Template"}
                    </Button>
                  </div>
                )}
              </div>
            )}

            <Button
              type="submit"
              disabled={loading || loadingTemplates || !defaultTemplateId}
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

      {previewOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setPreviewOpen(false)}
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
                  {selectedCustomTemplate?.name || "Template Preview"}
                </h2>
                <p className="text-sm text-gray-500">
                  Original{" "}
                  {selectedCustomTemplateFileType === "pdf" ? "PDF" : "DOCX"}{" "}
                  template
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => setPreviewOpen(false)}
                aria-label="Close template preview"
              >
                <X size={18} />
                <span className="ml-2">Close</span>
              </Button>
            </header>
            <div className="min-h-0 flex-1 overflow-auto bg-gray-100 p-4">
              {previewLoading && (
                <p className="py-8 text-center text-sm text-gray-600">
                  Loading template preview...
                </p>
              )}
              {previewError && (
                <div
                  role="alert"
                  className="mx-auto max-w-xl rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
                >
                  {previewError}
                </div>
              )}
              {pdfPreviewUrl && !previewLoading && !previewError && (
                <iframe
                  key={pdfPreviewUrl}
                  src={pdfPreviewUrl}
                  title={`${selectedCustomTemplate?.name || "Template"} PDF preview`}
                  className="h-[75vh] w-full border-0 bg-white"
                />
              )}
              <div
                ref={previewContainerRef}
                className={
                  previewLoading ||
                  previewError ||
                  (pdfPreviewUrl && !previewLoading)
                    ? "hidden"
                    : ""
                }
              />
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
