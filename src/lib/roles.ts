export interface RoleConfigItem {
  key: string;
  label: string;
  factor: number;
}

/**
 * Unique string keys map unambiguously in UI `<select>` dropdowns and persisted answers,
 * while numerical calculation factors remain in `ROLE_FACTOR_BY_KEY`.
 */
export const ROLE_OPTIONS: RoleConfigItem[] = [
  {
    key: "upper_management",
    label: "Upper management (VP, C-suite, executive)",
    factor: 1.25,
  },
  {
    key: "middle_management",
    label: "Middle management / Senior / Director",
    factor: 1.15,
  },
  {
    key: "lower_management",
    label: "Lower management / Supervisor",
    factor: 1.1,
  },
  {
    key: "professional",
    label: "Professional (accountant, engineer, etc.)",
    factor: 1.12,
  },
  {
    key: "technical",
    label: "Technical / skilled trade",
    factor: 1.08,
  },
  {
    key: "salesperson",
    label: "Salesperson / Sales manager",
    factor: 1.08,
  },
  {
    key: "clerical",
    label: "Clerical / administrative",
    factor: 1.0,
  },
  {
    key: "labourer",
    label: "Labourer / general",
    factor: 1.0,
  },
];

export const DEFAULT_ROLE_KEY = "middle_management";

export const ROLE_FACTOR_BY_KEY: Record<string, number> = Object.fromEntries(
  ROLE_OPTIONS.map((r) => [r.key, r.factor]),
);

export const ROLE_BY_KEY: Record<string, RoleConfigItem> = Object.fromEntries(
  ROLE_OPTIONS.map((r) => [r.key, r]),
);

export function getRoleByKey(key: string | null | undefined): RoleConfigItem | undefined {
  if (!key) return undefined;
  return ROLE_BY_KEY[key.trim()];
}

export function getRoleFactorByKey(key: string | null | undefined, fallback = 1.15): number {
  const hit = getRoleByKey(key);
  return hit ? hit.factor : fallback;
}

/**
 * Resolves a role config item from new key-based state (`roleKey` / `role` / `roleLabel`)
 * and falls back safely to numeric `roleFactor` only for legacy saved answers.
 */
export function resolveRoleOption(input: {
  roleKey?: unknown;
  roleLabel?: unknown;
  role?: unknown;
  roleFactor?: unknown;
  roleParam?: unknown;
}): RoleConfigItem {
  const rawKey = typeof input.roleKey === "string" ? input.roleKey.trim() : "";
  if (rawKey && ROLE_BY_KEY[rawKey]) {
    return ROLE_BY_KEY[rawKey];
  }

  const rawLabel =
    typeof input.roleLabel === "string"
      ? input.roleLabel.trim()
      : typeof input.role === "string"
        ? input.role.trim()
        : "";
  if (rawLabel) {
    const byLabel =
      ROLE_OPTIONS.find((r) => r.label === rawLabel) ||
      ROLE_OPTIONS.find((r) => r.key === rawLabel);
    if (byLabel) return byLabel;
  }

  const rawParam = typeof input.roleParam === "string" ? input.roleParam.trim() : "";
  if (rawParam && ROLE_BY_KEY[rawParam]) {
    return ROLE_BY_KEY[rawParam];
  }

  const numericCandidate =
    typeof input.roleFactor === "number"
      ? input.roleFactor
      : rawParam
        ? parseFloat(rawParam)
        : typeof input.roleFactor === "string"
          ? parseFloat(input.roleFactor)
          : NaN;
  if (Number.isFinite(numericCandidate)) {
    const byFactor = ROLE_OPTIONS.find((r) => Math.abs(r.factor - numericCandidate) < 0.01);
    if (byFactor) return byFactor;
  }

  return ROLE_BY_KEY[DEFAULT_ROLE_KEY];
}
