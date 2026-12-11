const SKILLS_SECTION_HEADING =
  /^(?:technical\s+skills?|skills?|core\s+competencies)\b/i;
const NEXT_SECTION_HEADING =
  /^(?:professional\s+summary|summary|profile|professional\s+experience|work\s+experience|experience|employment|career\s+history|work\s+history|education|projects?|certifications?|achievements?|awards?|contact|references)\s*:?\s*$/i;

const normalizeCategory = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const splitSkills = (value) =>
  String(value || "")
    .split(/[,;|•·]+/)
    .map((skill) => skill.trim())
    .filter(Boolean);

const getSourceTechnicalSkills = (resumeText) => {
  const lines = String(resumeText || "").split(/\r?\n/);
  const skills = {};
  let inSkillsSection = false;
  let currentCategory = null;

  for (const rawLine of lines) {
    const line = rawLine.replace(/^[\s•*-]+/, "").trim();
    if (!line) continue;

    if (!inSkillsSection) {
      const heading = line.match(SKILLS_SECTION_HEADING);
      if (!heading) continue;
      inSkillsSection = true;
      const remainder = line.slice(heading[0].length).replace(/^[:\s-]+/, "");
      if (remainder) {
        const category = remainder.match(/^([^:：]{1,60})\s*[:：]\s*(.+)$/);
        if (category) {
          currentCategory = category[1].trim();
          skills[currentCategory] = splitSkills(category[2]);
        }
      }
      continue;
    }

    if (NEXT_SECTION_HEADING.test(line)) break;

    const category = line.match(/^([^:：]{1,60})\s*[:：]\s*(.+)$/);
    if (category) {
      currentCategory = category[1].trim();
      skills[currentCategory] = [
        ...(skills[currentCategory] || []),
        ...splitSkills(category[2]),
      ];
    } else if (currentCategory) {
      skills[currentCategory] = [
        ...(skills[currentCategory] || []),
        ...splitSkills(line),
      ];
    }
  }

  return skills;
};

const toSkillList = (value) => {
  if (Array.isArray(value)) {
    return value.flatMap((item) =>
      typeof item === "string" ? splitSkills(item) : []
    );
  }
  return typeof value === "string" ? splitSkills(value) : [];
};

export const recoverTechnicalSkills = (candidateSkills, resumeText) => {
  const modelSkills =
    candidateSkills &&
    typeof candidateSkills === "object" &&
    !Array.isArray(candidateSkills)
      ? candidateSkills
      : {};
  const recoveredSkills = getSourceTechnicalSkills(resumeText);
  const mergedSkills = { ...modelSkills };
  const modelCategoryKeys = new Map(
    Object.keys(mergedSkills).map((category) => [
      normalizeCategory(category),
      category,
    ])
  );

  for (const [sourceCategory, sourceValues] of Object.entries(recoveredSkills)) {
    const category =
      modelCategoryKeys.get(normalizeCategory(sourceCategory)) ||
      sourceCategory;
    const existingValues = toSkillList(mergedSkills[category]);
    const seenValues = new Set(
      existingValues.map((value) => value.toLowerCase())
    );
    mergedSkills[category] = [
      ...existingValues,
      ...sourceValues.filter((value) => {
        const normalized = value.toLowerCase();
        if (seenValues.has(normalized)) return false;
        seenValues.add(normalized);
        return true;
      }),
    ];
    modelCategoryKeys.set(normalizeCategory(category), category);
  }

  return mergedSkills;
};

export const isProgrammingLanguageCategory = (category) =>
  /^(?:(?:programming|coding|technical)\s+)?languages?$/.test(
    normalizeCategory(category)
  );
