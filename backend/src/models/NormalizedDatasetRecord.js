import mongoose from "mongoose";

const normalizedDatasetRecordSchema = new mongoose.Schema({
  ownerUserId: { type: String, required: true, index: true },
  datasetId: { type: String, required: true, index: true },
  tableName: { type: String, required: true, index: true },
  recordKey: { type: String, required: true },
  period: { type: Date, default: null, index: true },
  record: { type: mongoose.Schema.Types.Mixed, required: true },
}, { timestamps: true });

normalizedDatasetRecordSchema.index({ ownerUserId: 1, datasetId: 1, tableName: 1, recordKey: 1 }, { unique: true });

export const NormalizedDatasetRecord = mongoose.model("NormalizedDatasetRecord", normalizedDatasetRecordSchema);
