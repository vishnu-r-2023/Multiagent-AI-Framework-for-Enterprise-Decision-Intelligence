import test from "node:test";
import assert from "node:assert/strict";
import { normalizeNormalizedWorkbook } from "../src/utils/normalizedDatasetParser.js";
import { normalizeEnterpriseWorkbook } from "../src/utils/enterpriseDatasetParser.js";
import { normalizeRowsToEmployees, parseDatasetBuffer } from "../src/utils/datasetParser.js";
import { normalizedRecordsForStorage, persistValidatedDataset } from "../src/services/datasetImportService.js";

const normalizedFixture = () => ({
  sheetNames: ["Employees", "HR_Monthly", "Sales_Monthly", "Finance_Monthly", "Marketing_Campaigns", "Operations_Monthly", "Dim_Department", "Dim_Region", "Dim_Product"],
  sheets: {
    Employees: [
      { EmployeeID: "E-1", Department: "Sales", JobRole: "Analyst", Region: "North", HireDate: "2022-04-01", Age: 31, AnnualSalaryINR: 1200000, EmploymentType: "Full-Time", BaselinePerformance: 3.5, BaselineSatisfaction: 4, BaselineWorkLifeBalance: 3, SyntheticRecord: true },
      { EmployeeID: "E-2", Department: "Finance", JobRole: "Manager", Region: "South", HireDate: "2021-02-01", Age: 38, AnnualSalaryINR: 1800000, EmploymentType: "Full-Time", BaselinePerformance: 4, BaselineSatisfaction: 3.5, BaselineWorkLifeBalance: 4, SyntheticRecord: true },
    ],
    HR_Monthly: [
      { HRRecordID: "H-1", Period: "2024-01-01", EmployeeID: "E-1", Department: "Sales", JobRole: "Analyst", Region: "North", TenureMonths: 21, AnnualSalaryINR: 1200000, PerformanceRating: 4, JobSatisfaction: 4, WorkLifeBalance: 3, AttritionThisMonth: "No", ActiveAtMonthEnd: "Yes", SyntheticRecord: true },
      { HRRecordID: "H-2", Period: "2024-02-01", EmployeeID: "E-1", Department: "Sales", JobRole: "Analyst", Region: "North", TenureMonths: 22, AnnualSalaryINR: 1200000, PerformanceRating: 4.2, JobSatisfaction: 4, WorkLifeBalance: 3, AttritionThisMonth: "Yes", ActiveAtMonthEnd: "No", SyntheticRecord: true },
      { HRRecordID: "H-3", Period: "2024-01-01", EmployeeID: "E-2", Department: "Finance", JobRole: "Manager", Region: "South", TenureMonths: 35, AnnualSalaryINR: 1800000, PerformanceRating: 3.5, JobSatisfaction: 3, WorkLifeBalance: 4, AttritionThisMonth: "No", ActiveAtMonthEnd: "Yes", SyntheticRecord: true },
    ],
    Sales_Monthly: [{ SalesRecordID: "S-1", Period: "2024-01-01", Department: "Sales", Region: "North", ProductCategory: "Hardware", UnitsSold: 10, SalesRevenueINR: 120, SalesTargetINR: 100, SalesTargetAttainmentPct: 120, AverageSellingPriceINR: 12, SyntheticRecord: true }],
    Finance_Monthly: [{ FinanceRecordID: "F-1", Period: "2024-01-01", Department: "Finance", RevenueINR: 200, OperatingExpensesINR: 150, NetProfitINR: 50, ProfitMarginPct: 25, BudgetAllocatedINR: 175, BudgetVarianceINR: 25, SyntheticRecord: true }],
    Marketing_Campaigns: [{ CampaignID: "M-1", Period: "2024-01-01", Department: "Marketing", CampaignName: "Launch", MarketingChannel: "Email", Region: "North", MarketingSpendINR: 100, LeadsGenerated: 10, Conversions: 2, AttributedRevenueINR: 150, MarketingROIPct: 50, CostPerLeadINR: 10, ConversionRatePct: 20, SyntheticRecord: true }],
    Operations_Monthly: [{ OperationsRecordID: "O-1", Period: "2024-01-01", Department: "Operations", Region: "North", ProcessCycleTimeHrs: 2.5, CapacityUtilizationPct: 80, DefectRatePct: 1.5, OnTimeDeliveryPct: 98, DowntimeHours: 1, SyntheticRecord: true }],
    Dim_Department: ["Sales", "Finance", "Marketing", "Operations"].map((Department, index) => ({ DepartmentID: `D-${index}`, Department, Description: Department, SyntheticRecord: true })),
    Dim_Region: ["North", "South"].map((Region, index) => ({ RegionID: `R-${index}`, Region, SyntheticRecord: true })),
    Dim_Product: [{ ProductID: "P-1", ProductCategory: "Hardware", SyntheticRecord: true }],
  },
});

