// scripts/release.mjs imports this file directly, so keep it free of imports and
// of TypeScript syntax that Node cannot strip (enums, namespaces).

/** The rates Tether reads from a LiteLLM entry. */
export const PRICE_FIELDS = [
  'input_cost_per_token',
  'output_cost_per_token',
  'cache_creation_input_token_cost',
  'cache_creation_input_token_cost_above_1hr',
  'cache_read_input_token_cost',
] as const;

/** Keep priced models and only the rates Tether reads. The full list is several times larger. */
export function slimPriceTable(table: Record<string, unknown>): Record<string, Record<string, number>> {
  const slim: Record<string, Record<string, number>> = {};
  for (const [model, value] of Object.entries(table)) {
    if (!value || typeof value !== 'object') continue;
    const entry = value as Record<string, unknown>;
    if (typeof entry.input_cost_per_token !== 'number' || typeof entry.output_cost_per_token !== 'number') continue;
    const rates: Record<string, number> = {};
    for (const field of PRICE_FIELDS) {
      const rate = entry[field];
      if (typeof rate === 'number') rates[field] = rate;
    }
    slim[model] = rates;
  }
  return slim;
}

/** One model per line, so refreshing the bundled copy gives a readable diff. */
export function formatPriceTable(table: Record<string, Record<string, number>>): string {
  const lines = Object.entries(table).map(([model, rates]) => `${JSON.stringify(model)}:${JSON.stringify(rates)}`);
  return `{\n${lines.join(',\n')}\n}\n`;
}
