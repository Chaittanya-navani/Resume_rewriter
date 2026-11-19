import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import {
  JsonOutputParser,
  OutputParserException,
} from "@langchain/core/output_parsers";
import { PromptTemplate } from "@langchain/core/prompts";
import { RunnableSequence } from "@langchain/core/runnables";
import { AtsPdfError, extractAtsPdfText } from "./atsPdfService.js";

const GEMINI_MODEL = "gemini-1.5-pro";
const GEMINI_TIMEOUT_MS = 60_000;
const ANALYSIS_FIELDS = [
  "name",
  "jobDescriptionMatch",
  "candidateSummary",
  "experienceAssessment",
  "missingKeywords",
  "matchingKeyword",
];

const ATS_PROMPT = `Please analyze the following resume in the context of the job description provided.Strictly check every single line in job description and analyze my resume whether there is a match exactly. Strictly maintain high ATS standards and give scores only to the correct ones. Focus on hard skills which are missing and also soft skills which are missing. Provide the following details.:

        1. **Analyze the candidate's resume** provided in the "extractedText" section.
        2. **Compare** it against the **jobDescription** provided in the "jobDescription" section.
        3. **Determine the match percentage** between the resume and job description based on skills, experience, and qualifications.
        4. **Identify missing accurate keywords** from the resume that are present in the job description.
        5. **Provide a concise summary** of the candidate's qualifications.
        6. **Assess the candidate's experience level** relative to the job requirements.
       **Output Format:**


    **Instructions:**

    - Be **objective** and **unbiased** in your analysis.
    - Ensure the **percentage match** is a realistic assessment based on the comparison.
    - List **missing keywords** that are relevant and significant.
    - Keep the **candidate summary** concise (2-3 sentences).
    - The **experience assessment** should comment on how well the candidate's experience aligns with the job requirements.

    **extractedText:**

    {extractedText}

    **jobDescription:**

    {jobDescription}

    Provide your analysis  as per the following schema:
        {{
        "name":"Name of candidate"
        "jobDescriptionMatch": "Percentage match as a number followed by %",
        "missingKeywords": ["List", "of", "missing", "keywords"],
        "candidateSummary": "Brief summary of the candidate's qualifications",
        "experienceAssessment": "Assessment of the candidate's experience level",
        "matchingKeyword" :["List","of","matchings","keywords"]
    }}
    `;

export class AtsServiceError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "AtsServiceError";
    this.status = status;
    this.code = code;
  }
}

function isTimeoutError(error) {
  return (
    error?.name === "TimeoutError" ||
    error?.name === "AbortError" ||
    ["ETIMEDOUT", "ECONNABORTED"].includes(error?.code) ||
    /timed?\s*out|timeout/i.test(error?.message || "")
  );
}

export function validateAtsAnalysis(result) {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new AtsServiceError(
      422,
      "INVALID_MODEL_OUTPUT",
      "Gemini returned an invalid analysis"
    );
  }

  if (
    typeof result.name !== "string" ||
    !result.name.trim() ||
    typeof result.candidateSummary !== "string" ||
    !result.candidateSummary.trim() ||
    typeof result.experienceAssessment !== "string" ||
    !result.experienceAssessment.trim()
  ) {
    throw new AtsServiceError(
      422,
      "INVALID_MODEL_OUTPUT",
      "Gemini returned an incomplete analysis"
    );
  }

  const match =
    typeof result.jobDescriptionMatch === "string"
      ? /^(\d+(?:\.\d+)?)%$/.exec(result.jobDescriptionMatch.trim())
      : null;
  if (!match || Number(match[1]) > 100) {
    throw new AtsServiceError(
      422,
      "INVALID_MODEL_OUTPUT",
      "Gemini returned an invalid match percentage"
    );
  }

  for (const field of ["missingKeywords", "matchingKeyword"]) {
    if (
      !Array.isArray(result[field]) ||
      result[field].some(
        (keyword) => typeof keyword !== "string" || !keyword.trim()
      )
    ) {
      throw new AtsServiceError(
        422,
        "INVALID_MODEL_OUTPUT",
        "Gemini returned invalid keyword data"
      );
    }
  }

  return Object.fromEntries(ANALYSIS_FIELDS.map((field) => [field, result[field]]));
}

async function analyzeWithGemini(jobDescription, extractedText) {
  if (!process.env.GOOGLE_API_KEY) {
    throw new AtsServiceError(
      500,
      "GEMINI_NOT_CONFIGURED",
      "Gemini provider is not configured"
    );
  }

  const model = new ChatGoogleGenerativeAI({
    model: GEMINI_MODEL,
    temperature: 0,
    apiKey: process.env.GOOGLE_API_KEY,
  });
  const prompt = PromptTemplate.fromTemplate(ATS_PROMPT);
  const chain = RunnableSequence.from([
    prompt,
    model,
    new JsonOutputParser(),
  ]);

  try {
    return await chain.invoke(
      { jobDescription, extractedText },
      { timeout: GEMINI_TIMEOUT_MS }
    );
  } catch (error) {
    throw mapGeminiError(error);
  }
}

function mapGeminiError(error) {
  if (error instanceof AtsServiceError) return error;
  if (error instanceof OutputParserException) {
    return new AtsServiceError(
      422,
      "INVALID_MODEL_OUTPUT",
      "Gemini returned invalid JSON"
    );
  }
  if (isTimeoutError(error)) {
    return new AtsServiceError(
      504,
      "GEMINI_TIMEOUT",
      "Gemini analysis timed out"
    );
  }
  return new AtsServiceError(
    502,
    "GEMINI_PROVIDER_FAILURE",
    "Gemini analysis failed"
  );
}

export function createAtsService({
  extractText = extractAtsPdfText,
  analyze = analyzeWithGemini,
} = {}) {
  return {
    async analyze({ fileBuffer, jobDescription } = {}) {
      if (!Buffer.isBuffer(fileBuffer)) {
        throw new AtsServiceError(
          400,
          "MISSING_FILE",
          "A resume PDF file is required"
        );
      }
      if (typeof jobDescription !== "string" || !jobDescription.trim()) {
        throw new AtsServiceError(
          400,
          "MISSING_JOB_DESCRIPTION",
          "A job description is required"
        );
      }

      const extractedText = await extractText(fileBuffer);
      if (typeof extractedText !== "string" || !extractedText.trim()) {
        throw new AtsPdfError();
      }

      let result;
      try {
        result = await analyze(jobDescription.trim(), extractedText);
      } catch (error) {
        throw mapGeminiError(error);
      }
      return validateAtsAnalysis(result);
    },
  };
}
