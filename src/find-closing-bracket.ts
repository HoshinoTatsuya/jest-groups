/**
 * The position of the `]` or `}` that closes an array or an object with the opening bracket at
 * position `start`, taking JSON strings into account (a bracket inside a path,
 * `app/[id]/page.spec.ts`, does not count). `-1` means not closed.
 */
export const findClosingBracket = (text: string, start: number): number => {
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (char === '\\') {
        index++;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === '[' || char === '{') {
      depth++;
    } else if (char === ']' || char === '}') {
      depth--;
      if (depth === 0) {
        return index;
      }
    }
  }
  return -1;
};