test("normalized enterprise workbook preserves typed tables, monthly grain, dates, and deterministic mappings", () => {
  const parsed = normalizeNormalizedWorkbook(normalizedFixture());
  assert.equal(parsed.blocking, false, parsed.issues.join("\n"));
  assert.equal(parsed.schemaType, "normalized-enterprise-v1");
  assert.equal(parsed.tables.HR_Monthly.length, 3);
  assert.equal(parsed.employees.length, 3);
  assert.equal(parsed.employees[0].age, 31);
  assert.equal(parsed.employees[0].monthlyIncome, 100000);
  assert.equal(parsed.employees[1].attrition, true);
  assert.equal(parsed.dateRange.start.toISOString().slice(0, 10), "2024-01-01");
  assert.equal(parsed.dateRange.end.toISOString().slice(0, 10), "2024-02-01");
  assert.equal(parsed.financeRecords[0].netProfit, 50);
  assert.equal(parsed.marketingRecords[0].revenue, 150);
  assert.equal(parsed.operationsRecords[0].cycleTimeMinutes, 150);
});

test("header matching accepts case, whitespace, and punctuation variants", () => {
  const workbook = normalizedFixture();
  workbook.sheetNames[0] = " employees ";
  workbook.sheets[" employees "] = workbook.sheets.Employees.map((record) => Object.fromEntries(Object.entries(record).map(([key, value]) => [key.replace(/([A-Z])/g, " $1 ").toLowerCase(), value])));
  delete workbook.sheets.Employees;
  const parsed = normalizeNormalizedWorkbook(workbook);
  assert.equal(parsed.blocking, false, parsed.issues.join("\n"));
  assert.equal(parsed.tables.Employees[0].EmployeeID, "E-1");
});

test("missing HR headers and invalid HR cells are reported separately", () => {
  const missing = normalizedFixture();
  missing.sheets.HR_Monthly = missing.sheets.HR_Monthly.map(({ AttritionThisMonth, ...row }) => row);
  const missingResult = normalizeNormalizedWorkbook(missing);
  assert.equal(missingResult.blocking, true);
  assert.match(missingResult.issues.join(" "), /missing required column.*AttritionThisMonth/i);

  const invalid = normalizedFixture();
  invalid.sheets.HR_Monthly[0].PerformanceRating = "not a number";
  const invalidResult = normalizeNormalizedWorkbook(invalid);
  assert.equal(invalidResult.blocking, true);
  assert.match(invalidResult.issues.join(" "), /HR_Monthly row 2: PerformanceRating must be a finite number/);
});

test("invalid keys, duplicate monthly records, bad foreign keys, and malformed dates block import", () => {
  const duplicate = normalizedFixture();
  duplicate.sheets.Sales_Monthly.push({ ...duplicate.sheets.Sales_Monthly[0], SalesRecordID: "S-2" });
  duplicate.sheets.HR_Monthly[0].EmployeeID = "missing";
  duplicate.sheets.Operations_Monthly[0].Period = "October 2024";
  const parsed = normalizeNormalizedWorkbook(duplicate);
  assert.equal(parsed.blocking, true);
  assert.match(parsed.issues.join(" "), /duplicate monthly grain/);
  assert.match(parsed.issues.join(" "), /EmployeeID foreign key/);
  assert.match(parsed.issues.join(" "), /Period must be a valid ISO date/);
});

