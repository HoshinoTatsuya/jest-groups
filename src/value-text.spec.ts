import { valueText } from './value-text';

/** `valueText` is the text of any thrown value without a throw of its own. */
describe('valueText', () => {
  it('a value without a prototype: the object tag', () => {
    expect(valueText(Object.create(null))).toBe('[object Object]');
  });

  it('a throwing toString: the object tag', () => {
    const value = {
      toString: (): string => {
        throw new Error('toString');
      },
    };
    expect(valueText(value)).toBe('[object Object]');
  });

  it('a throwing Symbol.toPrimitive: the string message, if there is one', () => {
    const value = {
      message: 'the original failure',
      [Symbol.toPrimitive]: (): string => {
        throw new Error('toPrimitive');
      },
    };
    expect(valueText(value)).toBe('the original failure');
  });

  it('an error with a throwing message getter: a constant, not a throw', () => {
    const error = new Error('x');
    Object.defineProperty(error, 'message', {
      get: (): string => {
        throw new Error('getter');
      },
    });
    expect(valueText(error)).toBe('[a value without text]');
  });

  it('an ordinary error: "Name: message"', () => {
    expect(valueText(new TypeError('broken'))).toBe('TypeError: broken');
  });

  it('a string and undefined: as String()', () => {
    expect(valueText('SIGTERM')).toBe('SIGTERM');
    expect(valueText(undefined)).toBe('undefined');
  });
});
