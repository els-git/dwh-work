// Interface texts of the promo clips in the language of the video: a Russian label of the app is looked up in the
// Russian resources of frontend/src/i18n.ts and replaced by the same key of the other language; a key (charts.save)
// is taken as it is — for labels that are not unique in Russian.
const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.resolve(__dirname, '../../../../frontend/src/i18n.ts'), 'utf8');
const start = src.indexOf('const resources = ') + 'const resources = '.length;
const res = JSON.parse(src.slice(start, src.indexOf('\n} as const', start) + 2));
const flat = (o, p = '', out = {}) => { for (const [k, v] of Object.entries(o)) {
  if (v && typeof v === 'object') flat(v, p + k + '.', out); else out[p + k] = v; } return out; };
const ru = flat(res.ru.translation);
module.exports = (lang) => {
  const other = flat(res[lang].translation);
  return (text) => {
    if (other[text] !== undefined) return other[text];
    if (lang === 'ru') return text;
    const keys = Object.keys(ru).filter(k => ru[k] === text);
    const values = [...new Set(keys.map(k => other[k]).filter(Boolean))];
    if (values.length !== 1) throw new Error(`no single ${lang} text for «${text}»: ${JSON.stringify(values)}`);
    return values[0];
  };
};
