import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';

const helper = runInNewContext(readFileSync(new URL('../js/task-storage.js', import.meta.url), 'utf8') + '\n taskStorage;');
const valid = [{ id: 1, titulo: 'Estudar', criadaEm: '03/12/2026', data: '', concluida: false }];
function mock(initial = null, fails = false) {
  let raw = initial;
  let writes = 0;
  return { getItem: () => raw, setItem: (key, value) => {
    if (fails) throw Error('quota');
    writes++; raw = value;
  }, raw: () => raw, writes: () => writes };
}
test('empty storage starts a new list and round trips original task shape', () => {
  const storage = mock();
  assert.equal(helper.load(storage).ok, true);
  assert.equal(helper.save(storage, valid), true);
  assert.equal(JSON.stringify(helper.load(storage).tasks), JSON.stringify(valid));
});
test('damaged JSON or wrong shape is preserved and cannot be overwritten', () => {
  for (const raw of ['{', '{}', 'null', '[null]', JSON.stringify([...valid, ...valid])]) {
    const storage = mock(raw);
    assert.equal(helper.load(storage).ok, false);
    assert.equal(helper.save(storage, valid), false);
    assert.equal(storage.raw(), raw);
    assert.equal(storage.writes(), 0);
  }
});
test('legacy tasks without creation date still load', () => {
  const storage = mock(JSON.stringify([{id: 5, titulo:'Antiga', data:'2026-12-03', concluida:true}]));
  assert.equal(helper.load(storage).ok, true);
});
test('read exceptions and quota failures do not replace saved tasks', () => {
  const storage = mock(JSON.stringify(valid), true);
  assert.equal(helper.save(storage, []), false);
  assert.equal(storage.raw(), JSON.stringify(valid));
  assert.equal(helper.load({getItem(){throw Error('blocked')}}).ok, false);
});
test('invalid new data is not persisted', () => {
  const storage = mock(JSON.stringify(valid));
  assert.equal(helper.save(storage, [{...valid[0], titulo:' '}]), false);
  assert.equal(storage.writes(), 0);
});
