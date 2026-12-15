import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as sass from 'sass';
import postcss from 'postcss';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const list = (dir, prefix = '') => fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry =>
  entry.isDirectory() ? list(path.join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]);
const sorted = values => [...new Set(values)].sort();
const version = 'v2';
const dir = path.join(src, 'styles', version);
const files = list(dir);
for (const file of files) {
  const text = fs.readFileSync(path.join(dir, file), 'utf8');
  if (file !== 'mcrn-media.scss') assert(!/@media\b/.test(text), `Media query outside mcrn-media.scss: ${version}/${file}`);
  for (const [, imported] of text.matchAll(/@(?:use|forward)\s+['"]([^'"]+)/g)) {
    assert(!imported.startsWith('..') && !imported.includes('styles-v'), `Cross-library import: ${file} -> ${imported}`);
  }
}
const css = postcss.parse(sass.compile(path.join(dir, 'main.scss'), {logger: sass.Logger.silent}).css);
const selectors = [], properties = [], required = [];
const runtimeProperties = new Set(list(src)
  .filter(file => /\.(?:vue|[cm]?[jt]s)$/.test(file))
  .flatMap(file => [...fs.readFileSync(path.join(src, file), 'utf8')
    .matchAll(/['"](--[\w-]+)['"]\s*:|(--[\w-]+)\s*:/g)]
    .map(([, objectKey, inlineStyle]) => objectKey ?? inlineStyle)));
css.walkRules(rule => selectors.push(rule.selector));
css.walkDecls(decl => {
  if (decl.prop.startsWith('--')) properties.push(decl.prop);
  for (const [, name] of decl.value.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) required.push(name);
});
const missing = sorted(required).filter(name => !properties.includes(name) && !runtimeProperties.has(name));
assert.deepEqual(missing, [], `${version}: unresolved CSS variables`);
const themeProperties = theme => {
  const names = [];
  postcss.parse(fs.readFileSync(path.join(dir, `mcrn-${theme}-theme.scss`), 'utf8'))
    .walkDecls(decl => { if (decl.prop.startsWith('--')) names.push(decl.prop); });
  return sorted(names);
};
assert.deepEqual(themeProperties('light'), themeProperties('dark'), `${version}: incomplete theme palette`);
console.log(`${version}: ${files.length} files, ${sorted(selectors).length} selectors, ${sorted(properties).length} public variables; standalone Sass compilation passed`);
console.log('UI library structure, themes, variables and import isolation are valid.');
