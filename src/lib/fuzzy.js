/** Subsequence fuzzy matcher with bonus scoring for prefixes and word starts. */
export function fuzzyScore(query, text) {
  const q = String(query).trim().toLowerCase();
  const t = String(text).toLowerCase();
  if (!q) return 1;
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - t.length;
  const idx = t.indexOf(q);
  if (idx >= 0) return 600 - idx * 2 - Math.max(0, t.length - q.length) * 0.1;
  let score = 0;
  let qi = 0;
  let streak = 0;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) {
      streak += 1;
      score += 12 + streak * 4;
      const prev = i > 0 ? t[i - 1] : ' ';
      if (prev === ' ' || prev === '-' || prev === '_' || prev === '/' || prev === '.') score += 18;
      if (i === 0) score += 24;
      qi += 1;
    } else {
      streak = 0;
    }
  }
  if (qi < q.length) return -1;
  return score - t.length * 0.2;
}

export function fuzzyFilter(query, items, key) {
  return items
    .map((item) => ({ item, score: fuzzyScore(query, key(item)) }))
    .filter((m) => m.score >= 0)
    .sort((a, b) => b.score - a.score);
}

export function highlightParts(text, query) {
  const q = String(query).trim().toLowerCase();
  if (!q) return [{ text, hit: false }];
  const flags = new Array(text.length).fill(false);
  let qi = 0;
  for (let ti = 0; ti < text.length && qi < q.length; ti++) {
    if (text[ti].toLowerCase() === q[qi]) { flags[ti] = true; qi += 1; }
  }
  const parts = [];
  for (let i = 0; i < text.length; i++) {
    if (parts.length && parts[parts.length - 1].hit === flags[i]) parts[parts.length - 1].text += text[i];
    else parts.push({ text: text[i], hit: flags[i] });
  }
  return parts;
}
