/**
 * The text of a thrown value that does not throw itself. An ordinary value is like
 * `String(value)` (for an error, "Name: message"). But `String()` on a value without
 * a prototype (`Object.create(null)`), with a throwing `toString` /
 * `Symbol.toPrimitive` or with a throwing `message` getter throws, and the branch
 * that handles a failure would lose the original failure or bring the runner down with a stack.
 * Then `message` if it is a string, otherwise the object tag.
 */
export function valueText(value: unknown): string {
  try {
    return String(value);
  } catch {
    try {
      const message = (value as { message?: unknown } | null)?.message;
      return typeof message === 'string' ? message : Object.prototype.toString.call(value);
    } catch {
      return '[a value without text]';
    }
  }
}
