import mongoose from "mongoose";

export const CUSTOM_TEMPLATE_STATE_ID = "custom-template-master";

const customTemplateStateSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      required: true,
    },
    defaultTemplateId: {
      type: String,
      default: null,
    },
    legacyMetadataMigratedAt: {
      type: Date,
      default: null,
    },
  },
  {
    versionKey: false,
  }
);

export const CustomTemplateState =
  mongoose.models.CustomTemplateState ||
  mongoose.model("CustomTemplateState", customTemplateStateSchema);
