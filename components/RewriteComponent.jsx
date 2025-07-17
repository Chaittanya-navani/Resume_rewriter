"use client";
import { useState } from "react";
import { Button } from "./ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { toast } from "react-toastify";
import LoadingComponent from "./LoadingComponent";
import { useDropzone } from "react-dropzone";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { motion } from "framer-motion";
import { FileText, Upload, CheckCircle, AlertCircle } from "lucide-react";


export default function RewriteComponent() {
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [templateOption, setTemplateOption] = useState("1");
  const [modelOption, setModelOption] = useState("gemini");
  const [inputTab, setInputTab] = useState("file");
  const [resumeText, setResumeText] = useState("");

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

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError(null);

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
      const response = await fetch("/api/new-resume-rewrite", {
        method: "POST",
        body: formData,
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (!response.ok) {
        throw new Error("Failed to process your resume.");
      }

      const result = await response.json();

      const base64Doc = result.file;
      const fileName = result.fileName;

      const blob = base64ToBlob(
        base64Doc,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      );
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      window.URL.revokeObjectURL(url);

      toast.success("Your rewritten resume has been downloaded!");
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

  const base64ToBlob = (base64, contentType) => {
    const byteCharacters = atob(base64);
    const byteArrays = [];

    for (let offset = 0; offset < byteCharacters.length; offset += 512) {
      const slice = byteCharacters.slice(offset, offset + 512);
      const byteNumbers = new Array(slice.length);
      for (let i = 0; i < slice.length; i++) {
        byteNumbers[i] = slice.charCodeAt(i);
      }
      const byteArray = new Uint8Array(byteNumbers);
      byteArrays.push(byteArray);
    }

    return new Blob(byteArrays, { type: contentType });
  };

  const handleTabChange = (value) => {
    setInputTab(value);
    setError(null);
  };

  return (
    <div className="flex flex-col items-center justify-center">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="bg-white shadow-xl rounded-3xl p-6 md:p-8 w-full max-w-2xl border border-indigo-100"
      >
        <div className="text-center mb-8">
          <h2 className="text-3xl md:text-4xl font-bold text-indigo-700 mb-2">
            Resume Rewrite
          </h2>
          <p className="text-gray-500">
            Transform your resume with AI assistance
          </p>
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
                <div className="flex items-center space-x-2 bg-gray-100 border border-gray-200 rounded-lg p-3 opacity-60 flex-1">
                  <RadioGroupItem value="chatgpt" id="chatgpt" disabled />
                  <Label
                    htmlFor="chatgpt"
                    className="cursor-not-allowed flex-1"
                  >
                    <div className="font-medium">ChatGPT</div>
                    <div className="text-xs text-gray-500">Coming soon</div>
                  </Label>
                </div>
              </RadioGroup>
            </div>

            <Button
              type="submit"
              disabled={loading}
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
