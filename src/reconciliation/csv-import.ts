import { assertIsoDate } from "../payroll/money.js";
import type { VatBoxKey } from "../vat/types.js";
import { VAT_BOX_KEYS } from "../vat/types.js";
import type {
  PayrollComparisonAmounts,
  PayrollComparisonRow,
  VatComparisonRow,
} from "./types.js";

const maximumCsvCharacters = 5_000_000;
const maximumCsvRows = 10_000;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const payrollHeaders: Record<string, readonly string[]> = {
  employeeReference: [
    "employee reference",
    "employee ref",
    "employee number",
    "employee no",
    "employee id",
    "payroll id",
    "payroll number",
  ],
  periodEnd: ["period end", "period end date", "pay period end", "pay period ending"],
  grossPayPence: ["gross pay", "gross pay gbp", "gross", "total gross pay"],
  incomeTaxPence: ["income tax", "income tax gbp", "paye tax", "tax deducted", "tax", "paye"],
  employeeNiPence: [
    "employee ni",
    "employee ni gbp",
    "employee national insurance",
    "ni employee",
    "employee nic",
    "employee's ni",
  ],
  employerNiPence: [
    "employer ni",
    "employer ni gbp",
    "employer national insurance",
    "ni employer",
    "employer nic",
  ],
  netPayPence: ["net pay", "net pay gbp", "net payment", "take home pay"],
};

const vatPeriodHeaders = ["period end", "period end date", "vat period end"];
const vatBoxHeaderAliases: Record<(typeof VAT_BOX_KEYS)[number], readonly string[]> = {
  box1: ["vat due on sales and other outputs"],
  box2: ["vat due on acquisitions from other ec member states"],
  box3: ["total vat due"],
  box4: ["vat reclaimed on purchases and other inputs"],
  box5: ["net vat to pay or reclaim"],
  box6: ["total value of sales excluding vat"],
  box7: ["total value of purchases excluding vat"],
  box8: ["total value of dispatches of goods to eu member states"],
  box9: ["total value of acquisitions of goods from eu member states"],
};

export function parsePayrollCsv(
  csv: string,
  pubId: string,
): PayrollComparisonRow[] {
  assertPubId(pubId);
  const { headers, rows } = parseGrid(csv);
  const columns = resolveColumns(
    headers,
    Object.fromEntries(
      Object.entries(payrollHeaders).map(([field, aliases]) => [field, aliases]),
    ),
  );
  const importedRows = rows.map((row, index) => {
    const employeeReference = requiredCell(
      row,
      columns.employeeReference,
      index,
      "employee reference",
    );
    if (
      employeeReference.length > 80 ||
      /[\u0000-\u001f\u007f]/.test(employeeReference)
    ) {
      throw new RangeError(`CSV row ${index + 2} has an invalid employee reference.`);
    }

    const periodEnd = requiredCell(row, columns.periodEnd, index, "period end");
    assertIsoDate(periodEnd, `CSV row ${index + 2} period end`);

    const amountFor = (field: keyof PayrollComparisonAmounts) =>
      parseGbpPence(
        requiredCell(row, columns[field], index, field),
        `CSV row ${index + 2} ${field}`,
      );
    const amounts: PayrollComparisonAmounts = {
      grossPayPence: amountFor("grossPayPence"),
      incomeTaxPence: amountFor("incomeTaxPence"),
      employeeNiPence: amountFor("employeeNiPence"),
      employerNiPence: amountFor("employerNiPence"),
      netPayPence: amountFor("netPayPence"),
    };

    return { pubId, employeeReference, periodEnd, amounts };
  });

  assertUniqueKeys(
    importedRows.map((row) => `${row.employeeReference.toLowerCase()}|${row.periodEnd}`),
    "Payroll CSV",
  );
  return importedRows;
}

export function parseVatCsv(csv: string, pubId: string): VatComparisonRow[] {
  assertPubId(pubId);
  const { headers, rows } = parseGrid(csv);
  const aliases = Object.fromEntries([
    ["periodEnd", vatPeriodHeaders],
    ...VAT_BOX_KEYS.map((box) => [
      box,
      [box, box.replace("box", "box "), `vat ${box}`, ...vatBoxHeaderAliases[box]],
    ]),
  ]);
  const columns = resolveColumns(headers, aliases);
  const importedRows = rows.map((row, index) => {
    const periodEnd = requiredCell(row, columns.periodEnd, index, "period end");
    assertIsoDate(periodEnd, `CSV row ${index + 2} period end`);
    const amountFor = (box: VatBoxKey) =>
        parseGbpPence(
          requiredCell(row, columns[box], index, box),
          `CSV row ${index + 2} ${box}`,
        );
    const boxes: VatComparisonRow["boxes"] = {
      box1: amountFor("box1"),
      box2: amountFor("box2"),
      box3: amountFor("box3"),
      box4: amountFor("box4"),
      box5: amountFor("box5"),
      box6: amountFor("box6"),
      box7: amountFor("box7"),
      box8: amountFor("box8"),
      box9: amountFor("box9"),
    };
    return { pubId, periodEnd, boxes };
  });

  assertUniqueKeys(importedRows.map((row) => row.periodEnd), "VAT CSV");
  return importedRows;
}

