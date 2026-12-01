import mongoose, { Schema, Document, Model, Types } from "mongoose";
import type {
  LedgerAdjustmentType,
  LedgerStatus,
} from "@/lib/dailyCashLedger";

export interface ILedgerReceiptImage {
  url: string;
  publicId: string;
}

export interface IDailyCashLedger {
  _id?: Types.ObjectId;
  entryNumber: number;
  employeeId: Types.ObjectId;
  employeeName: string;
  branchId?: Types.ObjectId | null;
  branchName: string;
  entryDate: string; // YYYY-MM-DD

  // Cash In
  cashIn: number;
  onlineIn: number;
  cardIn: number;
  cashAdjustmentType: LedgerAdjustmentType;
  cashAdjustmentAmount: number;
  totalReceived: number;

  // Stock & Balance
  stockValueIn: number;
  stockValueOut: number;
  remainingBalancePaid: number;
  stockAdjustmentType: LedgerAdjustmentType;
  stockAdjustmentAmount: number;
  totalNetSales: number;
  profit: number;

  // Notes & Receipts
  description: string;
  note: string;
  receiptImages: ILedgerReceiptImage[];

  // Status & Audit
  status: LedgerStatus;
  approvedBy?: Types.ObjectId | null;
  approvedByName: string;
  approvedAt?: Date | null;
  rejectedBy?: Types.ObjectId | null;
  rejectedByName: string;
  rejectedAt?: Date | null;
  rejectionReason: string;
  createdBy: Types.ObjectId;
  updatedBy?: Types.ObjectId | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export type DailyCashLedgerDocument = Document & IDailyCashLedger;

const ReceiptImageSchema = new Schema(
  {
    url: { type: String, required: true, trim: true },
    publicId: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const DailyCashLedgerSchema: Schema = new Schema(
  {
    entryNumber: {
      type: Number,
      required: true,
      unique: true,
      index: true,
    },
    employeeId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    employeeName: {
      type: String,
      required: true,
      trim: true,
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: "Location",
      default: null,
      index: true,
    },
    branchName: {
      type: String,
      trim: true,
      default: "Unassigned",
    },
    entryDate: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },

    // Cash In
    cashIn: { type: Number, default: 0, min: 0 },
    onlineIn: { type: Number, default: 0, min: 0 },
    cardIn: { type: Number, default: 0, min: 0 },
    cashAdjustmentType: {
      type: String,
      enum: ["add", "subtract"],
      default: "add",
    },
    cashAdjustmentAmount: { type: Number, default: 0, min: 0 },
    totalReceived: { type: Number, default: 0 },

    // Stock & Balance
    stockValueIn: { type: Number, default: 0, min: 0 },
    stockValueOut: { type: Number, default: 0, min: 0 },
    remainingBalancePaid: { type: Number, default: 0, min: 0 },
    stockAdjustmentType: {
      type: String,
      enum: ["add", "subtract"],
      default: "add",
    },
    stockAdjustmentAmount: { type: Number, default: 0, min: 0 },
    totalNetSales: { type: Number, default: 0 },
    profit: { type: Number, default: 0 },

    // Notes & Receipts
    description: { type: String, trim: true, default: "" },
    note: { type: String, trim: true, default: "" },
    receiptImages: {
      type: [ReceiptImageSchema],
      default: [],
    },

    // Status & Audit
    status: {
      type: String,
      enum: ["Pending", "Approved", "Rejected"],
      default: "Pending",
      index: true,
    },
    approvedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    approvedByName: {
      type: String,
      trim: true,
      default: "",
    },
    approvedAt: {
      type: Date,
      default: null,
    },
    rejectedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    rejectedByName: {
      type: String,
      trim: true,
      default: "",
    },
    rejectedAt: {
      type: Date,
      default: null,
    },
    rejectionReason: {
      type: String,
      trim: true,
      default: "",
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// 1 End-of-Day entry per salesman per date
DailyCashLedgerSchema.index({ employeeId: 1, entryDate: 1 }, { unique: true });
DailyCashLedgerSchema.index({ entryDate: -1, createdAt: -1 });

export const DailyCashLedger: Model<IDailyCashLedger> =
  mongoose.models.DailyCashLedger ||
  mongoose.model<IDailyCashLedger>("DailyCashLedger", DailyCashLedgerSchema);

// Lightweight atomic counter collection for sequential human-readable entry numbers
interface ICounter {
  _id: string;
  seq: number;
}

const CounterSchema = new Schema<ICounter>({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 },
});

const DailyCashLedgerCounter: Model<ICounter> =
  mongoose.models.DailyCashLedgerCounter ||
  mongoose.model<ICounter>("DailyCashLedgerCounter", CounterSchema);

export async function getNextDailyCashLedgerNumber(): Promise<number> {
  const counter = await DailyCashLedgerCounter.findOneAndUpdate(
    { _id: "daily_cash_ledger" },
    { $inc: { seq: 1 } },
    { returnDocument: "after", upsert: true }
  ).lean();
  return counter?.seq || 1;
}