test("formula mismatches are rejected instead of being silently overwritten", () => {
  const workbook = normalizedFixture();
  workbook.sheets.Finance_Monthly[0].NetProfitINR = 99;
  const parsed = normalizeNormalizedWorkbook(workbook);
  assert.equal(parsed.blocking, true);
  assert.match(parsed.issues.join(" "), /NetProfitINR does not match its documented formula/);
});

test("expanded normalized schema validates actual worksheet column counts and table-scoped dictionary keys", () => {
  const workbook = normalizedFixture();
  const addColumns = (table, values) => {
    workbook.sheets[table] = workbook.sheets[table].map((row) => ({ ...row, ...values }));
  };
  workbook.sheets.Employees = workbook.sheets.Employees.map((row) => ({ ...row, DepartmentID: row.Department === "Sales" ? "D-S" : "D-F", RegionID: row.Region === "South" ? "R-S" : "R-N", Gender: "Not disclosed", EducationLevel: "Bachelor's" }));
  workbook.sheets.HR_Monthly = workbook.sheets.HR_Monthly.map((row) => ({ ...row, DepartmentID: row.Department === "Sales" ? "D-S" : "D-F", RegionID: row.Region === "South" ? "R-S" : "R-N", Age: row.EmployeeID === "E-1" ? 31 : 38, MonthlyIncomeINR: row.EmployeeID === "E-1" ? 100000 : 150000 }));
  addColumns("Sales_Monthly", { DepartmentID: "D-S", RegionID: "R-N", ProductID: "P-1" });
  addColumns("Finance_Monthly", { DepartmentID: "D-F" });
  addColumns("Marketing_Campaigns", { DepartmentID: "D-M", RegionID: "R-N" });
  addColumns("Operations_Monthly", { DepartmentID: "D-O", RegionID: "R-N" });
  workbook.sheets.Dim_Department = ["Sales", "Finance", "Marketing", "Operations"].map((Department, index) => ({ DepartmentID: `D-${Department[0]}`, Department, Description: Department, CostCenter: `CC-${index}`, IsActive: true, SyntheticRecord: true }));
  workbook.sheets.Dim_Region = [
    { RegionID: "R-N", Region: "North", Country: "India", Currency: "INR", Description: "North", SyntheticRecord: true },
    { RegionID: "R-S", Region: "South", Country: "India", Currency: "INR", Description: "South", SyntheticRecord: true },
  ];
  workbook.sheets.Dim_Product = [{ ProductID: "P-1", ProductCategory: "Hardware", Description: "Hardware", IsActive: true, SyntheticRecord: true }];
  workbook.sheets.Data_Dictionary = [
    { Field: "Status", FieldName: "Status", Description: "Employee status", Table: "Employees", DataType: "string" },
    { Field: "Status", FieldName: "Status", Description: "Monthly status", Table: "HR_Monthly", DataType: "string" },
  ];
  workbook.sheetNames.push("Data_Dictionary", "Quality_Checks");
  const measuredTables = ["Employees", "HR_Monthly", "Sales_Monthly", "Finance_Monthly", "Marketing_Campaigns", "Operations_Monthly", "Dim_Department", "Dim_Region", "Dim_Product"];
  workbook.sheets.Quality_Checks = measuredTables.map((Table) => {
    const rows = workbook.sheets[Table];
    const dateField = Table === "Employees" ? "HireDate" : "Period";
    const dates = rows.map((row) => row[dateField]).filter(Boolean).map((value) => new Date(value)).sort((a, b) => a - b);
    const temporal = dates.length > 0;
    return {
      Table, Rows: rows.length, Columns: Object.keys(rows[0]).length, DuplicateRows: 0, MissingCells: 0,
      StartPeriod: temporal ? dates[0].toISOString().slice(0, 10) : "",
      EndPeriod: temporal ? dates.at(-1).toISOString().slice(0, 10) : "",
    };
  });

  const parsed = normalizeNormalizedWorkbook(workbook);
  assert.equal(parsed.blocking, false, parsed.issues.join("\n"));
  assert.equal(parsed.tables.Employees[0].Gender, "Not disclosed");
  assert.equal(parsed.tables.HR_Monthly[0].MonthlyIncomeINR, 100000);
  assert.equal(parsed.sourceStats.Employees.columnCount, 16);
  assert.equal(parsed.sourceStats.HR_Monthly.columnCount, 18);
  assert.equal(parsed.warnings.length, 0);
  const dictionaryDocs = normalizedRecordsForStorage(parsed.tables, "user-1", "dataset-1").filter((row) => row.tableName === "Data_Dictionary");
  assert.deepEqual(dictionaryDocs.map((row) => row.recordKey), ["employees::status", "hr_monthly::status"]);
});

