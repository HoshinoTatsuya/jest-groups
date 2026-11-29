import { deepFreeze } from '../deep-freeze';

/**
 * The members of the TypeScript JS API used by the text estimate
 * (`assessTests`): functions and numeric enum members. A module without any of
 * them is not the API (this is how the main entry of TypeScript 7 looks). That the list is complete
 * is held by a spec: it reads the `ts.*` accesses from the estimate source.
 */
export const TYPESCRIPT_API_MEMBERS = {
  functions: [
    'createSourceFile',
    'forEachChild',
    'isArrayLiteralExpression',
    'isAsExpression',
    'isCallExpression',
    'isForInStatement',
    'isForOfStatement',
    'isForStatement',
    'isIdentifier',
    'isNonNullExpression',
    'isObjectLiteralExpression',
    'isParenthesizedExpression',
    'isPropertyAccessExpression',
    'isSatisfiesExpression',
    'isSpreadAssignment',
    'isSpreadElement',
    'isTaggedTemplateExpression',
    'isTypeAssertionExpression',
    'isVariableDeclaration',
    'isVariableDeclarationList',
    'isWhileStatement',
  ],
  enums: { ScriptTarget: ['Latest'], NodeFlags: ['Const'] },
} as const;

deepFreeze(TYPESCRIPT_API_MEMBERS);
