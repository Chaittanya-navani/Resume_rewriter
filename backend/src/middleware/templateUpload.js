import multer from "multer";

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: 1,
    fields: 1,
    parts: 2,
  },
});

export function parseTemplateUpload(request, response, next) {
  if (!request.is("multipart/form-data")) {
    return response.status(415).json({
      error:
        "Expected multipart form data with a DOCX or PDF file and template name",
    });
  }

  upload.single("file")(request, response, (error) => {
    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") {
        return response
          .status(413)
          .json({ error: "Template file exceeds the 5 MB limit" });
      }

      return response
        .status(400)
        .json({ error: "Unable to read uploaded form data" });
    }

    if (error) return next(error);
    return next();
  });
}
