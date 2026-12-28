import { createHash } from "node:crypto";

export function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

export function contentHash(value) {
  return createHash("sha256").update(normalizeText(value)).digest("hex");
}

export function contentFromSegments(segments) {
  return segments
    .map((segment) => normalizeText(segment))
    .filter(Boolean)
    .map((segment) => /[.!?]$/.test(segment) ? segment : `${segment}.`)
    .join(" ");
}

export function words(value) {
  return normalizeText(value).match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’\u200c-]*/gu) || [];
}

export function sentences(value) {
  return normalizeText(value)
    .split(/(?<=[.!?؟۔])\s+(?=[\p{Lu}\p{Lo}\p{N}])/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function syllablesInWord(value) {
  const word = value.toLowerCase().replace(/[^a-z]/g, "");
  if (word.length <= 3) return 1;
  const reduced = word.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/i, "").replace(/^y/, "");
  return Math.max(1, (reduced.match(/[aeiouy]{1,2}/g) || []).length);
}

export function readingEase(value, sentenceList = sentences(value)) {
  const wordList = words(value);
  if (wordList.length === 0 || sentenceList.length === 0) return 0;
  const syllables = wordList.reduce((total, word) => total + syllablesInWord(word), 0);
  return Number((206.835 - 1.015 * (wordList.length / sentenceList.length) - 84.6 * (syllables / wordList.length)).toFixed(1));
}

export function phraseHits(value, phrases = []) {
  const normalized = ` ${normalizeText(value).toLowerCase()} `;
  return phrases.filter((phrase) => normalized.includes(` ${normalizeText(phrase).toLowerCase()} `));
}

export function repeatedOpenings(value, openingWords = 2, maximumRepeats = 3, sentenceList = sentences(value)) {
  const counts = new Map();
  for (const sentence of sentenceList) {
    const opening = words(sentence).slice(0, openingWords).join(" ").toLowerCase();
    if (opening) counts.set(opening, (counts.get(opening) || 0) + 1);
  }
  return [...counts.entries()].filter(([, count]) => count > maximumRepeats).map(([opening, count]) => ({ opening, count }));
}

export function wordShingles(value, size = 2) {
  const normalizedWords = words(value).map((word) => word.toLowerCase());
  if (normalizedWords.length < size) return new Set(normalizedWords);
  return new Set(normalizedWords.slice(0, normalizedWords.length - size + 1).map((_, index) => normalizedWords.slice(index, index + size).join(" ")));
}

export function jaccardSimilarity(first, second) {
  const firstSet = first instanceof Set ? first : new Set(first);
  const secondSet = second instanceof Set ? second : new Set(second);
  if (firstSet.size === 0 && secondSet.size === 0) return 1;
  const intersection = [...firstSet].filter((value) => secondSet.has(value)).length;
  const union = new Set([...firstSet, ...secondSet]).size;
  return union === 0 ? 0 : Number((intersection / union).toFixed(4));
}

export function contentSimilarity(first, second, shingleSize = 2) {
  return jaccardSimilarity(wordShingles(first, shingleSize), wordShingles(second, shingleSize));
}

export function matchesPattern(value, pattern) {
  const escaped = pattern.replace(/[|\\{}()[\]^$+?.]/g, "\\$&")
    .replace(/\*\*/g, "__DOUBLE_STAR__")
    .replace(/\*/g, "[^/]*")
    .replace(/__DOUBLE_STAR__/g, ".*");
  return new RegExp(`^${escaped}$`).test(value);
}

export function matchingRule(route, rules = []) {
  return rules.find((rule) => {
    const patterns = rule.patterns || [rule.pattern || route];
    return patterns.some((pattern) => matchesPattern(route, pattern));
  });
}
