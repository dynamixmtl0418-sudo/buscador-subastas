// Búsqueda por palabras: todas las palabras deben aparecer (sin importar acentos ni mayúsculas).
function normalize(s) {
  return (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function terms(query) {
  return normalize(query).split(/[^a-z0-9]+/).filter(Boolean);
}

function matches(item, query) {
  const t = terms(query);
  if (!t.length) return true;
  const hay = normalize(`${item.title} ${item.category || ''} ${item.location || ''}`);
  const words = new Set(hay.split(/[^a-z0-9]+/).filter(Boolean));
  // palabra completa o prefijo (p. ej. "explor" encuentra "Explorer")
  return t.every((w) => words.has(w) || [...words].some((x) => x.startsWith(w)));
}

module.exports = { normalize, terms, matches };
