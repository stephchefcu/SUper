// Matching what a student types against a list, the way people actually type on a phone: case,
// accents and apostrophes don't count, so "ozbek" finds "O‘zbekiston" and "е" finds "ё".
const APOSTROPHES = /['‘’ʻʼ`´]/g;

export const searchKey = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").replace(APOSTROPHES, "").toLowerCase().trim();

export const matchesSearch = (text: string, query: string) => searchKey(text).includes(searchKey(query));