test("quality-check metadata reports actual source discrepancies with row and column details", () => {
  const workbook = normalizedFixture();
  workbook.sheetNames.push("Quality_Checks");
  const measuredTables = ["Employees", "HR_Monthly", "Sales_Monthly", "Finance_Monthly", "Marketing_Campaigns", "Operations_Monthly", "Dim_Department", "Dim_Region", "Dim_Product"];
  workbook.sheets.Quality_Checks = measuredTables.map((Table) => ({
    Table, Rows: 999, Columns: 999, DuplicateRows: 9, MissingCells: 8,
    StartPeriod: "", EndPeriod: "",
  }));
  const parsed = normalizeNormalizedWorkbook(workbook);
  assert.equal(parsed.blocking, true);
  assert.match(parsed.issues.join(" "), /Quality_Checks row 2, Rows: expected 2 source data rows/);
  assert.match(parsed.issues.join(" "), /Quality_Checks row 2, Columns: expected 12 source worksheet columns/);
  assert.match(parsed.issues.join(" "), /Quality_Checks row 2, StartPeriod: expected 2021-02-01; value is blank/);
  assert.match(parsed.issues.join(" "), /Quality_Checks row 2, EndPeriod: expected 2022-04-01; value is blank/);
  assert.match(parsed.issues.join(" "), /Quality_Checks row 3, StartPeriod: expected 2024-01-01; value is blank/);
});

test("quality checks remain compatible with the earlier normalized workbook without optional dimensions", () => {
  const workbook = normalizedFixture();
  workbook.sheetNames = workbook.sheetNames.filter((name) => !["Dim_Department", "Dim_Region", "Dim_Product"].includes(name));
  delete workbook.sheets.Dim_Department;
  delete workbook.sheets.Dim_Region;
  delete workbook.sheets.Dim_Product;
  workbook.sheetNames.push("Quality_Checks");
  const coreTables = ["Employees", "HR_Monthly", "Sales_Monthly", "Finance_Monthly", "Marketing_Campaigns", "Operations_Monthly"];
  workbook.sheets.Quality_Checks = coreTables.map((Table) => {
    const rows = workbook.sheets[Table];
    const dateField = Table === "Employees" ? "HireDate" : "Period";
    const dates = rows.map((row) => new Date(row[dateField])).sort((a, b) => a - b);
    return {
      Table, Rows: rows.length, Columns: Object.keys(rows[0]).length, DuplicateRows: 0, MissingCells: 0,
      StartPeriod: dates[0].toISOString().slice(0, 10), EndPeriod: dates.at(-1).toISOString().slice(0, 10),
    };
  });
  const parsed = normalizeNormalizedWorkbook(workbook);
  assert.equal(parsed.blocking, false, parsed.issues.join("\n"));
});

test("Data_Dictionary duplicate field names require non-overlapping explicit table scopes", () => {
  const workbook = normalizedFixture();
  workbook.sheetNames.push("Data_Dictionary");
  workbook.sheets.Data_Dictionary = [
    { Field: "Status", Description: "Employee status" },
    { Field: "Status", Description: "Monthly status" },
  ];
  const parsed = normalizeNormalizedWorkbook(workbook);
  assert.equal(parsed.blocking, true);
  assert.match(parsed.issues.join(" "), /duplicate Field "status" definitions with missing or overlapping table scope/);
});

