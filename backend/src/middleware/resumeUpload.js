import multer from "multer";
import { MAX_FILE_SIZE } from "../utils/resumeRewriteLimits.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: 2,
    fields: 5,
    fieldSize: MAX_FILE_SIZE,
    fieldNameSize: 100,
    parts: 7,
  },
});

export function parseResumeUpload(request, response, next) {
  if (!request.is("multipart/form-data")) {
    return response
      .status(415)
      .json({ error: "Expected multipart form data" });
  }

  upload.fields([
    { name: "file", maxCount: 1 },
    { name: "customTemplate", maxCount: 1 },
  ])(request, response, (error) => {
    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE" || error.code === "LIMIT_FIELD_VALUE") {
        return response
          .status(413)
          .json({
            error: `Resume upload exceeds the ${
              MAX_FILE_SIZE / (1024 * 1024)
            } MB limit`,
          });
      }

      return response
        .status(400)
        .json({ error: "Unable to read uploaded form data" });
    }

    if (error) return next(error);
    return next();
  });
}
