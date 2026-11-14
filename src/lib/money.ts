// Fees and budgets are in Uzbek sum, shown as "130 000 UZS" in every language (plain spaces, not the
// non-breaking ones toLocaleString puts between thousands).
export const formatUzs = (n: number) => `${Math.round(n).toLocaleString("ru-RU").replace(/[\u00a0\u202f]/g, " ")} UZS`;