function parseGrid(csv: string): { headers: string[]; rows: string[][] } {
  if (typeof csv !== "string" || csv.length === 0 || csv.length > maximumCsvCharacters) {
    throw new RangeError("CSV must contain between 1 and 5,000,000 characters.");
  }

  const text = csv.charCodeAt(0) === 0xfeff ? csv.slice(1) : csv;
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let quoteClosed = false;

  const finishField = () => {
    row.push(field);
    field = "";
    quoteClosed = false;
  };
  const finishRow = () => {
    if (row.some((cell) => cell.trim() !== "")) {
      records.push(row);
      if (records.length > maximumCsvRows + 1) {
        throw new RangeError(`CSV cannot contain more than ${maximumCsvRows} data rows.`);
      }
    }
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          quoteClosed = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (quoteClosed) {
      if (character === " " || character === "\t") {
        continue;
      }
      if (character === ",") {
        finishField();
        continue;
      }
      if (character === "\r" || character === "\n") {
        finishField();
        if (character === "\r" && text[index + 1] === "\n") index += 1;
        finishRow();
        continue;
      }
      throw new RangeError("CSV contains unexpected characters after a quoted field.");
    }

    if (character === '"') {
      if (field.length > 0) {
        throw new RangeError("CSV contains a quote inside an unquoted field.");
      }
      inQuotes = true;
    } else if (character === ",") {
      finishField();
    } else if (character === "\r" || character === "\n") {
      finishField();
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      finishRow();
    } else {
      field += character;
    }
  }

  if (inQuotes) {
    throw new RangeError("CSV contains an unterminated quoted field.");
  }
  if (field.length > 0 || row.length > 0 || quoteClosed) {
    finishField();
    finishRow();
  }

  const [rawHeaders, ...rows] = records;
  if (!rawHeaders || rows.length === 0) {
    throw new RangeError("CSV must include a header row and at least one data row.");
  }

  const headers = rawHeaders.map((header) => header.trim());
  const normalizedHeaders = headers.map(normalizeHeader);
  if (normalizedHeaders.some((header) => header.length === 0)) {
    throw new RangeError("CSV headers cannot be blank.");
  }
  if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
    throw new RangeError("CSV contains duplicate column headers.");
  }

  rows.forEach((dataRow, index) => {
    if (dataRow.length !== headers.length) {
      throw new RangeError(`CSV row ${index + 2} has a different number of columns than its header.`);
    }
  });

  return { headers, rows };
}

function resolveColumns(
  headers: string[],
  fields: Record<string, readonly string[]>,
): Record<string, number> {
  const normalized = headers.map(normalizeHeader);
  const usedIndexes = new Set<number>();
  const columns: Record<string, number> = {};

  for (const [field, aliases] of Object.entries(fields)) {
    const aliasSet = new Set([normalizeHeader(field), ...aliases.map(normalizeHeader)]);
    const matches = normalized.flatMap((header, index) =>
      aliasSet.has(header) ? [index] : [],
    );
    if (matches.length !== 1) {
      throw new RangeError(
        matches.length === 0
          ? `CSV is missing a required ${field} column.`
          : `CSV has multiple columns that could represent ${field}.`,
      );
    }
    if (usedIndexes.has(matches[0])) {
      throw new RangeError("CSV maps one column to more than one required field.");
    }
    usedIndexes.add(matches[0]);
    columns[field] = matches[0];
  }

  return columns;
}

function requiredCell(
  row: string[],
  column: number,
  rowIndex: number,
  label: string,
): string {
  const value = row[column]?.trim();
  if (!value) {
    throw new RangeError(`CSV row ${rowIndex + 2} is missing ${label}.`);
  }
  return value;
}

function parseGbpPence(value: string, label: string): number {
  let amount = value.trim().replace(/^£\s*/, "");
  let sign = 1n;
  if (amount.startsWith("(") && amount.endsWith(")")) {
    sign = -1n;
    amount = amount.slice(1, -1).trim();
  } else if (amount.startsWith("-")) {
    sign = -1n;
    amount = amount.slice(1).trim();
  } else if (amount.startsWith("+")) {
    amount = amount.slice(1).trim();
  }

  const match = amount.match(/^((?:\d{1,3}(?:,\d{3})+)|\d+)(?:\.(\d{1,2}))?$/);
  if (!match) {
    throw new RangeError(`${label} must be a GBP amount with no more than 2 decimal places.`);
  }
  const pounds = BigInt(match[1].replace(/,/g, ""));
  const pence = BigInt((match[2] ?? "").padEnd(2, "0") || "0");
  const totalPence = sign * (pounds * 100n + pence);
  const numericPence = Number(totalPence);
  if (!Number.isSafeInteger(numericPence)) {
    throw new RangeError(`${label} is outside the supported integer-pence range.`);
  }
  return numericPence;
}

function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function assertUniqueKeys(keys: string[], label: string): void {
  if (new Set(keys).size !== keys.length) {
    throw new RangeError(`${label} contains duplicate employee-period or period rows.`);
  }
}

function assertPubId(value: string): void {
  if (!uuidPattern.test(value)) {
    throw new RangeError("A valid pub ID is required for importing comparison data.");
  }
}

