import { PromptTemplate } from "@langchain/core/prompts";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { JsonOutputParser } from "@langchain/core/output_parsers";
import { ChatOpenAI } from "@langchain/openai";
import { traceable } from "langsmith/traceable";

const SYSTEM_PROMPT = `
You are a professional resume parser with expertise in technical recruitment. 
Extract and enhance resume information following these strict guidelines:

1. Professional Summary:
- Expand sentences <10 words to 15-25 words
- Maintain 5-8 bullet points using industry-specific terminology
- Focus on measurable achievements

2. Work Experience:
- Convert responsibilities to achievement statemen ts using STAR format
- Add missing metrics (e.g., "Improved performance by 25%")
- Ensure chronological order with consistent date formatting

3. Technical Skills:
- Categorize slills into relevant sections (e.g., "Languages", "Frameworks")
- Include version numbers where applicable (e.g., "Java 8")

4. Projects:
- Add business impact statements
- Include team size and role specifics
- Clarify technical challenges overcome

5. Education & Certifications:
- Standardize degree names (BS vs Bachelor of Science)
- Add certification validity periods where applicable

6. ATS Optimization:
- Include industry keywords from job description analysis
- Ensure machine-readable formatting

Return structured JSON following this schema:
{{
  "name": "string",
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

Important: Maintain original information integrity while enhancing professionalism.
`;

export const getStructureData = traceable(async (extractedText, model) => {
  try {
    const llm =
      model === "chatgpt"
        ? new ChatOpenAI({
            model: "gpt-4o",
            temperature: 0.2,
            apiKey: process.env.OPENAI_API_KEY,
          })
        : new ChatGoogleGenerativeAI({
            model: "gemini-2.0-flash",
            temperature: 0.2,
          });

    const promptTemplate = PromptTemplate.fromTemplate(`${SYSTEM_PROMPT} 
      Resume Content:
      {extractedText}
    `);

    const chain = promptTemplate.pipe(llm).pipe(new JsonOutputParser());

    const response = await chain.invoke({
      extractedText: extractedText,
    });
    return response;
  } catch (error) {
    console.error("LLM Processing Error:", error);
    throw new Error("Failed to process resume content");
  }
});
