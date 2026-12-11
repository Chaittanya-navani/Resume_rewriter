import { PromptTemplate } from "@langchain/core/prompts";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";
import { recoverTechnicalSkills } from "./technicalSkills.js";

export const RESUME_PARSING_PROMPT = `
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
- Extract the full name and professional headline/designation only when
  explicitly stated in the resume's own content. Never return template-like
  placeholders such as "YOUR NAME" or "YOUR FULL NAME" as the candidate's name.
- Keep professionalTitle separate from employment titles in
  workExperience[].role. Never derive it from a job role.
- Extract email, phone, location, LinkedIn, website, portfolio, and GitHub only
  when explicitly present. Keep these fields distinct: do not classify a
  LinkedIn or GitHub URL as a website or portfolio, and do not infer a
  portfolio from a generic website URL.
- Use an empty string for any identity or contact field not present.

Return structured JSON following this schema:
{{
  "fullName": "string",
  "professionalTitle": "string",
  "email": "string",
  "phone": "string",
  "location": "string",
  "linkedIn": "string",
  "website": "string",
  "portfolio": "string",
  "github": "string",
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

const CANDIDATE_IDENTITY_OBJECT_KEYS = [
  "contact",
  "contactInfo",
  "contactDetails",
  "contactInformation",
  "personalInfo",
  "personalInformation",
];
const CANDIDATE_NAME_KEYS = [
  "fullName",
  "full_name",
  "candidateFullName",
  "candidateName",
  "name",
];
const isNamePlaceholder = (value) =>
  /^(?:your\s+)?(?:(?:full|candidate)\s+)?name$/i.test(value.trim());

const NAME_TOKEN = String.raw`[\p{L}\p{M}][\p{L}\p{M}'’.-]*`;
const CANDIDATE_NAME = new RegExp(
  `^${NAME_TOKEN}(?:\\s+${NAME_TOKEN}){0,4}$`,
  "u"
);
const MULTIWORD_CANDIDATE_NAME = new RegExp(
  `^${NAME_TOKEN}(?:\\s+${NAME_TOKEN}){1,4}$`,
  "u"
);
const NON_NAME_RESUME_TERMS =
  /\b(?:resume|curriculum|vitae|cv|profile|summary|objective|experience|employment|education|academic|skills?|projects?|certifications?|licenses?|achievements?|awards?|references|contact|manager|intern|director|engineer|developer|analyst|designer|consultant|specialist|assistant|coordinator|executive|officer|technician|teacher|nurse|doctor|professor|accountant|architect|recruiter|marketing|administrative|operations|software|data|sales|finance|human\s+resources|chief|supervisor|incorporated|inc|limited|ltd|llc|llp|plc|corporation|corp|company|co|group|holdings|partners|solutions|technologies|technology|systems|services|enterprises|university|college|school|hospital|clinic|bank|agency|foundation|institute|laboratories|laboratory|labs|studio|consulting|industries|global)\b/i;
const NON_NAME_CONTACT_CONTENT =
  /[@\d]|(?:https?:\/\/|www\.)|(?:\+?\d[\d ().-]{6,}\d)/i;

const isPlausibleCandidateName = (value, { requireMultipleWords = false } = {}) => {
  const name = String(value || "").replace(/\s+/g, " ").trim();
  const pattern = requireMultipleWords
    ? MULTIWORD_CANDIDATE_NAME
    : CANDIDATE_NAME;
  return Boolean(
    name &&
      pattern.test(name) &&
      !isNamePlaceholder(name) &&
      !NON_NAME_RESUME_TERMS.test(name) &&
      !NON_NAME_CONTACT_CONTENT.test(name)
  );
};

const getCandidateFullName = (candidate) => {
  const sources = [
    candidate,
    ...CANDIDATE_IDENTITY_OBJECT_KEYS.map((key) => candidate?.[key]).filter(
      (value) => value && typeof value === "object" && !Array.isArray(value)
    ),
  ];
  for (const source of sources) {
    for (const key of CANDIDATE_NAME_KEYS) {
      const value = source[key];
      if (
        typeof value === "string" &&
        isPlausibleCandidateName(value)
      ) {
        return value.replace(/\s+/g, " ").trim();
      }
    }
  }
  return "";
};

const getNameFragment = (line) => {
  if (!line) return "";
  const fragment = line
    .split(/\s+(?:\||•|·|–|—|-)\s+/)[0]
    .replace(/^(?:name|candidate name)\s*[:：-]\s*/i, "")
    .trim();
  return isPlausibleCandidateName(fragment) ? fragment : "";
};

const hasResumeNameCapitalization = (name) =>
  name
    .split(/\s+/)
    .every((token) => token[0] === token[0].toLocaleUpperCase());

const collectAdjacentNameFragments = (lines, startIndex, initialFragment = "") => {
  const fragments = initialFragment ? [initialFragment] : [];
  let index = startIndex;
  while (index < lines.length && fragments.length < 4) {
    const line = lines[index];
    if (!line) break;
    const fragment = getNameFragment(line);
    if (!fragment) break;
    fragments.push(fragment);
    if (fragments.join(" ").split(/\s+/).length > 5) break;
    index += 1;
  }
  return fragments.join(" ");
};

export const extractCandidateNameFromResumeText = (resumeText) => {
  const lines = String(resumeText || "")
    .replace(/\uFEFF/g, "")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .slice(0, 12);

  for (let index = 0; index < Math.min(lines.length, 8); index += 1) {
    const line = lines[index];
    if (!line) continue;
    const match = line.match(
      /^(?:candidate\s+)?(?:full\s+)?name\s*[:：-]\s*(.*)$/i
    );
    if (!match) continue;

    const inlineName = getNameFragment(match[1]);
    if (
      isPlausibleCandidateName(inlineName, { requireMultipleWords: true })
    ) {
      return inlineName;
    }
    const labeledName = collectAdjacentNameFragments(
      lines,
      index + 1,
      inlineName
    );
    if (
      isPlausibleCandidateName(labeledName, { requireMultipleWords: true })
    ) {
      return labeledName;
    }
  }

  let firstContentIndex = 0;
  while (
    firstContentIndex < lines.length &&
    (!lines[firstContentIndex] ||
      /^(?:resume|curriculum vitae|cv)$/i.test(lines[firstContentIndex]))
  ) {
    firstContentIndex += 1;
  }
  if (firstContentIndex >= Math.min(lines.length, 8)) return "";

  const firstFragment = getNameFragment(lines[firstContentIndex]);
  if (!firstFragment) return "";
  const firstFragmentWords = firstFragment.split(/\s+/).length;
  const topLineName =
    firstFragmentWords > 1
      ? firstFragment
      : collectAdjacentNameFragments(lines, firstContentIndex + 1, firstFragment);
  if (
    !isPlausibleCandidateName(topLineName, { requireMultipleWords: true }) ||
    !hasResumeNameCapitalization(topLineName)
  ) {
    return "";
  }
  return topLineName;
};

export const normalizeCandidateIdentity = (candidate, resumeText = "") => {
  const fullName =
    getCandidateFullName(candidate) ||
    extractCandidateNameFromResumeText(resumeText);
  const professionalTitle =
    typeof candidate?.professionalTitle === "string"
      ? candidate.professionalTitle.trim()
      : typeof candidate?.headline === "string"
        ? candidate.headline.trim()
        : "";

  return {
    ...candidate,
    fullName,
    name: fullName,
    professionalTitle,
    email: typeof candidate?.email === "string" ? candidate.email.trim() : "",
    phone: typeof candidate?.phone === "string" ? candidate.phone.trim() : "",
    location:
      typeof candidate?.location === "string"
        ? candidate.location.trim()
        : "",
    linkedIn:
      typeof candidate?.linkedIn === "string"
        ? candidate.linkedIn.trim()
        : "",
    website:
      typeof candidate?.website === "string" ? candidate.website.trim() : "",
    portfolio:
      typeof candidate?.portfolio === "string"
        ? candidate.portfolio.trim()
        : "",
    github:
      typeof candidate?.github === "string" ? candidate.github.trim() : "",
  };
};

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

export const getStructureData = async (extractedText, model) => {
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

    const promptTemplate = PromptTemplate.fromTemplate(`${RESUME_PARSING_PROMPT}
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
    const candidate = normalizeCandidateIdentity(
      parseModelResponse(response),
      extractedText
    );
    return {
      ...candidate,
      technicalSkills: recoverTechnicalSkills(
        candidate.technicalSkills,
        extractedText
      ),
    };
  } catch (error) {
    console.error("LLM Processing Error:", error?.name || "Error");
    throw error;
  }
};
