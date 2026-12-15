export interface ContractFields {
  purchaseDate?: string | null;
  contractStartDate?: string | null;
  contractEndDate?: string | null;
  serviceMethod?: string | null;
  contractNotes?: string | null;
}

export class ContractValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContractValidationError';
  }
}

function normalizeContractText(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') {
    throw new ContractValidationError('Contract fields must be strings or null');
  }
  const text = value.trim();
  return text.length > 0 ? text : null;
}

function validateDate(field: string, value: string | null | undefined): void {
  if (value == null) return;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new ContractValidationError(`${field} must use YYYY-MM-DD format`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day
  ) {
    throw new ContractValidationError(`${field} must be a real calendar date`);
  }
}

export function normalizeAndValidateContract(
  input: Readonly<Record<string, unknown>>,
  existing: Readonly<ContractFields> = {},
): ContractFields {
  const normalized: ContractFields = {
    purchaseDate: normalizeContractText(input.purchaseDate),
    contractStartDate: normalizeContractText(input.contractStartDate),
    contractEndDate: normalizeContractText(input.contractEndDate),
    serviceMethod: normalizeContractText(input.serviceMethod),
    contractNotes: normalizeContractText(input.contractNotes),
  };

  validateDate('purchaseDate', normalized.purchaseDate);
  validateDate('contractStartDate', normalized.contractStartDate);
  validateDate('contractEndDate', normalized.contractEndDate);

  if (normalized.serviceMethod != null && normalized.serviceMethod.length > 200) {
    throw new ContractValidationError('serviceMethod must not exceed 200 characters');
  }
  if (normalized.contractNotes != null && normalized.contractNotes.length > 4000) {
    throw new ContractValidationError('contractNotes must not exceed 4000 characters');
  }

  const start = normalized.contractStartDate !== undefined
    ? normalized.contractStartDate
    : existing.contractStartDate;
  const end = normalized.contractEndDate !== undefined
    ? normalized.contractEndDate
    : existing.contractEndDate;
  if (start && end && start > end) {
    throw new ContractValidationError('Contract end date cannot be before start date');
  }

  return normalized;
}
