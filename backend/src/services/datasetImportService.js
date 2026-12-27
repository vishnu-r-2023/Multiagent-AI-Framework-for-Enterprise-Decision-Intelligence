import { randomUUID } from "node:crypto";
import { getNormalizedRecordKey } from "../utils/normalizedDatasetParser.js";

export async function persistValidatedDataset(parsed, { userId, fileName, metaKey }, storage) {
  if (parsed?.blocking) return { success: false, issues: [...(parsed.issues || []), ...(parsed.warnings || [])] };

  const datasetId = randomUUID();
  const previousActiveId = await storage.getActiveDatasetId(userId);
  try {
    await storage.insertEmployees(userId, datasetId, parsed.employees || []);
    await storage.insertBusinessDataset(userId, datasetId, parsed);
    if (parsed.tables) await storage.insertNormalizedTables(userId, datasetId, parsed.tables);
    await storage.createMetadata(userId, datasetId, {
      key: metaKey(userId, datasetId),
      fileName,
      recordCount: parsed.sheetCounts?.total || 0,
      source: parsed.source || "uploaded",
      schemaType: parsed.schemaType || (parsed.source === "enterprise-workbook" ? "five-sheet-enterprise-v1" : "legacy-csv-v1"),
      periodStart: parsed.dateRange?.start || null,
      periodEnd: parsed.dateRange?.end || null,
      validationMessages: [...(parsed.issues || []), ...(parsed.warnings || [])],
      sheetCounts: parsed.sheetCounts || {},
    });
    await storage.activateDataset(userId, datasetId);
    return { success: true, datasetId, issues: [...(parsed.issues || []), ...(parsed.warnings || [])] };
  } catch (error) {
    await storage.deleteDataset(userId, datasetId).catch(() => {});
    if (previousActiveId) await storage.restoreActiveDataset(userId, previousActiveId).catch(() => {});
    throw error;
  }
}

export const normalizedRecordsForStorage = (tables, userId, datasetId) =>
  Object.entries(tables || {}).flatMap(([tableName, records]) => {
    return records.map((record) => ({
      ownerUserId: userId,
      datasetId,
      tableName,
      recordKey: getNormalizedRecordKey(tableName, record),
      period: record.Period || null,
      record,
    }));
  });
