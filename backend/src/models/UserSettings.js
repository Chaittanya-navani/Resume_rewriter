import mongoose from "mongoose";

export const DEFAULT_MODEL_PREFERENCE = "gemini";
export const ALLOWED_MODEL_PREFERENCES = ["gemini", "chatgpt"];

const userSettingsSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    modelPreference: {
      type: String,
      enum: ALLOWED_MODEL_PREFERENCES,
      default: DEFAULT_MODEL_PREFERENCE,
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

userSettingsSchema.index({ userId: 1 }, { unique: true });

export const UserSettings =
  mongoose.models.UserSettings ||
  mongoose.model("UserSettings", userSettingsSchema);
