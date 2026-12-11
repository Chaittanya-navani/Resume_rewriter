export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const normalizeEmail = (email) =>
  typeof email === "string" ? email.trim().toLowerCase() : "";

export const isValidEmail = (email) =>
  typeof email === "string" &&
  email.length <= 254 &&
  EMAIL_PATTERN.test(email);
