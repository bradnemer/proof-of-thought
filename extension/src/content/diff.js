// Loaded just before content.js. A plain script, not a module, so that no file
// of the extension has to be readable by web pages.
(() => {
  // Smallest single edit that turns `a` into `b`: keep the common prefix and
  // suffix, replace what lies between. `hint` is the caret position after the
  // edit, when known; it resolves ambiguity when the same character repeats
  // (typing "l" into "hello").
  function diff(a, b, hint) {
    const max = Math.min(a.length, b.length);
    let start = 0;
    while (start < max && a[start] === b[start]) start++;
    let end = 0;
    while (end < max - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
    let pos = start;
    let del = a.length - start - end;
    let ins = b.slice(start, b.length - end);
    if (typeof hint === 'number' && del === 0 && ins.length > 0) {
      // A pure insertion can slide left while the inserted text repeats the
      // characters before it. Prefer the placement that ends at the caret.
      const want = hint - ins.length;
      while (pos > want && pos > 0 && b[pos - 1] === b[pos - 1 + ins.length]) {
        pos--;
        ins = b.slice(pos, pos + ins.length);
      }
    }
    return { pos, del, ins };
  }

  function apply(text, { pos, del, ins }) {
    return text.slice(0, pos) + ins + text.slice(pos + del);
  }

  globalThis.potDiff = { diff, apply };
})();
