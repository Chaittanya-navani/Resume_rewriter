import { PromptTemplate } from "@langchain/core/prompts";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";
import { traceable } from "langsmith/traceable";

const SYSTEM_PROMPT = `
You are a professional resume parser with expertise in technical recruitment. 
Extract and improve wording conservatively, using only information explicitly
present in the candidate's original resume. Do not invent, infer, exaggerate,
or materially expand any candidate information.

1. Professional Summary:
- Use the original professional summary as the primary source.
- Keep it concise and approximately proportional to the source.
- If the source summary is one paragraph, return one concise summary entry.
- Return multiple entries only when the source has clearly separate points.
- Do not create summary points from work experience unless they are explicitly
  present in the original summary.

2. Work Experience:
- You may improve wording and organize existing information, but do not add
  responsibilities, achievements, outcomes, or metrics absent from the source.
- Preserve dates and role details as stated; do not infer missing information.

3. Technical Skills:
- Categorize only skills explicitly listed in the resume.
- Do not infer skills or add version numbers not present in the source.

4. Projects:
- Preserve only project details, impact, team size, roles, and challenges
  explicitly stated in the resume.
- Do not infer or add missing project information.

5. Education & Certifications:
- Preserve only education and certification details explicitly present.
- Do not infer dates, issuers, validity periods, or credential details.

6. ATS Optimization:
- Use clear, machine-readable wording without adding keywords or qualifications
  that are not supported by the resume.

7. Achievements:
- Include only achievements explicitly stated in the resume.
- Do not convert responsibilities into achievements or add metrics.

Contact Information:
- Extract email, phone, location, and LinkedIn only when explicitly present
  in the resume. Do not infer or invent missing contact details.
- Use an empty string for any contact field that is not present.

Return structured JSON following this schema:
{{
  "name": "string",
  "email": "string",
  "phone": "string",
  "location": "string",
  "linkedIn": "string",
  "professionalSummary": ["string"],
  "technicalSkills": {{ "category": ["skill1", "skill2"] }},
  "workExperience": [
    {{
      "organization": "string",
      "role": "string",
      "duration": "string",
      "responsibilities": ["string"]
    }}
  ],
  "projects": [
    {{
      "project": "string",
      "role": "string",
      "duration": "string",
      "description": "string",
      "toolsUsed": ["string"],
      "responsibilities": ["string"]
    }}
  ],
  "education": [
    {{
      "degree": "string",
      "institution": "string",
      "year": "string"
    }}
  ],
  "certifications": [
    {{
      "name": "string",
      "issuer": "string",
      "date": "string"
    }}
  ],
  "achievements": ["string"]
}}

Return only a valid raw JSON object matching this schema. Do not include
markdown code fences, explanatory text, or a quoted/escaped JSON string.
For information not present in the resume, use an empty string, array, or
object as appropriate to the schema. Preserve factual accuracy over rewriting.
`;

const getResponseText = (response) => {
  const content =
    typeof response === "string" ? response : response?.content;

  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const textParts = content.map((part) => {
      if (typeof part === "string") return part;
      if (part && typeof part.text === "string") return part.text;
      throw new Error("Resume model response contains a non-text content part");
    });
    return textParts.join("");
  }

  throw new Error("Resume model response does not contain text");
};

const parseModelResponse = (response) => {
  let text = getResponseText(response).trim();

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const fenceMatch = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    const candidate = fenceMatch ? fenceMatch[1].trim() : text;
    let parsed;

    try {
      parsed = JSON.parse(candidate);
    } catch {
      try {
        const decoded = JSON.parse(`"${candidate}"`);
        if (typeof decoded === "string" && decoded !== candidate) {
          text = decoded.trim();
          continue;
        }
      } catch {
        // The raw response is neither JSON nor a JSON-escaped JSON string.
      }
      throw new Error("Resume model response is not valid JSON");
    }

    if (typeof parsed === "string") {
      text = parsed.trim();
      continue;
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
    throw new Error("Resume model response must be a JSON object");
  }

  throw new Error("Resume model response contains too many nested JSON strings");
};

export const getStructureData = traceable(async (extractedText, model) => {
  try {
    let llm;
    if (model === "chatgpt") {
      if (!process.env.OPENAI_API_KEY) {
        throw new Error("Missing required OpenAI API key: OPENAI_API_KEY");
      }
      console.log(
        `Requested model: ${model}; selected provider: OpenAI; creating ChatOpenAI`
      );
      llm = new ChatOpenAI({
        model: "gpt-4o",
        temperature: 0.2,
        apiKey: process.env.OPENAI_API_KEY,
      });
    } else if (model === "gemini") {
      if (!process.env.GOOGLE_API_KEY) {
        throw new Error("Missing required Gemini API key: GOOGLE_API_KEY");
      }
      console.log(
        `Requested model: ${model}; selected provider: Google Gemini; creating ChatGoogleGenerativeAI`
      );
      llm = new ChatGoogleGenerativeAI({
        model: "gemini-3.5-flash-lite",
        temperature: 0.2,
        apiKey: process.env.GOOGLE_API_KEY,
      });
    } else {
      throw new Error(
        `Unsupported AI model option: ${model ?? "missing"}`
      );
    }

    const promptTemplate = PromptTemplate.fromTemplate(`${SYSTEM_PROMPT} 
      Resume Content:
      {extractedText}
    `);

    console.log(
      `Requested model: ${model}; selected provider: ${
        model === "chatgpt" ? "OpenAI" : "Google Gemini"
      }; invoking ${
        model === "chatgpt" ? "ChatOpenAI" : "ChatGoogleGenerativeAI"
      }`
    );
      const prompt = await promptTemplate.formatPromptValue({
      extractedText: extractedText,
    });
      const response = await llm.invoke(prompt);
    console.log(
      `Resume LLM response format: ${typeof response}; content type: ${
        Array.isArray(response?.content)
          ? "array"
          : typeof response?.content
      }`
    );
    return parseModelResponse(response);
  } catch (error) {
    console.error("LLM Processing Error:", error?.name || "Error");
    throw error;
  }
});
