import mongoose from "mongoose";
import { EMAIL_PATTERN } from "../utils/email.js";

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
      match: EMAIL_PATTERN,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: ["admin", "recruiter"],
      default: "recruiter",
      required: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    toJSON: {
      transform(_document, returnedObject) {
        delete returnedObject.passwordHash;
        delete returnedObject._id;
        delete returnedObject.__v;
        return returnedObject;
      },
    },
  }
);

export const User =
  mongoose.models.User || mongoose.model("User", userSchema);
