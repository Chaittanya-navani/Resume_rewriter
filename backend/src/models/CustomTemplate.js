import mongoose from "mongoose";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const customTemplateSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      immutable: true,
      match: UUID_PATTERN,
    },
    name: {
      type: String,
      required: true,
      maxlength: 120,
    },
    description: {
      type: String,
      required: false,
    },
    originalFileName: {
      type: String,
      required: true,
    },
    fileType: {
      type: String,
      required: true,
      enum: ["docx", "pdf"],
    },
    storedFileName: {
      type: String,
      required: true,
    },
    storedPath: {
      type: String,
      required: true,
    },
    uploadedAt: {
      type: Date,
      required: true,
    },
    seedKey: {
      type: String,
      required: false,
    },
  },
  {
    versionKey: false,
  }
);

customTemplateSchema.index({ id: 1 }, { unique: true });
customTemplateSchema.index({ uploadedAt: -1 });

export const CustomTemplate =
  mongoose.models.CustomTemplate ||
  mongoose.model("CustomTemplate", customTemplateSchema);
