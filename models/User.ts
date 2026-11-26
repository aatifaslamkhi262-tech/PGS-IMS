import mongoose, { Schema, Document, Model, Types } from "mongoose";

export type UserRole = "Admin" | "Warehouse" | "Accountant" | "Branch" | "Salesman" | "HR" | "Guard" | "Security";

export interface IUser {
  _id?: Types.ObjectId;
  name?: string;
  username: string;
  passwordHash: string;
  role: UserRole;
  assignedLocation?: Types.ObjectId;
  active: boolean;
  loginDisabled?: boolean;
  deactivationReason?: string;
  deactivatedAt?: Date | null;
  deactivatedBy?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export type UserDocument = Document & IUser;

const UserSchema: Schema = new Schema(
  {
    name: {
      type: String,
      trim: true,
    },
    username: {
      type: String,
      required: [true, "Username is required"],
      unique: true,
      trim: true,
      lowercase: true,
    },
    passwordHash: {
      type: String,
      required: [true, "Password is required"],
    },
    role: {
      type: String,
      enum: ["Admin", "Warehouse", "Accountant", "Branch", "Salesman", "HR", "Guard", "Security"],
      required: [true, "User role is required"],
    },
    assignedLocation: {
      type: Schema.Types.ObjectId,
      ref: "Location",
    },
    active: {
      type: Boolean,
      default: true,
    },
    loginDisabled: {
      type: Boolean,
      default: false,
    },
    deactivationReason: {
      type: String,
      trim: true,
      default: "",
    },
    deactivatedAt: {
      type: Date,
      default: null,
    },
    deactivatedBy: {
      type: String,
      trim: true,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

export const User: Model<IUser> =
  mongoose.models.User || mongoose.model<IUser>("User", UserSchema);
