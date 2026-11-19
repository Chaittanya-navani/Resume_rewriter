import { extname } from "node:path";
import multer from "multer";
import { hasPdfSignature } from "../services/atsPdfService.js";

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: 1,
    fields: 1,
    fieldSize: 1024 * 1024,
    parts: 2,
  },
});

export function parseAtsUpload(request, response, next) {
  if (!request.is("multipart/form-data")) {
    return response
      .status(415)
      .json({ error: "Expected multipart form data" });
  }

  upload.single("file")(request, response, (error) => {
    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") {
        return response
          .status(413)
          .json({ error: "Resume PDF exceeds the 5 MB limit" });
      }
      return response
        .status(400)
        .json({ error: "Unable to read uploaded form data" });
    }
    if (error) return next(error);

    const file = request.file;
    if (
      file &&
      (file.mimetype !== "application/pdf" ||
        extname(file.originalname).toLowerCase() !== ".pdf")
    ) {
      return response
        .status(415)
        .json({ error: "Only PDF resume files are supported" });
    }
    if (file && !hasPdfSignature(file.buffer)) {
      return response.status(422).json({
        error: "The uploaded file is not a valid PDF",
      });
    }
    return next();
  });
}
