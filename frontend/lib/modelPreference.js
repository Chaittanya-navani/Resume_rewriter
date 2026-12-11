export const MODEL_PREFERENCE_STORAGE_KEY = "resumeRewriterModel";
export const DEFAULT_MODEL_PREFERENCE = "gemini";

const MODEL_PREFERENCES = new Set(["gemini", "chatgpt"]);

export const isModelPreference = (value) => MODEL_PREFERENCES.has(value);

export function readLegacyModelPreference(storage) {
  if (!storage) return null;

  try {
    const savedPreference = storage.getItem(MODEL_PREFERENCE_STORAGE_KEY);
    return isModelPreference(savedPreference) ? savedPreference : null;
  } catch {
    return null;
  }
}

function clearLegacyModelPreference(storage) {
  try {
    storage?.removeItem(MODEL_PREFERENCE_STORAGE_KEY);
  } catch {
    // The backend remains the source of truth if browser storage is unavailable.
  }
}

function getResponsePreference(response) {
  const preference = response?.settings?.modelPreference;
  if (!isModelPreference(preference)) {
    throw new Error("The backend returned an invalid model preference.");
  }
  return preference;
}

export async function loadModelPreference(apiRequest, storage) {
  const response = await apiRequest("/api/settings");
  const preference = getResponsePreference(response);

  if (typeof response.hasSavedPreference !== "boolean") {
    throw new Error("The backend returned an invalid settings response.");
  }

  if (response.hasSavedPreference) {
    clearLegacyModelPreference(storage);
    return preference;
  }

  const legacyPreference = readLegacyModelPreference(storage);
  if (!legacyPreference) {
    clearLegacyModelPreference(storage);
    return preference;
  }

  const savedResponse = await apiRequest("/api/settings", {
    method: "PUT",
    body: { modelPreference: legacyPreference },
  });
  const savedPreference = getResponsePreference(savedResponse);
  clearLegacyModelPreference(storage);
  return savedPreference;
}

export async function saveModelPreference(apiRequest, storage, value) {
  if (!isModelPreference(value)) {
    throw new TypeError("Unsupported resume rewrite model preference");
  }

  const response = await apiRequest("/api/settings", {
    method: "PUT",
    body: { modelPreference: value },
  });
  const savedPreference = getResponsePreference(response);
  clearLegacyModelPreference(storage);
  return savedPreference;
}
