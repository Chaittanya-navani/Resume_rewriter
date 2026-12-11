export const MODEL_PREFERENCE_STORAGE_KEY = "resumeRewriterModel";
export const DEFAULT_MODEL_PREFERENCE = "gemini";

const MODEL_PREFERENCES = new Set(["gemini", "chatgpt"]);

export function normalizeModelPreference(value) {
  return MODEL_PREFERENCES.has(value) ? value : DEFAULT_MODEL_PREFERENCE;
}

export function readModelPreference(storage) {
  return normalizeModelPreference(
    storage.getItem(MODEL_PREFERENCE_STORAGE_KEY)
  );
}

export function writeModelPreference(storage, value) {
  if (!MODEL_PREFERENCES.has(value)) {
    throw new TypeError("Unsupported resume rewrite model preference");
  }

  storage.setItem(MODEL_PREFERENCE_STORAGE_KEY, value);
}
