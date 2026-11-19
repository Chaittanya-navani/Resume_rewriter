import { AtsPdfError } from "../services/atsPdfService.js";
import {
  AtsServiceError,
  validateAtsAnalysis,
} from "../services/atsService.js";

export function createAtsController(atsService) {
  return async function analyzeAts(request, response) {
    try {
      if (!request.file) {
        return response
          .status(400)
          .json({ error: "A resume PDF file is required" });
      }
      if (
        typeof request.body?.jd !== "string" ||
        !request.body.jd.trim()
      ) {
        return response
          .status(400)
          .json({ error: "A job description is required" });
      }

      const data = validateAtsAnalysis(
        await atsService.analyze({
          fileBuffer: request.file.buffer,
          jobDescription: request.body.jd,
        })
      );
      return response.status(200).json({ data });
    } catch (error) {
      const expectedError =
        error instanceof AtsServiceError || error instanceof AtsPdfError;
      const status = expectedError ? error.status : 500;
      console.error("ATS analysis failed:", {
        errorName: error?.name || "Error",
        errorCode: expectedError ? error.code : "INTERNAL_ERROR",
        status,
      });
      return response.status(status).json({
        error: expectedError ? error.message : "Internal server error",
      });
    }
  };
}