test("existing five-sheet enterprise workbook parser remains compatible", () => {
  const hr = [{ SnapshotDate: "2024-01-01", Employee_ID: "E-1", Department: "Sales", JobRole: "Analyst", Age: 31, MonthlyIncome: 100000, PerformanceRating: 4, JobSatisfaction: 4, Attrition: "No" }];
  const workbook = {
    sheetNames: ["HR_Employees", "Sales", "Marketing", "Finance", "Operations"],
    sheets: {
      HR_Employees: hr,
      Sales: [{ SalesDate: "2024-01-01", Department: "Sales", Revenue: 120, Target: 100 }],
      Marketing: [{ MarketingDate: "2024-01-01", Channel: "Email", Campaign: "Launch" }],
      Finance: [{ FinanceDate: "2024-01-01", Department: "Finance" }],
      Operations: [{ OperationsDate: "2024-01-01", Department: "Operations" }],
    },
  };
  const parsed = normalizeEnterpriseWorkbook(workbook);
  assert.equal(parsed.blocking, false, parsed.issues.join("\n"));
  assert.equal(parsed.employees[0].employeeId, "E-1");
  assert.equal(parsed.salesRecords.length, 1);
  assert.equal(parsed.operationsRecords.length, 1);
});

test("legacy CSV parser remains compatible and preserves missing versus invalid HR validation", async () => {
  const csv = "Employee_ID,Department,JobRole,Age,MonthlyIncome,PerformanceRating,JobSatisfaction,Attrition\nE-1,Sales,Analyst,31,100000,4,4,No\n";
  const rows = await parseDatasetBuffer(Buffer.from(csv), "csv");
  const parsed = normalizeRowsToEmployees(rows);
  assert.equal(parsed.blocking, false);
  assert.equal(parsed.employees[0].employeeId, "E-1");

  const missingRows = [{ Employee_ID: "E-1", Department: "Sales", JobRole: "Analyst", Age: 31, PerformanceRating: 4, JobSatisfaction: 4, Attrition: "No" }];
  assert.match(normalizeRowsToEmployees(missingRows).issues[0], /Missing required field/);
  const invalidRows = [{ Employee_ID: "E-1", Department: "Sales", JobRole: "Analyst", Age: "old", MonthlyIncome: 100000, PerformanceRating: 4, JobSatisfaction: 4, Attrition: "No" }];
  assert.match(normalizeRowsToEmployees(invalidRows).issues.join(" "), /Row 2: Age is blank or not numeric/);
});

test("failed validation never changes active storage; persistence failure rolls back partial insertions", async () => {
  let activeId = "existing";
  let deleted = false;
  let restored = false;
  let inserts = 0;
  const storage = {
    getActiveDatasetId: async () => activeId,
    insertEmployees: async () => { inserts += 1; throw new Error("insert failed"); },
    insertBusinessDataset: async () => {},
    insertNormalizedTables: async () => {},
    createMetadata: async () => {},
    activateDataset: async (_userId, id) => { activeId = id; },
    deleteDataset: async () => { deleted = true; },
    restoreActiveDataset: async (_userId, id) => { activeId = id; restored = true; },
  };
  const rejected = await persistValidatedDataset({ blocking: true, issues: ["invalid"], warnings: [] }, { userId: "u", fileName: "bad.xlsx", metaKey: () => "new" }, storage);
  assert.equal(rejected.success, false);
  assert.equal(inserts, 0);
  assert.equal(activeId, "existing");

  await assert.rejects(persistValidatedDataset({ blocking: false, employees: [] }, { userId: "u", fileName: "valid.xlsx", metaKey: () => "new" }, storage), /insert failed/);
  assert.equal(deleted, true);
  assert.equal(restored, true);
  assert.equal(activeId, "existing");
});
