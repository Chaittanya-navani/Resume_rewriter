import assert from "node:assert/strict";
import test from "node:test";
import {
  extractCandidateNameFromResumeText,
  normalizeCandidateIdentity,
  RESUME_PARSING_PROMPT,
} from "./getStructureData.js";

test("extracts a full name on one line and leaves the following headline alone", () => {
  assert.equal(
    extractCandidateNameFromResumeText(
      "OLIVIA SANCHEZ\nAdministrative Manager\njordan@example.org\n"
    ),
    "OLIVIA SANCHEZ"
  );
});

test("combines adjacent name fragments including a split middle name", () => {
  assert.equal(
    extractCandidateNameFromResumeText(
      "OLIVIA\nSANCHEZ\nAdministrative Manager\n"
    ),
    "OLIVIA SANCHEZ"
  );
  assert.equal(
    extractCandidateNameFromResumeText(
      "Olivia\nMaria\nSanchez\nAdministrative Manager\n"
    ),
    "Olivia Maria Sanchez"
  );
});

test("extracts explicitly labeled names including a label followed by split lines", () => {
  assert.equal(
    extractCandidateNameFromResumeText(
      "Candidate Name: Jordan Taylor\nAdministrative Manager\n"
    ),
    "Jordan Taylor"
  );
  assert.equal(
    extractCandidateNameFromResumeText(
      "Name:\nJORDAN\nTAYLOR\nAdministrative Manager\n"
    ),
    "JORDAN TAYLOR"
  );
});

test("does not mistake titles, contact details, companies, or headings for names", () => {
  for (const text of [
    "Administrative Manager\nJordan Taylor\n",
    "jordan@example.org\nJordan Taylor\n",
    "https://example.org\nJordan Taylor\n",
    "Acme Corporation\nJordan Taylor\n",
    "JORDAN\nEXPERIENCE\n",
    "EXPERIENCE\nJordan Taylor\n",
    "",
  ]) {
    assert.equal(extractCandidateNameFromResumeText(text), "");
  }
});

test("normalizes the full name while keeping headline separate from experience roles", () => {
  const candidate = normalizeCandidateIdentity({
    fullName: "  Alex Candidate ",
    professionalTitle: " Administrative Manager ",
    workExperience: [{ role: "Intern" }],
  });

  assert.equal(candidate.fullName, "Alex Candidate");
  assert.equal(candidate.name, "Alex Candidate");
  assert.equal(candidate.professionalTitle, "Administrative Manager");
  assert.equal(candidate.workExperience[0].role, "Intern");
});

test("keeps fullName and name consistent for all supported identity properties", () => {
  for (const source of [
    { fullName: "Jordan Taylor" },
    { name: "Jordan Taylor" },
    { candidateFullName: "Jordan Taylor" },
    { fullName: "", name: "Jordan Taylor" },
    { fullName: "YOUR NAME", name: "Jordan Taylor" },
  ]) {
    const candidate = normalizeCandidateIdentity(source);
    assert.equal(candidate.fullName, "Jordan Taylor");
    assert.equal(candidate.name, "Jordan Taylor");
  }
});

test("does not use a role or placeholder as the candidate name", () => {
  for (const source of [
    { fullName: "YOUR NAME" },
    { name: "YOUR FULL NAME" },
    {
      professionalTitle: "Administrative Manager",
      workExperience: [{ role: "Intern" }],
    },
  ]) {
    const candidate = normalizeCandidateIdentity(source);
    assert.equal(candidate.fullName, "");
    assert.equal(candidate.name, "");
  }
});

test("uses resume text only when structured candidate identity is missing or invalid", () => {
  const text = "OLIVIA\nSANCHEZ\nAdministrative Manager\n";
  assert.equal(
    normalizeCandidateIdentity({ fullName: "", name: "YOUR NAME" }, text)
      .fullName,
    "OLIVIA SANCHEZ"
  );
  assert.equal(
    normalizeCandidateIdentity({ fullName: "Jordan Taylor" }, text).fullName,
    "Jordan Taylor"
  );
});

test("does not infer a professional headline from the first experience", () => {
  const candidate = normalizeCandidateIdentity({
    name: "Alex Candidate",
    workExperience: [{ role: "Intern" }],
  });

  assert.equal(candidate.fullName, "Alex Candidate");
  assert.equal(candidate.professionalTitle, "");
  assert.equal(candidate.name, "Alex Candidate");
});

test("requests independent source-backed website, portfolio and GitHub fields", () => {
  for (const field of [
    "fullName",
    "professionalTitle",
    "email",
    "phone",
    "location",
    "linkedIn",
    "website",
    "portfolio",
    "github",
  ]) {
    assert.match(RESUME_PARSING_PROMPT, new RegExp(`"${field}": "string"`));
  }
  assert.match(RESUME_PARSING_PROMPT, /Never derive it from a job role/);
  assert.match(
    RESUME_PARSING_PROMPT,
    /do not classify a\s+LinkedIn or GitHub URL as a website or portfolio/
  );
});
