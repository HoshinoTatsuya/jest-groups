import type * as Ts from 'typescript';

import { GROUP_DEFAULTS } from './constants/group-defaults.constant';
import { TYPESCRIPT_API_MEMBERS } from './constants/typescript-api-members.constant';
import { isTypescriptApi } from './is-typescript-api';
import { JestGroupsError } from './jest-groups.error';
import { repeatsTestCalls } from './repeats-test-calls';
import type { TestAssessment } from './types/test-assessment.type';
import type { TypescriptApi } from './types/typescript-api.type';

const TEST_CALLEES: ReadonlySet<string> = new Set(['it', 'test', 'xit', 'fit', 'xtest']);
const ITERATING_METHODS: ReadonlySet<string> = new Set(['forEach', 'map', 'flatMap']);
// The same names as TEST_CALLEES: previously the regex did not see xit/fit/xtest at all.
const FALLBACK_TEST_CALL = /\b(?:[xf]?it|x?test)(?:\.\w+)*\s*\(/g;

/**
 * An estimate of the number of tests of a file by its text, and whether the text proves it.
 *
 * An `.each` table, `for..of` and `forEach`/`map` are counted by the length of a literal,
 * including a literal of a CONSTANT of the same file (`const CASES = [...]`, with `as const`,
 * `satisfies`, spreading other such constants, `.map` and
 * `Object.entries/keys/values` of an object literal). Previously a table from
 * a variable counted as 5 rows, and a "golden" spec with 114 cases was estimated
 * at 5 tests. `let`, a name declared twice in the file, `.filter` and spreading
 * something unknown are not provable: an estimate of the repeats and `certain: false`.
 *
 * Without TypeScript (the project does not have it), calls are counted by a regex; `.each`, a loop with a test
 * call inside (`repeatsTestCalls`) or no call at all give `certain: false`.
 *
 * `typescript` is the JS API (5.x, 6.x, `@typescript/typescript6`); a module without
 * it (the main entry of TypeScript 7) is refused with an explanation, not a TypeError on
 * the first access.
 */
export const assessTests = (typescript: TypescriptApi | null, path: string, text: string): TestAssessment => {
  if (typescript === null) {
    const calls = (text.match(FALLBACK_TEST_CALL) ?? []).length;
    return { tests: Math.max(1, calls), certain: calls > 0 && !repeatsTestCalls(text) };
  }
  if (!isTypescriptApi(typescript)) {
    const version = (typescript as { version?: unknown }).version;
    throw new JestGroupsError(
      `typescript ${typeof version === 'string' ? version : 'of an unknown version'} without the JS API ` +
        `(${TYPESCRIPT_API_MEMBERS.functions.length} functions are required, createSourceFile and others): in TypeScript 7 ` +
        'the main entry is only { version }; pass @typescript/typescript6 or null (a regex estimate)',
    );
  }
  // Inside are the API types of the line the package is built on; they do not leak out.
  const ts = typescript as unknown as typeof Ts;
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);

  // The file constants by name; a name declared more than once is not provable.
  const declarations = new Map<string, Ts.VariableDeclaration[]>();
  const collect = (node: Ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      declarations.set(node.name.text, [...(declarations.get(node.name.text) ?? []), node]);
    }
    ts.forEachChild(node, collect);
  };
  collect(source);

  let certain = true;
  const unknown = (): number => {
    certain = false;
    return GROUP_DEFAULTS.UNKNOWN_REPEAT;
  };
  const unwrap = (node: Ts.Expression): Ts.Expression => {
    let current = node;
    while (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isTypeAssertionExpression(current) ||
      ts.isNonNullExpression(current)
    ) {
      current = current.expression;
    }
    return current;
  };
  /** The initializer of the only const declaration of a name; otherwise null. */
  const constant = (name: string): Ts.Expression | null => {
    const found = declarations.get(name) ?? [];
    const only = found[0];
    if (found.length !== 1 || only === undefined || only.initializer === undefined) {
      return null;
    }
    const list = only.parent;
    return ts.isVariableDeclarationList(list) && (list.flags & ts.NodeFlags.Const) !== 0
      ? only.initializer
      : null;
  };
  /** The table length, if the text proves it; otherwise null. */
  const lengthOf = (node: Ts.Expression, depth: number): number | null => {
    if (depth > 8) {
      return null;
    }
    const value = unwrap(node);
    if (ts.isArrayLiteralExpression(value)) {
      let total = 0;
      for (const element of value.elements) {
        if (ts.isSpreadElement(element)) {
          const inner = lengthOf(element.expression, depth + 1);
          if (inner === null) {
            return null;
          }
          total += inner;
        } else {
          total += 1;
        }
      }
      return total;
    }
    if (ts.isIdentifier(value)) {
      const initializer = constant(value.text);
      return initializer === null ? null : lengthOf(initializer, depth + 1);
    }
    if (ts.isCallExpression(value) && ts.isPropertyAccessExpression(value.expression)) {
      const method = value.expression.name.text;
      const receiver = value.expression.expression;
      if (method === 'map') {
        return lengthOf(receiver, depth + 1);
      }
      const argument = value.arguments[0];
      if (
        ts.isIdentifier(receiver) &&
        receiver.text === 'Object' &&
        ['entries', 'keys', 'values'].includes(method) &&
        argument !== undefined
      ) {
        return propertiesOf(argument, depth + 1);
      }
    }
    return null;
  };
  const propertiesOf = (node: Ts.Expression, depth: number): number | null => {
    const value = unwrap(node);
    if (ts.isIdentifier(value)) {
      const initializer = constant(value.text);
      return initializer === null || depth > 8 ? null : propertiesOf(initializer, depth + 1);
    }
    if (
      ts.isObjectLiteralExpression(value) &&
      value.properties.every((property) => !ts.isSpreadAssignment(property))
    ) {
      return value.properties.length;
    }
    return null;
  };
  const tableSize = (node: Ts.Expression | undefined): number =>
    (node === undefined ? null : lengthOf(node, 0)) ?? unknown();

  const rootName = (node: Ts.Node): string | null => {
    let current = node;
    while (ts.isPropertyAccessExpression(current)) {
      current = current.expression;
    }
    return ts.isIdentifier(current) ? current.text : null;
  };
  const isEach = (node: Ts.Node): boolean => ts.isPropertyAccessExpression(node) && node.name.text === 'each';
  // Table rows without the header. Non-empty rows, not rows with `|`: a table
  // of one column has no separators, and counting by `|` gave zero rows.
  const templateRows = (template: Ts.Node): number =>
    Math.max(
      1,
      template
        .getText(source)
        .replace(/^`|`$/g, '')
        .split('\n')
        .filter((line) => line.trim() !== '').length - 1,
    );
  /** The multiplier is computed once and only on demand. */
  const once = (size: () => number): (() => number) => {
    let value: number | undefined;
    return () => {
      value ??= size();
      return value;
    };
  };
  // The repeat multiplier of a node; an unknown one lazily: only if there is a test inside.
  const loopSize = (node: Ts.Node): (() => number) | null => {
    if (ts.isForOfStatement(node)) {
      return once(() => tableSize(node.expression));
    }
    if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isWhileStatement(node)) {
      return unknown;
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ITERATING_METHODS.has(node.expression.name.text)
    ) {
      const receiver = node.expression.expression;
      return once(() => tableSize(receiver));
    }
    return null;
  };

  let total = 0;
  /** A test under a `repeat`: the repeat multiplier is computed only here. */
  const count = (repeat: readonly (() => number)[], times: number): void => {
    total += repeat.reduce((product, size) => product * size(), times);
  };
  const visitTable = (
    node: Ts.CallExpression,
    name: string | null,
    size: () => number,
    repeat: readonly (() => number)[],
  ): boolean => {
    if (name !== null && TEST_CALLEES.has(name)) {
      count([...repeat, size], 1);
      return true;
    }
    if (name === 'describe') {
      for (const argument of node.arguments) {
        visit(argument, [...repeat, size]);
      }
      return true;
    }
    return false;
  };
  const visit = (node: Ts.Node, repeat: readonly (() => number)[]): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      // it.each([...])('name', fn) and describe.each([...])('name', fn)
      if (ts.isCallExpression(callee) && isEach(callee.expression)) {
        if (
          visitTable(
            node,
            rootName(callee.expression),
            once(() => tableSize(callee.arguments[0])),
            repeat,
          )
        ) {
          return;
        }
      }
      // it.each`table`('name', fn)
      if (ts.isTaggedTemplateExpression(callee) && isEach(callee.tag)) {
        if (
          visitTable(
            node,
            rootName(callee.tag),
            once(() => templateRows(callee.template)),
            repeat,
          )
        ) {
          return;
        }
      }
      const name = rootName(callee);
      if (name !== null && TEST_CALLEES.has(name) && !isEach(callee)) {
        count(repeat, 1);
        return;
      }
    }
    const loop = loopSize(node);
    const inner = loop === null ? repeat : [...repeat, loop];
    ts.forEachChild(node, (child) => visit(child, inner));
  };
  visit(source, []);
  return { tests: Math.max(1, total), certain: certain && total > 0 };
};
