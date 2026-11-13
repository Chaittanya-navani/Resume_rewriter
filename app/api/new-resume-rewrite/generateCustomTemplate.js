import Docxtemplater from "docxtemplater";
import PizZip from "pizzip";

const formatText = (value) => {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) {
    return value.map(formatText).filter(Boolean).join(", ");
  }
  if (typeof value === "object") {
    return Object.values(value).map(formatText).filter(Boolean).join(", ");
  }
  return String(value).trim();
};

const formatEntries = (values) =>
  (Array.isArray(values) ? values : [values])
    .map((value, index) => {
      const text = formatText(value);
      return text ? `${index + 1}. ${text}` : "";
    })
    .filter(Boolean)
    .join("\n");

const getSkillGroups = (technicalSkills) => {
  const groups = {
    languages: [],
    frameworks: [],
    other: [],
  };

  const skillsByCategory =
    technicalSkills && typeof technicalSkills === "object"
      ? Object.entries(technicalSkills)
      : [];
  for (const [category, skills] of skillsByCategory) {
    const categoryName = category.toLowerCase();
    const group = /language|programming|coding/.test(categoryName)
      ? "languages"
      : /framework|tool|platform|database/.test(categoryName)
      ? "frameworks"
      : "other";
    const skillText = formatText(skills);
    if (skillText) {
      groups[group].push(`${category}: ${skillText}`);
    }
  }

  return groups;
};

const buildTemplateData = (candidate) => {
  const requiredPlaceholders = new Set();
  const values = {};
  const assign = (placeholder, value) => {
    const text = formatText(value);
    values[placeholder] = text;
    if (text) requiredPlaceholders.add(placeholder);
  };

  assign("CANDIDATE NAME", candidate?.name);
  assign("EMAIL", candidate?.email);
  assign("PHONE", candidate?.phone);
  assign("LOCATION", candidate?.location);
  assign("LINKEDIN", candidate?.linkedIn);
  assign(
    "PROFESSIONAL SUMMARY",
    formatEntries(candidate?.professionalSummary || [])
  );

  const skillGroups = getSkillGroups(candidate?.technicalSkills);
  assign("PROGRAMMING LANGUAGES", formatEntries(skillGroups.languages));
  assign("FRAMEWORKS AND TOOLS", formatEntries(skillGroups.frameworks));
  assign("OTHER TECHNICAL SKILLS", formatEntries(skillGroups.other));

  const experience = Array.isArray(candidate?.workExperience)
    ? candidate.workExperience
    : [];
  assign("JOB TITLE", formatEntries(experience.map((entry) => entry?.role)));
  assign(
    "ORGANIZATION",
    formatEntries(experience.map((entry) => entry?.organization))
  );
  assign("DURATION", formatEntries(experience.map((entry) => entry?.duration)));
  assign(
    "KEY RESPONSIBILITY OR ACHIEVEMENT",
    formatEntries(
      experience.map((entry, index) => {
        const responsibilities = formatText(entry?.responsibilities);
        const context = [entry?.role, entry?.organization]
          .map(formatText)
          .filter(Boolean)
          .join(" - ");
        return [
          `Experience ${index + 1}${context ? ` (${context})` : ""}`,
          responsibilities,
        ]
          .filter(Boolean)
          .join(": ");
      })
    )
  );

  const projects = Array.isArray(candidate?.projects) ? candidate.projects : [];
  assign(
    "PROJECT NAME",
    formatEntries(projects.map((entry) => entry?.project))
  );
  assign("ROLE", formatEntries(projects.map((entry) => entry?.role)));
  assign(
    "PROJECT DESCRIPTION AND BUSINESS IMPACT",
    formatEntries(
      projects.map((project) => {
        const duration = formatText(project?.duration);
        const description = formatText(project?.description);
        const responsibilities = formatText(project?.responsibilities);
        return [
          duration ? `Duration: ${duration}` : "",
          description,
          responsibilities,
        ]
          .filter(Boolean)
          .join("; ");
      })
    )
  );
  assign(
    "TOOLS USED",
    formatEntries(projects.map((entry) => entry?.toolsUsed))
  );

  const education = Array.isArray(candidate?.education)
    ? candidate.education
    : [];
  assign("DEGREE", formatEntries(education.map((entry) => entry?.degree)));
  assign(
    "INSTITUTION",
    formatEntries(education.map((entry) => entry?.institution))
  );
  assign("YEAR", formatEntries(education.map((entry) => entry?.year)));

  const certifications = Array.isArray(candidate?.certifications)
    ? candidate.certifications
    : [];
  assign(
    "CERTIFICATION NAME",
    formatEntries(certifications.map((entry) => entry?.name))
  );
  assign("ISSUER", formatEntries(certifications.map((entry) => entry?.issuer)));
  assign("DATE", formatEntries(certifications.map((entry) => entry?.date)));
  assign("ACHIEVEMENT", formatEntries(candidate?.achievements || []));

  return { values, requiredPlaceholders };
};

export const generateCustomTemplate = async (file, candidate) => {
  const buffer = Buffer.from(await file.arrayBuffer());
  const zip = new PizZip(buffer);
  const template = new Docxtemplater(zip, {
    delimiters: { start: "[", end: "]" },
    linebreaks: true,
    nullGetter: (part) => {
      throw new Error(
        `Unsupported custom template placeholder: [${part.value}]`
      );
    },
  });
  const { values, requiredPlaceholders } = buildTemplateData(candidate);
  const templateText = template.targets
    .map((path) => template.getFullText(path))
    .join("\n");
  const missingPlaceholders = [...requiredPlaceholders].filter(
    (placeholder) => !templateText.includes(`[${placeholder}]`)
  );

  if (missingPlaceholders.length) {
    throw new Error(
      `Custom template is missing placeholders for candidate data: ${missingPlaceholders
        .map((placeholder) => `[${placeholder}]`)
        .join(", ")}`
    );
  }

  template.render(values);
  return template.toBuffer();
};
