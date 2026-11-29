/**
 * Whether the spec text repeats a test call more times than a regex would count: an
 * `.each` table or a LOOP with a test call inside (`for`, `for await`, `while`, `do`,
 * `forEach`/`map`/`flatMap`). The loop body is the balanced brackets after the header, and for a loop without
 * braces its statement up to `;` or the end of the line.
 *
 * Previously the regex did not see loops: `for (const n of cases()) it(...)` was a "proven" single
 * test, and a file with 7 tests went into a shared group as 1. But "any loop in the file" is too
 * broad as well: `expect(rows.map(f))` inside a test is not a repeat of the test, and with it almost every
 * file of a JS project would become "unproven", each one in its own group on a cold cache.
 */
export const repeatsTestCalls = (text: string): boolean => {
  const TEST_CALL = /\b(?:[xf]?it|x?test)(?:\.\w+)*\s*\(/;
  const LOOP = /\.each\b|\bdo\s*\{|\bfor\s*(?:await\s*)?\(|\bwhile\s*\(|\.(?:forEach|map|flatMap)\s*\(/g;
  const OPEN: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };
  /** The end of a balanced bracket opened at `start` (strings are skipped); none gives the end of the text. */
  const closing = (start: number): number => {
    const stack: string[] = [];
    for (let index = start; index < text.length; index++) {
      const char = text[index] ?? '';
      if (char === "'" || char === '"' || char === '`') {
        for (index++; index < text.length && text[index] !== char; index++) {
          if (text[index] === '\\') {
            index++;
          }
        }
      } else if (OPEN[char] !== undefined) {
        stack.push(OPEN[char] ?? '');
      } else if (char === stack[stack.length - 1]) {
        stack.pop();
        if (stack.length === 0) {
          return index;
        }
      }
    }
    return text.length;
  };
  for (const match of text.matchAll(LOOP)) {
    if (match[0] === '.each') {
      return true;
    }
    const opened = (match.index ?? 0) + match[0].length - 1;
    let body: string;
    if (match[0].startsWith('.') || text[opened] === '{') {
      // forEach/map/flatMap(...): the body is in the call arguments; do { ... }: in braces.
      body = text.slice(opened, closing(opened) + 1);
    } else {
      // for (...) / while (...): a header, then a block or a single statement.
      let next = closing(opened) + 1;
      while (next < text.length && /\s/.test(text[next] ?? '')) {
        next++;
      }
      if (text[next] === '{') {
        body = text.slice(next, closing(next) + 1);
      } else {
        let end = next;
        while (end < text.length && text[end] !== ';' && text[end] !== '\n') {
          end = OPEN[text[end] ?? ''] === undefined ? end + 1 : closing(end) + 1;
        }
        body = text.slice(next, end);
      }
    }
    if (TEST_CALL.test(body)) {
      return true;
    }
  }
  return false;
};
