import {
  ALLOWED_MODEL_PREFERENCES,
  DEFAULT_MODEL_PREFERENCE,
  UserSettings,
} from "../models/UserSettings.js";

const getUserId = (request) => request.user?.id;

const isAllowedPreference = (value) =>
  ALLOWED_MODEL_PREFERENCES.includes(value);

const logSettingsError = (message, error) => {
  console.error(message, {
    errorName: error?.name || "Error",
  });
};

const toPublicSettingsResponse = (modelPreference, hasSavedPreference) => ({
  settings: { modelPreference },
  hasSavedPreference,
});

export const createSettingsController = ({
  SettingsModel = UserSettings,
} = {}) => ({
  async get(request, response) {
    const userId = getUserId(request);
    if (!userId) {
      return response.status(401).json({ error: "Authentication required" });
    }

    try {
      const settings = await SettingsModel.findOne({ userId });
      if (settings && !isAllowedPreference(settings.modelPreference)) {
        throw new Error("Stored model preference is invalid");
      }

      return response.json(
        toPublicSettingsResponse(
          settings?.modelPreference || DEFAULT_MODEL_PREFERENCE,
          Boolean(settings)
        )
      );
    } catch (error) {
      logSettingsError("Unable to load user settings", error);
      return response.status(500).json({ error: "Unable to load user settings" });
    }
  },

  async update(request, response) {
    const userId = getUserId(request);
    if (!userId) {
      return response.status(401).json({ error: "Authentication required" });
    }

    const body = request.body;
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      !Object.hasOwn(body, "modelPreference") ||
      !isAllowedPreference(body.modelPreference)
    ) {
      return response.status(400).json({ error: "Invalid settings payload" });
    }

    const filter = { userId };
    const update = { $set: { modelPreference: body.modelPreference } };
    try {
      let settings;
      try {
        settings = await SettingsModel.findOneAndUpdate(filter, update, {
          new: true,
          upsert: true,
          runValidators: true,
          setDefaultsOnInsert: true,
        });
      } catch (error) {
        if (error?.code !== 11000) throw error;
        settings = await SettingsModel.findOneAndUpdate(filter, update, {
          new: true,
          runValidators: true,
        });
        if (!settings) throw error;
      }

      if (!settings || !isAllowedPreference(settings.modelPreference)) {
        throw new Error("Unable to persist model preference");
      }

      return response.json(
        toPublicSettingsResponse(settings.modelPreference, true)
      );
    } catch (error) {
      logSettingsError("Unable to save user settings", error);
      return response.status(500).json({ error: "Unable to save user settings" });
    }
  },
});
