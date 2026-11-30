const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../content/lazycat-injects/lzc-file-chooser-inject.js'), 'utf8');

function browser(nativePicker = true) {
  const elements = [];
  class Element extends EventTarget {
    style = {};
    dataset = {};
    append() {}
    appendChild() {}
    attachShadow() { return new Element(); }
    setAttribute() {}
    getAttribute() { return null; }
    remove() {}
    focus() {}
    click() { this.dispatchEvent(new Event('click')); }
  }
  class Input extends Element { type = 'file'; nativeCalls = 0; }
  if (nativePicker) Input.prototype.showPicker = function () { this.nativeCalls++; };
  const document = Object.assign(new Element(), {
    documentElement: new Element(), body: new Element(),
    createElement() { const item = new Element(); elements.push(item); return item; },
  });
  const context = vm.createContext({
    HTMLInputElement: Input, HTMLAnchorElement: class extends Element {},
    window: {}, customElements: { get: () => Element, whenDefined: async () => {} },
    document, navigator: { language: 'en' }, Event, DOMException, console,
    MutationObserver: class { observe() {} disconnect() {} },
  });
  vm.runInContext(source, context);
  return { Input, elements };
}

test('AFFiNE showPicker opens one chooser; local choice calls native exactly once', () => {
  const { Input, elements } = browser();
  const input = new Input();
  input.showPicker();
  input.showPicker();
  assert.equal(input.nativeCalls, 0);
  const buttons = elements.filter(x => x.textContent === 'Local files');
  assert.equal(buttons.length, 1);
  buttons[0].click();
  assert.equal(input.nativeCalls, 1);
});

test('directory and date pickers stay native; absent showPicker stays absent', () => {
  const { Input, elements } = browser();
  for (const properties of [{ webkitdirectory: true }, { type: 'date' }, { disabled: true }]) {
    const input = Object.assign(new Input(), properties);
    input.showPicker();
    assert.equal(input.nativeCalls, 1);
  }
  assert.equal(elements.length, 0);
  assert.equal('showPicker' in browser(false).Input.prototype, false);
});

test('Markdown imports filter the disk listing by extension independently of its MIME index', async () => {
  const { Input, elements } = browser();
  const input = Object.assign(new Input(), { accept: 'text/markdown' });
  input.showPicker();
  await new Promise(resolve => setImmediate(resolve));
  const picker = elements.find(x => x.choiceFileOnly);
  assert.ok(picker);
  assert.equal(picker.extname, 'md,markdown');
  assert.equal(picker.accept, undefined);
});
